// The host of an app's Engine: the process `python/geokit-engine` runs in,
// talked to over its stdin and stdout with JSON-RPC 2.0, one object per line
// (that package's README is the protocol). No port is opened. The app says
// what is started (a `Program`, its working folder, where its error output
// goes) and wraps this in its own commands.
//
// The Engine is started as any program is (`process::os`): a tree of its
// own, ended whole. It has to be, since a plain method holds up the reading
// of its stdin, and a venv's python.exe on Windows starts a second process.
//
// Threads: one reads the Engine's output and hands each answer to the call
// waiting on its id; one writes, so that a call keeps its deadline even when
// the Engine reads nothing; one waits for the process to end.

use crate::problem::{Param, Problem};
use crate::process::{self, Exit, Running};
use crate::programs::Program;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

/// The protocol this host speaks.
pub const PROTOCOL: u32 = 1;

/// How long the last answers are waited for once the Engine has ended.
const DRAIN: Duration = Duration::from_secs(3);

/// How long a killed Engine is waited for.
const KILLED: Duration = Duration::from_secs(15);

/// The longest line read from an Engine, in bytes (large data crosses as
/// Array files). Past it the Engine is killed, before it fills the memory.
const LINE_CAP: usize = 64 << 20;

/// What an Engine says of itself as it starts.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
    pub protocol: u32,
    pub version: String,
    pub methods: Vec<String>,
    /// The longest request it reads, in bytes.
    pub max_line: usize,
}

/// How far a call's work has come.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Progress {
    pub fraction: f64,
    #[serde(default)]
    pub message: String,
}

/// What an Engine tells without being asked.
#[derive(Clone, Debug, PartialEq)]
pub enum Note {
    /// A note of the Engine's own, such as `engine.log`.
    Said { method: String, params: Value },
    /// It ended, and not because it was shut down or killed from here.
    Exited(Exit),
}

/// Where Notes and a call's Progress go. Both are called on the host's own
/// threads: hand what they are given on, and never wait there for the Engine.
pub type Notes = Arc<dyn Fn(Note) + Send + Sync>;
pub type OnProgress = Arc<dyn Fn(Progress) + Send + Sync>;

type Answer = Result<Value, Problem>;

struct Waiting {
    answer: mpsc::Sender<Answer>,
    progress: Option<OnProgress>,
}

#[derive(Default)]
struct State {
    pending: HashMap<u64, Waiting>,
    /// Set once it has said it is ready.
    ready: bool,
    /// Its process has ended; its last answers may still be on the way.
    exited: bool,
    exit: Option<Exit>,
    /// Its end has been told to all it concerns.
    done: bool,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    ended: Condvar,
    /// Set when the end is this host's own doing.
    closing: AtomicBool,
    /// Lines for the thread that writes; none once stdin is to be closed.
    // shortcut: no bound, so an Engine that reads nothing keeps every request
    // queued until it is killed; bound the bytes if apps do not restart it.
    input: Mutex<Option<mpsc::Sender<Vec<u8>>>>,
    next: AtomicU64,
}

impl Shared {
    /// A request's line, under a new id.
    fn line(&self, method: &str, params: Value) -> (u64, Vec<u8>) {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let request = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
        let mut line = request.to_string().into_bytes();
        line.push(b'\n');
        (id, line)
    }

    fn write(&self, line: Vec<u8>) -> bool {
        let input = crate::locked(&self.input);
        input.as_ref().is_some_and(|tx| tx.send(line).is_ok())
    }

    /// One of its pipes is gone. An Engine that does not end of itself soon
    /// after can no longer be talked to, and is killed. (A Windows venv's
    /// python.exe holds the pipes open beside the Python it starts, so there
    /// only a call's deadline tells.)
    fn lost(&self, running: &dyn Running) {
        if self.closing.load(Ordering::SeqCst) {
            return; // `shutdown` sees to the end itself
        }
        let state = crate::locked(&self.state);
        let (state, _) = self
            .ended
            .wait_timeout_while(state, DRAIN, |s| !s.exited)
            .unwrap_or_else(|e| e.into_inner());
        let exited = state.exited;
        drop(state);
        if !exited && !self.closing.load(Ordering::SeqCst) {
            log::warn!("an Engine closed a pipe and stayed: killed");
            running.kill();
        }
    }

    /// One line of the Engine's output taken where it belongs; its Hello, if
    /// that is what it is.
    fn take(&self, line: &[u8], notes: &Notes) -> Option<Value> {
        let Ok(mut msg) = serde_json::from_slice::<Value>(line) else {
            // not its bytes: they may be a result, with data or paths
            log::warn!(
                "an Engine wrote a line of {} bytes that is not JSON",
                line.len()
            );
            return None;
        };
        let id = msg["id"].as_u64();
        if let Some(method) = msg["method"].as_str().map(String::from) {
            let params = msg["params"].take();
            match method.as_str() {
                "engine.ready" => {
                    crate::locked(&self.state).ready = true;
                    return Some(params);
                }
                "request.progress" => {
                    let on = params["id"].as_u64().and_then(|id| {
                        let state = crate::locked(&self.state);
                        state.pending.get(&id).and_then(|w| w.progress.clone())
                    });
                    if let (Some(on), Ok(progress)) = (on, Progress::deserialize(&params)) {
                        on(progress);
                    }
                }
                _ => notes(Note::Said { method, params }),
            }
            return None;
        }
        let waiting = id.and_then(|id| crate::locked(&self.state).pending.remove(&id));
        match waiting {
            Some(w) => {
                let answer = match msg.get("error") {
                    Some(error) => Err(problem_of(error)),
                    None => Ok(msg["result"].take()),
                };
                let _ = w.answer.send(answer);
            }
            // without an id, a request the Engine could not read; with one, a
            // call given up on, or the shutdown's own
            None if id.is_none() => {
                let error = &msg["error"];
                let said = error["message"].as_str().unwrap_or("");
                log::warn!(
                    "an Engine sent an answer with no id (error {}): {}",
                    error["code"].as_i64().unwrap_or(0),
                    said.chars().take(200).collect::<String>()
                );
            }
            None => log::debug!("an answer no call waits for: {id:?}"),
        }
        None
    }
}

/// A JSON-RPC error as a Problem: the Engine's own where it sent one.
fn problem_of(error: &Value) -> Problem {
    let data = &error["data"];
    if let (Some(code), Some(english)) = (data["code"].as_str(), data["english"].as_str()) {
        let mut p = Problem::new(code, english);
        for (name, value) in data["params"].as_object().into_iter().flatten() {
            // text as it is, not as JSON writes it (in quotes)
            let param = Param::deserialize(value).unwrap_or_else(|_| value.to_string().into());
            p = p.with(name, param);
        }
        return p;
    }
    let english = error["message"].as_str().unwrap_or("The Engine failed.");
    let p = Problem::new("engine.error", english);
    match error["code"].as_i64() {
        Some(rpc) => p.with("rpc", rpc),
        None => p,
    }
}

fn gone(exit: Option<Exit>) -> Problem {
    let p = Problem::new("engine.gone", "The Engine has stopped.");
    match exit.and_then(|e| e.code) {
        Some(code) => p.with("exit", code),
        None => p,
    }
}

/// A request that has been sent. Dropped unwaited, its answer is let go.
pub struct Call {
    id: u64,
    answer: mpsc::Receiver<Answer>,
    shared: Arc<Shared>,
}

impl Call {
    /// What `Engine::cancel` takes.
    pub fn id(&self) -> u64 {
        self.id
    }

    /// Its answer, within `within`. Past that the call is given up: the
    /// Engine is asked to cancel it, and left running.
    pub fn wait(self, within: Duration) -> Result<Value, Problem> {
        match self.answer.recv_timeout(within) {
            Ok(answer) => answer,
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(gone(None)),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let waited = crate::locked(&self.shared.state).pending.remove(&self.id);
                if waited.is_none() {
                    // answered just now
                    return self.answer.recv().unwrap_or_else(|_| Err(gone(None)));
                }
                let cancel = self.shared.line("engine.cancel", json!({"id": self.id}));
                self.shared.write(cancel.1);
                Err(
                    Problem::new("engine.timeout", "The Engine took too long to answer.")
                        .with("seconds", within.as_secs() as i64),
                )
            }
        }
    }
}

impl Drop for Call {
    fn drop(&mut self) {
        crate::locked(&self.shared.state).pending.remove(&self.id);
    }
}

/// A running Engine. Dropped, it is killed with its tree.
pub struct Engine {
    shared: Arc<Shared>,
    running: Arc<dyn Running>,
    hello: Hello,
}

impl Engine {
    /// `program` started in `folder` (the app's own where None), its error
    /// output written to the file `log`; returns once it has said it is
    /// ready, which it must within `within`.
    pub fn start(
        program: &Program,
        folder: Option<&Path>,
        log: &Path,
        notes: Notes,
        within: Duration,
    ) -> Result<Engine, Problem> {
        let shown = log.display().to_string();
        let no_log = |e: std::io::Error| {
            Problem::new("engine.log", "The Engine's log can't be written.")
                .with("path", shown.clone())
                .because(e)
        };
        if let Some(dir) = log.parent() {
            std::fs::create_dir_all(dir).map_err(no_log)?;
        }
        let errors = std::fs::File::create(log).map_err(no_log)?;
        let (input, spawned) = process::os::start(program, |cmd| {
            cmd.stdin(Stdio::piped()).stderr(Stdio::from(errors));
            if let Some(folder) = folder {
                cmd.current_dir(folder);
            }
        })?;
        let running = spawned.running;
        let (Some(mut input), Some(output)) = (input, spawned.out) else {
            running.kill();
            running.wait();
            return Err(Problem::new(
                "engine.pipes",
                "The Engine's pipes are missing.",
            ));
        };
        let shared = Arc::new(Shared::default());
        let (lines, queued) = mpsc::channel::<Vec<u8>>();
        *crate::locked(&shared.input) = Some(lines);
        let (ready, hello) = mpsc::channel();
        let started = (|| {
            thread::Builder::new()
                .name("geokit-engine-in".into())
                .spawn({
                    let (shared, running) = (shared.clone(), running.clone());
                    move || {
                        for line in queued {
                            if let Err(e) = input.write_all(&line).and_then(|_| input.flush()) {
                                log::warn!("an Engine's input could not be written: {e}");
                                shared.lost(&*running);
                                break;
                            }
                        }
                    }
                })?;
            let reader = thread::Builder::new()
                .name("geokit-engine-out".into())
                .spawn({
                    let (shared, notes) = (shared.clone(), notes.clone());
                    let running = running.clone();
                    move || read(output, &*running, &shared, &notes, ready)
                })?;
            thread::Builder::new()
                .name("geokit-engine-wait".into())
                .spawn({
                    let (shared, running) = (shared.clone(), running.clone());
                    move || watch(&*running, reader, &shared, &notes)
                })
        })();
        if let Err(e) = started {
            running.kill();
            return Err(
                Problem::new("process.thread", "A program could not be watched.").because(e),
            );
        }
        log::info!("started an Engine: {}", program.program);
        let mut engine = Engine {
            shared,
            running,
            hello: Hello {
                protocol: PROTOCOL,
                version: String::new(),
                methods: vec![],
                max_line: 0,
            },
        };
        let said = match hello.recv_timeout(within) {
            Ok(said) => said,
            Err(e) => {
                // one that stopped is given time to be seen ending by itself,
                // so its exit code is not lost to the kill
                let stopped = match e {
                    mpsc::RecvTimeoutError::Disconnected => engine.wait_end(DRAIN),
                    mpsc::RecvTimeoutError::Timeout => None,
                };
                let exit = stopped.or_else(|| engine.end());
                let p = match e {
                    mpsc::RecvTimeoutError::Timeout => {
                        Problem::new("engine.not_ready", "The Engine didn't start in time.")
                    }
                    mpsc::RecvTimeoutError::Disconnected => {
                        let p = Problem::new("engine.stopped", "The Engine stopped as it started.");
                        match exit.and_then(|x| x.code) {
                            Some(code) => p.with("exit", code),
                            None => p,
                        }
                    }
                };
                return Err(p.with("log", shown));
            }
        };
        // dropped on the way out, the Engine is killed
        engine.hello = Hello::deserialize(&said).map_err(|e| {
            Problem::new("engine.protocol", "The Engine's greeting can't be read.").because(e)
        })?;
        if engine.hello.protocol != PROTOCOL {
            return Err(Problem::new(
                "engine.protocol",
                "The Engine speaks another version of the protocol.",
            )
            .with("protocol", engine.hello.protocol as i64));
        }
        Ok(engine)
    }

    pub fn hello(&self) -> &Hello {
        &self.hello
    }

    /// Whether it has not ended.
    pub fn running(&self) -> bool {
        crate::locked(&self.shared.state).exit.is_none()
    }

    /// `method` sent; wait on the Call for its answer. A request longer than
    /// the Engine reads is refused here, and not sent.
    pub fn send(
        &self,
        method: &str,
        params: Value,
        progress: Option<OnProgress>,
    ) -> Result<Call, Problem> {
        let (id, line) = self.shared.line(method, params);
        if line.len() > self.hello.max_line {
            return Err(
                Problem::new("engine.line_too_long", "The request is too large.")
                    .with("bytes", line.len())
                    .with("maxLine", self.hello.max_line),
            );
        }
        let (tx, answer) = mpsc::channel();
        {
            let mut state = crate::locked(&self.shared.state);
            if state.exit.is_some() {
                return Err(gone(state.exit));
            }
            state.pending.insert(
                id,
                Waiting {
                    answer: tx,
                    progress,
                },
            );
        }
        let call = Call {
            id,
            answer,
            shared: self.shared.clone(),
        };
        if !self.shared.write(line) {
            return Err(gone(None));
        }
        Ok(call)
    }

    /// `method`'s answer, within `within`.
    pub fn call(&self, method: &str, params: Value, within: Duration) -> Result<Value, Problem> {
        self.send(method, params, None)?.wait(within)
    }

    /// Asks for the call `id` to be cancelled; false if there is nothing to
    /// cancel. A cancelled call ends with the Problem `request.cancelled`,
    /// once its work next reports progress.
    pub fn cancel(&self, id: u64, within: Duration) -> Result<bool, Problem> {
        let answer = self.call("engine.cancel", json!({"id": id}), within)?;
        Ok(answer["cancelled"].as_bool().unwrap_or(false))
    }

    /// Asks the Engine to stop and closes its stdin; what is left of its tree
    /// after `within` is killed. How it ended, if that could be seen.
    pub fn shutdown(&self, within: Duration) -> Option<Exit> {
        self.shared.closing.store(true, Ordering::SeqCst);
        let line = self.shared.line("engine.shutdown", json!({})).1;
        self.shared.write(line);
        crate::locked(&self.shared.input).take();
        self.wait_end(within).or_else(|| self.end())
    }

    /// The tree killed, and its end waited for.
    fn end(&self) -> Option<Exit> {
        self.shared.closing.store(true, Ordering::SeqCst);
        self.running.kill();
        self.wait_end(KILLED)
    }

    fn wait_end(&self, within: Duration) -> Option<Exit> {
        let state = crate::locked(&self.shared.state);
        let (state, _) = self
            .shared
            .ended
            .wait_timeout_while(state, within, |s| !s.done)
            .unwrap_or_else(|e| e.into_inner());
        state.exit.filter(|_| state.done)
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        if self.running() {
            self.shared.closing.store(true, Ordering::SeqCst);
            self.running.kill();
        }
    }
}

/// The Engine's output, line by line, until it ends.
fn read(
    output: impl Read,
    running: &dyn Running,
    shared: &Shared,
    notes: &Notes,
    ready: mpsc::Sender<Value>,
) {
    let mut reader = BufReader::new(output);
    let mut line = Vec::new();
    loop {
        line.clear();
        // one large answer is not kept for the Engine's whole life
        line.shrink_to(64 << 10);
        let mut capped = (&mut reader).take(LINE_CAP as u64 + 1);
        match capped.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => break,
            Ok(n) if n > LINE_CAP => {
                log::warn!("an Engine wrote a line over {LINE_CAP} bytes: killed");
                running.kill();
                return;
            }
            Ok(_) => {}
        }
        if let Some(hello) = shared.take(&line, notes) {
            let _ = ready.send(hello);
        }
    }
    shared.lost(running);
}

/// Waits for the Engine to end, its tree with it, and tells whom it concerns.
fn watch(running: &dyn Running, reader: thread::JoinHandle<()>, shared: &Shared, notes: &Notes) {
    let exit = running.wait();
    crate::locked(&shared.state).exited = true;
    shared.ended.notify_all();
    // what it answered before ending is still given
    process::join_within(reader, DRAIN);
    log::info!("an Engine ended: {exit:?}");
    let (waiting, ready) = {
        let mut state = crate::locked(&shared.state);
        state.exit = Some(exit);
        (std::mem::take(&mut state.pending), state.ready)
    };
    crate::locked(&shared.input).take();
    // An end asked for here is no news, and `start` reports one before ready.
    // Decided before the calls are told: one of them may then shut down.
    let news = ready && !shared.closing.load(Ordering::SeqCst);
    for w in waiting.into_values() {
        let _ = w.answer.send(Err(gone(Some(exit))));
    }
    crate::locked(&shared.state).done = true;
    shared.ended.notify_all();
    // last: the app's handler may take long, or need what a caller holds
    if news {
        notes(Note::Exited(exit));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn waiting(shared: &Shared, id: u64, progress: Option<OnProgress>) -> mpsc::Receiver<Answer> {
        let (tx, rx) = mpsc::channel();
        let w = Waiting {
            answer: tx,
            progress,
        };
        crate::locked(&shared.state).pending.insert(id, w);
        rx
    }

    fn heard() -> (Notes, Arc<Mutex<Vec<Note>>>) {
        let all: Arc<Mutex<Vec<Note>>> = Arc::default();
        let a = all.clone();
        (Arc::new(move |n| crate::locked(&a).push(n)), all)
    }

    #[derive(Default)]
    struct Fake(AtomicBool);

    impl Running for Fake {
        fn wait(&self) -> Exit {
            unreachable!()
        }
        fn kill(&self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }

    /// Whether the end of its output gets an Engine killed.
    fn killed_at_the_end_of_output(set: impl FnOnce(&Shared)) -> bool {
        let shared = Shared::default();
        set(&shared);
        let fake = Fake::default();
        let ready = mpsc::channel().0;
        read(std::io::empty(), &fake, &shared, &heard().0, ready);
        fake.0.load(Ordering::SeqCst)
    }

    #[test]
    fn an_engine_that_closes_its_output_and_stays_is_killed() {
        assert!(killed_at_the_end_of_output(|_| {}));
        // not one that has ended, nor one being shut down
        assert!(!killed_at_the_end_of_output(
            |s| crate::locked(&s.state).exited = true
        ));
        assert!(!killed_at_the_end_of_output(|s| s
            .closing
            .store(true, Ordering::SeqCst)));
    }

    #[test]
    fn a_request_is_one_line_under_a_new_id() {
        let shared = Shared::default();
        let (a, line) = shared.line("m.one", json!({"text": "two\nlines"}));
        let (b, _) = shared.line("m.two", json!({}));
        assert_ne!(a, b);
        assert_eq!(line.iter().filter(|&&c| c == b'\n').count(), 1);
        assert_eq!(line.last(), Some(&b'\n'));
        let sent: Value = serde_json::from_slice(&line).unwrap();
        assert_eq!(
            sent,
            json!({"jsonrpc": "2.0", "id": a, "method": "m.one", "params": {"text": "two\nlines"}})
        );
    }

    #[test]
    fn answers_find_their_call_in_any_order() {
        let shared = Shared::default();
        let (notes, said) = heard();
        let steps: Arc<Mutex<Vec<Progress>>> = Arc::default();
        let s = steps.clone();
        let one = waiting(&shared, 1, None);
        let on: OnProgress = Arc::new(move |p| crate::locked(&s).push(p));
        let two = waiting(&shared, 2, Some(on));
        let take = |line: &str| shared.take(line.as_bytes(), &notes);

        take("not JSON at all\n");
        take(r#"{"jsonrpc":"2.0","id":1,"result":NaN}"#);
        take(r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"parse error"}}"#);
        take(r#"{"jsonrpc":"2.0","id":9,"result":{}}"#);
        assert!(one.try_recv().is_err() && two.try_recv().is_err());

        take(r#"{"jsonrpc":"2.0","method":"request.progress","params":{"id":2,"fraction":0.5}}"#);
        take(r#"{"jsonrpc":"2.0","method":"engine.log","params":{"level":"error"}}"#);
        take("{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":\"second\"}\r\n");
        take(r#"{"jsonrpc":"2.0","id":1,"result":"first"}"#);
        assert_eq!(two.try_recv().unwrap(), Ok(json!("second")));
        assert_eq!(one.try_recv().unwrap(), Ok(json!("first")));
        assert_eq!(
            *crate::locked(&steps),
            [Progress {
                fraction: 0.5,
                message: String::new()
            }]
        );
        assert_eq!(
            *crate::locked(&said),
            [Note::Said {
                method: "engine.log".into(),
                params: json!({"level": "error"})
            }]
        );
        let hello = take(r#"{"jsonrpc":"2.0","method":"engine.ready","params":{"protocol":1}}"#);
        assert_eq!(hello, Some(json!({"protocol": 1})));
    }

    #[test]
    fn a_problems_text_is_not_quoted_again() {
        let p = problem_of(&json!({"code": -32000, "message": "No.", "data": {
            "code": "a.b", "english": "No.",
            "params": {"name": "x \"y\"", "count": 2, "odd": [1]}
        }}));
        assert_eq!(p.code, "a.b");
        assert_eq!(p.params["name"], Param::Text("x \"y\"".into()));
        assert_eq!(p.params["count"], Param::Number(2));
        assert_eq!(p.params["odd"], Param::Text("[1]".into()));
        let p = problem_of(&json!({"code": -32601, "message": "no method 'x'"}));
        assert_eq!(p.code, "engine.error");
        assert_eq!(p.params["rpc"], Param::Number(-32601));
    }
}

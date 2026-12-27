// The Engine host against real processes: `python/geokit-engine`'s stand-in,
// and short scripts that misbehave. Set GEOKIT_ENGINE_PYTHON to a Python 3.12
// or later (no packages needed); without it these tests say so and pass.

use geokit_env::engine::{Engine, Note, Notes, OnProgress};
use geokit_env::problem::Param;
use geokit_env::process::How;
use geokit_env::programs::{program, Program};
use serde_json::json;
use std::path::Path;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const LONG: Duration = Duration::from_secs(30);

fn python() -> Option<String> {
    let found = std::env::var("GEOKIT_ENGINE_PYTHON").ok();
    if found.is_none() {
        eprintln!("skipped: GEOKIT_ENGINE_PYTHON names no Python");
    }
    found
}

/// Python running `args`, with geokit-engine's sources to import.
fn run(python: &str, args: &[&str]) -> Program {
    let mut p = program(python, &["-X", "utf8"]);
    p.args.extend(args.iter().map(|a| a.to_string()));
    let sources = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../python/geokit-engine/src");
    p.env
        .insert("PYTHONPATH".into(), sources.display().to_string());
    p
}

struct Started {
    engine: Engine,
    notes: mpsc::Receiver<Note>,
    _folder: tempfile::TempDir,
}

fn start(python: &str, args: &[&str]) -> Started {
    let folder = tempfile::tempdir().unwrap();
    let (tx, notes) = mpsc::channel();
    let tx = Mutex::new(tx);
    let sink: Notes = Arc::new(move |n| {
        let _ = tx.lock().unwrap().send(n);
    });
    let log = folder.path().join("logs/engine.log");
    let engine = Engine::start(&run(python, args), Some(folder.path()), &log, sink, LONG).unwrap();
    Started {
        engine,
        notes,
        _folder: folder,
    }
}

fn standin(python: &str) -> Started {
    // relative to its working folder, which is the test's temporary one
    start(
        python,
        &["-m", "geokit_engine.standin", "--scratch", "scratch"],
    )
}

/// A script that says it is ready, then does `then`.
fn script(python: &str, then: &str) -> Started {
    let code = format!(
        "import json, os, subprocess, sys, time\n\
         def say(m): sys.stdout.write(m + '\\n'); sys.stdout.flush()\n\
         say(json.dumps({{'jsonrpc': '2.0', 'method': 'engine.ready', 'params': \
         {{'protocol': 1, 'version': '0', 'methods': [], 'maxLine': 1000}}}}))\n\
         {then}"
    );
    start(python, &["-c", &code])
}

#[test]
fn says_hello_and_answers() {
    let Some(py) = python() else { return };
    let s = standin(&py);
    let hello = s.engine.hello();
    assert_eq!(hello.protocol, 1);
    assert_eq!(hello.max_line, 64 << 20);
    assert!(hello.methods.iter().any(|m| m == "standin.echo"));
    let sent = json!({"text": "São José", "n": 2});
    assert_eq!(
        s.engine.call("standin.echo", sent.clone(), LONG).unwrap(),
        sent
    );
    let e = s
        .engine
        .call("standin.nothing", json!({}), LONG)
        .unwrap_err();
    assert_eq!(e.code, "engine.error");
    assert_eq!(e.params["rpc"], Param::Number(-32601));
    let e = s
        .engine
        .call("standin.problem", json!({}), LONG)
        .unwrap_err();
    assert_eq!(e.code, "standin.refused");
    assert_eq!(e.params["what"], Param::Text("this".into()));
    assert_eq!(e.params["count"], Param::Number(2));
}

#[test]
fn shuts_down_politely_and_that_is_no_news() {
    let Some(py) = python() else { return };
    let s = standin(&py);
    let exit = s.engine.shutdown(LONG).unwrap();
    assert_eq!((exit.how, exit.code), (How::Ended, Some(0)));
    assert!(!s.engine.running());
    assert_eq!(s.notes.try_iter().collect::<Vec<_>>(), []);
    let e = s.engine.call("standin.echo", json!({}), LONG).unwrap_err();
    assert_eq!(e.code, "engine.gone");
}

#[test]
fn a_crash_fails_the_call_in_flight_and_is_told() {
    let Some(py) = python() else { return };
    let s = standin(&py);
    let e = s.engine.call("standin.crash", json!({}), LONG).unwrap_err();
    assert_eq!(e.code, "engine.gone");
    assert_eq!(e.params["exit"], Param::Number(3));
    assert!(!s.engine.running());
    let Note::Exited(exit) = s.notes.recv_timeout(LONG).unwrap() else {
        panic!("not told of its end");
    };
    assert_eq!((exit.how, exit.code), (How::Ended, Some(3)));
}

#[test]
fn a_call_past_its_deadline_is_given_up_and_cancelled() {
    let Some(py) = python() else { return };
    let s = standin(&py);
    // long enough that only a cancel frees its worker within the test
    let slow = json!({"steps": 10000, "seconds": 0.02});
    let e = s
        .engine
        .send("standin.slow", slow, None)
        .unwrap()
        .wait(Duration::from_millis(200))
        .unwrap_err();
    assert_eq!(e.code, "engine.timeout");
    // the Engine stays, and takes further calls
    s.engine.call("standin.echo", json!({}), LONG).unwrap();
}

#[test]
fn progress_arrives_and_a_call_is_cancelled() {
    let Some(py) = python() else { return };
    let s = standin(&py);
    let (tx, steps) = mpsc::channel();
    let tx = Mutex::new(tx);
    let on: OnProgress = Arc::new(move |p| {
        let _ = tx.lock().unwrap().send(p);
    });
    let slow = json!({"steps": 10000, "seconds": 0.02});
    let call = s.engine.send("standin.slow", slow, Some(on)).unwrap();
    assert!(steps.recv_timeout(LONG).unwrap().fraction < 1.0);
    assert!(s.engine.cancel(call.id(), LONG).unwrap());
    assert_eq!(call.wait(LONG).unwrap_err().code, "request.cancelled");
    assert!(!s.engine.cancel(12345, LONG).unwrap());
}

#[test]
fn a_request_over_max_line_is_not_sent() {
    let Some(py) = python() else { return };
    let s = standin(&py);
    let big = json!({"text": "a".repeat(64 << 20)});
    let e = s.engine.call("standin.echo", big, LONG).unwrap_err();
    assert_eq!(e.code, "engine.line_too_long");
    assert_eq!(e.params["maxLine"], Param::Number(64 << 20));
    s.engine.call("standin.echo", json!({}), LONG).unwrap();
}

#[test]
fn an_answer_that_is_not_json_leaves_its_call_to_the_deadline() {
    let Some(py) = python() else { return };
    let s = script(
        &py,
        "a = json.loads(sys.stdin.readline())\n\
         say('{\"jsonrpc\": \"2.0\", \"id\": %d, \"result\": NaN}' % a['id'])\n\
         sys.stdin.readline()\n\
         b = json.loads(sys.stdin.readline())\n\
         say(json.dumps({'jsonrpc': '2.0', 'id': b['id'], 'result': 'sound'}))\n\
         sys.stdin.readline()\n",
    );
    let e = s
        .engine
        .call("a", json!({}), Duration::from_millis(500))
        .unwrap_err();
    assert_eq!(e.code, "engine.timeout");
    assert_eq!(s.engine.call("b", json!({}), LONG).unwrap(), "sound");
}

fn alive(pid: u32) -> bool {
    if cfg!(windows) {
        let out = std::process::Command::new("tasklist")
            .args(["/NH", "/FI", &format!("PID eq {pid}")])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout)
            .split_whitespace()
            .any(|word| word == pid.to_string())
    } else {
        std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .output()
            .unwrap()
            .status
            .success()
    }
}

/// A call that fails because the Engine is gone, and the kill that told it.
fn gone_and_killed(s: &Started) {
    let began = Instant::now();
    let e = s.engine.call("a", json!({}), LONG).unwrap_err();
    assert_eq!(e.code, "engine.gone");
    assert!(began.elapsed() < LONG);
    let Note::Exited(exit) = s.notes.recv_timeout(LONG).unwrap() else {
        panic!("not told of its end");
    };
    assert_eq!(exit.how, How::Killed);
}

#[test]
fn an_endless_line_gets_the_engine_killed() {
    let Some(py) = python() else { return };
    gone_and_killed(&script(
        &py,
        "sys.stdin.readline()\n\
         sys.stdout.write('x' * ((64 << 20) + 1)); sys.stdout.flush()\n\
         time.sleep(60)\n",
    ));
}

#[test]
fn a_slow_notes_handler_holds_up_no_call() {
    let Some(py) = python() else { return };
    let folder = tempfile::tempdir().unwrap();
    let (release, held) = mpsc::channel::<()>();
    let held = Mutex::new(held);
    let sink: Notes = Arc::new(move |_| {
        let _ = held.lock().unwrap().recv_timeout(LONG);
    });
    let program = run(
        &py,
        &["-m", "geokit_engine.standin", "--scratch", "scratch"],
    );
    let log = folder.path().join("engine.log");
    let engine = Engine::start(&program, Some(folder.path()), &log, sink, LONG).unwrap();
    let began = Instant::now();
    let e = engine.call("standin.crash", json!({}), LONG).unwrap_err();
    assert_eq!(e.code, "engine.gone");
    assert!(began.elapsed() < LONG);
    release.send(()).unwrap();
}

/// An Engine that never reads its stdin, with a program of its own.
#[test]
fn an_engine_deaf_to_its_closed_pipe_is_killed_with_its_tree() {
    let Some(py) = python() else { return };
    let s = script(
        &py,
        "c = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\n\
         say(json.dumps({'jsonrpc': '2.0', 'method': 'pids', 'params': [os.getpid(), c.pid]}))\n\
         time.sleep(60)\n",
    );
    let Note::Said { params, .. } = s.notes.recv_timeout(LONG).unwrap() else {
        panic!("no pids");
    };
    let pids: Vec<u32> = serde_json::from_value(params).unwrap();
    assert!(pids.iter().all(|&p| alive(p)));
    let began = Instant::now();
    let exit = s.engine.shutdown(Duration::from_millis(500)).unwrap();
    assert_eq!(exit.how, How::Killed);
    assert!(began.elapsed() < LONG);
    // off Windows a killed orphan stays listed until it is reaped
    let end = Instant::now() + LONG;
    while pids.iter().any(|&p| alive(p)) {
        assert!(Instant::now() < end, "its tree outlived it: {pids:?}");
        thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(s.notes.try_iter().collect::<Vec<_>>(), []);
}

#[test]
fn an_engine_that_never_says_it_is_ready_is_refused() {
    let Some(py) = python() else { return };
    let folder = tempfile::tempdir().unwrap();
    let log = folder.path().join("engine.log");
    let start = |code: &str, within| {
        let p = run(&py, &["-c", code]);
        Engine::start(&p, None, &log, Arc::new(|_| {}), within)
            .map(|_| ())
            .unwrap_err()
    };
    let e = start("import time; time.sleep(60)", Duration::from_millis(500));
    assert_eq!(e.code, "engine.not_ready");
    let e = start(
        "import sys; print('why', file=sys.stderr); sys.exit(2)",
        LONG,
    );
    assert_eq!(e.code, "engine.stopped");
    assert_eq!(e.params["exit"], Param::Number(2));
    assert!(std::fs::read_to_string(&log).unwrap().contains("why"));
}

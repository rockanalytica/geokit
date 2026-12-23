// When to save, without a page or a server: the app says what changed
// (`mark`) and how to save it (`send`); this decides when.
//
// - A change waits for a pause, and never longer than its timing's `max`
//   from the first one waiting, so typing without a stop still saves.
// - One save at a time: what changes during it goes in the next.
// - A failed save is tried again after longer and longer waits.
// - A save that must not be tried again — someone else saved first, or the
//   project is gone — stops everything until the person decides (`resumeSaving`).

export interface SaveTiming {
  /** The pause waited for after the last change, ms. */
  idle: number;
  /** The longest a change waits, ms. */
  max: number;
}

/** Thrown by `send` when saving again would be wrong: nothing more is sent until `resumeSaving`. */
export class SaveStopped extends Error {
  override readonly name = "SaveStopped";
  /** `reason` is the app's own, `conflict` say, and comes back in the status. */
  constructor(readonly reason: string) {
    super(`saving stopped: ${reason}`);
  }
}

export interface SaveStatus {
  /** `waiting`: there are changes to save. `failed`: it will be tried again at `retryAt`. */
  state: "saved" | "waiting" | "saving" | "failed" | "stopped";
  /** What has changed and is not being saved yet. */
  pending: string[];
  savedAt: number | null;
  retryAt: number | null;
  /** Failures in a row. */
  failures: number;
  error: unknown;
}

export interface AutosaveOptions<Kind extends string> {
  /**
   * Saves the parts named, as they are now. What it returns in `retry` could
   * not be saved yet, which is no failure, and is sent again after `retryIn`
   * ms. `leaving` is true when the page is closing: use a request that
   * outlives it.
   */
  send: (
    parts: ReadonlySet<string>,
    options: { leaving: boolean },
    // biome-ignore lint/suspicious/noConfusingVoidType: a send with nothing to say returns nothing
  ) => Promise<{ retry?: readonly string[]; retryIn?: number } | void>;
  /** How long each kind of change waits: a word typed longer than a file opened. */
  timings: Record<Kind, SaveTiming>;
  onStatus?: (status: SaveStatus) => void;
  /** The waits after one failure, two, and so on, ms; the last from then on. */
  waits?: readonly number[];
}

const WAITS = [5_000, 15_000, 60_000, 300_000];
const RETRY_IN = 5_000;

export class Autosave<Kind extends string> {
  private readonly changed = new Set<string>();
  /** The first and the last change waiting, by kind. */
  private readonly since = new Map<Kind, { first: number; last: number }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<boolean> | null = null;
  private paused = 0;
  private stopped = false;
  /** Counts the discards: a save begun before one is of the project before. */
  private project = 0;
  private now: Omit<SaveStatus, "pending"> = {
    state: "saved",
    savedAt: null,
    retryAt: null,
    failures: 0,
    error: null,
  };

  constructor(private readonly options: AutosaveOptions<Kind>) {}

  get status(): SaveStatus {
    return { ...this.now, pending: [...this.changed] };
  }

  /** `part` changed. While stopped it is still remembered, to go once saving resumes. */
  mark(part: string, kind: Kind) {
    if (this.paused) return;
    const t = Date.now();
    this.changed.add(part);
    const s = this.since.get(kind);
    if (s) s.last = t;
    else this.since.set(kind, { first: t, last: t });
    if (this.now.state === "saved" || this.now.state === "waiting") this.tell("waiting");
    this.arm();
  }

  /** Save what is waiting now, after the save in course. True when nothing is left unsaved. */
  async flush(): Promise<boolean> {
    if (this.inflight) await this.inflight;
    if (this.stopped) return false;
    // what changed while that one went
    if (this.inflight) return this.flush();
    if (this.changed.size === 0) return true;
    return (await this.run(false)) && this.changed.size === 0;
  }

  /** The page is closing: send what is waiting at once, without waiting for the save in course. */
  leave() {
    if (!this.stopped && this.changed.size > 0) void this.run(true);
  }

  /** Ignore changes until `resume`: the app itself is making them, opening a project say. May be nested. */
  pause() {
    this.paused++;
    this.disarm();
  }

  /** `discard` drops what was waiting, and what comes of the save in course: they belonged to the project before. */
  resume(discard = false) {
    this.paused = Math.max(0, this.paused - 1);
    if (discard) {
      this.project++;
      this.changed.clear();
      this.since.clear();
      this.now = { ...this.now, retryAt: null, failures: 0, error: null };
      if (!this.stopped && !this.inflight) this.tell("saved");
    }
    this.arm();
  }

  /** After a stop, the person decided to go on: what was refused, and what changed since, goes now. */
  resumeSaving() {
    this.stopped = false;
    this.now = { ...this.now, error: null, retryAt: Date.now() };
    this.tell(this.changed.size > 0 ? "waiting" : "saved");
    this.arm();
  }

  /** No more saves are started. `flush` first to keep what is waiting. */
  dispose() {
    this.stopped = true;
    this.disarm();
  }

  private tell(state: SaveStatus["state"]) {
    this.now = { ...this.now, state };
    this.options.onStatus?.(this.status);
  }

  private disarm() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private arm() {
    this.disarm();
    if (this.stopped || this.paused || this.inflight || this.changed.size === 0) return;
    // a wait after a failure is for everything: a new change does not cut it short
    let due = this.now.retryAt ?? Number.POSITIVE_INFINITY;
    if (this.now.retryAt === null)
      for (const [kind, s] of this.since) {
        const { idle, max } = this.options.timings[kind];
        due = Math.min(due, s.last + idle, s.first + max);
      }
    this.timer = setTimeout(() => void this.run(false), Math.max(0, due - Date.now()));
  }

  private run(leaving: boolean): Promise<boolean> {
    this.disarm();
    const batch = new Set(this.changed);
    this.changed.clear();
    this.since.clear();
    this.now = { ...this.now, retryAt: null };
    const job = this.sent(batch, leaving).finally(() => {
      if (this.inflight === job) this.inflight = null;
      const { error } = this.now;
      this.tell(
        this.stopped
          ? "stopped"
          : this.inflight
            ? "saving"
            : error !== null
              ? "failed"
              : this.changed.size > 0
                ? "waiting"
                : "saved",
      );
      this.arm();
    });
    // one sent while leaving goes beside the save in course, and does not stand in for it
    this.inflight ??= job;
    this.tell("saving");
    return job;
  }

  private async sent(batch: ReadonlySet<string>, leaving: boolean): Promise<boolean> {
    const { project } = this;
    try {
      const { retry = [], retryIn = RETRY_IN } =
        (await this.options.send(batch, { leaving })) ?? {};
      if (project !== this.project) return true;
      this.now = { ...this.now, failures: 0, error: null, savedAt: Date.now() };
      if (retry.length > 0) {
        for (const p of retry) this.changed.add(p);
        this.now = { ...this.now, retryAt: Date.now() + retryIn };
      }
      return true;
    } catch (error) {
      if (project !== this.project) return false;
      for (const p of batch) this.changed.add(p);
      this.now = { ...this.now, error };
      if (error instanceof SaveStopped) {
        this.stopped = true;
        return false;
      }
      const waits = this.options.waits ?? WAITS;
      const failures = this.now.failures + 1;
      const wait = waits[Math.min(failures, waits.length) - 1] ?? RETRY_IN;
      this.now = { ...this.now, failures, retryAt: Date.now() + wait };
      return false;
    }
  }
}

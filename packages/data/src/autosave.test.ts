import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Autosave, SaveStopped } from "./autosave";

const timings = {
  typed: { idle: 2000, max: 15_000 },
  drawn: { idle: 4000, max: 30_000 },
  opened: { idle: 500, max: 500 },
};

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

type Reply = { retry?: string[]; retryIn?: number } | Error | undefined;

/** Each save takes `took` ms, and ends as `reply` says of the nth. */
function start(reply: (n: number) => Reply = () => undefined, took = 0) {
  const sends: { at: number; parts: string[]; leaving: boolean }[] = [];
  const states: string[] = [];
  const saver = new Autosave<keyof typeof timings>({
    timings,
    onStatus: (s) => states.push(s.state),
    send: async (parts, { leaving }) => {
      sends.push({ at: Date.now(), parts: [...parts].sort(), leaving });
      const r = reply(sends.length);
      if (took) await new Promise((done) => setTimeout(done, took));
      if (r instanceof Error) throw r;
      return r;
    },
  });
  return { saver, sends, states };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("Autosave", () => {
  it("waits for a pause after the last change", async () => {
    const { saver, sends, states } = start();
    saver.mark("doc", "typed");
    await pass(1000);
    saver.mark("doc", "typed");
    await pass(1900);
    expect(sends).toHaveLength(0);
    await pass(200);
    expect(sends).toEqual([{ at: 3000, parts: ["doc"], leaving: false }]);
    expect(saver.status).toMatchObject({ state: "saved", savedAt: 3000, pending: [] });
    expect(states).toEqual(["waiting", "waiting", "saving", "saved"]);
  });

  it("still saves when changes never pause", async () => {
    const { saver, sends } = start();
    for (let i = 0; i < 20; i++) {
      saver.mark("doc", "typed");
      await pass(1000);
    }
    expect(sends[0]?.at).toBe(15_000);
  });

  it("saves no more often than a kind's longest wait", async () => {
    const { saver, sends } = start();
    for (let i = 0; i < 30; i++) {
      saver.mark("map", "drawn");
      await pass(2000);
    }
    expect(sends).toHaveLength(2);
  });

  it("takes along whatever else is waiting", async () => {
    const { saver, sends } = start();
    saver.mark("terrain", "opened");
    saver.mark("doc", "typed");
    await pass(600);
    expect(sends.map((s) => s.parts)).toEqual([["doc", "terrain"]]);
  });

  it("saves one at a time, and what changes meanwhile in the next", async () => {
    const { saver, sends } = start(undefined, 10_000);
    saver.mark("doc", "opened");
    await pass(500);
    saver.mark("map", "opened");
    await pass(9000);
    expect(sends).toHaveLength(1);
    await pass(2000);
    expect(sends.map((s) => s.parts)).toEqual([["doc"], ["map"]]);
  });

  it("tries again after longer and longer waits, and starts over once it works", async () => {
    const { saver, sends } = start((n) => (n <= 2 ? new Error("offline") : undefined));
    saver.mark("doc", "opened");
    await pass(500);
    expect(saver.status).toMatchObject({ state: "failed", failures: 1, retryAt: 5500 });
    // a change does not cut the wait short
    saver.mark("map", "opened");
    await pass(4900);
    expect(sends).toHaveLength(1);
    await pass(100);
    expect(sends[1]?.parts).toEqual(["doc", "map"]);
    await pass(14_900);
    expect(sends).toHaveLength(2);
    await pass(100);
    expect(sends).toHaveLength(3);
    expect(saver.status).toMatchObject({ state: "saved", failures: 0, error: null });
  });

  it("stops at a conflict until the person decides, and loses nothing changed meanwhile", async () => {
    const { saver, sends } = start((n) => (n === 1 ? new SaveStopped("conflict") : undefined));
    saver.mark("doc", "opened");
    await pass(600);
    expect(saver.status.state).toBe("stopped");
    expect(saver.status.error).toMatchObject({ reason: "conflict" });
    saver.mark("map", "opened");
    await pass(60_000);
    expect(await saver.flush()).toBe(false);
    expect(sends).toHaveLength(1);
    saver.resumeSaving();
    await pass(0);
    expect(sends[1]?.parts).toEqual(["doc", "map"]);
    expect(saver.status.state).toBe("saved");
  });

  it("ignores the changes the app makes itself while paused", async () => {
    const { saver, sends } = start();
    saver.pause();
    saver.mark("doc", "opened");
    await pass(5000);
    saver.resume();
    await pass(5000);
    expect(sends).toHaveLength(0);
  });

  it("holds what was waiting while paused, or drops it with the project it was of", async () => {
    const { saver, sends } = start();
    saver.mark("doc", "opened");
    saver.pause();
    await pass(5000);
    expect(sends).toHaveLength(0);
    saver.resume();
    await pass(0);
    expect(sends).toHaveLength(1);
    saver.mark("doc", "opened");
    saver.pause();
    saver.resume(true);
    await pass(5000);
    expect(sends).toHaveLength(1);
    expect(saver.status.state).toBe("saved");
  });

  it.each([new Error("offline"), new SaveStopped("conflict"), { retry: ["doc"] }])(
    "leaves the project before behind, however its last save ends: %s",
    async (end) => {
      const { saver, sends } = start((n) => (n === 1 ? end : undefined), 1000);
      saver.mark("doc", "opened");
      await pass(600);
      saver.pause();
      saver.resume(true);
      await pass(60_000);
      expect(sends).toHaveLength(1);
      expect(saver.status).toMatchObject({
        state: "saved",
        pending: [],
        error: null,
        retryAt: null,
      });
      saver.mark("map", "opened");
      await pass(2000);
      expect(sends.map((s) => s.parts)).toEqual([["doc"], ["map"]]);
    },
  );

  it("saves at once when asked, after the save in course", async () => {
    const { saver, sends } = start(undefined, 1000);
    saver.mark("map", "opened");
    await pass(500);
    saver.mark("doc", "typed");
    const done = saver.flush();
    await pass(2000);
    expect(await done).toBe(true);
    expect(sends.map((s) => [s.at, ...s.parts])).toEqual([
      [500, "map"],
      [1500, "doc"],
    ]);
    expect(await saver.flush()).toBe(true);
    expect(sends).toHaveLength(2);
  });

  it("says so when a flush did not save", async () => {
    const { saver } = start(() => new Error("offline"));
    saver.mark("doc", "typed");
    expect(await saver.flush()).toBe(false);
    expect(saver.status.pending).toEqual(["doc"]);
  });

  it("sends again what could not be saved yet, without counting a failure", async () => {
    const { saver, sends } = start((n) => (n === 1 ? { retry: ["map"] } : undefined));
    saver.mark("map", "opened");
    saver.mark("doc", "opened");
    await pass(500);
    expect(saver.status).toMatchObject({ state: "waiting", failures: 0, pending: ["map"] });
    await pass(5000);
    expect(sends[1]).toMatchObject({ at: 5500, parts: ["map"] });
  });

  it("does not wait for the save in course when the page is closing", async () => {
    const { saver, sends } = start(undefined, 1000);
    saver.mark("doc", "opened");
    await pass(500);
    saver.mark("map", "drawn");
    saver.leave();
    expect(sends[1]).toEqual({ at: 500, parts: ["map"], leaving: true });
    await pass(5000);
    expect(sends).toHaveLength(2);
    expect(saver.status.state).toBe("saved");
  });
});

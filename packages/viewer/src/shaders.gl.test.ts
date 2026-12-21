// Opt-in: compiles and runs the shaders in a real browser, headless, on its
// software GL (SwiftShader). Skipped unless GEOKIT_BROWSER names a Chromium
// based browser's executable (Chrome, Edge, Chromium):
//
//   $env:GEOKIT_BROWSER = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
//   pnpm --filter @geokit/viewer test -- shaders.gl
//
// It serves the playground with Vite, opens it with `?selftest` and reads back
// what the page wrote: that every program linked with no error logged, and
// that a sweep of picks found blocks and the mesh, fewer of them under a clip
// box. It asks the browser through its DevTools protocol, in real time, until
// the page says it is done: the browser's virtual time does not wait for a
// Worker, so a page that reads an Image in one would be written out unfinished.
// No new dependency: Vite is the playground's own; Node has WebSocket.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Evaluates `expression` in the page, through the DevTools WebSocket at `url`. */
async function evaluator(url: string) {
  const socket = new WebSocket(url);
  await new Promise((ok, fail) => {
    socket.addEventListener("open", ok, { once: true });
    socket.addEventListener("error", fail, { once: true });
  });
  let next = 1;
  const waiting = new Map<number, (v: unknown) => void>();
  socket.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as {
      id?: number;
      result?: { result?: { value?: unknown } };
    };
    if (m.id) waiting.get(m.id)?.(m.result?.result?.value);
  });
  return {
    evaluate: (expression: string) =>
      new Promise<unknown>((resolve) => {
        const id = next++;
        waiting.set(id, resolve);
        socket.send(
          JSON.stringify({
            id,
            method: "Runtime.evaluate",
            params: { expression, returnByValue: true },
          }),
        );
      }),
    close: () => socket.close(),
  };
}

const browser = process.env.GEOKIT_BROWSER;

interface Selftest {
  ok: boolean;
  failures: string[];
  errors: string[];
  programs: number;
  open: Record<string, number>;
  boxed: Record<string, number>;
  cutOut: Record<string, number>;
  resident: number;
  marked: number;
  cameras: number;
  glError: number;
}

describe.skipIf(!browser)("the shaders in a browser", () => {
  it("link, draw and pick", { timeout: 120_000 }, async () => {
    const { createServer } = await import("vite");
    const root = fileURLToPath(new URL("../playground", import.meta.url));
    const server = await createServer({
      root,
      logLevel: "error",
      server: { port: 0, strictPort: false },
    });
    await server.listen();
    const address = server.httpServer?.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const profile = mkdtempSync(join(tmpdir(), "geokit-browser-"));
    const child = spawn(
      browser as string,
      [
        "--headless=new",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--ignore-gpu-blocklist",
        `--user-data-dir=${profile}`,
        "--window-size=1000,700",
        "--remote-debugging-port=0",
        "--no-first-run",
        `http://localhost:${port}/?selftest`,
      ],
      { stdio: "ignore" },
    );
    const exited = new Promise((r) => child.once("exit", r));
    let page: Awaited<ReturnType<typeof evaluator>> | null = null;
    try {
      const deadline = Date.now() + 100_000;
      // the browser writes the port it chose into its profile
      const portFile = join(profile, "DevToolsActivePort");
      while (!existsSync(portFile) || readFileSync(portFile, "utf8").trim() === "") {
        if (Date.now() > deadline) throw new Error("the browser opened no DevTools port");
        await sleep(200);
      }
      const devtools = readFileSync(portFile, "utf8").split("\n")[0];
      let target: { url: string; webSocketDebuggerUrl: string } | undefined;
      while (!target) {
        if (Date.now() > deadline) throw new Error("the browser opened no page");
        const list = (await (await fetch(`http://127.0.0.1:${devtools}/json/list`)).json()) as {
          type: string;
          url: string;
          webSocketDebuggerUrl: string;
        }[];
        target = list.find((t) => t.type === "page" && t.url.includes("selftest"));
        if (!target) await sleep(200);
      }
      page = await evaluator(target.webSocketDebuggerUrl);
      let text = "";
      while (!text && Date.now() < deadline) {
        await sleep(500);
        text = String(
          (await page.evaluate(
            'document.body.dataset.done === "1" ? document.getElementById("result").textContent : ""',
          )) ?? "",
        );
      }
      expect(text, "the page wrote no result").toBeTruthy();
      const r = JSON.parse(text) as Selftest;
      expect(r.errors).toEqual([]);
      expect(r.failures).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.glError).toBe(0);
      expect(r.programs).toBeGreaterThan(5);
      expect(r.open.element ?? 0).toBeGreaterThan(0);
      expect(r.open.mesh ?? 0).toBeGreaterThan(0);
      // a clip box takes some of the blocks away, and cutting it out takes more
      expect(r.cutOut.element ?? 0).toBeLessThan(r.open.element ?? 0);
      expect(r.cutOut.mesh ?? 0).toBe(0);
      // the lasso marked points, and the second look drew with no error
      expect(r.marked).toBeGreaterThan(0);
      expect(r.cameras).toBeGreaterThan(0);
    } finally {
      page?.close();
      child.kill();
      await exited;
      await server.close();
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
});

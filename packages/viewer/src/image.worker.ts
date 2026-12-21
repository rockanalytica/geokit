// `readImage` run in a Worker, for `readImageInWorker`: the app starts it
// with `startImageWorker()`. The decoded pixels go back transferred, not copied.

import { type ImageWorkerReply, type ReadImageOptions, readImage } from "./image";
import { Problem } from "./problem";

interface Request {
  id: number;
  bytes: ArrayBuffer;
  options: ReadImageOptions;
}

const scope = globalThis as unknown as {
  addEventListener(type: "message", f: (e: MessageEvent<Request>) => void): void;
  postMessage(message: ImageWorkerReply, transfer?: Transferable[]): void;
};

scope.addEventListener("message", async (e) => {
  const { id, bytes, options } = e.data;
  try {
    const read = await readImage(bytes, options);
    scope.postMessage({ id, ok: true, read }, [read.image.rgba.buffer as ArrayBuffer]);
  } catch (err) {
    const p =
      err instanceof Problem
        ? err
        : new Problem("image.unreadable", `the image cannot be read: ${String(err)}`, {
            reason: String(err),
          });
    const params: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(p.params)) params[k] = v instanceof Error ? v.message : v;
    scope.postMessage({ id, ok: false, code: p.code, english: p.message, params });
  }
});

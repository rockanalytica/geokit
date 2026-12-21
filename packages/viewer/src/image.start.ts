// Starting the Image Worker. Kept out of `image.ts`, which the worker itself
// imports, so the worker's own bundle never names the worker.

/**
 * A Worker running `image.worker.ts`, for `readImageInWorker`. The worker's
 * address is worked out from this file, which bundlers (Vite, webpack) see
 * and bundle the worker for; an app terminates the worker when it is done
 * with it. Vite: if it pre-bundles `@geokit/viewer`, list the package in
 * `optimizeDeps.exclude` so the worker is found.
 */
export function startImageWorker(): Worker {
  return new Worker(new URL("./image.worker.ts", import.meta.url), { type: "module" });
}

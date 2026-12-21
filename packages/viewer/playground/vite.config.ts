import { defineConfig } from "vite";

// The Image Worker imports geotiff, which scanning the page alone does not
// find: without this, the first load optimizes it late and reloads the page,
// which the headless self-test (shaders.gl.test.ts) reads as no result.
export default defineConfig({ optimizeDeps: { include: ["geotiff"] } });

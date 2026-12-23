// The framing and the pixels, without a GPU; that it draws, and in the screen's
// colours, is checked in a browser (shaders.gl.test.ts).

import { Color, OrthographicCamera, Scene, type WebGLRenderTarget } from "three";
import { describe, expect, it } from "vitest";
import type { HostRenderer } from "./host";
import { Problem } from "./problem";
import { drawnFrame, fitted, type ThumbnailOptions, thumbnail, upright } from "./thumbnail";

describe("fitted", () => {
  it("widens to the picture's shape about the same middle", () => {
    expect(fitted([0, 10, 0, 10], 200, 100, 0)).toEqual([-5, 15, 0, 10]);
    expect(fitted([0, 40, 0, 10], 200, 100, 0)).toEqual([0, 40, -5, 15]);
  });
  it("leaves the margin on the side that fills it", () => {
    expect(fitted([0, 8, 0, 8], 100, 100, 0.1)).toEqual([-1, 9, -1, 9]);
  });
});

describe("drawnFrame", () => {
  it("is what was drawn, to the pixel, and nothing for nothing", () => {
    const px = new Uint8Array(4 * 4 * 4);
    expect(drawnFrame(px, 4, 4, [0, 4, 0, 4])).toBeNull();
    px[(1 * 4 + 2) * 4 + 3] = 9; // the second row from the bottom, third across
    expect(drawnFrame(px, 4, 4, [0, 8, 0, 4])).toEqual([4, 6, 1, 2]);
  });
});

describe("upright", () => {
  it("turns the rows over, and gives a half-covered pixel its colour back", () => {
    const px = Uint8Array.of(100, 50, 0, 128, /* top row */ 10, 20, 30, 255);
    expect([...upright(px, 1, 2)]).toEqual([10, 20, 30, 255, 199, 100, 0, 128]);
  });
});

/** Draws a World square of side 2 about (dx, 0) seen from above, by the camera it is given. */
function fake(dx: number, fail = false) {
  const state = { target: null as WebGLRenderTarget | null, colour: 0x123456, alpha: 1 };
  let camera = new OrthographicCamera();
  const frames: number[][] = [];
  const r: HostRenderer = {
    clippingPlanes: [],
    localClippingEnabled: false,
    getSize: (t) => t.set(1, 1),
    getRenderTarget: () => state.target,
    setRenderTarget: (t) => {
      state.target = t;
    },
    render: (_s, c) => {
      if (fail) throw new Error("lost");
      camera = c as OrthographicCamera;
      frames.push([camera.left, camera.right, camera.bottom, camera.top]);
    },
    getClearColor: (t) => t.setHex(state.colour),
    getClearAlpha: () => state.alpha,
    setClearColor: (c, a) => {
      state.colour = c.getHex();
      state.alpha = a ?? 1;
    },
    readRenderTargetPixels: (_t, _x, _y, w, h, b) => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const at = camera.left + ((x + 0.5) / w) * (camera.right - camera.left);
          const up = camera.bottom + ((y + 0.5) / h) * (camera.top - camera.bottom);
          b[(y * w + x) * 4 + 3] = Math.abs(at - dx) < 1 && Math.abs(up) < 1 ? 255 : 0;
        }
    },
  };
  return { r, state, frames };
}
const options: ThumbnailOptions = {
  width: 100,
  height: 50,
  direction: [0, 0, -1],
  bounds: { min: [-15, -15, 0], max: [15, 15, 10] },
  margin: 0,
};

describe("thumbnail", () => {
  it("closes in on what is drawn, however loose the bounds", () => {
    const { r, frames } = fake(8);
    const t = thumbnail(r, new Scene(), [0, 0, 0], options);
    expect(t?.rgba).toHaveLength(100 * 50 * 4);
    const [l, right, b, top] = frames.at(-1) as [number, number, number, number];
    expect((l + right) / 2).toBeCloseTo(8, 1);
    // twice as wide as the square, being twice as wide as high
    expect(right - l).toBeCloseTo(4, 0);
    expect(top - b).toBeCloseTo(2, 0);
  });

  it("is null when nothing shows", () => {
    expect(thumbnail(fake(9999).r, new Scene(), [0, 0, 0], options)).toBeNull();
  });

  it.each([false, true])("leaves the renderer and the scene as they were (failing: %s)", (fail) => {
    const { r, state } = fake(0, fail);
    const scene = new Scene();
    const background = new Color(0xffffff);
    scene.background = background;
    const run = () => thumbnail(r, scene, [0, 0, 0], options);
    if (fail) expect(run).toThrow("lost");
    else run();
    expect(state).toEqual({ target: null, colour: 0x123456, alpha: 1 });
    expect(scene.background).toBe(background);
  });

  it("refuses a size or a view it cannot draw", () => {
    const bad = (o: Partial<ThumbnailOptions>) => () =>
      thumbnail(fake(0).r, new Scene(), [0, 0, 0], { ...options, ...o });
    expect(bad({ width: 0 })).toThrow(Problem);
    expect(bad({ height: 1.5 })).toThrow(Problem);
    expect(bad({ direction: [0, 0, 0] })).toThrow(Problem);
    expect(bad({ margin: 0.5 })).toThrow(Problem);
  });
});

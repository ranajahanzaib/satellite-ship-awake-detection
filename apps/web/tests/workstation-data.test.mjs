import test from "node:test";
import assert from "node:assert/strict";
import {
  parseLayerBundle,
  difference,
  tileWindows,
  viewToImage,
  panCenter,
} from "../src/app/workstation-data.ts";
import {
  colorize,
  defaultDisplay,
  percentile,
  rangeOf,
  sampleRange,
} from "../src/app/workstation-raster.ts";

test("validates layer bundles and preserves missing values in differences", () => {
  const truth = { width: 4, height: 1, values: [0, 1, 1, null] };
  const prediction = { width: 4, height: 1, values: [1, 0, 1, 0] };
  const scenes = parseLayerBundle({
    scenes: [
      {
        scene: "a.tif",
        layers: { truth: { grid: truth }, prediction: { grid: prediction } },
      },
    ],
  });
  assert.equal(scenes[0].scene, "a.tif");
  assert.deepEqual(difference(truth, prediction).values, [1, -1, 0, null]);
  assert.throws(() =>
    parseLayerBundle({ scenes: [{ scene: "../a.tif", layers: {} }] }),
  );
  assert.throws(() =>
    parseLayerBundle({
      scenes: [
        {
          scene: "a.tif",
          layers: {
            probability: { grid: { width: 1, height: 1, values: [2] } },
          },
        },
      ],
    }),
  );
  assert.throws(() =>
    parseLayerBundle({
      scenes: [
        {
          scene: "a.tif",
          layers: {
            ships: { features: [{ kind: "line", points: [{ x: 1, y: 2 }] }] },
          },
        },
      ],
    }),
  );
});

test("rotated inspection and panning use the same coordinate frame", () => {
  const center = { x: 500, y: 400 };
  assert.deepEqual(
    viewToImage({ x: 100, y: 50 }, center, 2, 0, 200, 100),
    center,
  );
  const shifted = panCenter({ x: 20, y: 0 }, center, 2, 90);
  assert.ok(Math.abs(shifted.x - 500) < 1e-9);
  assert.ok(Math.abs(shifted.y - 410) < 1e-9);
  const tiles = tileWindows(center, 0.5, 0, 300, 200, 1000, 800);
  assert.ok(tiles.length > 0);
  for (const tile of tiles) {
    assert.equal(tile.x % 512, 0);
    assert.equal(tile.y % 512, 0);
    assert.ok(tile.width > 0 && tile.height > 0);
  }
});

test("display transformations preserve missing pixels and sample ranges", async () => {
  const values = Float32Array.of(0, 0.5, 1, NaN);
  assert.deepEqual(rangeOf(values), [0, 0.5, 1]);
  assert.equal(percentile([0, 10], 0.5), 5);
  const rgba = colorize(values, 0, 1, defaultDisplay, [255, 255, 255], true);
  assert.equal(rgba[3], 255);
  assert.equal(rgba[11], 255);
  assert.equal(rgba[15], 0);
  const source = {
    width: 1000,
    height: 1000,
    read: async () => Float32Array.of(1, 2, NaN),
  };
  const sampled = await sampleRange(source, 0);
  assert.equal(sampled.length, 32);
});

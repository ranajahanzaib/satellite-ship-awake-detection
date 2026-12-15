import test from "node:test";
import assert from "node:assert/strict";
import {
  parseSamples,
  geometry,
  bearing,
  profile,
} from "../src/app/wake-lab-geometry.ts";

const input = {
  id: "sample",
  scene: "chips/scene.tif",
  boundary: [
    [1, 2],
    [9, 2],
    [9, 4],
    [1, 4],
  ],
};
const sample = () => parseSamples({ samples: [input] })[0];

test("validates local paths, polygons and probability grids", () => {
  assert.equal(sample().boundary.length, 4);
  assert.throws(() =>
    parseSamples({ samples: [{ ...input, scene: "../scene.tif" }] }),
  );
  assert.throws(() =>
    parseSamples({
      samples: [
        {
          ...input,
          boundary: [
            [0, 0],
            [2, 2],
            [0, 2],
            [2, 0],
          ],
        },
      ],
    }),
  );
  assert.throws(() =>
    parseSamples({
      samples: [
        { ...input, probability: { width: 1, height: 1, values: [1.1] } },
      ],
    }),
  );
  assert.throws(() =>
    parseSamples({ samples: [{ ...input, affine: [1, 0, 0, 0, 1, 0] }] }),
  );
  assert.equal(
    parseSamples({
      samples: [{ ...input, boundary: [...input.boundary, input.boundary[0]] }],
    })[0].boundary.length,
    4,
  );
});

test("derives axial geometry and geographic bearings without direction", () => {
  const shape = geometry(sample().boundary);
  assert.equal(shape.rectangle.length, 4);
  assert.ok(Math.abs(shape.axes[0].angle) < 1e-8);
  assert.equal(bearing(0, [1, 0, 0, 0, -1, 0]), 90);
  assert.equal(bearing(90, [1, 0, 0, 0, -1, 0]), 0);
  const square = geometry([
    { x: 0, y: 0 },
    { x: 4, y: 0 },
    { x: 4, y: 4 },
    { x: 0, y: 4 },
  ]);
  assert.equal(square.axes.length, 0);
});

test("transects preserve missing data and distinguish unavailable probability", () => {
  const s = sample();
  const raster = {
    width: 2,
    height: 1,
    cols: 2,
    rows: 1,
    values: Float64Array.of(7, NaN),
  };
  const result = profile({ x: 0, y: 0 }, { x: 1.5, y: 0 }, raster, s, 4);
  assert.equal(result[0].intensity, 7);
  assert.equal(result[0].probability, null);
  assert.equal(result.at(-1).missing, true);
  assert.equal(result.at(-1).mask, null);
  const masked = profile(
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    raster,
    { ...s, nodata: { width: 1, height: 1, values: [1] } },
    2,
  );
  assert.ok(masked.every((p) => p.missing));
});

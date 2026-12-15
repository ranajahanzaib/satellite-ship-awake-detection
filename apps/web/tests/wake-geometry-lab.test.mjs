import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
});
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "HTMLCanvasElement",
  "SVGElement",
  "Event",
  "MouseEvent",
  "File",
]) {
  globalThis[key] = dom.window[key];
}
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
dom.window.PointerEvent = dom.window.MouseEvent;
globalThis.PointerEvent = dom.window.MouseEvent;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob() });
globalThis.createImageBitmap = async () => ({
  width: 100,
  height: 60,
  close() {},
});
globalThis.ImageData = class {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height });
  }
};
dom.window.HTMLCanvasElement.prototype.getContext = () => ({
  drawImage() {},
  getImageData() {
    const data = new Uint8ClampedArray(100 * 60 * 4).fill(128);
    return { data };
  },
  putImageData() {},
});

const React = await import("react");
const { render, fireEvent, waitFor, cleanup } =
  await import("@testing-library/react");
const labModule = await import("../src/app/wake-geometry-lab.tsx");
const Lab =
  typeof labModule.default === "function"
    ? labModule.default
    : labModule.default.default;

test("loads local annotations and updates the image, polar plot and transect", async () => {
  const view = render(React.createElement(Lab));
  assert.ok(view.getByText("Idealized Kelvin wake"));
  const sample = {
    id: "first",
    scene: "scene.png",
    boundary: [
      [10, 20],
      [90, 20],
      [90, 35],
      [10, 35],
    ],
    coordinateFrame: "east-north-meters",
    affine: [1, 0, 0, 0, -1, 0],
    probability: { width: 1, height: 1, values: [0.8] },
  };
  const file = {
    size: 100,
    text: async () =>
      JSON.stringify({ samples: [sample, { ...sample, id: "second" }] }),
  };
  fireEvent.change(view.getByLabelText("Load annotation JSON"), {
    target: { files: [file] },
  });
  await waitFor(() => assert.ok(view.getByText("Axial polar diagram")));
  assert.ok(view.getByText("Transect profile"));
  const frame = view.getByLabelText("Orientation frame");
  fireEvent.change(frame, { target: { value: "geo" } });
  assert.ok(view.getByText(/Bearing clockwise from north/));
  const toggles = view.getAllByRole("button", { name: /Principal axis/ });
  fireEvent.click(toggles[0]);
  assert.equal(toggles[0].getAttribute("aria-pressed"), "false");
  const image = view.getByRole("img", { name: /Annotated scene/ });
  image.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 100,
    height: 60,
  });
  fireEvent.pointerDown(image, { clientX: 12, clientY: 22 });
  fireEvent.pointerDown(image, { clientX: 85, clientY: 30 });
  const start = view.getByRole("group", { name: "Start" });
  assert.equal(start.querySelector("input").value, "12");
  fireEvent.change(start.querySelector("input"), { target: { value: "25" } });
  assert.equal(start.querySelector("input").value, "25");
  fireEvent.change(view.getByLabelText("Sample"), { target: { value: "1" } });
  await waitFor(() => assert.ok(view.getByText("Axial polar diagram")));
  cleanup();
});

test("reports invalid bundles without displaying measurements", async () => {
  const view = render(React.createElement(Lab));
  fireEvent.change(view.getByLabelText("Load annotation JSON"), {
    target: { files: [{ size: 10, text: async () => "{bad" }] },
  });
  await waitFor(() => assert.ok(view.getByRole("alert")));
  assert.equal(view.queryByText("Axial polar diagram"), null);
  cleanup();
});

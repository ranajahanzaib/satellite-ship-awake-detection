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
  "Event",
  "MouseEvent",
  "File",
])
  globalThis[key] = dom.window[key];
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
dom.window.PointerEvent = dom.window.MouseEvent;
globalThis.PointerEvent = dom.window.MouseEvent;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
globalThis.cancelAnimationFrame = clearTimeout;
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
  }
  observe() {
    this.callback([{ contentRect: { width: 800, height: 400 } }]);
  }
  disconnect() {}
};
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
dom.window.HTMLElement.prototype.setPointerCapture = () => {};
dom.window.HTMLCanvasElement.prototype.getContext = function () {
  const { width, height } = this;
  const noop = () => {};
  return {
    setTransform: noop,
    fillRect: noop,
    drawImage: noop,
    putImageData: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    rect: noop,
    clip: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    arc: noop,
    fill: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    stroke: noop,
    fillText: noop,
    getImageData() {
      return { data: new Uint8ClampedArray(width * height * 4).fill(128) };
    },
  };
};

const React = await import("react");
const { render, fireEvent, waitFor, cleanup } =
  await import("@testing-library/react");
const mod = await import("../src/app/sar-workstation.tsx");
const Workstation =
  typeof mod.default === "function" ? mod.default : mod.default.default;

test("loads layers and exposes comparison, display and keyboard controls", async () => {
  function Host() {
    const [scene, setScene] = React.useState("scene.png");
    const [zoom, setZoom] = React.useState(100);
    const [pan, setPan] = React.useState({ x: 0, y: 0 });
    const [layers, setLayers] = React.useState({
      wakes: true,
      hulls: true,
      references: false,
    });
    return React.createElement(Workstation, {
      scenes: [{ path: "scene.png" }],
      scene,
      setScene,
      zoom,
      setZoom,
      pan,
      setPan,
      layers,
      setLayers,
    });
  }
  const view = render(React.createElement(Host));
  await waitFor(() => assert.ok(view.getByText("100 × 60 px")));
  const bundle = {
    scenes: [
      {
        scene: "scene.png",
        layers: {
          truth: { grid: { width: 2, height: 1, values: [1, 0] } },
          prediction: { grid: { width: 2, height: 1, values: [0, 1] } },
          wakes: {
            features: [
              {
                kind: "polygon",
                points: [
                  { x: 1, y: 1 },
                  { x: 5, y: 1 },
                  { x: 3, y: 4 },
                ],
              },
            ],
          },
        },
      },
    ],
  };
  fireEvent.change(view.getByLabelText("Load layer bundle"), {
    target: {
      files: [{ size: 100, text: async () => JSON.stringify(bundle) }],
    },
  });
  await waitFor(() =>
    assert.equal(view.getByLabelText("Ground-truth mask").disabled, false),
  );
  fireEvent.change(view.getByLabelText("Mode"), {
    target: { value: "difference" },
  });
  assert.ok(view.getByText(/False positives use the error color/));
  fireEvent.change(view.getByLabelText("Mode"), {
    target: { value: "divider" },
  });
  const stage = view.getByLabelText(/Raster viewer/);
  stage.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 800,
    height: 400,
  });
  fireEvent.pointerDown(stage, { pointerId: 1, clientX: 400, clientY: 100 });
  fireEvent.pointerMove(stage, { pointerId: 1, clientX: 600, clientY: 100 });
  fireEvent.pointerUp(stage, { pointerId: 1, clientX: 600, clientY: 100 });
  assert.equal(view.getByLabelText("Divider position").value, "75");
  fireEvent.keyDown(stage, { key: "1" });
  assert.ok(view.getByRole("button", { name: "1:1" }));
  fireEvent.keyDown(stage, { key: "0" });
  fireEvent.change(view.getByLabelText(/Brightness/), {
    target: { value: "25" },
  });
  assert.equal(view.getByLabelText("Contrast-enhanced SAR").checked, true);
  cleanup();
});

test("rejects malformed layer bundles", async () => {
  const view = render(
    React.createElement(Workstation, {
      scenes: [],
      scene: "",
      setScene() {},
      zoom: 100,
      setZoom() {},
      pan: { x: 0, y: 0 },
      setPan() {},
      layers: { wakes: true, hulls: true, references: false },
      setLayers() {},
    }),
  );
  fireEvent.change(view.getByLabelText("Load layer bundle"), {
    target: { files: [{ size: 10, text: async () => "{bad" }] },
  });
  await waitFor(() => assert.ok(view.getByRole("alert")));
  cleanup();
});

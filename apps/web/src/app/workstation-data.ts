import type { Grid, Point } from "./wake-lab-geometry";

export const layerNames = {
  original: "Original SAR",
  enhanced: "Contrast-enhanced SAR",
  truth: "Ground-truth mask",
  prediction: "Predicted mask",
  ships: "Ship annotations",
  wakes: "Wake polygons",
  geometry: "Geometry overlays",
  probability: "Prediction probability",
  error: "Error overlay",
  nodata: "NoData areas",
} as const;
export type LayerId = keyof typeof layerNames;
export type OverlayId = Exclude<LayerId, "original" | "enhanced" | "error">;
export type Feature = { kind: "polygon" | "line" | "point"; points: Point[] };
export type LayerData = { grid?: Grid; features?: Feature[] };
export type SceneLayers = {
  scene: string;
  layers: Partial<Record<OverlayId, LayerData>>;
  metadata: Record<string, string>;
};
export type LayerStyle = { visible: boolean; opacity: number; color: string };
export type Styles = Record<LayerId, LayerStyle>;
export const layerIds = Object.keys(layerNames) as LayerId[];
export const defaultStyles: Styles = {
  original: { visible: true, opacity: 1, color: "#ffffff" },
  enhanced: { visible: false, opacity: 1, color: "#ffffff" },
  truth: { visible: false, opacity: 0.55, color: "#38e3b2" },
  prediction: { visible: true, opacity: 0.55, color: "#b69aff" },
  ships: { visible: true, opacity: 1, color: "#ffc46b" },
  wakes: { visible: true, opacity: 0.8, color: "#38d9f5" },
  geometry: { visible: true, opacity: 1, color: "#ff717d" },
  probability: { visible: false, opacity: 0.65, color: "#ffb45c" },
  error: { visible: false, opacity: 0.7, color: "#ff717d" },
  nodata: { visible: true, opacity: 0.7, color: "#647984" },
};
const overlayIds = layerIds.filter(
  (id): id is OverlayId =>
    id !== "original" && id !== "enhanced" && id !== "error",
);
const finite = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n);
export function parseLayerBundle(value: unknown): SceneLayers[] {
  if (
    !value ||
    typeof value !== "object" ||
    !Array.isArray((value as { scenes?: unknown }).scenes)
  )
    throw new Error("Expected a scenes array.");
  const scenes = (value as { scenes: unknown[] }).scenes;
  if (!scenes.length || scenes.length > 100)
    throw new Error("Provide 1–100 scenes.");
  const seen = new Set<string>();
  return scenes.map((entry) => {
    if (!entry || typeof entry !== "object")
      throw new Error("Invalid scene entry.");
    const s = entry as Record<string, unknown>;
    if (
      typeof s.scene !== "string" ||
      !s.scene ||
      s.scene.length > 1024 ||
      seen.has(s.scene) ||
      s.scene
        .split("/")
        .some((p) => !p || p === "." || p === ".." || p.includes("\\")) ||
      !/\.(png|jpe?g|webp|tiff?)$/i.test(s.scene)
    )
      throw new Error("Scene paths must be unique relative image paths.");
    seen.add(s.scene);
    if (!s.layers || typeof s.layers !== "object")
      throw new Error("Each scene requires layers.");
    const input = s.layers as Record<string, unknown>;
    const layers: SceneLayers["layers"] = {};
    for (const id of overlayIds) {
      const raw = input[id];
      if (raw === undefined) continue;
      if (!raw || typeof raw !== "object")
        throw new Error(`Invalid ${id} layer.`);
      const data = raw as { grid?: Grid; features?: Feature[] };
      const layer: LayerData = {};
      if (data.grid !== undefined) {
        const g = data.grid;
        if (
          !g ||
          !Number.isSafeInteger(g.width) ||
          !Number.isSafeInteger(g.height) ||
          g.width < 1 ||
          g.height < 1 ||
          g.width * g.height > 4_000_000 ||
          !Array.isArray(g.values) ||
          g.values.length !== g.width * g.height ||
          !g.values.every(
            (v) =>
              v === null ||
              (finite(v) && (id !== "probability" || (v >= 0 && v <= 1))),
          )
        )
          throw new Error(`Invalid ${id} grid.`);
        layer.grid = g;
      }
      if (data.features !== undefined) {
        if (!Array.isArray(data.features) || data.features.length > 10000)
          throw new Error(`Invalid ${id} features.`);
        layer.features = data.features.map((f) => {
          if (
            !f ||
            !["polygon", "line", "point"].includes(f.kind) ||
            !Array.isArray(f.points) ||
            f.points.length > 4096 ||
            f.points.length <
              (f.kind === "polygon" ? 3 : f.kind === "line" ? 2 : 1) ||
            !f.points.every(
              (p) =>
                p &&
                finite(p.x) &&
                finite(p.y) &&
                Math.abs(p.x) <= 1e7 &&
                Math.abs(p.y) <= 1e7,
            )
          )
            throw new Error(`Invalid ${id} feature.`);
          return f;
        });
      }
      if (!layer.grid && !layer.features?.length)
        throw new Error(`${id} requires a grid or features.`);
      layers[id] = layer;
    }
    const metadata: Record<string, string> = {};
    if (s.metadata && typeof s.metadata === "object")
      for (const [key, val] of Object.entries(s.metadata).slice(0, 30)) {
        if (typeof val === "string" || finite(val))
          metadata[key.slice(0, 80)] = String(val).slice(0, 300);
      }
    return { scene: s.scene, layers, metadata };
  });
}

export function gridValue(
  grid: Grid,
  x: number,
  y: number,
  width: number,
  height: number,
): number | null {
  const col = Math.floor((x / width) * grid.width),
    row = Math.floor((y / height) * grid.height);
  return col < 0 || row < 0 || col >= grid.width || row >= grid.height
    ? null
    : grid.values[row * grid.width + col];
}
export function difference(truth: Grid, prediction: Grid): Grid {
  const width = Math.max(truth.width, prediction.width),
    height = Math.max(truth.height, prediction.height);
  if (width * height > 4_000_000)
    throw new Error("Difference grid exceeds the supported size.");
  const values: (number | null)[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const a = gridValue(truth, x + 0.5, y + 0.5, width, height),
        b = gridValue(prediction, x + 0.5, y + 0.5, width, height);
      values.push(
        a === null || b === null ? null : Number(b !== 0) - Number(a !== 0),
      );
    }
  return { width, height, values };
}
export function hexColor(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}
export function viewToImage(
  p: Point,
  center: Point,
  scale: number,
  rotation: number,
  width: number,
  height: number,
): Point {
  const r = (-rotation * Math.PI) / 180,
    x = (p.x - width / 2) / scale,
    y = (p.y - height / 2) / scale;
  return {
    x: center.x + x * Math.cos(r) - y * Math.sin(r),
    y: center.y + x * Math.sin(r) + y * Math.cos(r),
  };
}
export function panCenter(
  delta: Point,
  center: Point,
  scale: number,
  rotation: number,
): Point {
  const r = (-rotation * Math.PI) / 180;
  return {
    x: center.x - (delta.x * Math.cos(r) - delta.y * Math.sin(r)) / scale,
    y: center.y - (delta.x * Math.sin(r) + delta.y * Math.cos(r)) / scale,
  };
}
export function tileWindows(
  center: Point,
  scale: number,
  rotation: number,
  width: number,
  height: number,
  imageWidth: number,
  imageHeight: number,
) {
  const corners = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: 0, y: height },
    { x: width, y: height },
  ].map((p) => viewToImage(p, center, scale, rotation, width, height));
  const step = Math.max(1, 2 ** Math.floor(Math.log2(1 / scale)));
  const size = 256 * step;
  const x0 = Math.max(
    0,
    Math.floor(Math.min(...corners.map((p) => p.x)) / size) * size,
  );
  const y0 = Math.max(
    0,
    Math.floor(Math.min(...corners.map((p) => p.y)) / size) * size,
  );
  const x1 = Math.min(imageWidth, Math.max(...corners.map((p) => p.x)));
  const y1 = Math.min(imageHeight, Math.max(...corners.map((p) => p.y)));
  const tiles: {
    x: number;
    y: number;
    width: number;
    height: number;
    cols: number;
    rows: number;
  }[] = [];
  for (let y = y0; y < y1; y += size)
    for (let x = x0; x < x1; x += size) {
      const w = Math.min(size, imageWidth - x),
        h = Math.min(size, imageHeight - y);
      tiles.push({
        x,
        y,
        width: w,
        height: h,
        cols: Math.ceil(w / step),
        rows: Math.ceil(h / step),
      });
    }
  return tiles;
}
export type TileWindow = ReturnType<typeof tileWindows>[number];

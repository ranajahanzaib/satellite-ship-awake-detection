import type { TileWindow } from "./workstation-data";

export type RasterSource = {
  width: number;
  height: number;
  bands: number;
  crs: string;
  spacing: string;
  read: (window: TileWindow, band: number) => Promise<Float32Array>;
  close: () => void;
};

export async function openRaster(
  scene: string,
  signal: AbortSignal,
): Promise<RasterSource> {
  const url =
    "/api/scenes/file/" + scene.split("/").map(encodeURIComponent).join("/");
  if (/\.tiff?$/i.test(scene)) {
    const { fromUrl } = await import("geotiff");
    const file = await fromUrl(url, {}, signal);
    const image = await file.getImage();
    const width = image.getWidth(),
      height = image.getHeight(),
      noData = image.getGDALNoData();
    const overviews: (typeof image)[] = [image];
    try {
      const count = await file.getImageCount();
      for (let i = 1; i < count; i++) {
        const candidate = await file.getImage(i);
        const directory = candidate.getFileDirectory();
        const reduced =
          (Number(directory.getValue("NewSubfileType") ?? 0) & 1) !== 0 ||
          directory.getValue("SubfileType") === 2;
        if (
          reduced &&
          candidate.getWidth() < width &&
          candidate.getHeight() < height &&
          candidate.getSamplesPerPixel() >= image.getSamplesPerPixel()
        )
          overviews.push(candidate);
      }
      overviews.sort(
        (a, b) => b.getWidth() * b.getHeight() - a.getWidth() * a.getHeight(),
      );
    } catch {
      /* The base image remains available when overviews cannot be read. */
    }
    const keys = image.getGeoKeys();
    const epsg = keys?.ProjectedCSTypeGeoKey ?? keys?.GeographicTypeGeoKey;
    let resolution: number[] = [];
    try {
      resolution = image.getResolution();
    } catch {
      /* Unreferenced TIFFs still support pixel inspection. */
    }
    return {
      width,
      height,
      bands: image.getSamplesPerPixel(),
      crs: epsg ? `EPSG:${epsg}` : "Unavailable",
      spacing:
        resolution?.length >= 2
          ? `${Math.abs(resolution[0]).toPrecision(4)} × ${Math.abs(resolution[1]).toPrecision(4)} map units/px`
          : "Unavailable",
      async read(tile, band) {
        const desired = Math.min(
          tile.width / tile.cols,
          tile.height / tile.rows,
        );
        let selected = image;
        for (const candidate of overviews) {
          if (
            width / candidate.getWidth() <= desired * 1.01 &&
            height / candidate.getHeight() <= desired * 1.01
          )
            selected = candidate;
        }
        const sx = width / selected.getWidth(),
          sy = height / selected.getHeight();
        const window: [number, number, number, number] = [
          Math.floor(tile.x / sx),
          Math.floor(tile.y / sy),
          Math.min(selected.getWidth(), Math.ceil((tile.x + tile.width) / sx)),
          Math.min(
            selected.getHeight(),
            Math.ceil((tile.y + tile.height) / sy),
          ),
        ];
        const data = await selected.readRasters({
          window,
          width: tile.cols,
          height: tile.rows,
          samples: [band],
          signal,
        });
        const values = (
          Array.isArray(data) ? data[0] : data
        ) as ArrayLike<number>;
        return Float32Array.from(values, (v) =>
          !Number.isFinite(v) || v === noData ? NaN : v,
        );
      },
      close() {
        void file.close();
      },
    };
  }
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Scene could not be opened.");
  const bitmap = await createImageBitmap(await response.blob());
  return {
    width: bitmap.width,
    height: bitmap.height,
    bands: 3,
    crs: "Unavailable",
    spacing: "Unavailable",
    async read(tile, band) {
      const canvas = document.createElement("canvas");
      canvas.width = tile.cols;
      canvas.height = tile.rows;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Canvas is unavailable.");
      ctx.drawImage(
        bitmap,
        tile.x,
        tile.y,
        tile.width,
        tile.height,
        0,
        0,
        tile.cols,
        tile.rows,
      );
      const rgba = ctx.getImageData(0, 0, tile.cols, tile.rows).data;
      const values = new Float32Array(tile.cols * tile.rows);
      for (let i = 0; i < values.length; i++)
        values[i] = rgba[i * 4 + 3] ? rgba[i * 4 + band] : NaN;
      return values;
    },
    close() {
      bitmap.close();
    },
  };
}

export function rangeOf(values: Float32Array): number[] {
  return Array.from(values)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
}
export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const at = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * p));
  const lo = Math.floor(at),
    fraction = at - lo;
  return (
    sorted[lo] * (1 - fraction) +
    sorted[Math.min(lo + 1, sorted.length - 1)] * fraction
  );
}

export type Display = {
  brightness: number;
  contrast: number;
  gamma: number;
  low: number;
  high: number;
  mapping: "gray" | "heat" | "viridis";
  band: number;
};
export const defaultDisplay: Display = {
  brightness: 0,
  contrast: 1,
  gamma: 1,
  low: 2,
  high: 98,
  mapping: "gray",
  band: 0,
};
export function colorize(
  values: Float32Array,
  low: number,
  high: number,
  display: Display,
  tint: [number, number, number],
  enhanced: boolean,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(values.length * 4);
  const ramp: [number, number, number][] =
    display.mapping === "heat"
      ? [
          [15, 9, 45],
          [163, 39, 70],
          [250, 128, 30],
          [255, 245, 160],
        ]
      : [
          [68, 1, 84],
          [59, 82, 139],
          [33, 145, 140],
          [94, 201, 98],
          [253, 231, 37],
        ];
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) continue;
    let v = Math.max(0, Math.min(1, (values[i] - low) / (high - low || 1)));
    if (enhanced)
      v = Math.pow(
        Math.max(
          0,
          Math.min(1, (v - 0.5) * display.contrast + 0.5 + display.brightness),
        ),
        1 / display.gamma,
      );
    const mapping = enhanced ? display.mapping : "gray";
    if (mapping === "gray") {
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = (255 * v * tint[c]) / 255;
    } else {
      const pos = v * (ramp.length - 1),
        index = Math.min(ramp.length - 2, Math.floor(pos)),
        f = pos - index;
      for (let c = 0; c < 3; c++)
        rgba[i * 4 + c] =
          ((ramp[index][c] * (1 - f) + ramp[index + 1][c] * f) * tint[c]) / 255;
    }
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

export function imageCanvas(
  cols: number,
  rows: number,
  rgba: Uint8ClampedArray,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable.");
  ctx.putImageData(
    new ImageData(new Uint8ClampedArray(rgba), cols, rows),
    0,
    0,
  );
  return canvas;
}

/** Sample across the scene without decoding every full-resolution tile for statistics. */
export async function sampleRange(
  source: RasterSource,
  band: number,
): Promise<number[]> {
  if (source.width <= 512 && source.height <= 512) {
    return rangeOf(
      await source.read(
        {
          x: 0,
          y: 0,
          width: source.width,
          height: source.height,
          cols: source.width,
          rows: source.height,
        },
        band,
      ),
    );
  }
  const width = Math.min(64, Math.max(1, Math.floor(source.width / 4)));
  const height = Math.min(64, Math.max(1, Math.floor(source.height / 4)));
  const requests: Promise<Float32Array>[] = [];
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      requests.push(
        source.read(
          {
            x: Math.max(
              0,
              Math.min(
                source.width - width,
                Math.floor(((x + 0.5) * source.width) / 4 - width / 2),
              ),
            ),
            y: Math.max(
              0,
              Math.min(
                source.height - height,
                Math.floor(((y + 0.5) * source.height) / 4 - height / 2),
              ),
            ),
            width,
            height,
            cols: width,
            rows: height,
          },
          band,
        ),
      );
    }
  const chunks = await Promise.all(requests);
  const values = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    values.set(chunk, offset);
    offset += chunk.length;
  }
  return rangeOf(values);
}

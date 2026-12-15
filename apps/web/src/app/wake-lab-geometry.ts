export type Point = { x: number; y: number };
export type Grid = { width: number; height: number; values: (number | null)[] };
export type Sample = {
  id: string;
  scene: string;
  boundary: Point[];
  mask?: Grid;
  probability?: Grid;
  nodata?: Grid;
  affine?: [number, number, number, number, number, number];
  estimates?: { label: string; angleDeg: number }[];
};
export type Raster = {
  width: number;
  height: number;
  cols: number;
  rows: number;
  values: Float64Array;
};
export type Axis = { label: string; angle: number; start: Point; end: Point };

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const axial = (angle: number) => ((angle % 180) + 180) % 180;
const point = (value: unknown): Point => {
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !value.every((v) => finite(v) && Math.abs(v) <= 1e7)
  )
    throw new Error("Coordinates must be finite [column, row] pairs.");
  return { x: value[0], y: value[1] };
};
function grid(value: unknown, probability = false): Grid | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== "object")
    throw new Error("Invalid raster grid.");
  const g = value as Grid;
  if (
    !Number.isSafeInteger(g.width) ||
    !Number.isSafeInteger(g.height) ||
    g.width < 1 ||
    g.height < 1 ||
    g.width * g.height > 4_000_000 ||
    !Array.isArray(g.values) ||
    g.values.length !== g.width * g.height ||
    !g.values.every(
      (v) => v === null || (finite(v) && (!probability || (v >= 0 && v <= 1))),
    )
  ) {
    throw new Error(
      "Grids require matching dimensions and finite values; probabilities must be in [0, 1].",
    );
  }
  return g;
}
export function parseSamples(input: unknown): Sample[] {
  if (
    !input ||
    typeof input !== "object" ||
    !Array.isArray((input as { samples?: unknown }).samples)
  )
    throw new Error("Expected an object with a samples array.");
  const samples = (input as { samples: unknown[] }).samples;
  if (!samples.length || samples.length > 100)
    throw new Error("Provide between 1 and 100 samples.");
  const ids = new Set<string>();
  return samples.map((entry) => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid sample.");
    const s = entry as Record<string, unknown>;
    if (
      typeof s.id !== "string" ||
      !s.id.trim() ||
      s.id.length > 100 ||
      ids.has(s.id)
    )
      throw new Error("Sample IDs must be unique, nonempty strings.");
    ids.add(s.id);
    if (
      typeof s.scene !== "string" ||
      !s.scene ||
      s.scene.length > 1024 ||
      s.scene
        .split("/")
        .some(
          (part) =>
            !part || part === "." || part === ".." || part.includes("\\"),
        ) ||
      !/\.(png|jpe?g|webp|tiff?)$/i.test(s.scene)
    )
      throw new Error("Scene must be a relative local image path.");
    if (
      !Array.isArray(s.boundary) ||
      s.boundary.length < 3 ||
      s.boundary.length > 512
    )
      throw new Error("Boundary must contain 3–512 pixel coordinates.");
    const boundary = s.boundary.map(point);
    if (
      boundary.length > 3 &&
      boundary[0].x === boundary.at(-1)!.x &&
      boundary[0].y === boundary.at(-1)!.y
    )
      boundary.pop();
    validateBoundary(boundary);
    let affine: Sample["affine"];
    if (s.affine !== undefined) {
      if (
        s.coordinateFrame !== "east-north-meters" ||
        !Array.isArray(s.affine) ||
        s.affine.length !== 6 ||
        !s.affine.every(finite) ||
        Math.abs(s.affine[0] * s.affine[4] - s.affine[1] * s.affine[3]) < 1e-12
      )
        throw new Error(
          "Affine requires a nonsingular east-north-meters coordinate frame.",
        );
      affine = s.affine as NonNullable<Sample["affine"]>;
    }
    let estimates: Sample["estimates"];
    if (s.estimates !== undefined) {
      if (!Array.isArray(s.estimates) || s.estimates.length > 12)
        throw new Error("Invalid orientation estimates.");
      estimates = s.estimates.map((e: unknown) => {
        if (!e || typeof e !== "object")
          throw new Error("Invalid orientation estimate.");
        const item = e as { label?: unknown; angleDeg?: unknown };
        if (
          typeof item.label !== "string" ||
          !item.label.trim() ||
          item.label.length > 60 ||
          !finite(item.angleDeg)
        )
          throw new Error("Estimates require a label and finite pixel angle.");
        return { label: item.label, angleDeg: axial(item.angleDeg) };
      });
    }
    return {
      id: s.id,
      scene: s.scene,
      boundary,
      mask: grid(s.mask),
      probability: grid(s.probability, true),
      nodata: grid(s.nodata),
      affine,
      estimates,
    };
  });
}

function validateBoundary(points: Point[]) {
  const cross = (a: Point, b: Point, c: Point) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const on = (a: Point, b: Point, p: Point) =>
    Math.min(a.x, b.x) <= p.x &&
    p.x <= Math.max(a.x, b.x) &&
    Math.min(a.y, b.y) <= p.y &&
    p.y <= Math.max(a.y, b.y);
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    if (a.x === b.x && a.y === b.y)
      throw new Error("Boundary has duplicate adjacent coordinates.");
    area += a.x * b.y - b.x * a.y;
    for (let j = i + 1; j < points.length; j++) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
      const c = points[j],
        d = points[(j + 1) % points.length];
      const abC = cross(a, b, c),
        abD = cross(a, b, d),
        cdA = cross(c, d, a),
        cdB = cross(c, d, b);
      if (
        (abC * abD < 0 && cdA * cdB < 0) ||
        (abC === 0 && on(a, b, c)) ||
        (abD === 0 && on(a, b, d)) ||
        (cdA === 0 && on(c, d, a)) ||
        (cdB === 0 && on(c, d, b))
      )
        throw new Error(
          "Boundary must be a simple polygon without intersections.",
        );
    }
  }
  if (Math.abs(area) < 1e-9) throw new Error("Boundary must enclose an area.");
}

export function inside(p: Point, polygon: Point[]): boolean {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      result = !result;
  }
  return result;
}
function axisFrom(points: Point[], label: string): Axis | null {
  if (points.length < 2) return null;
  const center = points.reduce(
    (c, p) => ({ x: c.x + p.x / points.length, y: c.y + p.y / points.length }),
    { x: 0, y: 0 },
  );
  let xx = 0,
    yy = 0,
    xy = 0;
  for (const p of points) {
    const x = p.x - center.x,
      y = p.y - center.y;
    xx += x * x;
    yy += y * y;
    xy += x * y;
  }
  if (Math.hypot(xx - yy, 2 * xy) <= Math.max(xx + yy, 1) * 1e-10) return null;
  return lineAt(
    center,
    axial((Math.atan2(2 * xy, xx - yy) * 90) / Math.PI),
    points,
    label,
  );
}
function lineAt(
  center: Point,
  angle: number,
  points: Point[],
  label: string,
): Axis {
  const r = (angle * Math.PI) / 180,
    dx = Math.cos(r),
    dy = Math.sin(r);
  let lo = Infinity,
    hi = -Infinity;
  for (const p of points) {
    const t = (p.x - center.x) * dx + (p.y - center.y) * dy;
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
  }
  return {
    label,
    angle,
    start: { x: center.x + lo * dx, y: center.y + lo * dy },
    end: { x: center.x + hi * dx, y: center.y + hi * dy },
  };
}
function hull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (a: Point, b: Point, c: Point) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (
        out.length >= 2 &&
        cross(out[out.length - 2], out[out.length - 1], p) <= 0
      )
        out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}
function rectangle(
  boundary: Point[],
): { corners: Point[]; angle: number | null } | null {
  const h = hull(boundary);
  if (h.length < 3) return null;
  let best = Infinity,
    result: { corners: Point[]; angle: number | null } | null = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i],
      b = h[(i + 1) % h.length],
      r = Math.atan2(b.y - a.y, b.x - a.x),
      c = Math.cos(r),
      s = Math.sin(r);
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (const p of h) {
      const x = p.x * c + p.y * s,
        y = -p.x * s + p.y * c;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const w = x1 - x0,
      height = y1 - y0,
      area = w * height;
    if (area >= best) continue;
    best = area;
    const back = (x: number, y: number) => ({
      x: x * c - y * s,
      y: x * s + y * c,
    });
    result = {
      corners: [back(x0, y0), back(x1, y0), back(x1, y1), back(x0, y1)],
      angle:
        Math.abs(w - height) < Math.max(w, height) * 1e-8
          ? null
          : axial(((r + (height > w ? Math.PI / 2 : 0)) * 180) / Math.PI),
    };
  }
  return result;
}
export function geometry(boundary: Point[]) {
  const xs = boundary.map((p) => p.x),
    ys = boundary.map((p) => p.y);
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys);
  const step = Math.max(
    1,
    Math.ceil(Math.sqrt(Math.max(1, (x1 - x0) * (y1 - y0)) / 20000)),
  );
  const points: Point[] = [];
  for (let y = y0 + step / 2; y < y1; y += step)
    for (let x = x0 + step / 2; x < x1; x += step)
      if (inside({ x, y }, boundary)) points.push({ x, y });
  const vertices = points.length < 2 ? boundary : points;
  const principal = axisFrom(vertices, "Principal axis");
  const rect = rectangle(boundary);
  const center = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const axes: Axis[] = principal ? [principal] : [];
  if (rect?.angle != null)
    axes.push(lineAt(center, rect.angle, boundary, "Minimum rectangle"));
  let best: Point[] = [],
    bestError = Infinity;
  const threshold = Math.max(1, Math.hypot(x1 - x0, y1 - y0) * 0.025);
  for (let i = 0; i < 64 && vertices.length > 1; i++) {
    const a = vertices[(i * 7919 + 3) % vertices.length],
      b =
        vertices[
          (i * 104729 + Math.floor(vertices.length / 2) + 1) % vertices.length
        ];
    const dx = b.x - a.x,
      dy = b.y - a.y,
      length = Math.hypot(dx, dy);
    if (!length) continue;
    const inliers: Point[] = [];
    let error = 0;
    for (const p of vertices) {
      const d = Math.abs(dy * (p.x - a.x) - dx * (p.y - a.y)) / length;
      if (d <= threshold) {
        inliers.push(p);
        error += d * d;
      }
    }
    if (
      inliers.length > best.length ||
      (inliers.length === best.length && error < bestError)
    ) {
      best = inliers;
      bestError = error;
    }
  }
  const robust = principal ? axisFrom(best, "Robust line") : null;
  if (robust) axes.push(robust);
  return {
    axes,
    rectangle: rect?.corners ?? [],
    center,
    sampled: points.length >= 2,
  };
}
export function bearing(
  angle: number,
  affine: NonNullable<Sample["affine"]>,
): number {
  const r = (angle * Math.PI) / 180,
    x = Math.cos(r),
    y = Math.sin(r);
  return axial(
    (Math.atan2(affine[0] * x + affine[1] * y, affine[3] * x + affine[4] * y) *
      180) /
      Math.PI,
  );
}
function atGrid(
  grid: Grid | undefined,
  p: Point,
  width: number,
  height: number,
): number | null {
  if (!grid) return null;
  const x = Math.floor((p.x / width) * grid.width),
    y = Math.floor((p.y / height) * grid.height);
  return x < 0 || y < 0 || x >= grid.width || y >= grid.height
    ? null
    : grid.values[y * grid.width + x];
}
export function profile(
  start: Point,
  end: Point,
  raster: Raster,
  sample: Sample,
  count = 256,
) {
  const result: {
    distance: number;
    intensity: number | null;
    mask: number | null;
    probability: number | null;
    missing: boolean;
  }[] = [];
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1),
      p = {
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t,
      };
    const x = Math.floor((p.x / raster.width) * raster.cols),
      y = Math.floor((p.y / raster.height) * raster.rows);
    const raw =
      x < 0 || y < 0 || x >= raster.cols || y >= raster.rows
        ? NaN
        : raster.values[y * raster.cols + x];
    const missing =
      !Number.isFinite(raw) ||
      (sample.nodata !== undefined &&
        (atGrid(sample.nodata, p, raster.width, raster.height) ?? 1) !== 0);
    const mask = sample.mask
      ? atGrid(sample.mask, p, raster.width, raster.height)
      : Number(inside(p, sample.boundary));
    result.push({
      distance: t * length,
      intensity: missing ? null : raw,
      mask: missing || mask === null ? null : Number(mask !== 0),
      probability: missing
        ? null
        : atGrid(sample.probability, p, raster.width, raster.height),
      missing,
    });
  }
  return result;
}

export function estimateAxis(
  center: Point,
  boundary: Point[],
  angle: number,
  label: string,
): Axis {
  return lineAt(center, axial(angle), boundary, label);
}

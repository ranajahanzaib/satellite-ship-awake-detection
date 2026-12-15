"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  bearing,
  estimateAxis,
  geometry,
  parseSamples,
  profile,
  type Axis,
  type Point,
  type Raster,
  type Sample,
} from "./wake-lab-geometry";

const colors = [
  "#38d9f5",
  "#ffc46b",
  "#b69aff",
  "#ff717d",
  "#38e3b2",
  "#e6a7e9",
];
const color = (index: number) => colors[index % colors.length];
const clamp = (n: number, max: number) => Math.max(0, Math.min(max - 0.001, n));
type Loaded = { raster: Raster; rgba: Uint8ClampedArray };

async function loadRaster(scene: string, signal: AbortSignal): Promise<Loaded> {
  const url =
    "/api/scenes/file/" + scene.split("/").map(encodeURIComponent).join("/");
  let width: number, height: number, cols: number, rows: number;
  if (/\.tiff?$/i.test(scene)) {
    const { fromUrl } = await import("geotiff");
    const tiff = await fromUrl(url, {}, signal);
    const image = await tiff.getImage();
    width = image.getWidth();
    height = image.getHeight();
    const scale = Math.min(1, 2048 / width, 2048 / height);
    cols = Math.max(1, Math.round(width * scale));
    rows = Math.max(1, Math.round(height * scale));
    const data = await image.readRasters({
      samples: [0],
      width: cols,
      height: rows,
      signal,
    });
    const band = (Array.isArray(data) ? data[0] : data) as ArrayLike<number>;
    const noData = image.getGDALNoData();
    const values = Float64Array.from(band, (v) =>
      !Number.isFinite(v) || v === noData ? NaN : v,
    );
    let min = Infinity,
      max = -Infinity;
    for (const v of values)
      if (Number.isFinite(v)) {
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    const rgba = new Uint8ClampedArray(cols * rows * 4);
    for (let i = 0; i < values.length; i++) {
      const valid = Number.isFinite(values[i]);
      const gray = valid ? (255 * (values[i] - min)) / (max - min || 1) : 0;
      rgba.set([gray, gray, gray, valid ? 255 : 0], i * 4);
    }
    return { raster: { width, height, cols, rows, values }, rgba };
  }
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("The local scene could not be opened.");
  const bitmap = await createImageBitmap(await response.blob());
  try {
    width = bitmap.width;
    height = bitmap.height;
    const scale = Math.min(1, 2048 / width, 2048 / height);
    cols = Math.max(1, Math.round(width * scale));
    rows = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas is unavailable.");
    ctx.drawImage(bitmap, 0, 0, cols, rows);
    const rgba = ctx.getImageData(0, 0, cols, rows).data;
    const values = new Float64Array(cols * rows);
    for (let i = 0; i < values.length; i++)
      values[i] = rgba[i * 4 + 3]
        ? 0.2126 * rgba[i * 4] +
          0.7152 * rgba[i * 4 + 1] +
          0.0722 * rgba[i * 4 + 2]
        : NaN;
    return { raster: { width, height, cols, rows, values }, rgba };
  } finally {
    bitmap.close();
  }
}

function Kelvin() {
  const angle = (Math.asin(1 / 3) * 180) / Math.PI;
  const slope = Math.tan((angle * Math.PI) / 180);
  return (
    <section className="panel lab-section">
      <span className="section-kicker">THEORETICAL REFERENCE</span>
      <h2>Idealized Kelvin wake</h2>
      <p>
        Scientific model under idealized deep-water assumptions. This schematic
        is not an observation or reconstruction of a vessel.
      </p>
      <svg
        className="kelvin-diagram"
        viewBox="0 0 420 210"
        role="img"
        aria-label="Idealized Kelvin wake with a 19.47 degree half angle"
      >
        <path
          d={`M 365 105 L 85 ${105 - 280 * slope} M 365 105 L 85 ${105 + 280 * slope}`}
          stroke="#38d9f5"
          strokeDasharray="5 5"
          fill="none"
        />
        {Array.from({ length: 9 }, (_, i) => {
          const x = 342 - i * 33,
            span = (365 - x) * slope * 0.88;
          return (
            <path
              key={i}
              d={`M ${x} ${105 - span} Q ${x - 28} 105 ${x} ${105 + span}`}
              fill="none"
              stroke="#38e3b2"
              opacity={0.85 - i * 0.055}
            />
          );
        })}
        <path d="M 343 105 Q 357 96 375 105 Q 357 114 343 105" fill="#ffc46b" />
        <text x="300" y="78">
          {angle.toFixed(2)}°
        </text>
        <text x="32" y="195">
          Idealized wake envelope
        </text>
      </svg>
    </section>
  );
}

function Polar({
  axes,
  enabled,
  toggle,
  angleFor,
  unit,
}: {
  axes: Axis[];
  enabled: boolean[];
  toggle: (i: number) => void;
  angleFor: (n: number) => number;
  unit: string;
}) {
  return (
    <section className="panel lab-section">
      <span className="section-kicker">ORIENTATION COMPARISON</span>
      <h2>Axial polar diagram</h2>
      <p>
        Each line represents both directions along an axis. Opposite ends are
        equivalent.
      </p>
      <svg
        viewBox="0 0 260 260"
        className="polar-diagram"
        role="img"
        aria-label={`Axial orientation diagram in ${unit}`}
      >
        {[30, 60, 90].map((r) => (
          <circle
            key={r}
            cx="130"
            cy="130"
            r={r}
            fill="none"
            stroke="#31444e"
          />
        ))}
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i * Math.PI) / 6;
          return (
            <line
              key={i}
              x1="130"
              y1="130"
              x2={130 + 90 * Math.cos(a)}
              y2={130 + 90 * Math.sin(a)}
              stroke="#263943"
            />
          );
        })}
        {axes.map((axis, i) => {
          if (!enabled[i]) return null;
          const a = (angleFor(axis.angle) * Math.PI) / 180;
          const dx = 90 * Math.cos(a),
            dy = 90 * Math.sin(a);
          const x = unit === "geographic bearing" ? dy : dx,
            y = unit === "geographic bearing" ? -dx : dy;
          return (
            <line
              key={i}
              x1={130 - x}
              y1={130 - y}
              x2={130 + x}
              y2={130 + y}
              stroke={color(i)}
              strokeWidth="2.5"
            />
          );
        })}
        <g textAnchor="middle">
          <text x="130" y="23">
            {unit === "geographic bearing" ? "N" : "90°"}
          </text>
          <text x="237" y="134">
            {unit === "geographic bearing" ? "E" : "0°"}
          </text>
          <text x="130" y="248">
            {unit === "geographic bearing" ? "S" : "90°"}
          </text>
          <text x="23" y="134">
            {unit === "geographic bearing" ? "W" : "0°"}
          </text>
        </g>
      </svg>
      <div className="lab-legend">
        {axes.map((axis, i) => (
          <button key={i} aria-pressed={!!enabled[i]} onClick={() => toggle(i)}>
            <i style={{ background: color(i) }} />
            {axis.label}
            <b>{angleFor(axis.angle).toFixed(1)}°</b>
          </button>
        ))}
      </div>
      {!axes.length && (
        <p>No stable orientation is available for this boundary.</p>
      )}
    </section>
  );
}

function Profile({
  data,
  hover,
  setHover,
}: {
  data: ReturnType<typeof profile>;
  hover: number | null;
  setHover: (n: number | null) => void;
}) {
  const valid = data.flatMap((d) =>
    d.intensity === null ? [] : [d.intensity],
  );
  const min = valid.length ? Math.min(...valid) : 0,
    max = valid.length ? Math.max(...valid) : 1;
  const path = (key: "intensity" | "mask" | "probability") => {
    let d = "",
      connected = false;
    data.forEach((v, i) => {
      const n = v[key];
      if (n === null) {
        connected = false;
        return;
      }
      const x = 30 + (i / Math.max(1, data.length - 1)) * 500;
      const normalized = key === "intensity" ? (n - min) / (max - min || 1) : n;
      const y = 148 - normalized * 120;
      d += (connected ? " L" : " M") + x + " " + y;
      connected = true;
    });
    return d;
  };
  return (
    <>
      <svg
        className="profile-diagram"
        viewBox="0 0 560 180"
        role="img"
        aria-label="Transect intensity, mask and probability profile"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(
            Math.max(
              0,
              Math.min(
                data.length - 1,
                Math.round(
                  ((((e.clientX - r.left) / r.width) * 560 - 30) / 500) *
                    (data.length - 1),
                ),
              ),
            ),
          );
        }}
        onPointerLeave={() => setHover(null)}
      >
        {[0, 0.5, 1].map((v) => (
          <line
            key={v}
            x1="30"
            x2="530"
            y1={148 - v * 120}
            y2={148 - v * 120}
            stroke="#31444e"
          />
        ))}
        {data.map((d, i) =>
          d.missing ? (
            <rect
              key={i}
              x={30 + (i / Math.max(1, data.length - 1)) * 500}
              y="28"
              width={500 / data.length + 1}
              height="120"
              fill="#647984"
              opacity=".35"
            />
          ) : null,
        )}
        {(["intensity", "mask", "probability"] as const).map((key, i) => (
          <path
            key={key}
            d={path(key)}
            stroke={color(i)}
            fill="none"
            strokeWidth="2"
          />
        ))}
        {hover !== null && (
          <line
            x1={30 + (hover / Math.max(1, data.length - 1)) * 500}
            x2={30 + (hover / Math.max(1, data.length - 1)) * 500}
            y1="28"
            y2="148"
            stroke="white"
            strokeDasharray="3 3"
          />
        )}
        <text x="30" y="169">
          0 px
        </text>
        <text x="530" y="169" textAnchor="end">
          {data.at(-1)?.distance.toFixed(1)} px
        </text>
      </svg>
      <div className="profile-key">
        <span style={{ color: color(0) }}>
          Intensity ({min.toPrecision(4)}–{max.toPrecision(4)})
        </span>
        <span style={{ color: color(1) }}>Mask coverage</span>
        <span style={{ color: color(2) }}>Probability</span>
        <span>▧ Missing data</span>
      </div>
      <label className="profile-cursor">
        Inspect profile position
        <input
          type="range"
          min="0"
          max={data.length - 1}
          value={hover ?? 0}
          onChange={(e) => setHover(Number(e.target.value))}
        />
      </label>
      {hover !== null && data[hover] && (
        <p className="profile-values">
          {data[hover].distance.toFixed(1)} px · intensity{" "}
          {data[hover].intensity?.toPrecision(4) ?? "—"} · mask{" "}
          {data[hover].mask ?? "—"} · probability{" "}
          {data[hover].probability?.toFixed(3) ?? "—"}
        </p>
      )}
      {!data.some((d) => d.probability !== null) && (
        <p>Prediction probability is unavailable for this sample.</p>
      )}
    </>
  );
}

export default function WakeGeometryLab() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [points, setPoints] = useState<Point[]>([]);
  const [enabled, setEnabled] = useState<boolean[]>([]);
  const [frame, setFrame] = useState<"pixel" | "geo">("pixel");
  const [hover, setHover] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sample = samples[index];
  useEffect(() => {
    if (!sample) return;
    const scene = sample.scene;
    const controller = new AbortController();
    void loadRaster(scene, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setLoaded(value);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setLoadError(
            e instanceof Error ? e.message : "Image could not be decoded.",
          );
      });
    return () => controller.abort();
  }, [sample]);
  useEffect(() => {
    if (!loaded || !canvas.current) return;
    const ctx = canvas.current.getContext("2d");
    if (ctx)
      ctx.putImageData(
        new ImageData(
          new Uint8ClampedArray(loaded.rgba),
          loaded.raster.cols,
          loaded.raster.rows,
        ),
        0,
        0,
      );
  }, [loaded]);
  const shape = useMemo(
    () => (sample ? geometry(sample.boundary) : null),
    [sample],
  );
  const axes = useMemo(
    () =>
      !sample || !shape
        ? []
        : [
            ...shape.axes,
            ...(sample.estimates ?? []).map((e) =>
              estimateAxis(shape.center, sample.boundary, e.angleDeg, e.label),
            ),
          ],
    [sample, shape],
  );
  const raster = loaded?.raster;
  const inBounds =
    !!raster &&
    !!sample &&
    sample.boundary.every(
      (p) =>
        p.x >= 0 && p.y >= 0 && p.x <= raster.width && p.y <= raster.height,
    );
  const transect = useMemo(
    () =>
      points.length === 2
        ? points
        : raster
          ? [
              { x: 0.5, y: raster.height / 2 },
              { x: raster.width - 0.5, y: raster.height / 2 },
            ]
          : [],
    [points, raster],
  );
  const data = useMemo(
    () =>
      raster && sample && inBounds && transect.length === 2
        ? profile(transect[0], transect[1], raster, sample)
        : [],
    [raster, sample, inBounds, transect],
  );
  const geo = frame === "geo" && !!sample?.affine;
  const angleFor = (angle: number) =>
    geo && sample?.affine ? bearing(angle, sample.affine) : angle;
  const unit = geo ? "geographic bearing" : "pixel angle";
  function resetSelection(next: number) {
    setIndex(next);
    setLoaded(null);
    setLoadError("");
    setPoints([]);
    setEnabled([]);
    setHover(null);
    setFrame("pixel");
  }
  async function importFile(file: File | undefined) {
    if (!file) return;
    try {
      if (file.size > 32 * 1024 * 1024)
        throw new Error("Annotation file exceeds 32 MB.");
      const parsed = parseSamples(JSON.parse(await file.text()));
      setSamples(parsed);
      resetSelection(0);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to read annotations.");
    }
  }
  function pick(event: React.PointerEvent<SVGSVGElement>) {
    if (!raster) return;
    const r = event.currentTarget.getBoundingClientRect();
    const p = {
      x: clamp(
        ((event.clientX - r.left) / r.width) * raster.width,
        raster.width,
      ),
      y: clamp(
        ((event.clientY - r.top) / r.height) * raster.height,
        raster.height,
      ),
    };
    setPoints((old) => (old.length === 1 ? [...old, p] : [p]));
    setHover(null);
  }
  const visible = (i: number) => enabled[i] !== false;
  return (
    <div className="wake-lab">
      <section className="panel lab-section">
        <span className="section-kicker">LOCAL ANNOTATIONS</span>
        <h2>Wake sample</h2>
        <p>
          Load a local annotation bundle referencing extracted scene files. The
          bundle stays in this browser session.
        </p>
        <label className="lab-file">
          Load annotation JSON
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              void importFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        {samples.length > 0 && (
          <label className="lab-field">
            Sample
            <select
              value={index}
              onChange={(e) => resetSelection(Number(e.target.value))}
            >
              {samples.map((s, i) => (
                <option key={s.id} value={i}>
                  {s.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {!sample && (
          <p>
            No annotation bundle loaded. See docs/wake-geometry-lab.md for the
            supported format.
          </p>
        )}
      </section>
      {sample && (
        <section className="panel lab-section">
          <span className="section-kicker">ANNOTATED IMAGE</span>
          <h2>Geometry overlays</h2>
          {loadError && <p role="alert">{loadError}</p>}
          {!loaded && !loadError && <p>Reading local scene…</p>}
          {loaded && !inBounds && (
            <p role="alert">
              Boundary coordinates fall outside the scene. Check the annotation
              coordinate frame.
            </p>
          )}
          {loaded && inBounds && raster && shape && (
            <>
              <div
                className="lab-image-frame"
                style={{
                  width: `min(100%, ${(480 * raster.width) / raster.height}px)`,
                  aspectRatio: `${raster.width} / ${raster.height}`,
                }}
              >
                <canvas ref={canvas} width={raster.cols} height={raster.rows} />
                <svg
                  viewBox={`0 0 ${raster.width} ${raster.height}`}
                  onPointerDown={pick}
                  role="img"
                  aria-label="Annotated scene. Select two points to define a transect."
                >
                  <polygon
                    points={sample.boundary
                      .map((p) => `${p.x},${p.y}`)
                      .join(" ")}
                    fill="#38e3b222"
                    stroke="#38e3b2"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                  {shape.rectangle.length > 0 && (
                    <polygon
                      points={shape.rectangle
                        .map((p) => `${p.x},${p.y}`)
                        .join(" ")}
                      fill="none"
                      stroke="#fff"
                      strokeDasharray="5 4"
                      strokeWidth="1.5"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  <path
                    d={`M 0 ${raster.height / 2} h ${raster.width} M ${raster.width / 2} 0 v ${raster.height}`}
                    stroke="#ffffff66"
                    strokeDasharray="3 5"
                    vectorEffect="non-scaling-stroke"
                  />
                  <g
                    fill="white"
                    fontSize={Math.max(raster.width, raster.height) / 45}
                    paintOrder="stroke"
                    stroke="#111"
                    strokeWidth={Math.max(raster.width, raster.height) / 350}
                  >
                    <text
                      x={raster.width * 0.02}
                      y={Math.max(raster.width, raster.height) / 35}
                    >
                      0,0
                    </text>
                    <text
                      x={raster.width * 0.82}
                      y={Math.max(raster.width, raster.height) / 35}
                    >
                      column →
                    </text>
                    <text x={raster.width * 0.02} y={raster.height * 0.93}>
                      row ↓
                    </text>
                  </g>
                  {axes.map(
                    (a, i) =>
                      visible(i) && (
                        <line
                          key={i}
                          x1={a.start.x}
                          y1={a.start.y}
                          x2={a.end.x}
                          y2={a.end.y}
                          stroke={color(i)}
                          strokeWidth="2.5"
                          vectorEffect="non-scaling-stroke"
                        />
                      ),
                  )}
                  {transect.length === 2 && (
                    <line
                      x1={transect[0].x}
                      y1={transect[0].y}
                      x2={transect[1].x}
                      y2={transect[1].y}
                      stroke="#fff"
                      strokeWidth="2"
                      strokeDasharray="6 3"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  {points.length === 1 && (
                    <circle
                      cx={points[0].x}
                      cy={points[0].y}
                      r={Math.max(raster.width, raster.height) / 150}
                      fill="#fff"
                    />
                  )}
                  {hover !== null && transect.length === 2 && (
                    <circle
                      cx={
                        transect[0].x +
                        ((transect[1].x - transect[0].x) * hover) / 255
                      }
                      cy={
                        transect[0].y +
                        ((transect[1].y - transect[0].y) * hover) / 255
                      }
                      r={Math.max(raster.width, raster.height) / 120}
                      fill="#fff"
                    />
                  )}
                </svg>
              </div>
              <p>
                Green boundary · dashed rectangle · centered pixel axes. Select
                two points on the image to set a transect.
              </p>
              <div className="lab-toolbar">
                <label>
                  Orientation frame{" "}
                  <select
                    value={geo ? "geo" : "pixel"}
                    onChange={(e) =>
                      setFrame(e.target.value as "pixel" | "geo")
                    }
                  >
                    <option value="pixel">Pixel angle</option>
                    <option value="geo" disabled={!sample.affine}>
                      Geographic bearing
                    </option>
                  </select>
                </label>
                <button
                  onClick={() => {
                    setPoints([]);
                    setHover(null);
                  }}
                >
                  Reset transect
                </button>
              </div>
              <p>
                {geo
                  ? "Bearing clockwise from north, modulo 180°."
                  : "Pixel angle clockwise from image right, modulo 180°."}{" "}
                Wake axes have 180° directional ambiguity.{" "}
                {shape.sampled
                  ? ""
                  : "Geometry uses boundary vertices because the interior is too small to sample."}
              </p>
              <div className="lab-legend">
                {axes.map((a, i) => (
                  <button
                    key={i}
                    aria-pressed={visible(i)}
                    onClick={() =>
                      setEnabled((old) => {
                        const next = [...old];
                        next[i] = !visible(i);
                        return next;
                      })
                    }
                  >
                    <i style={{ background: color(i) }} />
                    {a.label}
                    <b>{angleFor(a.angle).toFixed(1)}°</b>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      )}
      {sample && loaded && inBounds && (
        <div className="lab-grid">
          <Polar
            axes={axes}
            enabled={axes.map((_, i) => visible(i))}
            toggle={(i) =>
              setEnabled((old) => {
                const next = [...old];
                next[i] = !visible(i);
                return next;
              })
            }
            angleFor={angleFor}
            unit={unit}
          />
          <section className="panel lab-section">
            <span className="section-kicker">IMAGE PROFILE</span>
            <h2>Transect profile</h2>
            <p>
              Intensity is scaled to its observed range. Mask and probability
              use 0–1. Gray bands mark missing data.
            </p>
            {raster && (
              <div className="transect-inputs">
                {[0, 1].map((i) => (
                  <fieldset key={i}>
                    <legend>{i === 0 ? "Start" : "End"}</legend>
                    {(["x", "y"] as const).map((key) => (
                      <label key={key}>
                        {key.toUpperCase()}{" "}
                        <input
                          type="number"
                          min="0"
                          max={(key === "x" ? raster.width : raster.height) - 1}
                          value={Math.round(transect[i][key])}
                          onChange={(e) => {
                            const value = clamp(
                              Number(e.target.value),
                              key === "x" ? raster.width : raster.height,
                            );
                            const next = transect.map((p) => ({ ...p }));
                            next[i][key] = value;
                            setPoints(next);
                            setHover(null);
                          }}
                        />
                      </label>
                    ))}
                  </fieldset>
                ))}
              </div>
            )}
            {!!data.length && (
              <Profile data={data} hover={hover} setHover={setHover} />
            )}
          </section>
        </div>
      )}
      <Kelvin />
    </div>
  );
}

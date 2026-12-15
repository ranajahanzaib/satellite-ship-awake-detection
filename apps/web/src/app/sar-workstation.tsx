"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  defaultStyles,
  difference,
  hexColor,
  layerIds,
  layerNames,
  panCenter,
  parseLayerBundle,
  tileWindows,
  viewToImage,
  type LayerId,
  type LayerStyle,
  type SceneLayers,
  type Styles,
  type TileWindow,
} from "./workstation-data";
import {
  colorize,
  defaultDisplay,
  imageCanvas,
  openRaster,
  percentile,
  sampleRange,
  type Display,
  type RasterSource,
} from "./workstation-raster";
import type { Point } from "./wake-lab-geometry";

type Props = {
  scenes: { path: string }[];
  scene: string;
  setScene: (s: string) => void;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  pan: Point;
  setPan: Dispatch<SetStateAction<Point>>;
  layers: { wakes: boolean; hulls: boolean; references: boolean };
  setLayers: Dispatch<
    SetStateAction<{ wakes: boolean; hulls: boolean; references: boolean }>
  >;
};
type Mode = "single" | "side" | "divider" | "blend" | "difference";
type Loaded = { scene: string; source: RasterSource };
const overlayOrder: LayerId[] = [
  "truth",
  "prediction",
  "probability",
  "wakes",
  "ships",
  "geometry",
  "error",
  "nodata",
];
const compareIds: LayerId[] = [
  "original",
  "enhanced",
  "truth",
  "prediction",
  "probability",
];
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
function niceScale(value: number) {
  const power = 10 ** Math.floor(Math.log10(value)),
    normalized = value / power;
  return (normalized >= 5 ? 5 : normalized >= 2 ? 2 : 1) * power;
}
const tileKey = (t: TileWindow) =>
  [t.x, t.y, t.width, t.height, t.cols, t.rows].join(":");

function cacheGet<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  make: () => Promise<T>,
  limit: number,
): Promise<T> {
  const old = cache.get(key);
  if (old) {
    cache.delete(key);
    cache.set(key, old);
    return old;
  }
  const next = make().catch((error) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, next);
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
  return next;
}

function overlayCanvas(
  bundle: SceneLayers | undefined,
  styles: Styles,
): Partial<Record<LayerId, HTMLCanvasElement>> {
  const result: Partial<Record<LayerId, HTMLCanvasElement>> = {};
  if (!bundle) return result;
  let diff;
  try {
    if (bundle.layers.truth?.grid && bundle.layers.prediction?.grid)
      diff = difference(
        bundle.layers.truth.grid,
        bundle.layers.prediction.grid,
      );
  } catch {
    /* Large incompatible grids cannot produce an error layer. */
  }
  for (const id of overlayOrder) {
    const grid =
      id === "error"
        ? diff
        : bundle.layers[id as keyof typeof bundle.layers]?.grid;
    if (!grid) continue;
    const rgb = hexColor(styles[id].color),
      rgba = new Uint8ClampedArray(grid.width * grid.height * 4);
    for (let i = 0; i < grid.values.length; i++) {
      const value = grid.values[i];
      if (value === null) continue;
      const c =
        id === "error" && value < 0 ? hexColor(styles.truth.color) : rgb;
      const alpha =
        id === "probability" ? clamp(value, 0, 1) : Number(value !== 0);
      rgba.set([c[0], c[1], c[2], 255 * alpha], i * 4);
    }
    result[id] = imageCanvas(grid.width, grid.height, rgba);
  }
  return result;
}

export default function SarWorkstation({
  scenes,
  scene,
  setScene,
  zoom,
  setZoom,
  pan,
  setPan,
  layers,
  setLayers,
}: Props) {
  const [bundles, setBundles] = useState<SceneLayers[]>([]);
  const [bundleError, setBundleError] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [renderError, setRenderError] = useState("");
  const [styles, setStyles] = useState<Styles>(() => ({
    ...defaultStyles,
    wakes: { ...defaultStyles.wakes, visible: layers.wakes },
    ships: { ...defaultStyles.ships, visible: layers.hulls },
  }));
  const [display, setDisplay] = useState<Display>(defaultDisplay);
  const [rotation, setRotation] = useState(0);
  const [actualZoom, setActualZoom] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("single");
  const [left, setLeft] = useState<LayerId>("original");
  const [right, setRight] = useState<LayerId>("prediction");
  const [divider, setDivider] = useState(50);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [full, setFull] = useState(false);
  const stage = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const pinch = useRef<number | null>(null);
  const draggingDivider = useRef<number | null>(null);
  const statsCache = useRef(new Map<string, Promise<number[]>>());
  const rawCache = useRef(new Map<string, Promise<Float32Array>>());
  const paintCache = useRef(new Map<string, Promise<HTMLCanvasElement>>());
  const source = loaded?.scene === scene ? loaded.source : null;
  const bundle = bundles.find((b) => b.scene === scene);
  const overlays = useMemo(
    () => overlayCanvas(bundle, styles),
    [bundle, styles],
  );
  const available = (id: LayerId) =>
    id === "original" || id === "enhanced"
      ? !!source
      : id === "error"
        ? !!overlays.error
        : id === "nodata"
          ? !!source || !!bundle?.layers.nodata
          : !!bundle?.layers[id];
  const options = useMemo(
    () =>
      Array.from(
        new Set([...scenes.map((s) => s.path), ...bundles.map((b) => b.scene)]),
      ),
    [scenes, bundles],
  );

  useEffect(() => {
    if (!scene) return;
    const controller = new AbortController();
    let resource: RasterSource | null = null;
    void openRaster(scene, controller.signal)
      .then((s) => {
        if (controller.signal.aborted) {
          s.close();
          return;
        }
        resource = s;
        rawCache.current.clear();
        paintCache.current.clear();
        statsCache.current.clear();
        setLoadError("");
        setRenderError("");
        setLoaded({ scene, source: s });
        setDisplay((d) => ({ ...d, band: 0 }));
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setLoadError(
            e instanceof Error ? e.message : "Scene could not be opened.",
          );
      });
    return () => {
      controller.abort();
      resource?.close();
    };
  }, [scene]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(el);
    const changed = () => setFull(document.fullscreenElement === el);
    document.addEventListener("fullscreenchange", changed);
    return () => {
      observer.disconnect();
      document.removeEventListener("fullscreenchange", changed);
    };
  }, []);

  const paneWidth = mode === "side" ? size.width / 2 : size.width;
  const radians = (rotation * Math.PI) / 180;
  const rotatedWidth = source
    ? Math.abs(source.width * Math.cos(radians)) +
      Math.abs(source.height * Math.sin(radians))
    : 1;
  const rotatedHeight = source
    ? Math.abs(source.width * Math.sin(radians)) +
      Math.abs(source.height * Math.cos(radians))
    : 1;
  const fit =
    Math.min(paneWidth / rotatedWidth, size.height / rotatedHeight) || 1;
  const actual = actualZoom !== null && zoom === actualZoom;
  const scale = actual ? 1 : clamp((fit * zoom) / 100, 0.00001, 32);
  const center = useMemo(
    () =>
      source
        ? panCenter(
            pan,
            { x: source.width / 2, y: source.height / 2 },
            scale,
            rotation,
          )
        : { x: 0, y: 0 },
    [source, pan, scale, rotation],
  );

  useEffect(() => {
    const target = canvas.current;
    if (!target || !source || !size.width || !size.height) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      void (async () => {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const panes = mode === "side" ? 2 : 1;
        const width = size.width / panes,
          height = size.height;
        const windows = tileWindows(
          center,
          scale,
          rotation,
          width,
          height,
          source.width,
          source.height,
        );
        const band = Math.min(display.band, source.bands - 1);
        const statsKey = scene + "|stats|" + band;
        const sorted = await cacheGet(
          statsCache.current,
          statsKey,
          () => sampleRange(source, band),
          16,
        );
        const min = percentile(sorted, 0),
          max = percentile(sorted, 1);
        const low = percentile(sorted, display.low / 100),
          high = percentile(sorted, display.high / 100);
        const paint = async (
          t: TileWindow,
          kind: "original" | "enhanced" | "nodata",
        ) => {
          const style = styles[kind];
          const key = [scene, band, tileKey(t)];
          const raw = () =>
            cacheGet(
              rawCache.current,
              key.join("|"),
              () => source.read(t, band),
              160,
            );
          return cacheGet(
            paintCache.current,
            JSON.stringify([
              ...key,
              kind,
              style.color,
              display,
              min,
              max,
              low,
              high,
            ]),
            async () => {
              const values = await raw();
              if (kind === "nodata") {
                const rgba = new Uint8ClampedArray(values.length * 4),
                  rgb = hexColor(style.color);
                for (let i = 0; i < values.length; i++)
                  if (!Number.isFinite(values[i]))
                    rgba.set([...rgb, 255], i * 4);
                return imageCanvas(t.cols, t.rows, rgba);
              }
              const enhanced = kind === "enhanced";
              return imageCanvas(
                t.cols,
                t.rows,
                colorize(
                  values,
                  enhanced ? low : min,
                  enhanced ? high : max,
                  display,
                  hexColor(style.color),
                  enhanced,
                ),
              );
            },
            160,
          );
        };
        const baseKinds = (
          chosen: LayerId[] | null,
        ): ("original" | "enhanced")[] =>
          (["original", "enhanced"] as const).filter((id) =>
            chosen ? chosen.includes(id) : styles[id].visible,
          );
        const makePane = async (chosen: LayerId[] | null) => {
          const kinds = baseKinds(chosen);
          const tiles = await Promise.all(
            windows.map(async (t) => ({
              t,
              images: await Promise.all(
                kinds.map(async (k) => ({ kind: k, image: await paint(t, k) })),
              ),
              noData: styles.nodata.visible ? await paint(t, "nodata") : null,
            })),
          );
          return { tiles, chosen };
        };
        let views: Awaited<ReturnType<typeof makePane>>[];
        if (mode === "single") views = [await makePane(null)];
        else if (mode === "difference") views = [await makePane(["original"])];
        else
          views = await Promise.all([
            makePane(["original", left]),
            makePane(["original", right]),
          ]);
        if (cancelled) return;
        target.width = Math.round(size.width * dpr);
        target.height = Math.round(size.height * dpr);
        const ctx = target.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = "#05090c";
        ctx.fillRect(0, 0, size.width, size.height);
        const draw = (
          view: (typeof views)[number],
          index: number,
          context: CanvasRenderingContext2D,
        ) => {
          const ctx = context;
          const x = mode === "side" ? index * width : 0;
          ctx.save();
          if (mode === "divider") {
            ctx.beginPath();
            ctx.rect(
              index === 0 ? 0 : (size.width * divider) / 100,
              0,
              index === 0
                ? (size.width * divider) / 100
                : size.width * (1 - divider / 100),
              height,
            );
            ctx.clip();
          } else if (mode === "side") {
            ctx.beginPath();
            ctx.rect(x, 0, width, height);
            ctx.clip();
          }
          ctx.translate(x + width / 2, height / 2);
          ctx.rotate(radians);
          ctx.scale(scale, scale);
          ctx.translate(-center.x, -center.y);
          for (const { t, images, noData } of view.tiles) {
            for (const { kind, image } of images) {
              ctx.globalAlpha = styles[kind].opacity;
              ctx.drawImage(image, t.x, t.y, t.width, t.height);
            }
            if (noData) {
              ctx.globalAlpha = styles.nodata.opacity;
              ctx.drawImage(noData, t.x, t.y, t.width, t.height);
            }
          }
          const ids =
            mode === "difference"
              ? (["error"] as LayerId[])
              : view.chosen
                ? view.chosen.filter(
                    (id) => id !== "original" && id !== "enhanced",
                  )
                : overlayOrder.filter((id) => styles[id].visible);
          for (const id of ids) {
            if (id === "original" || id === "enhanced") continue;
            const style = styles[id];
            ctx.globalAlpha = style.opacity;
            const image = overlays[id];
            if (image) {
              ctx.imageSmoothingEnabled = id === "probability";
              ctx.drawImage(image, 0, 0, source.width, source.height);
            }
            const data = id === "error" ? undefined : bundle?.layers[id];
            if (!data?.features) continue;
            ctx.strokeStyle = style.color;
            ctx.fillStyle = style.color;
            ctx.lineWidth = 2 / scale;
            for (const feature of data.features) {
              const [first, ...rest] = feature.points;
              ctx.beginPath();
              if (feature.kind === "point") {
                ctx.arc(first.x, first.y, 4 / scale, 0, Math.PI * 2);
                ctx.fill();
                continue;
              }
              ctx.moveTo(first.x, first.y);
              for (const p of rest) ctx.lineTo(p.x, p.y);
              if (feature.kind === "polygon") ctx.closePath();
              ctx.stroke();
            }
          }
          ctx.restore();
        };
        if (mode === "blend") {
          const buffer = document.createElement("canvas");
          buffer.width = target.width;
          buffer.height = target.height;
          const layer = buffer.getContext("2d");
          draw(views[0], 0, ctx);
          if (layer) {
            layer.setTransform(dpr, 0, 0, dpr, 0, 0);
            layer.fillStyle = "#05090c";
            layer.fillRect(0, 0, size.width, height);
            draw(views[1], 1, layer);
            ctx.globalAlpha = divider / 100;
            ctx.drawImage(buffer, 0, 0, size.width, height);
            ctx.globalAlpha = 1;
          }
        } else views.forEach((view, index) => draw(view, index, ctx));
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "#b9d4dc";
        ctx.lineWidth = 1;
        if (mode === "side" || mode === "divider") {
          const x = mode === "side" ? width : (size.width * divider) / 100;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
          ctx.stroke();
        }
        if (cursor) {
          ctx.strokeStyle = "#ffffffaa";
          ctx.beginPath();
          ctx.moveTo(cursor.x - 10, cursor.y);
          ctx.lineTo(cursor.x + 10, cursor.y);
          ctx.moveTo(cursor.x, cursor.y - 10);
          ctx.lineTo(cursor.x, cursor.y + 10);
          ctx.stroke();
        }
        const bar = niceScale(90 / scale),
          pixels = bar * scale;
        ctx.fillStyle = "#061014bb";
        ctx.fillRect(10, height - 34, pixels + 20, 28);
        ctx.strokeStyle = "#fff";
        ctx.beginPath();
        ctx.moveTo(18, height - 13);
        ctx.lineTo(18 + pixels, height - 13);
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "10px monospace";
        ctx.fillText(`${bar.toLocaleString()} px`, 18, height - 19);
      })().catch((e: unknown) => {
        if (!cancelled)
          setRenderError(
            e instanceof Error ? e.message : "Raster rendering failed.",
          );
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [
    source,
    scene,
    size,
    scale,
    rotation,
    radians,
    center,
    display,
    styles,
    mode,
    left,
    right,
    divider,
    overlays,
    bundle,
    cursor,
  ]);

  function changeStyle(id: LayerId, patch: Partial<LayerStyle>) {
    setStyles((old) => ({ ...old, [id]: { ...old[id], ...patch } }));
    if (patch.visible !== undefined && (id === "wakes" || id === "ships")) {
      setLayers((old) => ({
        ...old,
        [id === "wakes" ? "wakes" : "hulls"]: patch.visible!,
      }));
    }
  }
  function changeDisplay(patch: Partial<Display>) {
    setDisplay((old) => ({ ...old, ...patch }));
    changeStyle("enhanced", { visible: true });
  }
  async function importBundle(file: File | undefined) {
    if (!file) return;
    try {
      if (file.size > 32 * 1024 * 1024)
        throw new Error("Layer bundle exceeds 32 MB.");
      const parsed = parseLayerBundle(JSON.parse(await file.text()));
      setBundles(parsed);
      setBundleError("");
      if (!parsed.some((b) => b.scene === scene)) {
        setScene(parsed[0].scene);
        setZoom(100);
        setPan({ x: 0, y: 0 });
      }
    } catch (e) {
      setBundleError(e instanceof Error ? e.message : "Invalid layer bundle.");
    }
  }
  function localPoint(e: { clientX: number; clientY: number }): Point {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function inspect(p: Point) {
    if (!source) return;
    const local = { x: mode === "side" ? p.x % paneWidth : p.x, y: p.y };
    const coord = viewToImage(
      local,
      center,
      scale,
      rotation,
      paneWidth,
      size.height,
    );
    return coord.x >= 0 &&
      coord.y >= 0 &&
      coord.x < source.width &&
      coord.y < source.height
      ? coord
      : null;
  }
  function zoomAt(next: number, p?: Point) {
    const z = clamp(Math.round(next), 1, 100000);
    setActualZoom(null);
    if (p) {
      const x = mode === "side" ? p.x % paneWidth : p.x,
        y = p.y;
      const ratio = clamp((fit * z) / 100, 0.00001, 32) / scale;
      setPan((old) => ({
        x: clamp(
          x - paneWidth / 2 - (x - paneWidth / 2 - old.x) * ratio,
          -10000000,
          10000000,
        ),
        y: clamp(
          y - size.height / 2 - (y - size.height / 2 - old.y) * ratio,
          -10000000,
          10000000,
        ),
      }));
    } else setPan({ x: 0, y: 0 });
    setZoom(z);
  }
  function fitView() {
    setActualZoom(null);
    setZoom(100);
    setPan({ x: 0, y: 0 });
  }
  function actualPixels() {
    const value = clamp(Math.round(100 / fit), 1, 100000);
    setActualZoom(value);
    setZoom(value);
    setPan({ x: 0, y: 0 });
  }
  function pointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!source || (e.target as HTMLElement).closest("button,input,select"))
      return;
    const p = localPoint(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (
      mode === "divider" &&
      Math.abs(p.x - (size.width * divider) / 100) < 16
    ) {
      draggingDivider.current = e.pointerId;
      return;
    }
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
    }
  }
  function pointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!source) return;
    const p = localPoint(e),
      previous = pointers.current.get(e.pointerId);
    if (draggingDivider.current === e.pointerId) {
      setDivider(clamp((p.x / size.width) * 100, 0, 100));
      return;
    }
    setCursor(p);
    if (!previous) return;
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 1)
      setPan((old) => ({
        x: clamp(old.x + p.x - previous.x, -10000000, 10000000),
        y: clamp(old.y + p.y - previous.y, -10000000, 10000000),
      }));
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()],
        distance = Math.hypot(a.x - b.x, a.y - b.y),
        old = pinch.current;
      if (old && distance)
        zoomAt((zoom * distance) / old, {
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
        });
      pinch.current = distance;
    }
  }
  function pointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
    pinch.current = null;
    if (draggingDivider.current === e.pointerId) draggingDivider.current = null;
  }
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!source) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect(),
        p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const x = mode === "side" ? p.x % (paneWidth || 1) : p.x;
      const next = clamp(
          Math.round(zoom * Math.exp(-e.deltaY * 0.0015)),
          1,
          100000,
        ),
        ratio = clamp((fit * next) / 100, 0.00001, 32) / scale;
      setActualZoom(null);
      setPan((old) => ({
        x: clamp(
          x - paneWidth / 2 - (x - paneWidth / 2 - old.x) * ratio,
          -10000000,
          10000000,
        ),
        y: clamp(
          p.y - size.height / 2 - (p.y - size.height / 2 - old.y) * ratio,
          -10000000,
          10000000,
        ),
      }));
      setZoom(next);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [source, mode, paneWidth, size.height, zoom, fit, scale, setPan, setZoom]);
  async function screenshot() {
    if (!canvas.current || !source) return;
    canvas.current.toBlob((blob) => {
      if (!blob) {
        setRenderError("Screenshot could not be exported.");
        return;
      }
      const url = URL.createObjectURL(blob),
        a = document.createElement("a");
      a.href = url;
      a.download = "wakefield-view.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "image/png");
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stage.current?.requestFullscreen();
    } catch {
      setRenderError("Fullscreen is unavailable in this browser.");
    }
  }
  const location = cursor ? inspect(cursor) : null;
  const count = bundle?.layers.ships?.features?.length;
  const meanProbability = useMemo(() => {
    const values = bundle?.layers.probability?.grid?.values;
    if (!values) return null;
    let sum = 0,
      count = 0;
    for (const value of values)
      if (value !== null) {
        sum += value;
        count++;
      }
    return count ? sum / count : null;
  }, [bundle]);
  return (
    <div className="sar-workstation">
      <section className="panel workstation-head">
        <label>
          Local scene{" "}
          <select
            value={scene}
            onChange={(e) => {
              setScene(e.target.value);
              setZoom(100);
              setPan({ x: 0, y: 0 });
              setRotation(0);
              setLoadError("");
              setCursor(null);
            }}
          >
            {!scene && <option value="">No scene selected</option>}
            {scene && !options.includes(scene) && (
              <option value={scene}>{scene}</option>
            )}
            {options.map((path) => (
              <option key={path} value={path}>
                {path}
              </option>
            ))}
          </select>
        </label>
        <label className="lab-file">
          Load layer bundle{" "}
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              void importBundle(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {bundleError && <p role="alert">{bundleError}</p>}
      </section>
      <div className="workstation-layout">
        <section className="panel workstation-view">
          <div className="workstation-tools">
            <button onClick={fitView}>Fit</button>
            <button onClick={actualPixels} disabled={!source}>
              1:1
            </button>
            <button
              onClick={() =>
                zoomAt(zoom / 1.5, { x: paneWidth / 2, y: size.height / 2 })
              }
            >
              −
            </button>
            <span>{actual ? "1:1" : `${zoom}%`}</span>
            <button
              onClick={() =>
                zoomAt(zoom * 1.5, { x: paneWidth / 2, y: size.height / 2 })
              }
            >
              +
            </button>
            <button onClick={() => setRotation((r) => (r + 90) % 360)}>
              Rotate {rotation}°
            </button>
            <button onClick={() => void fullscreen()}>
              {full ? "Exit fullscreen" : "Fullscreen"}
            </button>
            <button onClick={() => void screenshot()} disabled={!source}>
              Export PNG
            </button>
          </div>
          <div
            ref={stage}
            className="workstation-stage"
            tabIndex={0}
            aria-label="Raster viewer. Arrow keys pan, plus and minus zoom, zero fits, one shows actual pixels."
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerEnd}
            onPointerCancel={pointerEnd}
            onLostPointerCapture={pointerEnd}
            onPointerLeave={() => {
              if (!pointers.current.size) setCursor(null);
            }}
            onKeyDown={(e) => {
              if (!source || (e.target as HTMLElement).tagName === "INPUT")
                return;
              const moves: Record<string, Point> = {
                ArrowLeft: { x: 40, y: 0 },
                ArrowRight: { x: -40, y: 0 },
                ArrowUp: { x: 0, y: 40 },
                ArrowDown: { x: 0, y: -40 },
              };
              if (moves[e.key]) {
                const d = moves[e.key];
                setPan((p) => ({
                  x: clamp(p.x + d.x, -10000000, 10000000),
                  y: clamp(p.y + d.y, -10000000, 10000000),
                }));
              } else if (e.key === "+" || e.key === "=") zoomAt(zoom * 1.5);
              else if (e.key === "-") zoomAt(zoom / 1.5);
              else if (e.key === "0") fitView();
              else if (e.key === "1") actualPixels();
              else if (e.key.toLowerCase() === "r")
                setRotation((r) => (r + 90) % 360);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <canvas
              ref={canvas}
              aria-label="Scientific raster and layer display"
            />
            {!source && (
              <div className="workstation-empty">
                {loadError ||
                  (scene
                    ? "Loading scene…"
                    : "Extract the SAR archive or select a local scene.")}
              </div>
            )}
            {source && mode === "divider" && (
              <div
                className="divider-handle"
                style={{ left: `${divider}%` }}
                aria-hidden="true"
              >
                ↔
              </div>
            )}
            {source && (mode === "side" || mode === "divider") && (
              <div className="pane-labels">
                <span>{layerNames[left]}</span>
                <span>{layerNames[right]}</span>
              </div>
            )}
            {full && (
              <button
                className="fullscreen-exit"
                onClick={() => void fullscreen()}
              >
                Exit fullscreen
              </button>
            )}
          </div>
          <div className="workstation-readout" aria-live="off">
            {location
              ? `Column ${location.x.toFixed(1)} · Row ${location.y.toFixed(1)}`
              : "Move over the image to inspect pixel coordinates"}
          </div>
          {renderError && <p role="alert">{renderError}</p>}
          <div className="comparison-controls">
            <h2>Comparison</h2>
            <label>
              Mode{" "}
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as Mode)}
              >
                <option value="single">Single view</option>
                <option value="side">Synchronized side by side</option>
                <option value="divider">Draggable divider</option>
                <option value="blend">Overlay blending</option>
                <option value="difference">
                  Annotation / prediction difference
                </option>
              </select>
            </label>
            {mode !== "single" && mode !== "difference" && (
              <div className="comparison-presets">
                <button
                  onClick={() => {
                    setLeft("original");
                    setRight("prediction");
                  }}
                  disabled={!available("prediction")}
                >
                  Original / prediction
                </button>
                <button
                  onClick={() => {
                    setLeft("truth");
                    setRight("prediction");
                  }}
                  disabled={!available("truth") || !available("prediction")}
                >
                  Ground truth / prediction
                </button>
              </div>
            )}
            {mode !== "single" && mode !== "difference" && (
              <>
                <label>
                  Left / base{" "}
                  <select
                    value={left}
                    onChange={(e) => setLeft(e.target.value as LayerId)}
                  >
                    {compareIds.map((id) => (
                      <option key={id} value={id} disabled={!available(id)}>
                        {layerNames[id]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Right / overlay{" "}
                  <select
                    value={right}
                    onChange={(e) => setRight(e.target.value as LayerId)}
                  >
                    {compareIds.map((id) => (
                      <option key={id} value={id} disabled={!available(id)}>
                        {layerNames[id]}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {(mode === "divider" || mode === "blend") && (
              <label>
                {mode === "divider" ? "Divider position" : "Overlay blend"}{" "}
                <input
                  aria-label={
                    mode === "divider" ? "Divider position" : "Overlay blend"
                  }
                  type="range"
                  min="0"
                  max="100"
                  value={divider}
                  onChange={(e) => setDivider(Number(e.target.value))}
                />{" "}
                {divider}%
              </label>
            )}
            {mode !== "single" &&
              mode !== "difference" &&
              (!available(left) || !available(right)) && (
                <p role="status">
                  The selected comparison layer is unavailable for this scene.
                </p>
              )}
            {mode === "difference" && (
              <p>
                {available("error")
                  ? "False positives use the error color; false negatives use the ground-truth color."
                  : "Ground-truth and predicted mask grids are required."}
              </p>
            )}
          </div>
        </section>
        <aside className="workstation-sidebar">
          <section className="panel workstation-settings">
            <h2>Scientific layers</h2>
            {layerIds.map((id) => (
              <div className="layer-setting" key={id}>
                <label>
                  <input
                    type="checkbox"
                    checked={styles[id].visible}
                    disabled={!available(id)}
                    onChange={(e) =>
                      changeStyle(id, { visible: e.target.checked })
                    }
                  />{" "}
                  {layerNames[id]}
                </label>
                {!available(id) && <small>Unavailable</small>}
                <div className="layer-style">
                  <input
                    type="color"
                    aria-label={`${layerNames[id]} color`}
                    value={styles[id].color}
                    onChange={(e) => changeStyle(id, { color: e.target.value })}
                  />
                  <input
                    type="range"
                    aria-label={`${layerNames[id]} opacity`}
                    min="0"
                    max="100"
                    value={Math.round(styles[id].opacity * 100)}
                    onChange={(e) =>
                      changeStyle(id, { opacity: Number(e.target.value) / 100 })
                    }
                  />
                  <span>{Math.round(styles[id].opacity * 100)}%</span>
                </div>
              </div>
            ))}
          </section>
          <section className="panel workstation-settings">
            <h2>Display adjustments</h2>
            <p>
              Display only. Original values and model inputs remain unchanged.
            </p>
            {(
              [
                ["brightness", "Brightness", -100, 100, 1],
                ["contrast", "Contrast", 0.1, 3, 0.1],
                ["gamma", "Gamma", 0.1, 3, 0.1],
                ["low", "Lower percentile", 0, 49, 1],
                ["high", "Upper percentile", 51, 100, 1],
              ] as const
            ).map(([key, label, min, max, step]) => (
              <label className="display-field" key={key}>
                {label} <b>{display[key]}</b>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={
                    key === "brightness" ? display[key] * 100 : display[key]
                  }
                  onChange={(e) =>
                    changeDisplay({
                      [key]:
                        key === "brightness"
                          ? Number(e.target.value) / 100
                          : Number(e.target.value),
                    })
                  }
                />
              </label>
            ))}
            <label className="display-field">
              Band{" "}
              <select
                value={display.band}
                onChange={(e) =>
                  changeDisplay({ band: Number(e.target.value) })
                }
              >
                {Array.from({ length: source?.bands ?? 1 }, (_, i) => (
                  <option key={i} value={i}>
                    Band {i + 1}
                  </option>
                ))}
              </select>
            </label>
            <label className="display-field">
              Color mapping{" "}
              <select
                value={display.mapping}
                onChange={(e) =>
                  changeDisplay({
                    mapping: e.target.value as Display["mapping"],
                  })
                }
              >
                <option value="gray">Grayscale</option>
                <option value="heat">Heat</option>
                <option value="viridis">Viridis</option>
              </select>
            </label>
            <button
              onClick={() => {
                setDisplay(defaultDisplay);
              }}
            >
              Reset display
            </button>
          </section>
          <section className="panel workstation-settings">
            <h2>Scene inspector</h2>
            <dl>
              <dt>Dimensions</dt>
              <dd>
                {source
                  ? `${source.width} × ${source.height} px`
                  : "Unavailable"}
              </dd>
              <dt>Coordinate reference</dt>
              <dd>{source?.crs ?? "Unavailable"}</dd>
              <dt>Pixel spacing</dt>
              <dd>{source?.spacing ?? "Unavailable"}</dd>
              <dt>Ship annotations</dt>
              <dd>{count ?? "Unavailable"}</dd>
              <dt>Mean prediction probability</dt>
              <dd>
                {meanProbability === null
                  ? "Unavailable"
                  : meanProbability.toFixed(3)}
              </dd>
              {Object.entries(bundle?.metadata ?? {}).map(([key, val]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{val}</dd>
                </div>
              ))}
            </dl>
            <p>
              Pixel coordinates use the image origin at the upper left. Layer
              metadata is supplied by the loaded bundle.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

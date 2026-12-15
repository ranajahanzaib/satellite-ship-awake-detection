"use client";

import Image from "next/image";
import Link from "next/link";
import WakeGeometryLab from "./wake-geometry-lab";
import SarWorkstation from "./sar-workstation";
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { pages, readWorkspace, sections, workspaceSearch, type WorkspaceState } from "./workspace-state";

type DatasetStatus = {
  archive: {
    expected_bytes: number;
    downloaded_bytes: number;
    progress_fraction: number;
    complete: boolean;
    checksum_verified: boolean;
  };
  inventory: {
    available: boolean;
    file_count?: number | null;
    extension_counts?: Record<string, number>;
    relationship_counts?: Record<string, number>;
    annotation_schema_sample_count?: number;
    duplicate_group_count?: number;
    corrupt_json_count?: number;
  };
  extracted: boolean;
};

type Scene = {
  path: string;
  bytes: number;
  url: string;
  kind: "image" | "geotiff";
};
type SceneIndex = {
  available: boolean;
  scenes: Scene[];
  scene_count: number;
  omitted_count?: number;
  geotiff_count: number;
};

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let amount = value / 1024;
  let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024;
    unit += 1;
  }
  return `${amount.toFixed(1)} ${units[unit]}`;
}

function Glyph({ name }: { name: string }) {
  const paths: Record<string, string> = {
    Overview: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
    "Scene Atlas": "M3 6 12 2l9 4v12l-9 4-9-4zM3 6l9 4 9-4M12 10v12",
    "Dataset Explorer": "M4 4h16v16H4zM8 8h8M8 12h8M8 16h5",
    "SAR Workstation": "M3 4h18v16H3zM7 8h10M7 12h10M7 16h6",
    "Wake Geometry": "M3 18c4-12 14-12 18 0M4 8h16M12 3v18",
    "Reference Agreement": "M4 19V5m0 14h16M8 15l3-5 3 2 5-7",
    "Model Benchmark": "M4 19V5m0 14h16M8 15v-4m4 4V7m4 8V9",
    Experiments: "M8 3h8m-7 0v6L4 19h16L11 9V3",
    "Error Atlas": "M12 3 2 21h20L12 3zm0 6v5m0 3v.1",
    Methodology: "M5 3h14v18H5zM8 7h8M8 11h8M8 15h5",
  };
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name] ?? paths.Overview} />
    </svg>
  );
}

export default function Home() {
  const [active, setActive] = useState("Overview");
  const [query, setQuery] = useState("");
  const [layers, setLayers] = useState({
    wakes: true,
    hulls: true,
    references: false,
  });
  const [contrast, setContrast] = useState(58);
  const [notice, setNotice] = useState("");
  const [datasetStatus, setDatasetStatus] = useState<DatasetStatus | null>(
    null,
  );
  const [sceneIndex, setSceneIndex] = useState<SceneIndex | null>(null);
  const [selectedScenePath, setSelectedScenePath] = useState("");
  const [sceneDimensions, setSceneDimensions] = useState("");
  const [sceneGeoInfo, setSceneGeoInfo] = useState("");
  const [zoom, setZoom] = useState(100);
  const rasterCanvasRef = useRef<HTMLCanvasElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const shellRef = useRef<HTMLElement>(null);
  const sidebarWidth = useRef<string | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const closeNavRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const searchDialog = useRef<HTMLDialogElement>(null);
  const sheetDialog = useRef<HTMLDialogElement>(null);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [compactViewport, setCompactViewport] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchIndex, setSearchIndex] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [restored, setRestored] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchDistance = useRef<number | null>(null);
  const shortcutPrefix = useRef(false);
  const shortcutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = pages.filter((page) => page.toLowerCase().includes(query.trim().toLowerCase()));
  const workspaceRef = useRef<WorkspaceState>({ page: active, scene: selectedScenePath, zoom, contrast, pan, layers });
  useEffect(() => {
    workspaceRef.current = { page: active, scene: selectedScenePath, zoom, contrast, pan, layers };
  }, [active, selectedScenePath, zoom, contrast, pan, layers]);

  function restoreWorkspace(state: WorkspaceState) {
    setActive(state.page);
    setSelectedScenePath(state.scene);
    setZoom(state.zoom);
    setContrast(state.contrast);
    setLayers(state.layers);
    setPan(state.pan);
    setSceneDimensions("");
    setSceneGeoInfo("");
  }

  function navigate(page: string) {
    if (!pages.includes(page)) return;
    const next = { ...workspaceRef.current, page };
    if (page !== workspaceRef.current.page) {
      window.history.replaceState(null, "", window.location.pathname + workspaceSearch(workspaceRef.current) + window.location.hash);
      window.history.pushState(null, "", window.location.pathname + workspaceSearch(next) + window.location.hash);
      setActive(page);
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    setNotice("");
    setNavOpen(false);
    setSearchOpen(false);
    setQuery("");
  }

  function toggleNavigation() {
    if (window.matchMedia("(max-width: 820px)").matches) setNavOpen((value) => !value);
    else setNavCollapsed((value) => !value);
  }
  const ingestionMessage = !datasetStatus
    ? "Reading the local archive and inventory state…"
    : datasetStatus.archive.checksum_verified
      ? `Archive checksum verified${datasetStatus.inventory.available ? ` · ${datasetStatus.inventory.file_count?.toLocaleString() ?? ""} files inventoried` : " · inventory not yet generated"}.`
      : datasetStatus.archive.complete
        ? "Archive is present; checksum validation is still required before extraction."
        : `SAR archive ${datasetStatus.archive.downloaded_bytes ? "partially downloaded" : "not downloaded"} · ${formatBytes(datasetStatus.archive.downloaded_bytes)} of ${formatBytes(datasetStatus.archive.expected_bytes)}. Resume with make download-data.`;
  const transferPercent = datasetStatus
    ? Math.min(100, datasetStatus.archive.progress_fraction * 100)
    : 0;
  const selectedScene = sceneIndex?.scenes.find(
    (scene) => scene.path === selectedScenePath,
  );
  const selectedSceneUrl = selectedScene?.url;
  const selectedSceneKind = selectedScene?.kind;
  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    const update = () => { setCompactViewport(media.matches); if (!media.matches) setNavOpen(false); };
    media.addEventListener("change", update);
    queueMicrotask(update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) return;
      restoreWorkspace(readWorkspace(window.location.search));
      setRestored(true);
    });
    const onPop = () => {
      restoreWorkspace(readWorkspace(window.location.search));
      setSearchOpen(false);
      setNavOpen(false);
      setSheetOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => { mounted = false; window.removeEventListener("popstate", onPop); };
  }, []);

  useEffect(() => {
    if (!restored) return;
    const timer = setTimeout(() => {
      const search = workspaceSearch({ page: active, scene: selectedScenePath, zoom, contrast, pan, layers });
      const url = window.location.pathname + search + window.location.hash;
      if (url !== window.location.pathname + window.location.search + window.location.hash) {
        window.history.replaceState(null, "", url);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [restored, active, selectedScenePath, zoom, contrast, pan, layers]);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (event.key === "Escape") {
        setNavOpen(false);
        setSearchOpen(false);
        setSheetOpen(false);
        shortcutPrefix.current = false;
        return;
      }
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey || target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
          searchDialog.current?.open || sheetDialog.current?.open) return;
      if (event.key === "/") {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key.toLowerCase() === "g") {
        shortcutPrefix.current = true;
        if (shortcutTimer.current) clearTimeout(shortcutTimer.current);
        shortcutTimer.current = setTimeout(() => { shortcutPrefix.current = false; }, 1000);
      } else if (shortcutPrefix.current) {
        shortcutPrefix.current = false;
        const destinations: Record<string, string> = { o: "Overview", s: "SAR Workstation", d: "Dataset Explorer", w: "Wake Geometry" };
        const destination = destinations[event.key.toLowerCase()];
        if (destination) { event.preventDefault(); navigate(destination); }
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setZoom((value) => Math.min(workspaceRef.current.page === "SAR Workstation" ? 100000 : 300, value + 25));
      } else if (event.key === "-") {
        event.preventDefault();
        setZoom((value) => Math.max(workspaceRef.current.page === "SAR Workstation" ? 1 : 25, value - 25));
      } else if (event.key.toLowerCase() === "b") {
        toggleNavigation();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("keydown", shortcut);
      if (shortcutTimer.current) clearTimeout(shortcutTimer.current);
    };
  }, []);

  useEffect(() => {
    const dialog = searchDialog.current;
    if (!dialog) return;
    if (searchOpen && !dialog.open) { dialog.showModal(); searchRef.current?.focus(); }
    else if (!searchOpen && dialog.open) dialog.close();
  }, [searchOpen]);

  useEffect(() => {
    const dialog = sheetDialog.current;
    if (!dialog) return;
    if (sheetOpen && !dialog.open) dialog.showModal();
    else if (!sheetOpen && dialog.open) dialog.close();
  }, [sheetOpen]);

  useEffect(() => {
    if (!shellRef.current) return;
    const shell = shellRef.current;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const width = navCollapsed ? "64px" : window.matchMedia("(max-width: 1100px)").matches ? "205px" : "244px";
    const previous = sidebarWidth.current;
    sidebarWidth.current = width;
    const tween = previous && previous !== width
      ? gsap.fromTo(shell, { "--sidebar-width": previous }, { "--sidebar-width": width, duration: motion.matches ? 0 : 0.22, ease: "power2.out", overwrite: true })
      : null;
    if (!tween) shell.style.setProperty("--sidebar-width", width);
    const reduce = () => { if (motion.matches) tween?.progress(1); };
    const resize = () => {
      tween?.kill();
      const next = navCollapsed ? "64px" : window.matchMedia("(max-width: 1100px)").matches ? "205px" : "244px";
      sidebarWidth.current = next;
      shell.style.setProperty("--sidebar-width", next);
    };
    motion.addEventListener("change", reduce);
    window.addEventListener("resize", resize);
    return () => {
      tween?.kill();
      motion.removeEventListener("change", reduce);
      window.removeEventListener("resize", resize);
      shell.style.removeProperty("--sidebar-width");
    };
  }, [navCollapsed]);

  useEffect(() => {
    if (!navOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    closeNavRef.current?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !sidebarRef.current) return;
      const elements = [...sidebarRef.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")].filter((element) => element.getClientRects().length);
      const first = elements[0];
      const last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => { document.removeEventListener("keydown", trap); previous?.focus(); };
  }, [navOpen]);

  useEffect(() => {
    if (!contentRef.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tween = gsap.fromTo(contentRef.current, { opacity: 0.8, y: 4 }, { opacity: 1, y: 0, duration: 0.18, ease: "power1.out", clearProps: "opacity,transform" });
    return () => { tween.kill(); };
  }, [active]);

  useEffect(() => {
    if (!navOpen || !shellRef.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tween = gsap.fromTo(shellRef.current.querySelector(".sidebar"), { x: -20, opacity: 0.8 }, { x: 0, opacity: 1, duration: 0.18, clearProps: "opacity,transform" });
    return () => { tween.kill(); };
  }, [navOpen]);

  function pointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!selectedScene) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinchDistance.current = Math.hypot(a.x - b.x, a.y - b.y);
    }
  }

  function pointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) {
      setPan((value) => ({
        x: Math.max(-10000, Math.min(10000, value.x + event.clientX - previous.x)),
        y: Math.max(-10000, Math.min(10000, value.y + event.clientY - previous.y)),
      }));
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const old = pinchDistance.current;
      if (old && distance) setZoom((value) => Math.min(300, Math.max(25, Math.round(value * distance / old))));
      pinchDistance.current = distance;
    }
  }

  function pointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    pinchDistance.current = null;
  }

  function toggleLayer(key: keyof typeof layers, element: HTMLElement) {
    setLayers((old) => ({ ...old, [key]: !old[key] }));
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.fromTo(element.querySelector(".toggle-dot"), { scale: 0.7 }, { scale: 1, duration: 0.2, overwrite: true });
    }
  }
  useEffect(() => {
    if (!selectedSceneUrl || selectedSceneKind !== "geotiff") return;
    const controller = new AbortController();
    const canvas = rasterCanvasRef.current;
    if (!canvas) return;
    void (async () => {
      try {
        const { fromUrl } = await import("geotiff");
        if (controller.signal.aborted) return;
        setSceneDimensions("Reading GeoTIFF…");
        setSceneGeoInfo("");
        const tiff = await fromUrl(selectedSceneUrl, {}, controller.signal);
        const image = await tiff.getImage();
        const sourceWidth = image.getWidth();
        const sourceHeight = image.getHeight();
        const scale = Math.min(1, 1800 / sourceWidth, 1200 / sourceHeight);
        const width = Math.max(1, Math.round(sourceWidth * scale));
        const height = Math.max(1, Math.round(sourceHeight * scale));
        const bands = await image.readRasters({
          samples: [0],
          width,
          height,
          signal: controller.signal,
        });
        const band = Array.isArray(bands) ? bands[0] : bands;
        const values = band as ArrayLike<number>;
        let minimum = Infinity;
        let maximum = -Infinity;
        for (let index = 0; index < values.length; index += 1) {
          const value = values[index];
          if (Number.isFinite(value)) {
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
          }
        }
        if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
          throw new Error("Raster band contains no finite pixel values");
        }
        const bins = new Uint32Array(1024);
        const span = maximum - minimum || 1;
        for (let index = 0; index < values.length; index += 1) {
          const value = values[index];
          if (Number.isFinite(value)) {
            const bin = Math.min(
              1023,
              Math.floor(((value - minimum) / span) * 1023),
            );
            bins[bin] += 1;
          }
        }
        const percentileBin = (fraction: number) => {
          const target = values.length * fraction;
          let count = 0;
          for (let bin = 0; bin < bins.length; bin += 1) {
            count += bins[bin];
            if (count >= target) return bin;
          }
          return bins.length - 1;
        };
        const low = minimum + (percentileBin(0.02) / 1023) * span;
        const high = minimum + (percentileBin(0.98) / 1023) * span;
        const contrastRange = high - low || 1;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas rendering is unavailable");
        const pixels = context.createImageData(width, height);
        for (let index = 0; index < values.length; index += 1) {
          const value = values[index];
          const gray = Number.isFinite(value)
            ? Math.max(
                0,
                Math.min(
                  255,
                  Math.round(((value - low) / contrastRange) * 255),
                ),
              )
            : 0;
          const offset = index * 4;
          pixels.data[offset] = gray;
          pixels.data[offset + 1] = gray;
          pixels.data[offset + 2] = gray;
          pixels.data[offset + 3] = Number.isFinite(value) ? 255 : 0;
        }
        context.putImageData(pixels, 0, 0);
        const geoKeys = image.getGeoKeys();
        const epsg =
          geoKeys?.ProjectedCSTypeGeoKey ?? geoKeys?.GeographicTypeGeoKey;
        const resolution = image.getResolution();
        const resolutionLabel =
          resolution?.length >= 2
            ? `${Math.abs(resolution[0]).toPrecision(4)} × ${Math.abs(resolution[1]).toPrecision(4)} map units / px`
            : "pixel spacing unavailable";
        setSceneDimensions(
          `${sourceWidth.toLocaleString()} × ${sourceHeight.toLocaleString()} px`,
        );
        setSceneGeoInfo(
          `${epsg ? `EPSG:${epsg}` : "CRS unavailable"} · ${resolutionLabel}`,
        );
      } catch (error) {
        if (!controller.signal.aborted) {
          setSceneDimensions("GeoTIFF could not be rendered");
          setNotice(
            error instanceof Error ? error.message : "GeoTIFF decoding failed.",
          );
        }
      }
    })();
    return () => controller.abort();
  }, [selectedSceneUrl, selectedSceneKind]);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch("/api/scenes", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Scene index request failed");
        const index = (await response.json()) as SceneIndex;
        setSceneIndex(index);
        setSelectedScenePath((current) => current || index.scenes[0]?.path || "");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError")
          return;
      }
    };
    void refresh();
    const interval = setInterval(() => void refresh(), 10000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch("/api/dataset/status", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Dataset status request failed");
        setDatasetStatus((await response.json()) as DatasetStatus);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError")
          return;
      }
    };
    void refresh();
    const interval = setInterval(() => void refresh(), 5000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, []);

  return (
    <main ref={shellRef} className={`shell ${navCollapsed ? "nav-collapsed" : ""} ${navOpen ? "nav-open" : ""}`} data-active={active}>
      {navOpen && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setNavOpen(false)} />}
      <aside className="sidebar" ref={sidebarRef} aria-label="Workspace navigation">
        <button ref={closeNavRef} className="close-nav" onClick={() => setNavOpen(false)} aria-label="Close navigation drawer">×</button>
        <Link
          className="brand"
          href="/"
          onClick={(event) => { event.preventDefault(); navigate("Overview"); }}
        >
          <span className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          <span>
            <b>WAKEFIELD</b>
            <small> SAR RESEARCH OBSERVATORY</small>
          </span>
        </Link>
        <div className="side-rule" />
        <button className="search-wrap search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search workspaces">
          <span>⌕</span><span className="search-label">Find a workspace</span><kbd>⌘ K</kbd>
        </button>
        <nav aria-label="Research workspaces">
          {sections.map((section) => {
            const matches = section.items;
            if (!matches.length) return null;
            return (
              <div className="nav-group" key={section.group}>
                <div className="nav-label">{section.group}</div>
                {matches.map((item) => (
                  <button
                    key={item}
                    className={`nav-item ${active === item ? "selected" : ""}`}
                    aria-label={item}
                    aria-current={active === item ? "page" : undefined}
                    onClick={() => navigate(item)}
                  >
                    <Glyph name={item} />
                    <span>{item}</span>
                    {item === "SAR Workstation" && <span className="nav-dot" />}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="sidebar-spacer" />
        <div className="dataset-card">
          <div className="dataset-card-top">
            <span className="status-pulse" /> DATA SOURCE
          </div>
          <b>UEIKAP · Sentinel-1 SAR</b>
          <span>
            Version 1.0 <span className="license">CC BY 4.0</span>
          </span>
          <a
            href="https://doi.org/10.5281/zenodo.18391027"
            target="_blank"
            rel="noreferrer"
          >
            Zenodo record <span>↗</span>
          </a>
        </div>
        <div className="profile">
          <div className="avatar">WF</div>
          <div>
            <b>Research workspace</b>
            <span>Local environment</span>
          </div>
          <span className="more">···</span>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumbs" aria-label="Breadcrumb">
            <button className="nav-toggle" onClick={toggleNavigation} aria-label="Toggle navigation" aria-expanded={compactViewport ? navOpen : !navCollapsed}>☰</button>
            <button className="crumb-home" onClick={() => navigate("Overview")}>Observatory</button>
            <span className="crumb-slash">/</span>
            {active !== "Overview" && active !== "Dataset Explorer" && active !== "Scene Atlas" && active !== "Methodology" && <>
              <span className="crumb-group">{sections.find((section) => (section.items as readonly string[]).includes(active))?.group.toLowerCase()}</span>
              <span className="crumb-slash">/</span>
            </>}
            <b>{active}</b>
          </div>
          <div className="top-actions">
            <span className="system-state">
              <i /> LOCAL RESEARCH MODE
            </span>
            <button
              className="icon-button"
              aria-label="Notifications"
              onClick={() =>
                setNotice("No processing jobs have been registered.")
              }
            >
              ◌
            </button>
            <button
              className="help-button"
              onClick={() => navigate("Methodology")}
            >
              Help &amp; methods <span>↗</span>
            </button>
          </div>
        </header>

        <div className="content" ref={contentRef}>
          <div className="eyebrow">
            <span className="eyebrow-line" /> SENTINEL-1 · SHIP-WAKE GEOMETRY{" "}
            <span className="eyebrow-index">RESEARCH NOTE 001</span>
          </div>
          <div className="heading-row">
            <div>
              <h1>
                {active === "Overview" ? (
                  <>
                    Motion leaves
                    <br />
                    <em>a signature.</em>
                  </>
                ) : (
                  active
                )}
              </h1>
              <p className="intro">
                {active === "Dataset Explorer"
                  ? "Follow the selected UEIKAP release through download, verification, extraction, and schema inventory."
                  : active === "Methodology"
                    ? "Read the measurement conventions and evidence limits that govern every analysis in this workspace."
                    : "Reading motion through the ocean’s surface. Explore how observable wake geometry relates to vessel movement in synthetic aperture radar."}
              </p>
            </div>
            <div className="heading-aside">
              <span className="aside-label">
                {active === "Dataset Explorer"
                  ? "SELECTED RELEASE"
                  : "PRIMARY QUESTION"}
              </span>
              <p>
                {active === "Dataset Explorer"
                  ? "UEIKAP Sentinel-1 SAR subset · version 1.0 · CC BY 4.0"
                  : "How accurately can vessel movement direction be inferred from observable ship-wake geometry?"}
              </p>
              <span className="aside-meta">UEIKAP · SENTINEL-1 SAR SUBSET</span>
            </div>
          </div>

          <div className="status-strip" aria-live="polite">
            <span className="strip-label">
              <i />{" "}
              {datasetStatus?.archive.checksum_verified
                ? "DATASET VERIFIED"
                : "DATASET INGESTION"}
            </span>
            <span className="strip-message">{ingestionMessage}</span>
            <a
              href="https://zenodo.org/records/18391027"
              target="_blank"
              rel="noreferrer"
            >
              Source record ↗
            </a>
          </div>

          {active === "Dataset Explorer" ? (
            <div className="explorer-view">
              <section className="panel transfer-panel">
                <div className="panel-head">
                  <div>
                    <span className="section-kicker">
                      01 / RELEASE ACQUISITION
                    </span>
                    <h2>UEIKAP SAR archive</h2>
                  </div>
                  <span className="pending-pill">
                    <i />
                    {datasetStatus?.archive.checksum_verified
                      ? "CHECKSUM VERIFIED"
                      : datasetStatus?.archive.complete
                        ? "VALIDATION REQUIRED"
                        : "TRANSFER INCOMPLETE"}
                  </span>
                </div>
                <div className="transfer-summary">
                  <div>
                    <span>LOCAL FILE</span>
                    <b>UEIKAP_SAR.zip</b>
                  </div>
                  <div>
                    <span>TRANSFERRED</span>
                    <b>
                      {formatBytes(
                        datasetStatus?.archive.downloaded_bytes ?? 0,
                      )}
                    </b>
                  </div>
                  <div>
                    <span>EXPECTED</span>
                    <b>
                      {formatBytes(
                        datasetStatus?.archive.expected_bytes ?? 1571288093,
                      )}
                    </b>
                  </div>
                  <div>
                    <span>PROGRESS</span>
                    <b>{transferPercent.toFixed(2)}%</b>
                  </div>
                </div>
                <div
                  className="progress-track"
                  role="progressbar"
                  aria-label="SAR archive transfer progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={transferPercent}
                >
                  <span style={{ width: `${transferPercent}%` }} />
                </div>
                <div className="transfer-actions">
                  <span>
                    Published MD5: <code>356148359a9ae6b7ae3d3cec2fb61304</code>
                  </span>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          "make download-data",
                        );
                        setNotice(
                          "Copied `make download-data` to the clipboard.",
                        );
                      } catch {
                        setNotice(
                          "Run `make download-data` in the repository to resume this transfer.",
                        );
                      }
                    }}
                  >
                    Copy resume command <span>↗</span>
                  </button>
                </div>
                <p className="control-note">
                  The optical archive is excluded. The original SAR archive
                  stays under <code>data/raw/</code> and is not added to Git.
                </p>
              </section>
              <section className="panel pipeline-panel">
                <div className="lower-head">
                  <div>
                    <span className="section-kicker">
                      02 / PROCESSING READINESS
                    </span>
                    <h2>From source archive to searchable evidence</h2>
                  </div>
                  <a
                    className="method-link"
                    href="https://zenodo.org/records/18391027"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Zenodo record ↗
                  </a>
                </div>
                <div className="pipeline-list">
                  <div className="pipeline-step">
                    <span
                      className={`step-marker ${datasetStatus?.archive.checksum_verified ? "complete" : "current"}`}
                    >
                      {datasetStatus?.archive.checksum_verified ? "✓" : "01"}
                    </span>
                    <div>
                      <b>Download and verify</b>
                      <p>
                        {datasetStatus?.archive.checksum_verified
                          ? "Published archive checksum verified."
                          : "Resume the transfer; archive validation runs automatically when it completes."}
                      </p>
                    </div>
                    <span className="step-state">
                      {datasetStatus?.archive.checksum_verified
                        ? "COMPLETE"
                        : "IN PROGRESS"}
                    </span>
                  </div>
                  <div className="pipeline-step">
                    <span
                      className={`step-marker ${datasetStatus?.extracted ? "complete" : ""}`}
                    >
                      {datasetStatus?.extracted ? "✓" : "02"}
                    </span>
                    <div>
                      <b>Safe extraction</b>
                      <p>
                        {datasetStatus?.extracted
                          ? "Archive extracted to the local source-data directory."
                          : "Runs only after the archive passes its published checksum."}
                      </p>
                    </div>
                    <span className="step-state">
                      {datasetStatus?.extracted ? "COMPLETE" : "WAITING"}
                    </span>
                  </div>
                  <div className="pipeline-step">
                    <span
                      className={`step-marker ${datasetStatus?.inventory.available ? "complete" : ""}`}
                    >
                      {datasetStatus?.inventory.available ? "✓" : "03"}
                    </span>
                    <div>
                      <b>Schema and file audit</b>
                      <p>
                        {datasetStatus?.inventory.available
                          ? `${datasetStatus.inventory.file_count?.toLocaleString() ?? "—"} files inventoried; ${datasetStatus.inventory.annotation_schema_sample_count ?? 0} JSON annotation schemas sampled.`
                          : "Image, annotation, GeoTIFF, and AIS relationships have not been measured yet."}
                      </p>
                    </div>
                    <span className="step-state">
                      {datasetStatus?.inventory.available
                        ? "COMPLETE"
                        : "WAITING"}
                    </span>
                  </div>
                </div>
                <div className="command-row">
                  <code>make extract-data</code>
                  <code>make audit-data</code>
                  <span>Run after checksum validation.</span>
                </div>
              </section>
              <section className="panel inventory-panel">
                <div className="lower-head">
                  <div>
                    <span className="section-kicker">
                      03 / MEASURED INVENTORY
                    </span>
                    <h2>Observed file composition</h2>
                  </div>
                  <span className="pending-pill">
                    <i />
                    {datasetStatus?.inventory.available
                      ? "AUDITED"
                      : "NOT AUDITED"}
                  </span>
                </div>
                {datasetStatus?.inventory.available ? (
                  <div className="metrics-grid">
                    {Object.entries(
                      datasetStatus.inventory.extension_counts ?? {},
                    ).map(([extension, count]) => (
                      <div className="metric" key={extension}>
                        <span>{extension.toUpperCase()}</span>
                        <b>{count.toLocaleString()}</b>
                        <small>files inventoried</small>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="control-note">
                    No archive-derived file counts or annotation fields are
                    shown until extraction and audit produce a local inventory.
                  </p>
                )}
              </section>
            </div>
          ) : active === "Methodology" ? (
            <div className="methodology-view">
              <section className="panel method-panel">
                <span className="section-kicker">01 / ANGULAR CONVENTIONS</span>
                <h2>Orientation is not direction</h2>
                <p>
                  A mask-derived principal axis is <b>axial</b>: orientations
                  180° apart describe the same line. It does not identify which
                  end is the vessel’s direction of travel. The geometry engine
                  returns that ambiguity explicitly.
                </p>
                <div className="equation-row">
                  <code>axial error: wrap₁₈₀(estimate − reference)</code>
                  <code>directed error: wrap₃₆₀(estimate − reference)</code>
                </div>
              </section>
              <section className="panel method-panel">
                <span className="section-kicker">
                  02 / REFERENCE QUANTITIES
                </span>
                <h2>Heading and course over ground stay separate</h2>
                <p>
                  AIS heading describes vessel bow orientation; course over
                  ground describes motion over the Earth. Neither is
                  interchangeable with a wake axis. Evaluations against UEIKAP
                  AIS records are reported as <b>reference agreement</b>, with
                  potential annotation dependence disclosed.
                </p>
              </section>
              <section className="panel method-panel">
                <span className="section-kicker">03 / THEORETICAL CONTEXT</span>
                <h2>Kelvin geometry is a reference model</h2>
                <p>
                  The idealized Kelvin wake half-angle of approximately 19.47°
                  applies under specific assumptions. It is not a universal
                  property of observed SAR wakes and is not used here to
                  manufacture measurements or force a direction.
                </p>
                <div className="equation-row">
                  <a
                    className="method-link"
                    href="https://doi.org/10.5281/zenodo.18391027"
                    target="_blank"
                    rel="noreferrer"
                  >
                    UEIKAP dataset record ↗
                  </a>
                  <a
                    className="method-link"
                    href="https://doi.org/10.1016/j.apor.2026.105245"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Associated research paper ↗
                  </a>
                </div>
              </section>
            </div>
          ) : active === "SAR Workstation" ? (
            <SarWorkstation scenes={sceneIndex?.scenes ?? []} scene={selectedScenePath} setScene={setSelectedScenePath}
              zoom={zoom} setZoom={setZoom} pan={pan} setPan={setPan} layers={layers} setLayers={setLayers} />
          ) : active === "Wake Geometry" ? (
            <WakeGeometryLab />
          ) : ["Reference Agreement", "Model Benchmark", "Experiments", "Error Atlas"].includes(active) ? (
            <section className="panel method-panel">
              <span className="section-kicker">WORKSPACE STATUS</span>
              <h2>View not yet available</h2>
              <p>This workspace has no registered view or measured results yet.</p>
              <button className="full-link" onClick={() => navigate("SAR Workstation")}>Open SAR Workstation <span>→</span></button>
            </section>
          ) : (
            <>
              <div className="workspace-grid">
                <section className="image-panel panel">
                  <div className="panel-head">
                    <div>
                      <span className="section-kicker">
                        01 / IMAGE INSPECTION
                      </span>
                      <h2>Scene workspace</h2>
                    </div>
                    <div className="view-tools">
                      <button title="Fit to view" onClick={() => { setZoom(100); setPan({ x: 0, y: 0 }); }}>
                        ⌗
                      </button>
                      <button
                        title="Zoom in"
                        onClick={() =>
                          setZoom((value) => Math.min(value + 25, 300))
                        }
                      >
                        ＋
                      </button>
                      <button
                        title="Export view"
                        onClick={() =>
                          setNotice(
                            selectedScene
                              ? "Use the scene source link in the inspector to open the original image."
                              : "No inspected raster is available to export yet.",
                          )
                        }
                      >
                        ↥
                      </button>
                      <span className="tool-divider" />
                      <span className="zoom-readout">
                        {selectedScene ? `${zoom}%` : "— %"}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`raster-stage ${selectedScene ? "has-scene" : ""}`}
                    onPointerDown={pointerDown}
                    onPointerMove={pointerMove}
                    onPointerUp={pointerEnd}
                    onPointerCancel={pointerEnd}
                    onLostPointerCapture={pointerEnd}
                    aria-label="Scene image viewer"
                  >
                    <div className="raster-grid" />
                    <div className="raster-crosshair horizontal" />
                    <div className="raster-crosshair vertical" />
                    {selectedScene ? (
                      <div className="scene-image-wrap">
                        {selectedScene.kind === "geotiff" ? (
                          <canvas
                            ref={rasterCanvasRef}
                            className="scene-image"
                            aria-label={`Rendered SAR GeoTIFF ${selectedScene.path}`}
                            style={{
                              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom / 100})`,
                              filter: `contrast(${contrast / 58})`,
                            }}
                          />
                        ) : (
                          <Image
                            className="scene-image"
                            src={selectedScene.url}
                            alt={`SAR scene ${selectedScene.path}`}
                            fill
                            unoptimized
                            sizes="(max-width: 980px) 100vw, 70vw"
                            style={{
                              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom / 100})`,
                              filter: `contrast(${contrast / 58})`,
                            }}
                            onLoad={(event) => {
                              const { naturalWidth, naturalHeight } =
                                event.currentTarget;
                              setSceneDimensions(
                                `${naturalWidth} × ${naturalHeight} px`,
                              );
                            }}
                            onError={() =>
                              setNotice(
                                "This local scene could not be decoded as a browser image.",
                              )
                            }
                          />
                        )}
                        <span className="scene-caption">
                          {selectedScene.path}
                        </span>
                      </div>
                    ) : (
                      <div className="raster-empty">
                        <div className="radar-icon">
                          <span />
                          <span />
                          <span />
                        </div>
                        <div className="empty-label">
                          {sceneIndex?.geotiff_count
                            ? "SELECT A LOCAL GEOTIFF RASTER"
                            : "NO BROWSER-READY SCENES FOUND"}
                        </div>
                        <p>
                          {sceneIndex?.geotiff_count
                            ? `${sceneIndex.geotiff_count} GeoTIFF raster${sceneIndex.geotiff_count === 1 ? "" : "s"} indexed. Choose a scene below to render its first band in pixel coordinates.`
                            : "Download, verify, and extract the UEIKAP SAR archive to browse local image chips."}
                        </p>
                        <span className="empty-source">
                          UEIKAP · DATASET VERSION 1.0
                        </span>
                      </div>
                    )}
                    <span className="coord coord-tl">
                      PIXELS{" "}
                      <b>
                        {selectedScene ? sceneDimensions || "LOADING" : "—"}
                      </b>
                    </span>
                    <span className="coord coord-tr">
                      SCENE{" "}
                      <b>{selectedScene ? "LOCAL IMAGE" : "UNSELECTED"}</b>
                    </span>
                    <span className="coord coord-bl">
                      AZIMUTH <b>—</b>
                    </span>
                    <span className="coord coord-br">
                      PIXEL SPACING <b>NOT READ</b>
                    </span>
                    <div className="scale">
                      <i />
                      <span>
                        {selectedScene?.kind === "geotiff"
                          ? sceneGeoInfo || "READING RASTER METADATA"
                          : selectedScene
                            ? "PIXEL VIEW · GEOREFERENCE NOT READ"
                            : "NO GEOREFERENCE"}
                      </span>
                    </div>
                  </div>
                  <div className="scene-picker-row">
                    <label htmlFor="scene-select">LOCAL SCENE</label>
                    <select
                      id="scene-select"
                      value={selectedScenePath}
                      onChange={(event) => {
                        setSelectedScenePath(event.target.value);
                        setSceneDimensions("");
                        setSceneGeoInfo("");
                        setZoom(100);
                        setPan({ x: 0, y: 0 });
                      }}
                      disabled={!sceneIndex?.scenes.length}
                    >
                      {selectedScenePath && sceneIndex && !selectedScene && (
                        <option value={selectedScenePath}>Requested scene unavailable</option>
                      )}
                      {sceneIndex?.scenes.length ? (
                        sceneIndex.scenes.map((scene) => (
                          <option key={scene.path} value={scene.path}>
                            {scene.kind === "geotiff"
                              ? "[GeoTIFF] "
                              : "[Image] "}
                            {scene.path}
                          </option>
                        ))
                      ) : (
                        <option value="">
                          {sceneIndex
                            ? "No browser-ready images indexed"
                            : "Indexing local dataset…"}
                        </option>
                      )}
                    </select>
                    {sceneIndex?.omitted_count ? (
                      <span>{sceneIndex.omitted_count} more omitted</span>
                    ) : null}
                  </div>
                  <button className="mobile-controls-trigger" onClick={() => setSheetOpen(true)}>Display controls <span>↑</span></button>
                  <div className="layer-bar">
                    <div className="layer-title">
                      DISPLAY LAYERS <span>·</span>
                    </div>
                    {(
                      [
                        ["wakes", "Wake annotations", "teal"],
                        ["hulls", "Ship hulls", "violet"],
                        ["references", "AIS references", "amber"],
                      ] as const
                    ).map(([key, label, color]) => (
                      <button
                        key={key}
                        aria-pressed={layers[key]}
                        className={`layer-toggle ${layers[key] ? "on" : ""}`}
                        onClick={(event) => toggleLayer(key, event.currentTarget)}
                      >
                        <span className={`layer-swatch ${color}`} />
                        {label}
                        <span className="toggle-dot" />
                      </button>
                    ))}
                  </div>
                </section>

                <aside className="inspector panel">
                  <div className="panel-head">
                    <div>
                      <span className="section-kicker">SCENE INSPECTOR</span>
                      <h2>Evidence &amp; context</h2>
                    </div>
                  </div>
                  <div className="scene-state">
                    <div className="state-icon">◎</div>
                    <div>
                      <b>{selectedScene ? "Scene selected" : "No scene selected"}</b>
                      <span>
                        {selectedScene ? "Inspect the local image and available metadata." : "Choose an indexed sample to inspect its evidence."}
                      </span>
                    </div>
                  </div>
                  <div className="inspector-section">
                    <div className="inspector-title">OBSERVATION</div>
                    <div className="detail-row">
                      <span>Acquisition</span>
                      <b>{selectedScene ? "Local image" : "Not inspected"}</b>
                    </div>
                    <div className="detail-row">
                      <span>Dimensions</span>
                      <b>{sceneDimensions || "—"}</b>
                    </div>
                    <div className="detail-row">
                      <span>Polarization</span>
                      <b>—</b>
                    </div>
                    <div className="detail-row">
                      <span>Pixel spacing</span>
                      <b>
                        {selectedScene?.kind === "geotiff"
                          ? sceneGeoInfo.split(" · ").at(-1)
                          : "—"}
                      </b>
                    </div>
                    {selectedScene?.kind === "geotiff" && (
                      <div className="detail-row">
                        <span>Coordinate reference</span>
                        <b>{sceneGeoInfo.split(" · ")[0] || "Reading"}</b>
                      </div>
                    )}
                  </div>
                  <div className="inspector-section">
                    <div className="inspector-title">
                      MEASUREMENTS{" "}
                      <span className="not-run">NOT EVALUATED</span>
                    </div>
                    <div className="measurement">
                      <span>Wake axis</span>
                      <b>
                        — <small>°</small>
                      </b>
                      <i>Undirected orientation</i>
                    </div>
                    <div className="measurement">
                      <span>Movement direction</span>
                      <b>—</b>
                      <i>Requires directional evidence</i>
                    </div>
                  </div>
                  <div className="inspector-section reference-note">
                    <div className="inspector-title">
                      REFERENCE INTERPRETATION
                    </div>
                    <p>
                      {selectedScene ? (
                        "This image is shown in pixel coordinates. Georeferencing, annotations, AIS records, and measurements have not been reconciled for this scene."
                      ) : (
                        <>
                          A wake mask can support an <b>axial orientation</b>{" "}
                          with 180° ambiguity. AIS heading and course over
                          ground are distinct references; neither is available
                          before the dataset schema is audited.
                        </>
                      )}
                    </p>
                  </div>
                  {selectedScene && (
                    <a
                      className="full-link"
                      href={selectedScene.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open original image <span>↗</span>
                    </a>
                  )}
                  <button
                    className="full-link"
                    onClick={() => navigate("Wake Geometry")}
                  >
                    Open geometry laboratory <span>→</span>
                  </button>
                </aside>
              </div>

              <div className="lower-grid">
                <section className="panel dataset-panel">
                  <div className="lower-head">
                    <div>
                      <span className="section-kicker">
                        02 / RESEARCH MATERIAL
                      </span>
                      <h2>Dataset at a glance</h2>
                    </div>
                    <span className="pending-pill">
                      <i /> AUDIT PENDING
                    </span>
                  </div>
                  <div className="metrics-grid">
                    <div className="metric">
                      <span>IMAGE CHIPS</span>
                      <b>—</b>
                      <small>awaiting inventory</small>
                    </div>
                    <div className="metric">
                      <span>ANNOTATED WAKES</span>
                      <b>—</b>
                      <small>awaiting schema audit</small>
                    </div>
                    <div className="metric">
                      <span>AIS REFERENCES</span>
                      <b>—</b>
                      <small>coverage not measured</small>
                    </div>
                    <div className="metric">
                      <span>EVALUATED RUNS</span>
                      <b>0</b>
                      <small>no runs registered</small>
                    </div>
                  </div>
                  <div className="dataset-footer">
                    <span>
                      Dataset characteristics are measured locally from the
                      selected release.
                    </span>
                    <button onClick={() => navigate("Dataset Explorer")}>
                      Open dataset explorer <span>→</span>
                    </button>
                  </div>
                </section>
                <section className="panel conditions-panel">
                  <div className="lower-head">
                    <div>
                      <span className="section-kicker">
                        03 / DISPLAY CONTROLS
                      </span>
                      <h2>Image rendering</h2>
                    </div>
                    <span className="display-only">DISPLAY ONLY</span>
                  </div>
                  <div className="slider-label">
                    <span>Contrast stretch</span>
                    <b>{contrast}%</b>
                  </div>
                  <input
                    className="contrast-slider"
                    aria-label="Display contrast"
                    type="range"
                    min="0"
                    max="100"
                    value={contrast}
                    style={{
                      background: `linear-gradient(90deg,var(--teal) ${contrast}%,#34444c ${contrast}%)`,
                    }}
                    onChange={(e) => setContrast(Number(e.target.value))}
                  />
                  <p className="control-note">
                    Adjustments will change only the image display. Original
                    pixel values and model inputs remain unchanged.
                  </p>
                  <div className="condition-foot">
                    <span>Percentile clip</span>
                    <b>Awaiting raster statistics</b>
                  </div>
                </section>
              </div>
            </>
          )}

          <footer className="page-footer">
            <span>
              WAKEFIELD <i>·</i> READING MOTION THROUGH THE OCEAN’S SURFACE
            </span>
            <span>
              RESEARCH INTERFACE <b>0.1.0</b>
            </span>
          </footer>
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button
                aria-label="Dismiss notification"
                onClick={() => setNotice("")}
              >
                ×
              </button>
            </div>
          )}
        </div>
      </section>
      <dialog ref={searchDialog} className="workspace-dialog" onCancel={() => setSearchOpen(false)} onClose={() => { setSearchOpen(false); setQuery(""); setSearchIndex(0); }}>
        <div className="dialog-heading"><h2>Search workspaces</h2><button onClick={() => setSearchOpen(false)} aria-label="Close search">×</button></div>
        <input
          ref={searchRef}
          value={query}
          placeholder="Search all workspaces"
          aria-label="Search all workspaces"
          role="combobox"
          aria-expanded="true"
          aria-controls="workspace-results"
          aria-activedescendant={shown.length ? `workspace-result-${Math.min(searchIndex, shown.length - 1)}` : undefined}
          onChange={(event) => { setQuery(event.target.value); setSearchIndex(0); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setSearchIndex((index) => Math.max(0, Math.min(shown.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))));
            } else if (event.key === "Enter" && shown[searchIndex]) {
              event.preventDefault();
              navigate(shown[searchIndex]);
            }
          }}
        />
        <div id="workspace-results" role="listbox" aria-label="Workspace results" className="search-results">
          {shown.map((page, index) => <button key={page} id={`workspace-result-${index}`} role="option" aria-selected={index === searchIndex} onMouseEnter={() => setSearchIndex(index)} onClick={() => navigate(page)}><Glyph name={page} />{page}</button>)}
          {!shown.length && <p>No matching workspaces.</p>}
        </div>
        <p className="shortcut-help">⌘/Ctrl K search · / search · B navigation · G then O, S, D or W to navigate · +/− zoom</p>
      </dialog>
      <dialog ref={sheetDialog} className="controls-sheet" onCancel={() => setSheetOpen(false)} onClose={() => setSheetOpen(false)}>
        <div className="dialog-heading"><h2>Display controls</h2><button onClick={() => setSheetOpen(false)} aria-label="Close display controls">×</button></div>
        <div className="sheet-tools">
          <button onClick={() => { setZoom(100); setPan({ x: 0, y: 0 }); }}>Fit to view</button>
          <button onClick={() => setZoom((value) => Math.max(25, value - 25))}>−</button>
          <span>{zoom}%</span>
          <button onClick={() => setZoom((value) => Math.min(300, value + 25))}>+</button>
        </div>
        <div className="sheet-layers">
          {([["wakes", "Wake annotations"], ["hulls", "Ship hulls"], ["references", "AIS references"]] as const).map(([key, label]) =>
            <button key={key} className={`layer-toggle ${layers[key] ? "on" : ""}`} aria-pressed={layers[key]} onClick={(event) => toggleLayer(key, event.currentTarget)}>{label}<span className="toggle-dot" /></button>
          )}
        </div>
        <label className="slider-label" htmlFor="sheet-contrast">Display contrast <b>{contrast}%</b></label>
        <input id="sheet-contrast" type="range" min="0" max="100" value={contrast} onChange={(event) => setContrast(Number(event.target.value))} />
        <p className="control-note">Display adjustments leave original pixel values unchanged.</p>
      </dialog>
    </main>
  );
}

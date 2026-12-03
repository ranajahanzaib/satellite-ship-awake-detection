"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";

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

const sections = [
  {
    group: "OBSERVATORY",
    items: ["Overview", "Scene Atlas", "Dataset Explorer"],
  },
  {
    group: "ANALYSIS",
    items: ["SAR Workstation", "Wake Geometry", "Reference Agreement"],
  },
  {
    group: "RESEARCH",
    items: ["Model Benchmark", "Experiments", "Error Atlas", "Methodology"],
  },
];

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
  const pages = useMemo(() => sections.flatMap((section) => section.items), []);
  const shown = pages.filter((page) =>
    page.toLowerCase().includes(query.toLowerCase()),
  );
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
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === "Escape") searchRef.current?.blur();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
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
        setSelectedScenePath((current) =>
          index.scenes.some((scene) => scene.path === current)
            ? current
            : (index.scenes[0]?.path ?? ""),
        );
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
    <main className="shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#overview"
          onClick={() => setActive("Overview")}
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
        </a>
        <div className="side-rule" />
        <div className="search-wrap">
          <span>⌕</span>
          <input
            ref={searchRef}
            aria-label="Search sections"
            placeholder="Find a workspace"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>⌘ K</kbd>
        </div>
        <nav aria-label="Research workspaces">
          {sections.map((section) => {
            const matches = section.items.filter((item) =>
              shown.includes(item),
            );
            if (!matches.length) return null;
            return (
              <div className="nav-group" key={section.group}>
                <div className="nav-label">{section.group}</div>
                {matches.map((item) => (
                  <button
                    key={item}
                    className={`nav-item ${active === item ? "selected" : ""}`}
                    onClick={() => {
                      setActive(item);
                      setNotice("");
                    }}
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
          <div className="breadcrumbs">
            <span>Observatory</span>
            <span className="crumb-slash">/</span>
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
              onClick={() => setActive("Methodology")}
            >
              Help &amp; methods <span>↗</span>
            </button>
          </div>
        </header>

        <div className="content">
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
                      <button title="Fit to view" onClick={() => setZoom(100)}>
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
                              transform: `scale(${zoom / 100})`,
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
                              transform: `scale(${zoom / 100})`,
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
                      }}
                      disabled={!sceneIndex?.scenes.length}
                    >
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
                        onClick={() =>
                          setLayers((old) => ({ ...old, [key]: !old[key] }))
                        }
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
                    <button className="more-button" aria-label="More options">
                      ···
                    </button>
                  </div>
                  <div className="scene-state">
                    <div className="state-icon">◎</div>
                    <div>
                      <b>No scene selected</b>
                      <span>
                        Choose an indexed sample to inspect its evidence.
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
                    onClick={() => setActive("Wake Geometry")}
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
                    <button onClick={() => setActive("Dataset Explorer")}>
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
    </main>
  );
}

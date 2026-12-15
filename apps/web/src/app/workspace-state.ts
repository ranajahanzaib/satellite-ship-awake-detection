export const sections = [
  { group: "OBSERVATORY", items: ["Overview", "Scene Atlas", "Dataset Explorer"] },
  { group: "ANALYSIS", items: ["SAR Workstation", "Wake Geometry", "Reference Agreement"] },
  { group: "RESEARCH", items: ["Model Benchmark", "Experiments", "Error Atlas", "Methodology"] },
] as const;

export const pages: readonly string[] = sections.flatMap((section) => [...section.items]);
export type Layers = { wakes: boolean; hulls: boolean; references: boolean };
export type WorkspaceState = {
  page: string;
  scene: string;
  zoom: number;
  contrast: number;
  pan: { x: number; y: number };
  layers: Layers;
};

export const defaultWorkspace: WorkspaceState = {
  page: "Overview",
  scene: "",
  zoom: 100,
  contrast: 58,
  pan: { x: 0, y: 0 },
  layers: { wakes: true, hulls: true, references: false },
};

const slugs = new Map(pages.map((page) => [page, page.toLowerCase().replaceAll(" ", "-")]));

function bounded(value: string | null, fallback: number, min: number, max: number) {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : fallback;
}

export function readWorkspace(search: string): WorkspaceState {
  const params = new URLSearchParams(search);
  const page = pages.find((item) => slugs.get(item) === params.get("view")) ?? defaultWorkspace.page;
  const layerNames = params.get("layers");
  const enabled = new Set(layerNames?.split(",") ?? []);
  return {
    page,
    scene: (params.get("scene") ?? "").slice(0, 2048),
    zoom: bounded(params.get("zoom"), 100, page === "SAR Workstation" ? 1 : 25, page === "SAR Workstation" ? 100000 : 300),
    contrast: bounded(params.get("contrast"), 58, 0, 100),
    pan: { x: bounded(params.get("x"), 0, page === "SAR Workstation" ? -10000000 : -10000, page === "SAR Workstation" ? 10000000 : 10000), y: bounded(params.get("y"), 0, page === "SAR Workstation" ? -10000000 : -10000, page === "SAR Workstation" ? 10000000 : 10000) },
    layers: layerNames === null ? { ...defaultWorkspace.layers } : {
      wakes: enabled.has("wakes"),
      hulls: enabled.has("hulls"),
      references: enabled.has("references"),
    },
  };
}

export function workspaceSearch(state: WorkspaceState): string {
  const params = new URLSearchParams();
  if (state.page !== defaultWorkspace.page && slugs.has(state.page)) params.set("view", slugs.get(state.page)!);
  if (state.scene) params.set("scene", state.scene);
  if (state.zoom !== 100) params.set("zoom", String(state.zoom));
  if (state.contrast !== 58) params.set("contrast", String(state.contrast));
  if (Math.round(state.pan.x)) params.set("x", String(Math.round(state.pan.x)));
  if (Math.round(state.pan.y)) params.set("y", String(Math.round(state.pan.y)));
  const keys = ["wakes", "hulls", "references"] as const;
  if (keys.some((key) => state.layers[key] !== defaultWorkspace.layers[key])) {
    params.set("layers", keys.filter((key) => state.layers[key]).join(","));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

import { readdir, stat } from "node:fs/promises";
import path from "node:path";

const repositoryRoot = path.resolve(process.cwd(), "../..");
const datasetRoot = path.join(repositoryRoot, "data/raw/UEIKAP_dataset_SAR");
const browserImageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const rasterExtensions = new Set([".tif", ".tiff"]);
const MAX_SCENES = 1000;

type SceneFile = { path: string; bytes: number; kind: "image" | "geotiff" };

async function walk(directory: string, relative = ""): Promise<SceneFile[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: SceneFile[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const child = path.join(directory, entry.name);
    const rel = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(child, rel)));
    } else if (entry.isFile()) {
      const extension = path.extname(entry.name).toLowerCase();
      if (
        browserImageExtensions.has(extension) ||
        rasterExtensions.has(extension)
      ) {
        files.push({
          path: rel,
          bytes: (await stat(child)).size,
          kind: rasterExtensions.has(extension) ? "geotiff" : "image",
        });
      }
    }
  }
  return files;
}

export async function GET() {
  try {
    const files = await walk(datasetRoot);
    const scenes = files
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, MAX_SCENES)
      .map((file) => ({
        ...file,
        url: `/api/scenes/file/${file.path
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`,
      }));
    return Response.json(
      {
        available: true,
        scenes,
        scene_count: scenes.length,
        omitted_count: Math.max(0, files.length - scenes.length),
        geotiff_count: files.filter((file) => file.kind === "geotiff").length,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return Response.json(
        { available: false, scenes: [], scene_count: 0, geotiff_count: 0 },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    console.error("Unable to index local scenes", error);
    return Response.json(
      { error: "Scene index is unavailable." },
      { status: 500 },
    );
  }
}

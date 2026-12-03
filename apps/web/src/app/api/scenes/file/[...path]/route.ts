import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

const datasetRoot = path.resolve(
  process.cwd(),
  "../../data/raw/UEIKAP_dataset_SAR",
);
const mimeTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await context.params;
  if (
    !segments.length ||
    segments.some((segment) => segment === ".." || segment.includes("\\"))
  ) {
    return new Response("Not found", { status: 404 });
  }
  const filePath = path.resolve(datasetRoot, ...segments);
  if (!filePath.startsWith(`${datasetRoot}${path.sep}`)) {
    return new Response("Not found", { status: 404 });
  }
  const mimeType = mimeTypes[path.extname(filePath).toLowerCase()];
  if (!mimeType)
    return new Response("Unsupported scene format", { status: 415 });
  try {
    const [realRoot, realFile] = await Promise.all([
      realpath(datasetRoot),
      realpath(filePath),
    ]);
    if (!realFile.startsWith(`${realRoot}${path.sep}`)) {
      return new Response("Not found", { status: 404 });
    }
    const info = await stat(filePath);
    if (!info.isFile()) return new Response("Not found", { status: 404 });
    const range = _request.headers.get("range");
    let start = 0;
    let end = info.size - 1;
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!match) return new Response("Invalid range", { status: 416 });
      start = Number(match[1]);
      if (match[2]) end = Number(match[2]);
      if (start >= info.size || end < start) {
        return new Response("Range not satisfiable", {
          status: 416,
          headers: { "Content-Range": `bytes */${info.size}` },
        });
      }
      end = Math.min(end, info.size - 1);
    }
    return new Response(
      Readable.toWeb(
        createReadStream(filePath, { start, end }),
      ) as ReadableStream,
      {
        status: range ? 206 : 200,
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(end - start + 1),
          "Cache-Control": "private, max-age=300",
          "X-Content-Type-Options": "nosniff",
          "Accept-Ranges": "bytes",
          ...(range
            ? { "Content-Range": `bytes ${start}-${end}/${info.size}` }
            : {}),
        },
      },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return new Response("Not found", { status: 404 });
    }
    throw error;
  }
}

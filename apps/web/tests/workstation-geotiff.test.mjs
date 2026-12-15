import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeArrayBuffer } from "geotiff";
import { openRaster } from "../src/app/workstation-raster.ts";

test("reads a real GeoTIFF through range requests and selects a pixel window", async () => {
  const bytes = Buffer.from(
    writeArrayBuffer(
      Array.from({ length: 16 }, (_, i) => i + 1),
      {
        width: 4,
        height: 4,
        GeographicTypeGeoKey: 4326,
        ModelPixelScale: [1, 1, 0],
        ModelTiepoint: [0, 0, 0, 0, 0, 0],
      },
    ),
  );
  // A baseline TIFF without the georeferencing tags added by the writer.
  const tags = [
    [256, 4, 4],
    [257, 4, 4],
    [258, 3, 8],
    [259, 3, 1],
    [262, 3, 1],
    [273, 4, 122],
    [277, 3, 1],
    [278, 4, 4],
    [279, 4, 16],
  ];
  const plain = Buffer.alloc(138);
  plain.write("II");
  plain.writeUInt16LE(42, 2);
  plain.writeUInt32LE(8, 4);
  plain.writeUInt16LE(tags.length, 8);
  tags.forEach(([tag, type, value], index) => {
    const offset = 10 + index * 12;
    plain.writeUInt16LE(tag, offset);
    plain.writeUInt16LE(type, offset + 2);
    plain.writeUInt32LE(1, offset + 4);
    if (type === 3) plain.writeUInt16LE(value, offset + 8);
    else plain.writeUInt32LE(value, offset + 8);
  });
  for (let i = 0; i < 16; i++) plain[122 + i] = i + 1;
  const server = createServer((req, res) => {
    const data = req.url.includes("plain.tif") ? plain : bytes;
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    if (!match) {
      res.writeHead(200, { "Content-Length": data.length });
      res.end(data);
      return;
    }
    const start = Number(match[1]),
      end = Math.min(
        data.length - 1,
        match[2] ? Number(match[2]) : data.length - 1,
      );
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${data.length}`,
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
    });
    res.end(data.subarray(start, end + 1));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const originalFetch = globalThis.fetch;
  const origin = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = (url, options) =>
    originalFetch(
      typeof url === "string" && url.startsWith("/") ? origin + url : url,
      options,
    );
  try {
    const source = await openRaster("scene.tif", new AbortController().signal);
    assert.equal(source.width, 4);
    assert.equal(source.height, 4);
    assert.equal(source.crs, "EPSG:4326");
    const values = await source.read(
      { x: 1, y: 1, width: 2, height: 2, cols: 2, rows: 2 },
      0,
    );
    assert.deepEqual([...values], [6, 7, 10, 11]);
    source.close();
    const plainSource = await openRaster(
      "plain.tif",
      new AbortController().signal,
    );
    assert.equal(plainSource.spacing, "Unavailable");
    assert.equal(plainSource.crs, "Unavailable");
    plainSource.close();
  } finally {
    globalThis.fetch = originalFetch;
    server.closeAllConnections();
    server.close();
  }
});

"""End-to-end checks using small, explicitly synthetic raster fixtures."""
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import from_origin

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import workflow


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.output = self.root / "output"
        self.manifest = self.root / "scenes.json"
        self.rows = []
        for i in range(3):
            image = (np.arange(16, dtype="uint16").reshape(4, 4) + i * 20)
            mask = (image % 20 >= 8).astype("uint8")
            for name, array in ((f"image-{i}.tif", image), (f"mask-{i}.tif", mask)):
                with rasterio.open(self.root / name, "w", driver="GTiff", width=4, height=4,
                                   count=1, dtype=array.dtype, crs="EPSG:4326",
                                   transform=from_origin(10, 20, 1, 1)) as dst:
                    dst.write(array, 1)
            self.rows.append({"scene_id": f"scene-{i}", "acquisition_id": f"acq-{i}",
                              "image": f"image-{i}.tif", "mask": f"mask-{i}.tif"})
        workflow.write_json(self.manifest, {"scenes": self.rows})

    def test_pipeline_and_repeatable_import(self):
        prepared = workflow.preprocess(self.manifest, self.output, tile_size=2)
        self.assertEqual(len(prepared["scenes"][0]["tiles"]), 4)
        split = workflow.split(self.output)
        self.assertEqual(split["group_counts"], {"train": 1, "validation": 1, "test": 1})
        self.assertEqual(workflow.split(self.output), split)
        workflow.train(self.output, baseline=True)
        workflow.train(self.output, smoke=True)
        workflow.train(self.output, epochs=2)
        workflow.infer(self.output)
        result = workflow.evaluate(self.output)
        self.assertEqual(result["pixel_count"], 16)
        self.assertEqual(result["scene_count"], 1)
        self.assertIsNotNone(result["metrics"]["iou"])
        records = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"items": records, "has_more": False}).encode())

            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                data["id"] = str(len(records))
                records.append(data)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(data).encode())

        server = HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}"
            run = "00000000-0000-0000-0000-000000000001"
            workflow.import_results(self.output, url, run)
            workflow.import_results(self.output, url, run)
            self.assertEqual(len(records), 5)
            reproduced = self.root / "reproduced"
            subprocess.run(
                ["make", "reproduce", f"WORKFLOW_PYTHON={sys.executable}",
                 f"WORKFLOW_OUTPUT={reproduced}", f"SCENE_MANIFEST={self.manifest}",
                 "TILE_SIZE=2", "EPOCHS=2", f"RUN_ID={run}", f"API_URL={url}"],
                cwd=Path(__file__).resolve().parents[2], check=True, capture_output=True, text=True,
            )
            self.assertEqual(workflow.read_json(reproduced / "evaluation.json"), result)
            self.assertEqual(len(records), 5)
        finally:
            server.shutdown()
            thread.join()
            server.server_close()

    def test_rejects_duplicate_sources_across_groups(self):
        self.rows[1]["image"] = self.rows[0]["image"]
        workflow.write_json(self.manifest, {"scenes": self.rows})
        workflow.preprocess(self.manifest, self.output)
        with self.assertRaisesRegex(ValueError, "identical source"):
            workflow.split(self.output)

    def test_rejects_unaligned_masks(self):
        self.rows[0]["mask"] = "missing.tif"
        workflow.write_json(self.manifest, {"scenes": self.rows})
        with self.assertRaises(OSError):
            workflow.preprocess(self.manifest, self.output)
        with rasterio.open(self.root / "mask-0.tif", "r+") as dst:
            dst.transform = from_origin(11, 20, 1, 1)
        self.rows[0]["mask"] = "mask-0.tif"
        workflow.write_json(self.manifest, {"scenes": self.rows})
        with self.assertRaisesRegex(ValueError, "pixel grid"):
            workflow.preprocess(self.manifest, self.output)


if __name__ == "__main__":
    unittest.main()

import tempfile
import threading
import unittest
import zipfile
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from python.wakefield import download, json_schema, safe_members
from python.metrics import angular_error, boundary_f1, circular_summary, evaluate_orientation_pairs, grouped_bootstrap, segmentation_counts, segmentation_metrics


class ArchiveSafetyTests(unittest.TestCase):
    def test_rejects_parent_traversal(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "bad.zip"
            with zipfile.ZipFile(path, "w") as archive:
                archive.writestr("../outside.txt", "bad")
            with zipfile.ZipFile(path) as archive:
                with self.assertRaisesRegex(ValueError, "Unsafe archive member"):
                    list(safe_members(archive))

    def test_accepts_normal_member(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "good.zip"
            with zipfile.ZipFile(path, "w") as archive:
                archive.writestr("UEIKAP_dataset_SAR/images/example.png", "not a real image")
            with zipfile.ZipFile(path) as archive:
                self.assertEqual([x.filename for x in safe_members(archive)], ["UEIKAP_dataset_SAR/images/example.png"])

    def test_json_schema_preserves_observed_keys_and_types(self):
        observed = {"features": [{"geometry": {"type": "Polygon"}, "properties": {"class": 2}}]}
        self.assertEqual(json_schema(observed), {"features": {"type": "array", "sample": {"geometry": "object", "properties": "object"}, "observed_length": 1}})


class ScientificMetricTests(unittest.TestCase):
    def test_directed_and_axial_wraparound_are_distinct(self):
        self.assertEqual(angular_error(359, 1, directed=True), 2)
        self.assertEqual(angular_error(179, 1, directed=False), 2)
        self.assertEqual(angular_error(0, 180, directed=True), 180)
        self.assertEqual(angular_error(0, 180, directed=False), 0)

    def test_empty_angle_summary_is_unavailable(self):
        self.assertEqual(circular_summary([])["mean_absolute_error_deg"], None)

    def test_group_bootstrap_is_reproducible(self):
        groups = {"acq-a": [-2.0, 4.0], "acq-b": [10.0]}
        self.assertEqual(grouped_bootstrap(groups, replicates=200, seed=7), grouped_bootstrap(groups, replicates=200, seed=7))

    def test_binary_segmentation_metrics(self):
        counts = segmentation_counts([[1, 0], [0, 1]], [[1, 1], [0, 0]])
        self.assertEqual(counts, {"tp": 1, "fp": 1, "fn": 1, "tn": 1})
        self.assertEqual(segmentation_metrics(counts)["iou"], 1 / 3)

    def test_boundary_f1_uses_explicit_pixel_tolerance(self):
        truth = [[0, 0, 0, 0, 0], [0, 1, 1, 1, 0], [0, 1, 1, 1, 0], [0, 1, 1, 1, 0], [0, 0, 0, 0, 0]]
        shifted = [[0, 0, 0, 0, 0], [0, 0, 1, 1, 1], [0, 0, 1, 1, 1], [0, 0, 1, 1, 1], [0, 0, 0, 0, 0]]
        self.assertEqual(boundary_f1(truth, truth)["boundary_f1"], 1.0)
        self.assertEqual(boundary_f1(truth, shifted, tolerance_pixels=0)["boundary_f1"], 0.5)
        self.assertEqual(boundary_f1(truth, shifted, tolerance_pixels=1)["boundary_f1"], 1.0)
        self.assertIsNone(boundary_f1([[0]], [[0]])["boundary_f1"])

    def test_orientation_evaluation_keeps_axis_direction_ambiguity(self):
        rows = [
            {"reference_deg": 179, "estimate_deg": 1, "acquisition_id": "orbit-a", "confidence": 0.7},
            {"reference_deg": 359, "estimate_deg": 1, "acquisition_id": "orbit-b", "confidence": 0.8},
            {"reference_deg": None, "estimate_deg": 5},
            {"reference_deg": 42, "estimate_deg": None, "acquisition_id": "orbit-c"},
        ]
        axial = evaluate_orientation_pairs(rows, directed=False, bootstrap_replicates=100)
        directed = evaluate_orientation_pairs(rows, directed=True, bootstrap_replicates=100)
        self.assertEqual(axial["n_evaluated"], 2)
        self.assertEqual(axial["n_abstained"], 1)
        self.assertEqual(axial["coverage"], 2 / 3)
        self.assertEqual(axial["mean_absolute_error_deg"], 2)
        self.assertEqual(directed["mean_absolute_error_deg"], 90)
        self.assertEqual(axial["acquisition_group_bootstrap_mae"]["groups"], 2)
        self.assertEqual(axial["confidence_interpretation"], "Ranking score only; calibration of directional correctness was not assessed.")


class ResumeTests(unittest.TestCase):
    def test_download_resumes_after_short_response(self):
        payload = b"wake-data"
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                range_header = self.headers.get("Range")
                calls.append(range_header)
                if not range_header:
                    body = payload[:4]
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(body)))
                else:
                    start = int(range_header.removeprefix("bytes=").removesuffix("-"))
                    body = payload[start:]
                    self.send_response(206)
                    self.send_header("Content-Range", f"bytes {start}-{len(payload) - 1}/{len(payload)}")
                    self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            with tempfile.TemporaryDirectory() as temp, patch("python.wakefield.time.sleep"), redirect_stdout(StringIO()):
                target = Path(temp) / "archive.zip"
                download(f"http://127.0.0.1:{server.server_port}/archive", target, len(payload))
                self.assertEqual(target.read_bytes(), payload)
                self.assertEqual(calls, [None, "bytes=4-"])
        finally:
            server.shutdown()
            worker.join(timeout=2)
            server.server_close()


if __name__ == "__main__":
    unittest.main()

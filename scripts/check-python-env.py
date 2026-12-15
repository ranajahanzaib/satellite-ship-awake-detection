#!/usr/bin/env python3
"""Check the installed scientific stack and optionally require a CUDA device."""

import argparse
import importlib


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require-cuda", action="store_true")
    args = parser.parse_args()

    for name in (
        "numpy", "scipy", "polars", "rasterio", "cv2", "skimage",
        "torch", "torchvision", "segmentation_models_pytorch",
    ):
        module = importlib.import_module(name)
        print(f"{name}: {getattr(module, '__version__', 'available')}")

    import rasterio
    import torch

    print(f"GDAL: {rasterio.__gdal_version__}")
    print(f"CUDA build: {torch.version.cuda or 'none'}")
    print(f"CUDA device available: {torch.cuda.is_available()}")
    if args.require_cuda and not torch.cuda.is_available():
        parser.error("A working CUDA device and compatible driver are required")
    device = "cuda" if args.require_cuda else "cpu"
    assert torch.tensor([1, 2], device=device).sum().item() == 3


if __name__ == "__main__":
    main()

def test_segmentation_training_step():
    import torch
    import segmentation_models_pytorch as smp

    torch.set_num_threads(1)
    model = smp.Unet(encoder_name="resnet18", encoder_weights=None, in_channels=1, classes=1)
    image = torch.ones(2, 1, 32, 32)
    target = torch.zeros(2, 1, 32, 32)
    loss = torch.nn.functional.binary_cross_entropy_with_logits(model(image), target)
    loss.backward()
    assert torch.isfinite(loss)
    assert model.segmentation_head[0].weight.grad is not None


def test_rasterio_gdal_round_trip():
    import numpy as np
    from rasterio.io import MemoryFile
    from rasterio.transform import from_origin

    pixels = np.arange(4, dtype="uint8").reshape(1, 2, 2)
    transform = from_origin(10, 20, 2, 2)
    with MemoryFile() as memory:
        with memory.open(
            driver="GTiff", width=2, height=2, count=1, dtype="uint8",
            crs="EPSG:4326", transform=transform,
        ) as dataset:
            dataset.write(pixels)
        with memory.open() as dataset:
            assert dataset.crs.to_epsg() == 4326
            assert dataset.transform == transform
            np.testing.assert_array_equal(dataset.read(), pixels)

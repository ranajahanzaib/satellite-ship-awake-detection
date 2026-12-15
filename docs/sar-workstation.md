# SAR Workstation

Open **SAR Workstation** from the workspace navigation. Select an extracted
scene from the local dataset, or load a layer bundle referencing a scene under
`data/raw/UEIKAP_dataset_SAR/`. The bundle stays in the current view. Scenes
without supplied annotations or predictions show those layers as unavailable.

## Viewer controls

Drag to pan, use the wheel or pinch to zoom, and select **Fit** or **1:1** to
reset the view or display one source pixel per CSS pixel. Rotate in 90-degree
steps, enter fullscreen, or export the rendered canvas as PNG. The readout
reports image column and row coordinates. The scale bar is in source pixels,
including when geographic metadata is unavailable.

With the viewer focused, arrow keys pan, plus and minus zoom, zero fits, one
selects 1:1, and R rotates. Side-by-side views share the same pan, zoom, and
rotation. The divider can be dragged on the image or moved with its range
control. Overlay blending and difference mode are available in the comparison
menu. Difference mode requires both mask grids and marks false positives with
the error color and false negatives with the ground-truth color.

Each scientific layer has independent visibility, opacity, and color controls.
Brightness, contrast, gamma, clipping percentiles, band, and color mapping
affect the display only. Percentiles are estimated from spatial samples of the
selected band. GeoTIFF overviews are used when available, and visible tiles are
cached. Ordinary browser images are decoded locally and inspected by channel.

## Layer bundles

Load a JSON file with a `scenes` array. The example below illustrates the
format and does not represent measured data.

```json
{
  "scenes": [
    {
      "scene": "folder/scene.tif",
      "metadata": { "Model": "Example model", "Provenance": "Example run" },
      "layers": {
        "truth": {
          "grid": { "width": 2, "height": 2, "values": [0, 1, 0, 1] }
        },
        "prediction": {
          "grid": { "width": 2, "height": 2, "values": [0, 1, 1, 0] }
        },
        "probability": {
          "grid": { "width": 2, "height": 2, "values": [0.1, 0.8, null, 0.4] }
        },
        "nodata": {
          "grid": { "width": 2, "height": 2, "values": [0, 0, 1, 0] }
        },
        "wakes": {
          "features": [
            {
              "kind": "polygon",
              "points": [
                { "x": 10, "y": 20 },
                { "x": 80, "y": 25 },
                { "x": 15, "y": 30 }
              ]
            }
          ]
        },
        "ships": {
          "features": [{ "kind": "point", "points": [{ "x": 12, "y": 23 }] }]
        },
        "geometry": {
          "features": [
            {
              "kind": "line",
              "points": [
                { "x": 12, "y": 23 },
                { "x": 75, "y": 26 }
              ]
            }
          ]
        }
      }
    }
  ]
}
```

Scene paths are relative to the extracted directory. Feature coordinates use
native image columns and rows, with the origin at the upper left. Grids are
row-major and cover the full image, regardless of grid resolution. Zero means
background for masks and NoData grids, and nonzero means foreground.
Probability values must be in [0, 1]. Null means unavailable. Raster NoData
values from the TIFF or transparent image pixels are also shown when the
NoData layer is enabled. The error overlay is derived from the two mask grids.

Bundles may contain up to 100 scenes, 32 MB of JSON, and four million cells per
grid. Feature kinds are `point`, `line`, and `polygon`. Metadata values are
shown in the inspector as supplied. No model, confidence, or reference
agreement is inferred from a filename.

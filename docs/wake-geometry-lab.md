# Wake Geometry Lab

Open **Wake Geometry** in the workspace. Extract the SAR archive first so
images are available under `data/raw/UEIKAP_dataset_SAR/`. Load an annotation
bundle with the file picker, then choose a sample. The bundle is read locally
in the browser and is discarded when the view is closed. No measurements are
shown until a bundle is loaded and its referenced image can be read.

## Annotation bundle

Use a JSON object with a `samples` array. The following is an illustrative
format example, not an observed dataset record.

```json
{
  "samples": [
    {
      "id": "example",
      "scene": "folder/scene.tif",
      "boundary": [[10, 20], [90, 25], [85, 35], [12, 30]],
      "coordinateFrame": "east-north-meters",
      "affine": [2, 0, 0, 0, -2, 0],
      "estimates": [{"label": "External axis", "angleDeg": 5}],
      "mask": {"width": 2, "height": 2, "values": [0, 1, 0, 1]},
      "probability": {"width": 2, "height": 2, "values": [0.1, 0.8, null, 0.9]},
      "nodata": {"width": 2, "height": 2, "values": [0, 0, 1, 0]}
    }
  ]
}
```

`id`, `scene`, and `boundary` are required. Scene paths are relative to the
extracted directory. Boundaries use native image column/row coordinates, with
the origin at the upper left. Supply a simple polygon with 3–512 vertices.
A repeated closing vertex is accepted. Bundles support up to 100 samples and
32 MB of JSON.

Optional grids are row-major and span the full scene, even when their
resolution differs from the image. Each grid has a maximum of four million
cells. Mask values are zero for background and nonzero for coverage.
Probability values must be between 0 and 1. A nonzero or null `nodata` cell
marks missing data. Null grid values are unavailable. Without a mask grid,
coverage is calculated from the annotated boundary. Without a probability
grid, the profile reports probability as unavailable.

Optional estimates use axial pixel angles clockwise from image right, modulo
180°. Geographic display requires a nonsingular affine mapping from pixel
coordinates to local east/north meters, explicitly marked with
`coordinateFrame: "east-north-meters"`. Its order is
`[a,b,c,d,e,f]` with `east = a*column + b*row + c` and
`north = d*column + e*row + f`. Do not supply longitude/latitude degrees as
meters. Without this mapping the geographic option is disabled.

## Interpretation

The principal axis uses regularly sampled polygon interiors. The minimum
rectangle uses the convex hull. The robust line uses a deterministic
inlier search and a principal-axis refit. For very small polygons the
boundary vertices are used in place of interior samples. Isotropic shapes
can lack a unique axis. All reported axes are undirected and retain 180°
ambiguity.

Select an axis in the legend to show or hide it on the image and polar plot.
Select two image points to define a transect, or enter their pixel coordinates
in the profile controls. Intensity is sampled from the displayed raster,
limited to 2048 pixels per side. GeoTIFF intensity uses the first band;
browser images use luminance. The profile marks missing data and scales
intensity to its observed transect range. The theoretical Kelvin illustration
is an idealized schematic and does not represent a measured wake.

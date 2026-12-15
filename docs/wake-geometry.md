# Wake geometry

The Rust crate `wake-geometry` provides planar geometry and circular statistics.
The `wake_geometry_py` module exposes the same operations to Python. Build it
with the instructions in the [Python environment guide](python-environment.md).

## Coordinates and masks

Points use `(x, y)` in the supplied coordinate frame. Mask functions accept a
row-major sequence of bytes, width, and height. Nonzero values are foreground.
Pixel polygons use cell edges in column/row coordinates, while centerline
paths use pixel centers. Image rows increase downward. Angles measured in
image coordinates therefore differ from geographic bearings.

Use `axis_in_affine_frame` to apply the six coefficients in the order
`(a, b, c, d, e, f)` with `x = a*column + b*row + c` and
`y = d*column + e*row + f`. The destination frame should be appropriate for
planar measurements. `local_enu_bearing` accepts an east/north vector in a
local metric frame and returns a clockwise bearing from north.

## Geometry operations

- `mask_to_polygons` merges edge-connected pixels and retains holes.
  Diagonal contacts remain separate polygons.
- `polygon_validation_errors` reports invalid rings and non-finite coordinates.
  `simplify_polygon` uses a distance tolerance in coordinate units and
  rejects invalid results or results that lose holes.
- `skeletonize` uses Zhang–Suen thinning with zero padding. A pixel is retained in any
  8-connected component that would otherwise disappear.
  `centerlines` traces the skeleton into paths split at junctions. Closed
  paths repeat their first point and isolated pixels form single-point paths.
- `minimum_area_rectangle` returns the corners, area and axial orientation
  of the long side. Collinear sets have no rectangle and squares have no
  unique long-axis orientation.
- `robust_line_fit` uses seeded RANSAC and an orthogonal least-squares refit.
  The threshold is a perpendicular distance in input units. Its inlier indices
  refer to the original input.

## Orientation and uncertainty

`principal_axis` returns orientation, major and minor variance, anisotropy,
a directed flag and point count. `axial_orientation` returns just the angle.
These angles are modulo 180 degrees and cannot determine vessel movement
direction. Degenerate or isotropic point sets have no unique axis.

`angular_error` wraps differences over 180 degrees for axes or 360 degrees
for directed angles. `bootstrap_circular` resamples angles with replacement
using a supplied seed. Its result includes the circular mean, percentile
interval endpoints, resultant length, confidence level, sample count,
valid replicate count and directed flag. Endpoints may cross zero. Replicates
with undefined means are excluded. The interval assumes independent samples
and does not account for systematic measurement error.

Python polygon values are pairs of an exterior coordinate list and a list of
interior coordinate lists. Python fit results are
`(origin, angle, inlier_indices, rms_distance)`. Rectangle results are
`(corners, area, angle)`. Functions return `None` for undefined measurements
and raise `ValueError` for invalid inputs.

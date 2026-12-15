//! Python bindings for wake geometry and circular statistics.

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use wake_geometry::{self as geometry, GeometryError, LineString, Point, Polygon};

type XY = (f64, f64);
type Rings = (Vec<XY>, Vec<Vec<XY>>);
type Fit = (XY, f64, Vec<usize>, f64);
type Rectangle = (Vec<XY>, f64, Option<f64>);
type Interval = (f64, f64, f64, f64, f64, usize, usize, bool);

fn error(error: GeometryError) -> PyErr {
    PyValueError::new_err(format!("{error:?}"))
}

fn points(values: Vec<XY>) -> Vec<Point> {
    values.into_iter().map(|(x, y)| Point { x, y }).collect()
}

fn xy(point: Point) -> XY {
    (point.x, point.y)
}

fn polygon((exterior, holes): Rings) -> Polygon<f64> {
    Polygon::new(
        LineString::from(exterior),
        holes.into_iter().map(LineString::from).collect(),
    )
}

fn rings(polygon: Polygon<f64>) -> Rings {
    let coordinates = |line: &LineString<f64>| line.0.iter().map(|p| (p.x, p.y)).collect();
    (
        coordinates(polygon.exterior()),
        polygon.interiors().iter().map(coordinates).collect(),
    )
}

#[pyfunction]
fn axial_orientation(values: Vec<XY>) -> PyResult<Option<f64>> {
    geometry::principal_axis(&points(values))
        .map(|axis| axis.orientation_deg)
        .map_err(error)
}

#[pyfunction]
fn angular_error(reference: f64, estimate: f64, directed: bool) -> PyResult<f64> {
    geometry::angular_error_deg(reference, estimate, directed).map_err(error)
}

type Axis = (Option<f64>, f64, f64, f64, bool, usize);

fn axis_result(axis: geometry::AxisEstimate) -> Axis {
    (
        axis.orientation_deg,
        axis.major_variance,
        axis.minor_variance,
        axis.anisotropy,
        axis.directed,
        axis.point_count,
    )
}

#[pyfunction]
fn principal_axis(values: Vec<XY>) -> PyResult<Axis> {
    geometry::principal_axis(&points(values))
        .map(axis_result)
        .map_err(error)
}

#[pyfunction]
fn axis_in_affine_frame(
    values: Vec<XY>,
    transform: (f64, f64, f64, f64, f64, f64),
) -> PyResult<Axis> {
    let (a, b, c, d, e, f) = transform;
    geometry::axis_in_affine_frame(
        &points(values),
        geometry::AffineTransform { a, b, c, d, e, f },
    )
    .map(axis_result)
    .map_err(error)
}

#[pyfunction]
fn connected_components(
    mask: Vec<u8>,
    width: usize,
    height: usize,
    connectivity: u8,
) -> PyResult<Vec<Vec<XY>>> {
    geometry::connected_components(&mask, width, height, connectivity)
        .map(|paths| {
            paths
                .into_iter()
                .map(|path| path.into_iter().map(xy).collect())
                .collect()
        })
        .map_err(error)
}

#[pyfunction]
fn local_enu_bearing(east: f64, north: f64) -> PyResult<Option<f64>> {
    geometry::local_enu_bearing_deg(east, north).map_err(error)
}

#[pyfunction]
fn mask_to_polygons(mask: Vec<u8>, width: usize, height: usize) -> PyResult<Vec<Rings>> {
    geometry::mask_to_polygons(&mask, width, height)
        .map(|polygons| polygons.into_iter().map(rings).collect())
        .map_err(error)
}

#[pyfunction]
fn simplify_polygon(value: Rings, tolerance: f64) -> PyResult<Rings> {
    geometry::simplify_polygon(&polygon(value), tolerance)
        .map(rings)
        .map_err(error)
}

#[pyfunction]
fn polygon_validation_errors(value: Rings) -> Vec<String> {
    geometry::polygon_validation_errors(&polygon(value))
}

#[pyfunction]
fn skeletonize(mask: Vec<u8>, width: usize, height: usize) -> PyResult<Vec<u8>> {
    geometry::skeletonize(&mask, width, height).map_err(error)
}

#[pyfunction]
fn centerlines(mask: Vec<u8>, width: usize, height: usize) -> PyResult<Vec<Vec<XY>>> {
    geometry::centerlines(&mask, width, height)
        .map(|paths| {
            paths
                .into_iter()
                .map(|path| path.into_iter().map(xy).collect())
                .collect()
        })
        .map_err(error)
}

#[pyfunction]
fn minimum_area_rectangle(values: Vec<XY>) -> PyResult<Option<Rectangle>> {
    geometry::minimum_area_rectangle(&points(values))
        .map(|rect| {
            rect.map(|r| {
                (
                    r.corners.into_iter().map(xy).collect(),
                    r.area,
                    r.orientation_deg,
                )
            })
        })
        .map_err(error)
}

#[pyfunction]
fn robust_line_fit(
    values: Vec<XY>,
    distance_threshold: f64,
    iterations: usize,
    seed: u64,
) -> PyResult<Option<Fit>> {
    geometry::robust_line_fit(&points(values), distance_threshold, iterations, seed)
        .map(|fit| {
            fit.map(|f| {
                (
                    xy(f.origin),
                    f.orientation_deg,
                    f.inlier_indices,
                    f.rms_distance,
                )
            })
        })
        .map_err(error)
}

#[pyfunction]
fn bootstrap_circular(
    angles: Vec<f64>,
    directed: bool,
    replicates: usize,
    confidence: f64,
    seed: u64,
) -> PyResult<Option<Interval>> {
    geometry::bootstrap_circular(&angles, directed, replicates, confidence, seed)
        .map(|interval| {
            interval.map(|i| {
                (
                    i.mean_deg,
                    i.lower_deg,
                    i.upper_deg,
                    i.resultant_length,
                    i.confidence,
                    i.sample_count,
                    i.valid_replicates,
                    i.directed,
                )
            })
        })
        .map_err(error)
}

#[pymodule]
fn wake_geometry_py(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(axial_orientation, module)?)?;
    module.add_function(wrap_pyfunction!(angular_error, module)?)?;
    module.add_function(wrap_pyfunction!(principal_axis, module)?)?;
    module.add_function(wrap_pyfunction!(axis_in_affine_frame, module)?)?;
    module.add_function(wrap_pyfunction!(connected_components, module)?)?;
    module.add_function(wrap_pyfunction!(local_enu_bearing, module)?)?;
    module.add_function(wrap_pyfunction!(mask_to_polygons, module)?)?;
    module.add_function(wrap_pyfunction!(simplify_polygon, module)?)?;
    module.add_function(wrap_pyfunction!(polygon_validation_errors, module)?)?;
    module.add_function(wrap_pyfunction!(skeletonize, module)?)?;
    module.add_function(wrap_pyfunction!(centerlines, module)?)?;
    module.add_function(wrap_pyfunction!(minimum_area_rectangle, module)?)?;
    module.add_function(wrap_pyfunction!(robust_line_fit, module)?)?;
    module.add_function(wrap_pyfunction!(bootstrap_circular, module)?)?;
    Ok(())
}

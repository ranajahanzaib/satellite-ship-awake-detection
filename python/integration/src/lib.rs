//! Python bindings for the existing wake geometry primitives.

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use wake_geometry::{Point, angular_error_deg, principal_axis};

#[pyfunction]
fn axial_orientation(points: Vec<(f64, f64)>) -> PyResult<Option<f64>> {
    let points: Vec<Point> = points.into_iter().map(|(x, y)| Point { x, y }).collect();
    principal_axis(&points)
        .map(|axis| axis.orientation_deg)
        .map_err(|_| PyValueError::new_err("Coordinates must be finite"))
}

#[pyfunction]
fn angular_error(reference: f64, estimate: f64, directed: bool) -> PyResult<f64> {
    angular_error_deg(reference, estimate, directed)
        .map_err(|_| PyValueError::new_err("Angles must be finite"))
}

#[pymodule]
fn wake_geometry_py(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(axial_orientation, module)?)?;
    module.add_function(wrap_pyfunction!(angular_error, module)?)?;
    Ok(())
}

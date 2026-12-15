//! Geometry primitives for binary wake masks.
//!
//! Angles returned by [`principal_axis`] are axial (modulo 180°) and measured
//! counter-clockwise from the positive x axis of the supplied coordinate frame.
//! They are not geographic bearings and do not imply a direction of travel.

use std::collections::VecDeque;

mod shapes;
mod statistics;
pub use shapes::*;
pub use statistics::*;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AffineTransform {
    /// GDAL ordering: x = a*column + b*row + c; y = d*column + e*row + f.
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub e: f64,
    pub f: f64,
}

impl AffineTransform {
    pub fn apply(self, pixel: Point) -> Point {
        Point {
            x: self.a * pixel.x + self.b * pixel.y + self.c,
            y: self.d * pixel.x + self.e * pixel.y + self.f,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct AxisEstimate {
    /// Axial orientation in [0, 180), or `None` for a degenerate/isotropic set.
    pub orientation_deg: Option<f64>,
    pub major_variance: f64,
    pub minor_variance: f64,
    /// 0 is isotropic; values closer to 1 are more elongated.
    pub anisotropy: f64,
    /// PCA of a mask cannot distinguish the two directions along its axis.
    pub directed: bool,
    pub point_count: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GeometryError {
    MaskSizeMismatch,
    InvalidConnectivity,
    NonFiniteCoordinate,
    InvalidGeometry,
    InvalidParameter,
}

/// Principal-component axis in the input point coordinate frame.
pub fn principal_axis(points: &[Point]) -> Result<AxisEstimate, GeometryError> {
    if points
        .iter()
        .any(|point| !point.x.is_finite() || !point.y.is_finite())
    {
        return Err(GeometryError::NonFiniteCoordinate);
    }
    if points.is_empty() {
        return Ok(AxisEstimate {
            orientation_deg: None,
            major_variance: 0.0,
            minor_variance: 0.0,
            anisotropy: 0.0,
            directed: false,
            point_count: 0,
        });
    }
    let n = points.len() as f64;
    let (mean_x, mean_y) = points
        .iter()
        .fold((0.0, 0.0), |(x, y), p| (x + p.x / n, y + p.y / n));
    let (xx, yy, xy) = points.iter().fold((0.0, 0.0, 0.0), |(xx, yy, xy), p| {
        let x = p.x - mean_x;
        let y = p.y - mean_y;
        (xx + x * x / n, yy + y * y / n, xy + x * y / n)
    });
    let discriminant = (xx - yy).hypot(2.0 * xy);
    if !xx.is_finite() || !yy.is_finite() || !xy.is_finite() || !discriminant.is_finite() {
        return Err(GeometryError::InvalidGeometry);
    }
    let major = ((xx + yy + discriminant) / 2.0).max(0.0);
    let minor = ((xx + yy - discriminant) / 2.0).max(0.0);
    if !major.is_finite() || !minor.is_finite() {
        return Err(GeometryError::InvalidGeometry);
    }
    let anisotropy = if major > f64::EPSILON {
        (major - minor) / major
    } else {
        0.0
    };
    let orientation_deg = if points.len() < 2 || anisotropy <= 1e-12 {
        None
    } else {
        Some(normalize_axial(
            0.5 * (2.0 * xy).atan2(xx - yy).to_degrees(),
        ))
    };
    Ok(AxisEstimate {
        orientation_deg,
        major_variance: major,
        minor_variance: minor,
        anisotropy,
        directed: false,
        point_count: points.len(),
    })
}

/// Extract connected foreground pixel centers. This labels binary components;
/// the result is not an instance-segmentation prediction.
pub fn connected_components(
    mask: &[u8],
    width: usize,
    height: usize,
    connectivity: u8,
) -> Result<Vec<Vec<Point>>, GeometryError> {
    if width.checked_mul(height) != Some(mask.len()) {
        return Err(GeometryError::MaskSizeMismatch);
    }
    if connectivity != 4 && connectivity != 8 {
        return Err(GeometryError::InvalidConnectivity);
    }
    let offsets: &[(isize, isize)] = if connectivity == 4 {
        &[(-1, 0), (1, 0), (0, -1), (0, 1)]
    } else {
        &[
            (-1, 0),
            (1, 0),
            (0, -1),
            (0, 1),
            (-1, -1),
            (-1, 1),
            (1, -1),
            (1, 1),
        ]
    };
    let mut seen = vec![false; mask.len()];
    let mut components = Vec::new();
    for start in 0..mask.len() {
        if mask[start] == 0 || seen[start] {
            continue;
        }
        seen[start] = true;
        let mut queue = VecDeque::from([start]);
        let mut component = Vec::new();
        while let Some(index) = queue.pop_front() {
            let x = index % width;
            let y = index / width;
            component.push(Point {
                x: x as f64 + 0.5,
                y: y as f64 + 0.5,
            });
            for &(dx, dy) in offsets {
                let nx = x as isize + dx;
                let ny = y as isize + dy;
                if nx < 0 || ny < 0 || nx >= width as isize || ny >= height as isize {
                    continue;
                }
                let neighbor = ny as usize * width + nx as usize;
                if mask[neighbor] != 0 && !seen[neighbor] {
                    seen[neighbor] = true;
                    queue.push_back(neighbor);
                }
            }
        }
        components.push(component);
    }
    Ok(components)
}

/// Transform pixel centers into the affine coordinate frame before measuring.
pub fn axis_in_affine_frame(
    points: &[Point],
    transform: AffineTransform,
) -> Result<AxisEstimate, GeometryError> {
    let transformed: Vec<Point> = points.iter().map(|point| transform.apply(*point)).collect();
    principal_axis(&transformed)
}

/// Absolute wrapped angular difference in directed (360°) or axial (180°) space.
pub fn angular_error_deg(
    reference: f64,
    estimate: f64,
    directed: bool,
) -> Result<f64, GeometryError> {
    if !reference.is_finite() || !estimate.is_finite() {
        return Err(GeometryError::NonFiniteCoordinate);
    }
    let period: f64 = if directed { 360.0 } else { 180.0 };
    Ok(
        ((estimate.rem_euclid(period) - reference.rem_euclid(period) + period / 2.0)
            .rem_euclid(period)
            - period / 2.0)
            .abs(),
    )
}

/// Convert a local east/north vector to clockwise-from-north bearing.
/// The input must already be in a local metric east/north frame.
pub fn local_enu_bearing_deg(east: f64, north: f64) -> Result<Option<f64>, GeometryError> {
    if !east.is_finite() || !north.is_finite() {
        return Err(GeometryError::NonFiniteCoordinate);
    }
    if east == 0.0 && north == 0.0 {
        return Ok(None);
    }
    Ok(Some(east.atan2(north).to_degrees().rem_euclid(360.0)))
}

fn normalize_axial(angle: f64) -> f64 {
    let wrapped = angle.rem_euclid(180.0);
    if wrapped >= 180.0 { 0.0 } else { wrapped }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directed_and_axial_wraparound_are_distinct() {
        assert_eq!(angular_error_deg(359.0, 1.0, true).unwrap(), 2.0);
        assert_eq!(angular_error_deg(179.0, 1.0, false).unwrap(), 2.0);
        assert_eq!(angular_error_deg(0.0, 180.0, true).unwrap(), 180.0);
        assert_eq!(angular_error_deg(0.0, 180.0, false).unwrap(), 0.0);
    }

    #[test]
    fn principal_axis_is_axial_and_undirected() {
        let points = [
            Point { x: 0.0, y: 0.0 },
            Point { x: 1.0, y: 0.0 },
            Point { x: 3.0, y: 0.0 },
        ];
        let axis = principal_axis(&points).unwrap();
        assert_eq!(axis.orientation_deg, Some(0.0));
        assert!(!axis.directed);
    }

    #[test]
    fn affine_transform_preserves_rotation_and_unequal_spacing() {
        let points = [
            Point { x: 0.0, y: 0.0 },
            Point { x: 1.0, y: 0.0 },
            Point { x: 2.0, y: 0.0 },
        ];
        let transform = AffineTransform {
            a: 0.0,
            b: -2.0,
            c: 100.0,
            d: 3.0,
            e: 0.0,
            f: 200.0,
        };
        let axis = axis_in_affine_frame(&points, transform).unwrap();
        assert!((axis.orientation_deg.unwrap() - 90.0).abs() < 1e-10);
    }

    #[test]
    fn components_respect_connectivity_and_report_components_not_instances() {
        let mask = [1, 0, 0, 1];
        assert_eq!(connected_components(&mask, 2, 2, 4).unwrap().len(), 2);
        assert_eq!(connected_components(&mask, 2, 2, 8).unwrap().len(), 1);
    }

    #[test]
    fn isotropic_points_have_no_stable_axis() {
        let points = [
            Point { x: 0.0, y: 0.0 },
            Point { x: 1.0, y: 0.0 },
            Point { x: 0.0, y: 1.0 },
            Point { x: 1.0, y: 1.0 },
        ];
        assert_eq!(principal_axis(&points).unwrap().orientation_deg, None);
    }
}

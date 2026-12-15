use geo::{Area, Validation};
use wake_geometry::*;

fn point(x: f64, y: f64) -> Point {
    Point { x, y }
}

#[test]
fn polygonization_preserves_every_small_mask_area() {
    for bits in 0u16..512 {
        let mask: Vec<u8> = (0..9).map(|i| ((bits >> i) & 1) as u8).collect();
        let polygons =
            mask_to_polygons(&mask, 3, 3).unwrap_or_else(|e| panic!("{bits:09b}: {e:?}"));
        assert!(polygons.iter().all(Validation::is_valid), "{bits:09b}");
        let area: f64 = polygons.iter().map(Area::unsigned_area).sum();
        assert!(
            (area - bits.count_ones() as f64).abs() < 1e-5,
            "{bits:09b}: {area}"
        );
    }
}

#[test]
fn polygonization_preserves_holes_and_diagonal_separation() {
    let donut = [1, 1, 1, 1, 0, 1, 1, 1, 1];
    let polygons = mask_to_polygons(&donut, 3, 3).unwrap();
    assert_eq!(polygons.len(), 1);
    assert_eq!(polygons[0].interiors().len(), 1);
    assert_eq!(mask_to_polygons(&[1, 0, 0, 1], 2, 2).unwrap().len(), 2);
    assert_eq!(
        mask_to_polygons(&[1], 2, 2),
        Err(GeometryError::MaskSizeMismatch)
    );
}

#[test]
fn simplification_checks_validity_and_preserves_holes() {
    let polygon = Polygon::new(
        LineString::from(vec![
            (0., 0.),
            (1., 0.),
            (2., 0.),
            (3., 0.),
            (3., 3.),
            (0., 3.),
            (0., 0.),
        ]),
        vec![LineString::from(vec![
            (1., 1.),
            (1., 2.),
            (2., 2.),
            (2., 1.),
            (1., 1.),
        ])],
    );
    let simplified = simplify_polygon(&polygon, 0.01).unwrap();
    assert!(simplified.is_valid());
    assert!(simplified.exterior().0.len() < polygon.exterior().0.len());
    assert_eq!(simplified.interiors().len(), 1);
    let crossed = Polygon::new(
        LineString::from(vec![(0., 0.), (2., 2.), (0., 2.), (2., 0.), (0., 0.)]),
        vec![],
    );
    assert!(!polygon_validation_errors(&crossed).is_empty());
    assert_eq!(
        simplify_polygon(&crossed, 0.1),
        Err(GeometryError::InvalidGeometry)
    );
    assert_eq!(
        simplify_polygon(&polygon, -1.),
        Err(GeometryError::InvalidParameter)
    );
    let nonfinite = Polygon::new(
        LineString::from(vec![(0., 0.), (f64::NAN, 0.), (1., 1.)]),
        vec![],
    );
    assert!(!polygon_validation_errors(&nonfinite).is_empty());
}

#[test]
fn rectangle_handles_rotation_squares_and_degeneracy() {
    let theta = 0.37f64;
    let (s, c) = theta.sin_cos();
    let rotate = |x: f64, y: f64| point(x * c - y * s + 10., x * s + y * c - 4.);
    let corners = [
        rotate(0., 0.),
        rotate(4., 0.),
        rotate(4., 2.),
        rotate(0., 2.),
    ];
    let rect = minimum_area_rectangle(&corners).unwrap().unwrap();
    assert!((rect.area - 8.).abs() < 1e-8);
    assert!(
        angular_error_deg(rect.orientation_deg.unwrap(), theta.to_degrees(), false).unwrap() < 1e-8
    );
    assert_eq!(
        minimum_area_rectangle(&[point(0., 0.), point(1., 0.), point(1., 1.), point(0., 1.)])
            .unwrap()
            .unwrap()
            .orientation_deg,
        None
    );
    assert_eq!(
        minimum_area_rectangle(&[point(0., 0.), point(1., 1.), point(2., 2.)]).unwrap(),
        None
    );
    assert_eq!(
        minimum_area_rectangle(&[point(f64::INFINITY, 0.)]),
        Err(GeometryError::NonFiniteCoordinate)
    );
}

#[test]
fn thinning_and_paths_handle_lines_branches_and_empty_masks() {
    let mask = [
        0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0,
    ];
    let paths = centerlines(&mask, 5, 5).unwrap();
    assert_eq!(paths.len(), 4);
    assert!(paths.iter().all(|p| p.len() == 3));
    assert!(centerlines(&[0; 9], 3, 3).unwrap().is_empty());
    assert_eq!(
        centerlines(&[1], 1, 1).unwrap(),
        vec![vec![point(0.5, 0.5)]]
    );
    assert_eq!(skeletonize(&[1; 4], 2, 2).unwrap().iter().sum::<u8>(), 1);
    let thick = [1; 25];
    let thinned = skeletonize(&thick, 5, 5).unwrap();
    assert!(thinned.iter().sum::<u8>() > 0 && thinned.iter().sum::<u8>() < 25);
    assert_eq!(skeletonize(&thinned, 5, 5).unwrap(), thinned);
}

#[test]
fn robust_fit_rejects_outliers_and_is_reproducible() {
    let mut points: Vec<Point> = (0..20).map(|x| point(x as f64, 2. * x as f64)).collect();
    points.extend([point(0., 50.), point(10., -40.), point(20., -30.)]);
    let fit = robust_line_fit(&points, 0.01, 200, 42).unwrap().unwrap();
    assert_eq!(fit.inlier_indices.len(), 20);
    assert!(fit.rms_distance < 1e-10);
    assert!(
        angular_error_deg(fit.orientation_deg, 2f64.atan().to_degrees(), false).unwrap() < 1e-8
    );
    assert_eq!(Some(fit), robust_line_fit(&points, 0.01, 200, 42).unwrap());
    assert_eq!(
        robust_line_fit(&[point(1., 1.); 3], 1., 10, 0).unwrap(),
        None
    );
    assert_eq!(
        robust_line_fit(&points, 0., 10, 0),
        Err(GeometryError::InvalidParameter)
    );
}

#[test]
fn circular_bootstrap_respects_period_and_undefined_means() {
    let angles = [178., 179., 0., 1., 2.];
    let result = bootstrap_circular(&angles, false, 1000, 0.95, 7)
        .unwrap()
        .unwrap();
    assert!(angular_error_deg(result.mean_deg, 0., false).unwrap() < 1e-8);
    assert!(result.lower_deg > 170. && result.upper_deg < 10.);
    assert!(result.resultant_length > 0.99);
    assert_eq!(
        Some(result),
        bootstrap_circular(&angles, false, 1000, 0.95, 7).unwrap()
    );
    assert_eq!(
        bootstrap_circular(&[0., 180.], true, 100, 0.95, 0).unwrap(),
        None
    );
    assert!(
        bootstrap_circular(&[0., 180.], false, 100, 0.95, 0)
            .unwrap()
            .is_some()
    );
    assert_eq!(
        bootstrap_circular(&[], true, 0, 0.95, 0),
        Err(GeometryError::InvalidParameter)
    );
    assert_eq!(
        bootstrap_circular(&[f64::NAN], true, 10, 0.95, 0),
        Err(GeometryError::NonFiniteCoordinate)
    );
}

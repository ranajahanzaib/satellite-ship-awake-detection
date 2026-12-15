import math

import pytest

from wake_geometry_py import angular_error, axial_orientation


def test_axial_orientation():
    assert axial_orientation([(0, 0), (1, 0), (2, 0)]) == 0
    assert axial_orientation([(0, 0)]) is None
    assert axial_orientation([]) is None


def test_angular_error():
    assert angular_error(359, 1, True) == 2
    assert angular_error(0, 180, False) == 0
    assert angular_error(0, 180, True) == 180


def test_non_finite_inputs_are_rejected():
    with pytest.raises(ValueError):
        axial_orientation([(math.nan, 0)])
    with pytest.raises(ValueError):
        angular_error(0, math.inf, True)


def test_polygon_and_skeleton_bindings():
    import wake_geometry_py as geometry

    mask = [1, 1, 1, 1, 0, 1, 1, 1, 1]
    polygons = geometry.mask_to_polygons(mask, 3, 3)
    assert len(polygons) == 1
    assert len(polygons[0][1]) == 1
    assert geometry.polygon_validation_errors(polygons[0]) == []
    assert len(geometry.simplify_polygon(polygons[0], 0.01)[1]) == 1
    assert len(geometry.skeletonize(mask, 3, 3)) == 9
    assert geometry.centerlines([1, 1, 1], 3, 1) == [[(0.5, 0.5), (1.5, 0.5), (2.5, 0.5)]]
    assert len(geometry.connected_components([1, 0, 0, 1], 2, 2, 4)) == 2
    with pytest.raises(ValueError):
        geometry.mask_to_polygons([1], 2, 2)


def test_measurement_bindings():
    import wake_geometry_py as geometry

    points = [(0, 0), (4, 0), (4, 2), (0, 2)]
    corners, area, orientation = geometry.minimum_area_rectangle(points)
    assert len(corners) == 4
    assert area == pytest.approx(8)
    assert orientation == pytest.approx(0)
    assert geometry.principal_axis([(0, 0), (1, 0)])[0] == 0
    assert geometry.axis_in_affine_frame([(0, 0), (1, 0)], (0, -1, 0, 1, 0, 0))[0] == pytest.approx(90)
    assert geometry.local_enu_bearing(1, 0) == 90
    origin, angle, inliers, rms = geometry.robust_line_fit([(0, 0), (1, 0), (2, 0), (1, 9)], 0.01, 100, 3)
    assert origin == pytest.approx((1, 0))
    assert angle == pytest.approx(0)
    assert inliers == [0, 1, 2]
    assert rms == pytest.approx(0)
    interval = geometry.bootstrap_circular([179, 0, 1], False, 500, 0.95, 3)
    assert geometry.angular_error(interval[0], 0, False) < 1e-8
    assert interval[3] > 0.99
    assert geometry.bootstrap_circular([0, 180], True, 100, 0.95, 3) is None

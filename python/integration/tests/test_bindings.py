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

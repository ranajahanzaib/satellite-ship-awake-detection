//! Reproducible robust line fitting and circular bootstrap statistics.

use crate::{GeometryError, Point, principal_axis};

// SplitMix64 provides deterministic sampling without relying on platform RNG state.
struct Sampler(u64);

impl Sampler {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }

    fn index(&mut self, size: usize) -> usize {
        let bound = size as u64;
        let threshold = bound.wrapping_neg() % bound;
        loop {
            let value = self.next();
            if value >= threshold {
                return (value % bound) as usize;
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct LineFit {
    pub origin: Point,
    /// Undirected angle in the input coordinate frame, modulo 180 degrees.
    pub orientation_deg: f64,
    pub inlier_indices: Vec<usize>,
    pub rms_distance: f64,
}

/// Fit a line with RANSAC and an orthogonal least-squares refit.
/// The distance threshold is in the input coordinate units.
pub fn robust_line_fit(
    points: &[Point],
    distance_threshold: f64,
    iterations: usize,
    seed: u64,
) -> Result<Option<LineFit>, GeometryError> {
    if !distance_threshold.is_finite() || distance_threshold <= 0.0 || iterations == 0 {
        return Err(GeometryError::InvalidParameter);
    }
    if points.iter().any(|p| !p.x.is_finite() || !p.y.is_finite()) {
        return Err(GeometryError::NonFiniteCoordinate);
    }
    if points.len() < 2 {
        return Ok(None);
    }
    let distance = |p: Point, origin: Point, dx: f64, dy: f64| {
        ((p.x - origin.x) * dy - (p.y - origin.y) * dx).abs()
    };
    let mut sampler = Sampler(seed);
    let mut best: Vec<usize> = Vec::new();
    let mut best_error = f64::INFINITY;
    for _ in 0..iterations {
        let a = sampler.index(points.len());
        let mut b = sampler.index(points.len() - 1);
        if b >= a {
            b += 1;
        }
        let (dx, dy) = (points[b].x - points[a].x, points[b].y - points[a].y);
        let length = dx.hypot(dy);
        if !length.is_finite() || length == 0.0 {
            continue;
        }
        let (dx, dy) = (dx / length, dy / length);
        let mut inliers = Vec::new();
        let mut error = 0.0;
        for (i, &p) in points.iter().enumerate() {
            let d = distance(p, points[a], dx, dy);
            if d <= distance_threshold {
                inliers.push(i);
                error += d * d;
            }
        }
        if inliers.len() > best.len() || (inliers.len() == best.len() && error < best_error) {
            best = inliers;
            best_error = error;
        }
    }
    if best.len() < 2 {
        return Ok(None);
    }
    let fit = |indices: &[usize]| -> Result<Option<(Point, f64)>, GeometryError> {
        let subset: Vec<Point> = indices.iter().map(|&i| points[i]).collect();
        let Some(angle) = principal_axis(&subset)?.orientation_deg else {
            return Ok(None);
        };
        let n = subset.len() as f64;
        let origin = subset
            .iter()
            .fold(Point { x: 0.0, y: 0.0 }, |acc, p| Point {
                x: acc.x + p.x / n,
                y: acc.y + p.y / n,
            });
        Ok(Some((origin, angle)))
    };
    let Some((origin, angle)) = fit(&best)? else {
        return Ok(None);
    };
    let (dy, dx) = angle.to_radians().sin_cos();
    let inliers: Vec<usize> = points
        .iter()
        .enumerate()
        .filter_map(|(i, &p)| (distance(p, origin, dx, dy) <= distance_threshold).then_some(i))
        .collect();
    if inliers.len() < 2 {
        return Ok(None);
    }
    let Some((origin, angle)) = fit(&inliers)? else {
        return Ok(None);
    };
    let (dy, dx) = angle.to_radians().sin_cos();
    let rms_distance = (inliers
        .iter()
        .map(|&i| distance(points[i], origin, dx, dy).powi(2))
        .sum::<f64>()
        / inliers.len() as f64)
        .sqrt();
    Ok(Some(LineFit {
        origin,
        orientation_deg: angle,
        inlier_indices: inliers,
        rms_distance,
    }))
}

#[derive(Clone, Debug, PartialEq)]
pub struct CircularInterval {
    pub mean_deg: f64,
    /// Endpoints wrap at 180 or 360 degrees. Lower may exceed upper.
    pub lower_deg: f64,
    pub upper_deg: f64,
    pub resultant_length: f64,
    pub confidence: f64,
    pub sample_count: usize,
    pub valid_replicates: usize,
    pub directed: bool,
}

/// Percentile bootstrap interval in signed angular offsets from the sample mean.
/// Returns None when the sample has no identifiable circular mean.
pub fn bootstrap_circular(
    angles: &[f64],
    directed: bool,
    replicates: usize,
    confidence: f64,
    seed: u64,
) -> Result<Option<CircularInterval>, GeometryError> {
    if replicates == 0 || !confidence.is_finite() || confidence <= 0.0 || confidence >= 1.0 {
        return Err(GeometryError::InvalidParameter);
    }
    if angles.iter().any(|a| !a.is_finite()) {
        return Err(GeometryError::NonFiniteCoordinate);
    }
    if angles.is_empty() {
        return Ok(None);
    }
    let period: f64 = if directed { 360.0 } else { 180.0 };
    let wrap = |angle: f64| {
        let wrapped = angle.rem_euclid(period);
        if wrapped >= period { 0.0 } else { wrapped }
    };
    let radians: Vec<f64> = angles
        .iter()
        .map(|a| a.rem_euclid(period) * std::f64::consts::TAU / period)
        .collect();
    let mean = |sin: f64, cos: f64, n: usize| -> Option<(f64, f64)> {
        let resultant = sin.hypot(cos) / n as f64;
        (resultant > 1e-12).then(|| {
            (
                wrap(sin.atan2(cos) * period / std::f64::consts::TAU),
                resultant.min(1.0),
            )
        })
    };
    let (sin, cos) = radians
        .iter()
        .fold((0.0, 0.0), |(s, c), a| (s + a.sin(), c + a.cos()));
    let Some((mean_deg, resultant_length)) = mean(sin, cos, angles.len()) else {
        return Ok(None);
    };
    let mut sampler = Sampler(seed);
    let mut offsets = Vec::with_capacity(replicates);
    for _ in 0..replicates {
        let (mut sin, mut cos) = (0.0, 0.0);
        for _ in 0..angles.len() {
            let a = radians[sampler.index(radians.len())];
            sin += a.sin();
            cos += a.cos();
        }
        if let Some((angle, _)) = mean(sin, cos, angles.len()) {
            offsets.push((angle - mean_deg + period / 2.0).rem_euclid(period) - period / 2.0);
        }
    }
    if offsets.is_empty() {
        return Ok(None);
    }
    offsets.sort_by(f64::total_cmp);
    let quantile = |q: f64| {
        let pos = q * (offsets.len() - 1) as f64;
        let lo = pos.floor() as usize;
        let hi = pos.ceil() as usize;
        offsets[lo] + (offsets[hi] - offsets[lo]) * pos.fract()
    };
    let tail = (1.0 - confidence) / 2.0;
    Ok(Some(CircularInterval {
        mean_deg,
        lower_deg: wrap(mean_deg + quantile(tail)),
        upper_deg: wrap(mean_deg + quantile(1.0 - tail)),
        resultant_length,
        confidence,
        sample_count: angles.len(),
        valid_replicates: offsets.len(),
        directed,
    }))
}

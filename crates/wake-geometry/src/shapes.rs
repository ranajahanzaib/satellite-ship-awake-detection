//! Pixel-mask vectorization and planar geometry operations.

use std::collections::{BTreeSet, VecDeque};

use geo::{Area, MinimumRotatedRect, Simplify, Validation, algorithm::unary_union};
pub use geo::{LineString, MultiPolygon, Polygon};

use crate::{GeometryError, Point};

fn check_mask(mask: &[u8], width: usize, height: usize) -> Result<(), GeometryError> {
    if width.checked_mul(height) != Some(mask.len()) {
        return Err(GeometryError::MaskSizeMismatch);
    }
    Ok(())
}

/// Polygonize nonzero pixels as unit squares in column/row coordinates.
/// Edge-connected pixels are merged. Diagonal contacts remain separate polygons.
/// Interior rings represent holes in the mask.
pub fn mask_to_polygons(
    mask: &[u8],
    width: usize,
    height: usize,
) -> Result<Vec<Polygon<f64>>, GeometryError> {
    check_mask(mask, width, height)?;
    let mut runs = Vec::new();
    for row in 0..height {
        let mut col = 0;
        while col < width {
            if mask[row * width + col] == 0 {
                col += 1;
                continue;
            }
            let start = col;
            while col < width && mask[row * width + col] != 0 {
                col += 1;
            }
            let (x, end, y) = (start as f64, col as f64, row as f64);
            runs.push(Polygon::new(
                LineString::from(vec![(x, y), (end, y), (end, y + 1.0), (x, y + 1.0), (x, y)]),
                vec![],
            ));
        }
    }
    if runs.is_empty() {
        return Ok(vec![]);
    }
    let polygons = unary_union(&runs);
    if !polygons.is_valid() {
        return Err(GeometryError::InvalidGeometry);
    }
    Ok(polygons.0)
}

/// Return OGC validation messages, including non-finite coordinates.
pub fn polygon_validation_errors(polygon: &Polygon<f64>) -> Vec<String> {
    if std::iter::once(polygon.exterior())
        .chain(polygon.interiors().iter())
        .flat_map(|ring| ring.0.iter())
        .any(|p| !p.x.is_finite() || !p.y.is_finite())
    {
        return vec!["Polygon coordinates must be finite".into()];
    }
    if polygon.exterior().0.len() < 4 {
        return vec!["Polygon exterior needs at least three distinct vertices".into()];
    }
    polygon
        .validation_errors()
        .iter()
        .map(ToString::to_string)
        .collect()
}

/// Simplify rings with a distance tolerance in coordinate units.
/// Reject results that are invalid or lose an interior ring.
pub fn simplify_polygon(
    polygon: &Polygon<f64>,
    tolerance: f64,
) -> Result<Polygon<f64>, GeometryError> {
    if !tolerance.is_finite() || tolerance < 0.0 {
        return Err(GeometryError::InvalidParameter);
    }
    if !polygon_validation_errors(polygon).is_empty() {
        return Err(GeometryError::InvalidGeometry);
    }
    let simplified = polygon.simplify(tolerance);
    if !polygon_validation_errors(&simplified).is_empty()
        || simplified.interiors().len() != polygon.interiors().len()
        || simplified.unsigned_area() == 0.0
    {
        return Err(GeometryError::InvalidGeometry);
    }
    Ok(simplified)
}

#[derive(Clone, Debug, PartialEq)]
pub struct RectangleEstimate {
    pub corners: [Point; 4],
    pub area: f64,
    /// Axial angle of the long side. Squares have no unique long axis.
    pub orientation_deg: Option<f64>,
}

/// Minimum-area enclosing rectangle of a point set. Collinear sets have no area.
pub fn minimum_area_rectangle(
    points: &[Point],
) -> Result<Option<RectangleEstimate>, GeometryError> {
    if points.iter().any(|p| !p.x.is_finite() || !p.y.is_finite()) {
        return Err(GeometryError::NonFiniteCoordinate);
    }
    if points.len() < 3 {
        return Ok(None);
    }
    let line = LineString::from(points.iter().map(|p| (p.x, p.y)).collect::<Vec<_>>());
    let Some(rect) = line.minimum_rotated_rect() else {
        return Ok(None);
    };
    let area = rect.unsigned_area();
    let coords = &rect.exterior().0;
    if !area.is_finite() || area <= 0.0 || coords.len() != 5 {
        return Ok(None);
    }
    let corners = std::array::from_fn(|i| Point {
        x: coords[i].x,
        y: coords[i].y,
    });
    let edge = |i: usize| {
        (
            corners[i + 1].x - corners[i].x,
            corners[i + 1].y - corners[i].y,
        )
    };
    let (dx, dy) = edge(0);
    let (ex, ey) = edge(1);
    let (a, b) = (dx.hypot(dy), ex.hypot(ey));
    let orientation_deg = if (a - b).abs() <= a.max(b) * 1e-10 {
        None
    } else {
        let (x, y) = if a > b { (dx, dy) } else { (ex, ey) };
        Some(y.atan2(x).to_degrees().rem_euclid(180.0))
    };
    Ok(Some(RectangleEstimate {
        corners,
        area,
        orientation_deg,
    }))
}

/// Zhang–Suen thinning with zero padding. Retain a pixel in any component
/// that would otherwise disappear during simultaneous deletion.
pub fn skeletonize(mask: &[u8], width: usize, height: usize) -> Result<Vec<u8>, GeometryError> {
    check_mask(mask, width, height)?;
    let mut pixels: Vec<u8> = mask.iter().map(|&v| u8::from(v != 0)).collect();
    if width == 0 || height == 0 {
        return Ok(pixels);
    }
    loop {
        let mut changed = false;
        for pass in 0..2 {
            let mut remove = Vec::new();
            for y in 0..height {
                for x in 0..width {
                    if pixels[y * width + x] == 0 {
                        continue;
                    }
                    let at = |dx: isize, dy: isize| -> u8 {
                        let (nx, ny) = (x as isize + dx, y as isize + dy);
                        if nx < 0 || ny < 0 || nx >= width as isize || ny >= height as isize {
                            0
                        } else {
                            pixels[ny as usize * width + nx as usize]
                        }
                    };
                    let p = [
                        at(0, -1),
                        at(1, -1),
                        at(1, 0),
                        at(1, 1),
                        at(0, 1),
                        at(-1, 1),
                        at(-1, 0),
                        at(-1, -1),
                    ];
                    let count: u8 = p.iter().sum();
                    let transitions = (0..8).filter(|&i| p[i] == 0 && p[(i + 1) % 8] == 1).count();
                    let allowed = if pass == 0 {
                        p[0] * p[2] * p[4] == 0 && p[2] * p[4] * p[6] == 0
                    } else {
                        p[0] * p[2] * p[6] == 0 && p[0] * p[4] * p[6] == 0
                    };
                    if (2..=6).contains(&count) && transitions == 1 && allowed {
                        remove.push(y * width + x);
                    }
                }
            }
            changed |= !remove.is_empty();
            for i in remove {
                pixels[i] = 0;
            }
        }
        if !changed {
            break;
        }
    }
    // Simultaneous deletion can erase a small component, such as a 2x2 block.
    // Preserve one original pixel for each erased 8-connected component.
    let mut seen = vec![false; mask.len()];
    for start in 0..mask.len() {
        if mask[start] == 0 || seen[start] {
            continue;
        }
        seen[start] = true;
        let mut queue = VecDeque::from([start]);
        let mut survives = false;
        while let Some(i) = queue.pop_front() {
            survives |= pixels[i] != 0;
            let (x, y) = (i % width, i / width);
            for dy in -1isize..=1 {
                for dx in -1isize..=1 {
                    let (nx, ny) = (x as isize + dx, y as isize + dy);
                    if nx < 0 || ny < 0 || nx >= width as isize || ny >= height as isize {
                        continue;
                    }
                    let next = ny as usize * width + nx as usize;
                    if mask[next] != 0 && !seen[next] {
                        seen[next] = true;
                        queue.push_back(next);
                    }
                }
            }
        }
        if !survives {
            pixels[start] = 1;
        }
    }
    Ok(pixels)
}

/// Trace the thinned mask into pixel-center paths, split at junctions.
/// Closed paths repeat their first point. Isolated pixels form one-point paths.
pub fn centerlines(
    mask: &[u8],
    width: usize,
    height: usize,
) -> Result<Vec<Vec<Point>>, GeometryError> {
    let pixels = skeletonize(mask, width, height)?;
    let mut adjacent = vec![Vec::new(); pixels.len()];
    for i in 0..pixels.len() {
        if pixels[i] == 0 {
            continue;
        }
        let (x, y) = (i % width, i / width);
        for dy in -1isize..=1 {
            for dx in -1isize..=1 {
                let (nx, ny) = (x as isize + dx, y as isize + dy);
                if (dx == 0 && dy == 0)
                    || nx < 0
                    || ny < 0
                    || nx >= width as isize
                    || ny >= height as isize
                {
                    continue;
                }
                let next = ny as usize * width + nx as usize;
                if pixels[next] == 0 {
                    continue;
                }
                // Avoid diagonal shortcuts around an existing orthogonal connection.
                if dx != 0
                    && dy != 0
                    && (pixels[y * width + nx as usize] != 0
                        || pixels[ny as usize * width + x] != 0)
                {
                    continue;
                }
                adjacent[i].push(next);
            }
        }
    }
    let point = |i: usize| Point {
        x: (i % width) as f64 + 0.5,
        y: (i / width) as f64 + 0.5,
    };
    let edge = |a: usize, b: usize| (a.min(b), a.max(b));
    let mut visited = BTreeSet::new();
    let mut paths = Vec::new();
    let trace = |start: usize, next: usize, visited: &mut BTreeSet<(usize, usize)>| {
        let mut path = vec![point(start)];
        let (mut prev, mut current) = (start, next);
        visited.insert(edge(prev, current));
        loop {
            path.push(point(current));
            if adjacent[current].len() != 2 || current == start {
                break;
            }
            let following = *adjacent[current].iter().find(|&&n| n != prev).unwrap();
            if !visited.insert(edge(current, following)) {
                break;
            }
            (prev, current) = (current, following);
        }
        path
    };
    for i in 0..pixels.len() {
        if pixels[i] == 0 || adjacent[i].len() == 2 {
            continue;
        }
        if adjacent[i].is_empty() {
            paths.push(vec![point(i)]);
        }
        for &next in &adjacent[i] {
            if !visited.contains(&edge(i, next)) {
                paths.push(trace(i, next, &mut visited));
            }
        }
    }
    for (i, neighbors) in adjacent.iter().enumerate() {
        for &next in neighbors {
            if !visited.contains(&edge(i, next)) {
                paths.push(trace(i, next, &mut visited));
            }
        }
    }
    Ok(paths)
}

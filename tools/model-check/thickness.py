"""Wall thickness by rays: from points on the surface straight into the material
until they come out again. Only distances under the wall threshold matter, so
the rays are short and cheap."""
import math
from array import array

SPACING = 1.0      # mm between samples when the budget allows it
OPPOSITE = -0.9    # the far face must look nearly the other way (up to ~25 degrees apart)
INSET = 1e-4       # start just under the surface


def _layout(mesh, i, spacing):
    """Rows of sample points for one triangle: (A, ab, ac, row counts)."""
    a, b, c = (mesh.vertices[v] for v in mesh.tris[i])
    ab, bc, ca = math.dist(a, b), math.dist(b, c), math.dist(c, a)
    if bc >= ab and bc >= ca:
        a, b, c, longest = b, c, a, bc
    elif ca >= ab and ca >= bc:
        a, b, c, longest = c, a, b, ca
    else:
        longest = ab
    if longest <= 1.5 * spacing:
        return None
    height = 2 * mesh.areas[i] / longest
    rows = max(1, math.ceil(height / spacing))
    counts = [max(1, math.ceil((1 - (j + 0.5) / rows) * longest / spacing)) for j in range(rows)]
    return a, b, c, counts


def _grid(a, b, c, counts):
    """Rows parallel to the longest edge."""
    for j, n in enumerate(counts):
        f = (j + 0.5) / len(counts)
        for k in range(n):
            g = (k + 0.5) / n * (1 - f)
            yield (a[0] + (c[0] - a[0]) * f + (b[0] - a[0]) * g,
                   a[1] + (c[1] - a[1]) * f + (b[1] - a[1]) * g,
                   a[2] + (c[2] - a[2]) * f + (b[2] - a[2]) * g)


def _scattered(mesh, i, start, count):
    """`count` points evenly scattered over a triangle (the R2 sequence)."""
    a, b, c = (mesh.vertices[v] for v in mesh.tris[i])
    for m in range(start, start + count):
        u, v = (0.5 + 0.7548776662466927 * m) % 1.0, (0.5 + 0.5698402909980532 * m) % 1.0
        if u + v > 1:
            u, v = 1 - u, 1 - v
        yield (a[0] + (b[0] - a[0]) * u + (c[0] - a[0]) * v,
               a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v,
               a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v)


def samples(mesh, budget, record):
    """Yields (triangle, points, area one point stands for), and notes in
    `record` whether the model had to be sampled more thinly than the grid.

    Within the budget every triangle gets a grid about SPACING apart. A bigger
    model gets exactly the budget, shared out in proportion to what the grid
    would have taken and scattered evenly, so that long thin triangles are not
    all sampled at their middle."""
    areas = mesh.areas
    wanted = array('i', (0 for _ in range(len(mesh.tris))))
    total = 0
    for i, area in enumerate(areas):
        if area > 1e-9:
            layout = _layout(mesh, i, SPACING)
            wanted[i] = 1 if layout is None else sum(layout[3])
            total += wanted[i]
    record['partial'] = total > budget
    if total <= budget:
        for i, n in enumerate(wanted):
            if n:
                layout = _layout(mesh, i, SPACING)
                points = [mesh.centroid(i)] if layout is None else list(_grid(*layout))
                yield i, points, areas[i] / len(points)
        return
    share = budget / total
    carried, taken, used = 0.5, 0, 0
    for i, n in enumerate(wanted):
        if not n:
            continue
        carried += n * share
        count = int(carried) - taken
        if count:
            taken += count
            yield i, list(_scattered(mesh, i, used, count)), areas[i] / (n * share)
            used += count


def measure(mesh, wall, budget):
    """Samples closer than `wall` to the other side, as (distance, point,
    outward normal, area the sample stands for, triangle, how parallel the two
    sides are: 1 for exactly), and a record of the sampling.

    A ray only meets the walls of its own body (and its cavities): where bodies
    overlap, a slicer prints their union, so faces buried in another body are
    not walls."""
    normals = mesh.normals
    reach = wall - 0.005 - INSET
    found = []
    taken = sampled = 0
    total_area = sum(mesh.areas)
    record = {}
    for i, points, weight in samples(mesh, budget, record):
        nx, ny, nz = normal = normals[i]
        body = mesh.body_of[i]
        nearest = mesh.shell(body).nearest
        sampled += 1
        taken += len(points)
        for p in points:
            hit = nearest(p[0] - nx * INSET, p[1] - ny * INSET, p[2] - nz * INSET, -nx, -ny, -nz, reach)
            if hit is None:
                continue
            t, j = hit
            mx, my, mz = normals[j]
            facing = nx * mx + ny * my + nz * mz
            if facing < OPPOSITE and t > 0.002:
                far = t + INSET + 0.002
                if (mesh.covered((p[0] + nx * 0.002, p[1] + ny * 0.002, p[2] + nz * 0.002), body)
                        or mesh.covered((p[0] - nx * far, p[1] - ny * far, p[2] - nz * far), body)):
                    continue
                found.append((t + INSET, p, normal, weight, i, -facing))
    partial = record['partial']
    spacing = max(SPACING, math.sqrt(total_area / taken)) if partial and taken else SPACING
    return found, {'samples': taken, 'spacing_mm': round(spacing, 3), 'partial': partial,
                   'triangles_sampled': sampled, 'triangles': len(mesh.tris)}

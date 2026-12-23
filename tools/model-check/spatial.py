"""A box tree over triangles, so that rays do not have to try every triangle."""
from array import array

LEAF = 6
EPS = 1e-9


class Tree:
    """Node: (x0, y0, z0, x1, y1, z1, left, right). In a leaf `left` is None and
    `right` is a list of triangles prepared for the intersection test."""

    def __init__(self, vertices, triangles, ids):
        count = len(ids)
        blank = bytes(8 * count)
        lows = [array('d', blank) for _ in range(3)]
        highs = [array('d', blank) for _ in range(3)]
        mids = [array('d', blank) for _ in range(3)]
        data = []
        for k, i in enumerate(ids):
            a, b, c = triangles[i]
            p, q, r = vertices[a], vertices[b], vertices[c]
            for axis in range(3):
                u, v, w = p[axis], q[axis], r[axis]
                lo = u if u < v else v
                hi = v if u < v else u
                if w < lo:
                    lo = w
                elif w > hi:
                    hi = w
                lows[axis][k] = lo
                highs[axis][k] = hi
                mids[axis][k] = lo + hi
            data.append((p[0], p[1], p[2], q[0] - p[0], q[1] - p[1], q[2] - p[2],
                         r[0] - p[0], r[1] - p[1], r[2] - p[2], i))
        self.root = self._build(list(range(count)), lows, highs, mids, data) if count else None

    @classmethod
    def joined(cls, trees):
        """One tree over several, keeping each intact: bodies that overlap then
        do not spoil each other's boxes."""
        def pair(nodes):
            if len(nodes) == 1:
                return nodes[0]
            box = [min(n[a] for n in nodes) for a in range(3)]
            box += [max(n[a] for n in nodes) for a in range(3, 6)]
            size = (box[3] - box[0], box[4] - box[1], box[5] - box[2])
            axis = size.index(max(size))
            nodes.sort(key=lambda n: n[axis] + n[axis + 3])
            half = len(nodes) // 2
            return (*box, pair(nodes[:half]), pair(nodes[half:]))

        tree = cls.__new__(cls)
        nodes = [t.root for t in trees if t.root is not None]
        tree.root = pair(nodes) if nodes else None
        return tree

    def _build(self, ks, lows, highs, mids, data):
        box = [min(map(lows[a].__getitem__, ks)) for a in range(3)]
        box += [max(map(highs[a].__getitem__, ks)) for a in range(3)]
        if len(ks) <= LEAF:
            return (*box, None, [data[k] for k in ks])
        size = (box[3] - box[0], box[4] - box[1], box[5] - box[2])
        ks.sort(key=mids[size.index(max(size))].__getitem__)
        half = len(ks) // 2
        return (*box, self._build(ks[:half], lows, highs, mids, data),
                self._build(ks[half:], lows, highs, mids, data))

    def nearest(self, ox, oy, oz, dx, dy, dz, length):
        """The first triangle within `length` along a unit direction, as
        (distance, triangle id), or None. Meant for short segments."""
        if self.root is None:
            return None
        ex, ey, ez = ox + dx * length, oy + dy * length, oz + dz * length
        lx, hx = (ox, ex) if ox < ex else (ex, ox)
        ly, hy = (oy, ey) if oy < ey else (ey, oy)
        lz, hz = (oz, ez) if oz < ez else (ez, oz)
        best, found = length, -1
        stack = [self.root]
        while stack:
            x0, y0, z0, x1, y1, z1, left, right = stack.pop()
            if x0 > hx or x1 < lx or y0 > hy or y1 < ly or z0 > hz or z1 < lz:
                continue
            if left is not None:
                stack.append(left)
                stack.append(right)
                continue
            for ax, ay, az, ux, uy, uz, vx, vy, vz, i in right:
                px, py, pz = dy * vz - dz * vy, dz * vx - dx * vz, dx * vy - dy * vx
                det = ux * px + uy * py + uz * pz
                if -EPS < det < EPS:
                    continue
                inv = 1.0 / det
                sx, sy, sz = ox - ax, oy - ay, oz - az
                u = (sx * px + sy * py + sz * pz) * inv
                if u < -1e-7 or u > 1.0000001:
                    continue
                qx, qy, qz = sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux
                v = (dx * qx + dy * qy + dz * qz) * inv
                if v < -1e-7 or u + v > 1.0000001:
                    continue
                t = (vx * qx + vy * qy + vz * qz) * inv
                if 0.0 < t <= best:
                    best, found = t, i
        return None if found < 0 else (best, found)

    def hits(self, origin, direction):
        """Yields (distance, triangle id) for everything an endless ray crosses."""
        if self.root is None:
            return
        ox, oy, oz = origin
        dx, dy, dz = direction
        ix = 1.0 / dx if dx else 1e30
        iy = 1.0 / dy if dy else 1e30
        iz = 1.0 / dz if dz else 1e30
        stack = [self.root]
        while stack:
            x0, y0, z0, x1, y1, z1, left, right = stack.pop()
            a, b = (x0 - ox) * ix, (x1 - ox) * ix
            near, far = (a, b) if a < b else (b, a)
            a, b = (y0 - oy) * iy, (y1 - oy) * iy
            if a > b:
                a, b = b, a
            near, far = max(near, a), min(far, b)
            a, b = (z0 - oz) * iz, (z1 - oz) * iz
            if a > b:
                a, b = b, a
            near, far = max(near, a), min(far, b)
            if near > far + 1e-9 or far < 0:
                continue
            if left is not None:
                stack.append(left)
                stack.append(right)
                continue
            for ax, ay, az, ux, uy, uz, vx, vy, vz, i in right:
                px, py, pz = dy * vz - dz * vy, dz * vx - dx * vz, dx * vy - dy * vx
                det = ux * px + uy * py + uz * pz
                if -EPS < det < EPS:
                    continue
                inv = 1.0 / det
                sx, sy, sz = ox - ax, oy - ay, oz - az
                u = (sx * px + sy * py + sz * pz) * inv
                if u < -1e-7 or u > 1.0000001:
                    continue
                qx, qy, qz = sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux
                v = (dx * qx + dy * qy + dz * qz) * inv
                if v < -1e-7 or u + v > 1.0000001:
                    continue
                t = (vx * qx + vy * qy + vz * qz) * inv
                if t > 0.0:
                    yield t, i


# Skew on purpose: an axis-parallel ray tends to run along edges of CAD shapes.
SKEW = (0.5377, 0.6013, 0.5906)


def crossings(distances):
    """How many times a ray went through a surface."""
    count, last = 0, -1.0
    for t in sorted(distances):
        if t - last > 1e-6:  # a shared edge reports once per triangle
            count += 1
        last = t
    return count

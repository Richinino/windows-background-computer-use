"""Topology of a triangle mesh: welding, open and non-manifold edges, which way
triangles face, and which bodies there are."""
import math
from array import array

from loader import ModelError, Triples
from spatial import SKEW, Tree, crossings

MAX_BODIES = 5000        # a mesh in more pieces than this is broken, not a model
MAX_OVERLAPS = 200       # more bodies than this in one place: buried faces are not looked for
MAX_OVERLAP_PAIRS = 500_000   # pairs of overlapping boxes: beyond that it is a pile, not looked into
PILE = 8                      # a body with more others than this in its place is in a pile; there
MAX_COVER_WORK = 4_000_000    # the search for buried faces is bounded: 1 per body asked,
RAY_WORK = 24                 # RAY_WORK more when a ray is needed
MAX_EDGE_USES = 64            # triangles on one edge; more means the same walls over and over
PILED_CAVITIES = 16      # overlaps per cavity of one solid: beyond that they are copies, not holes
MAX_NESTING_CHECK = 500  # bodies; beyond that nesting is not worked out
LOOSE_CHECK_FROM = 100_000  # triangles; see Mesh._check_loose


class Sets:
    """Union-find."""

    def __init__(self):
        self.parent = {}

    def find(self, x):
        parent = self.parent
        root = parent.setdefault(x, x)
        while parent[root] != root:
            root = parent[root]
        while parent[x] != root:
            parent[x], x = root, parent[x]
        return root

    def join(self, a, b):
        a, b = self.find(a), self.find(b)
        if a != b:
            self.parent[a] = b

    def groups(self, items):
        out = {}
        for x in items:
            out.setdefault(self.find(x), []).append(x)
        return list(out.values())


class Body:
    __slots__ = ('tris', 'object', 'closed', 'lo', 'hi', 'volume', 'moment', 'depth', 'cavity',
                 'flipped')

    def __init__(self, tris, obj):
        self.tris = tris
        self.object = obj
        self.closed = True
        self.lo = self.hi = None
        self.volume = 0.0
        self.moment = (0.0, 0.0, 0.0)  # volume-weighted centre times volume
        self.depth = 0                 # how many closed bodies surround it
        self.cavity = False
        self.flipped = ()              # triangles that faced the wrong way

    def size(self):
        return [h - l for l, h in zip(self.lo, self.hi)]


class Mesh:
    """`tris` holds only real triangles, turned to face out. All other lists are
    indexed like it."""

    def __init__(self, model, weld=0.001):
        self.vertices = model.vertices
        self.tris = Triples('i')
        self.tri_object = array('i')
        self.degenerate = 0
        self.degenerate_at = None
        for (a, b, c), obj in zip(model.triangles, model.tri_object):
            if a == b or b == c or a == c:
                self._drop(a)
            else:
                self.tris.append((a, b, c))
                self.tri_object.append(obj)
        self._check_loose()
        half = self._half_edges()
        if weld > 0 and self._weld(half, weld):
            half = None
            half = self._half_edges()
        self._split(half)
        half = None
        self.cover_work = MAX_COVER_WORK
        self.trees = [Tree(self.vertices, self.tris, body.tris) for body in self.bodies]
        self.tree = Tree.joined(self.trees)
        self._orient()
        self._shapes()
        self._nest()
        self._face_out()
        self._group()
        piled = any(len(others) > PILE for others in self.overlapping.values())
        self.cover_work = MAX_COVER_WORK if piled else math.inf

    def _check_loose(self):
        """A surface has about half as many corners as triangles. A big file
        with over twice as many is loose triangles; refuse it before welding
        and edge lists cost hundreds of megabytes."""
        if len(self.tris) > LOOSE_CHECK_FROM and len(self.vertices) > 2 * len(self.tris):
            raise ModelError('broken', 'Sieť je rozpadnutá: väčšina z %d trojuholníkov nemá so susedmi '
                             'spoločné vrcholy (samostatných kúskov je cez %d). Oprav model v sliceri alebo CAD-e.'
                             % (len(self.tris), MAX_BODIES))

    def _drop(self, vertex):
        self.degenerate += 1
        if self.degenerate_at is None:
            self.degenerate_at = self.vertices[vertex]

    # ---- edges ----

    def _half_edges(self):
        """One number per side of every triangle, sorted so that the sides of an
        edge are together: edge << 32 | 2 * triangle + (runs from the higher vertex)."""
        n = len(self.vertices)
        half = []
        add = half.append
        use = 0
        for a, b, c in self.tris:
            add((a * n + b) << 32 | use if a < b else (b * n + a) << 32 | use + 1)
            add((b * n + c) << 32 | use if b < c else (c * n + b) << 32 | use + 1)
            add((c * n + a) << 32 | use if c < a else (a * n + c) << 32 | use + 1)
            use += 2
        half.sort()
        return half

    @staticmethod
    def _edges(half):
        """Yields (edge, [2 * triangle + reversed, ...])."""
        i, end = 0, len(half)
        while i < end:
            edge = half[i] >> 32
            j = i + 1
            while j < end and half[j] >> 32 == edge:
                j += 1
            yield edge, [code & 0xFFFFFFFF for code in half[i:j]]
            i = j

    def _weld(self, half, tolerance):
        """Merges vertices closer than `tolerance`, only where the mesh is open."""
        n = len(self.vertices)
        border = {}
        for edge, uses in self._edges(half):
            if len(uses) == 1:
                obj = self.tri_object[uses[0] >> 1]
                border[edge // n] = obj
                border[edge % n] = obj
        cells, merged = {}, {}
        for v in sorted(border):
            x, y, z = p = self.vertices[v]
            obj = border[v]
            cx, cy, cz = int(x // tolerance), int(y // tolerance), int(z // tolerance)
            near = (w for i in (cx - 1, cx, cx + 1) for j in (cy - 1, cy, cy + 1)
                    for k in (cz - 1, cz, cz + 1) for w in cells.get((obj, i, j, k), ()))
            match = next((w for w in near if math.dist(p, self.vertices[w]) <= tolerance), None)
            if match is None:
                cells.setdefault((obj, cx, cy, cz), []).append(v)
            else:
                merged[v] = match
        if not merged:
            return False
        tris, objects = Triples('i'), array('i')
        for t, obj in zip(self.tris, self.tri_object):
            a, b, c = (merged.get(v, v) for v in t)
            if a == b or b == c or a == c:
                self._drop(a)
            else:
                tris.append((a, b, c))
                objects.append(obj)
        self.tris, self.tri_object = tris, objects
        return True

    def _split(self, half):
        """Open and non-manifold edges, neighbours, and which triangles hang together."""
        n, count = len(self.vertices), len(self.tris)
        self.open_edges, self.non_manifold = [], []
        # Three places per triangle: 2 * neighbour + (both walk the edge the same way).
        self.links = links = array('i', [-1]) * (3 * count)
        filled = bytearray(count)
        parent = array('i', range(count))

        def find(x):
            while parent[x] != x:
                parent[x] = x = parent[parent[x]]
            return x

        for edge, uses in self._edges(half):
            if len(uses) > MAX_EDGE_USES:  # every ray would go through all the copies
                raise ModelError('broken', 'Sieť je rozpadnutá: jednu hranu má %d trojuholníkov (limit %d), tie '
                                 'isté steny sú v nej zrejme mnohokrát. Oprav model v sliceri alebo CAD-e.'
                                 % (len(uses), MAX_EDGE_USES))
            if len(uses) == 2:
                a, b = uses
                i, j = a >> 1, b >> 1
                same = not ((a ^ b) & 1)  # then the two disagree about which way is out
                links[3 * i + filled[i]] = 2 * j + same
                links[3 * j + filled[j]] = 2 * i + same
                filled[i] += 1
                filled[j] += 1
            elif len(uses) == 1:
                self.open_edges.append((edge // n, edge % n, uses[0] >> 1))
            else:
                self.non_manifold.append((edge // n, edge % n, uses[0] >> 1))
            first = find(uses[0] >> 1)
            for other in uses[1:]:
                root = find(other >> 1)
                if root != first:
                    parent[root] = first
        roots = array('i', (find(i) for i in range(count)))
        pieces = len(set(roots))
        if pieces > MAX_BODIES:
            raise ModelError('broken', 'Sieť je rozpadnutá na %d samostatných kúskov (limit %d), '
                             'také niečo sa nedá zmysluplne merať. Oprav model v sliceri alebo CAD-e.'
                             % (pieces, MAX_BODIES))
        number = {}
        self.body_of = body_of = array('i', (number.setdefault(r, len(number)) for r in roots))
        members = [array('i') for _ in number]
        for i, b in enumerate(body_of):
            members[b].append(i)
        self.bodies = [Body(tris, self.tri_object[tris[0]]) for tris in members]
        for edge_list in (self.open_edges, self.non_manifold):
            for _, _, i in edge_list:
                self.bodies[body_of[i]].closed = False

    def neighbours(self, i):
        """Triangles that share a proper (two-sided) edge with triangle i."""
        return [code >> 1 for code in self.links[3 * i:3 * i + 3] if code >= 0]

    # ---- orientation and bodies ----

    def _orient(self):
        """Marks in `self.turn` the triangles that disagree with their patch."""
        count = len(self.tris)
        links = self.links
        seen = bytearray(count)
        parity = bytearray(count)
        self.turn = turn = bytearray(count)
        self.twisted = False
        for seed in range(count):
            if seen[seed]:
                continue
            seen[seed] = 1
            patch, stack = [seed], [seed]
            while stack:
                i = stack.pop()
                for code in links[3 * i:3 * i + 3]:
                    if code < 0:
                        continue
                    j = code >> 1
                    want = parity[i] ^ (code & 1)
                    if not seen[j]:
                        seen[j] = 1
                        parity[j] = want
                        patch.append(j)
                        stack.append(j)
                    elif parity[j] != want:
                        self.twisted = True
            weight = [0.0, 0.0]
            for i in patch:
                weight[parity[i]] += self._area2(i)
            wrong = 1 if weight[0] >= weight[1] else 0
            for i in patch:
                turn[i] = parity[i] == wrong

    def _cross(self, i):
        a, b, c = self.tris[i]
        ax, ay, az = self.vertices[a]
        bx, by, bz = self.vertices[b]
        cx, cy, cz = self.vertices[c]
        ux, uy, uz, vx, vy, vz = bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az
        return uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx

    def _area2(self, i):
        return math.hypot(*self._cross(i))

    def _shapes(self):
        vertices, tris, turn = self.vertices, self.tris, self.turn
        for body in self.bodies:
            used = {v for i in body.tris for v in tris[i]}
            body.lo = [float('inf')] * 3
            body.hi = [float('-inf')] * 3
            for v in used:
                for k, value in enumerate(vertices[v]):
                    if value < body.lo[k]:
                        body.lo[k] = value
                    if value > body.hi[k]:
                        body.hi[k] = value
            ox, oy, oz = body.lo
            volume = mx = my = mz = 0.0
            for i in body.tris:
                a, b, c = tris[i]
                if turn[i]:
                    b, c = c, b
                ax, ay, az = vertices[a]
                bx, by, bz = vertices[b]
                cx, cy, cz = vertices[c]
                ax, ay, az, bx, by, bz = ax - ox, ay - oy, az - oz, bx - ox, by - oy, bz - oz
                cx, cy, cz = cx - ox, cy - oy, cz - oz
                v = (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6.0
                volume += v
                mx += v * (ax + bx + cx) / 4.0
                my += v * (ay + by + cy) / 4.0
                mz += v * (az + bz + cz) / 4.0
            body.volume = volume
            body.moment = (mx + ox * volume, my + oy * volume, mz + oz * volume)

    def holds(self, number, point):
        """Whether the point is inside closed body `number`."""
        body = self.bodies[number]
        if not (body.closed and all(body.lo[k] <= point[k] <= body.hi[k] for k in range(3))):
            return False
        self.cover_work -= RAY_WORK
        return crossings([t for t, _ in self.trees[number].hits(point, SKEW)]) % 2 == 1

    def shell(self, number):
        """The tree of the walls body `number` belongs to: a solid with its cavities."""
        return self.shells[self.group_of[number]]

    def covered(self, point, number):
        """Is the point inside a solid of the same object other than the one
        body `number` belongs to? Then it is not on the outside of the print."""
        for other in self.overlapping.get(self.group_of[number], ()):
            if self.cover_work <= 0:  # copies piled on each other can ask for hours
                self.crowded = True
                return False
            self.cover_work -= 1 + len(self.cavities.get(other, ()))
            if self.holds(other, point) and not any(self.holds(c, point) for c in self.cavities.get(other, ())):
                return True
        return False

    def _group(self):
        """Puts every cavity with the solid around it and finds solids that share space."""
        def encloses(outer, inner):
            return (outer.lo[0] <= inner.lo[0] + 1e-6 and outer.hi[0] >= inner.hi[0] - 1e-6
                    and outer.lo[1] <= inner.lo[1] + 1e-6 and outer.hi[1] >= inner.hi[1] - 1e-6
                    and outer.lo[2] <= inner.lo[2] + 1e-6 and outer.hi[2] >= inner.hi[2] - 1e-6)

        solids = [n for n, b in enumerate(self.bodies) if not b.cavity]
        self.group_of = list(range(len(self.bodies)))
        self.cavities = {}
        self.crowded_cavities = False
        smallest_first = {}  # object -> its solids; the first that encloses a cavity is its wall
        for n in sorted(solids, key=lambda s: math.prod(self.bodies[s].size())):
            smallest_first.setdefault(self.bodies[n].object, []).append(n)
        for n, body in enumerate(self.bodies):
            if body.cavity:
                parent = next((s for s in smallest_first.get(body.object, ())
                               if encloses(self.bodies[s], body)), None)
                if parent is not None:
                    self.group_of[n] = parent
                    self.cavities.setdefault(parent, []).append(n)
        for parent, members in list(self.cavities.items()):
            if self._piled(members):  # one ray would have to go through every copy
                self.crowded_cavities = True
                for n in members:
                    self.group_of[n] = n
                del self.cavities[parent]
        self.shells = {g: self.trees[g] for g in set(self.group_of)}
        for parent, members in self.cavities.items():
            self.shells[parent] = Tree.joined([self.trees[n] for n in [parent, *members]])
        self.overlapping = {}
        self.crowded = self.crowded_cavities
        pairs = 0
        solids.sort(key=lambda n: self.bodies[n].lo[0])
        for k, n in enumerate(solids):
            a = self.bodies[n]
            for m in solids[k + 1:]:
                b = self.bodies[m]
                if b.lo[0] > a.hi[0]:
                    break
                if a.object == b.object and all(a.lo[i] <= b.hi[i] and b.lo[i] <= a.hi[i] for i in (1, 2)):
                    self.overlapping.setdefault(n, []).append(m)
                    self.overlapping.setdefault(m, []).append(n)
                    pairs += 1
            if pairs > MAX_OVERLAP_PAIRS:
                self.crowded = True
                self.overlapping = {}
                break
        for n, others in self.overlapping.items():
            if len(others) > MAX_OVERLAPS:
                self.crowded = True
                del others[MAX_OVERLAPS:]

    def _piled(self, numbers):
        """Whether these bodies mostly lie in each other."""
        limit, pairs = PILED_CAVITIES * len(numbers), 0
        boxes = sorted(((self.bodies[n].lo, self.bodies[n].hi) for n in numbers), key=lambda box: box[0][0])
        for k, (lo, hi) in enumerate(boxes):
            for other_lo, other_hi in boxes[k + 1:]:
                if other_lo[0] > hi[0]:
                    break
                if lo[1] <= other_hi[1] and other_lo[1] <= hi[1] and lo[2] <= other_hi[2] and other_lo[2] <= hi[2]:
                    pairs += 1
                    if pairs > limit:
                        return True
        return False

    def centroid(self, i):
        a, b, c = self.tris[i]
        p, q, r = self.vertices[a], self.vertices[b], self.vertices[c]
        return ((p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3, (p[2] + q[2] + r[2]) / 3)

    def _nest(self):
        closed = [b for b in self.bodies if b.closed]
        self.nesting_skipped = len(closed) > MAX_NESTING_CHECK
        if self.nesting_skipped or len(closed) < 2:
            return
        numbers = [n for n, b in enumerate(self.bodies) if b.closed]
        for body in closed:
            point = self.centroid(body.tris[0])
            for number in numbers:
                outer = self.bodies[number]
                if (outer is not body and outer.object == body.object
                        and all(body.lo[k] >= outer.lo[k] - 1e-6 and body.hi[k] <= outer.hi[k] + 1e-6
                                for k in range(3))
                        and self.holds(number, point)):
                    body.depth += 1

    def _face_out(self):
        """Decides which way closed bodies should face and turns the triangles."""
        turn = self.turn
        for body in self.bodies:
            if body.closed:
                hollow = body.depth % 2 == 1
                if hollow and body.volume < 0:
                    body.cavity = True
                elif body.volume < 0:
                    # Without nesting, an inward shell among many may be a cavity: leave it.
                    if self.nesting_skipped and len(self.bodies) > 1:
                        body.cavity = True
                    else:
                        for i in body.tris:
                            turn[i] ^= 1
                        body.volume = -body.volume
                        body.moment = tuple(-m for m in body.moment)
            body.flipped = [i for i in body.tris if turn[i]]
        data = self.tris.data
        for i, flip in enumerate(turn):
            if flip:
                k = 3 * i
                data[k + 1], data[k + 2] = data[k + 2], data[k + 1]
        self.normals = normals = Triples('d')
        self.areas = areas = array('d')
        for i in range(len(self.tris)):
            x, y, z = self._cross(i)
            length = math.hypot(x, y, z)
            areas.append(length / 2)
            normals.append((x / length, y / length, z / length) if length > 1e-12 else (0.0, 0.0, 0.0))

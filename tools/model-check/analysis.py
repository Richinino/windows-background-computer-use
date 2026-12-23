"""Turns a model file into findings. Every finding says what, how bad, how much,
against which threshold, where (model coordinates, mm) and from where to look."""
import gc
import math
import os
from dataclasses import dataclass, field
from functools import partial

import thickness
from loader import Limits, load
from mesh import Mesh, Sets

SEVERITIES = ('error', 'warning', 'info')
VIEWS = (('front', 'spredu', (0, -1, 0)), ('back', 'zozadu', (0, 1, 0)),
         ('left', 'zľava', (-1, 0, 0)), ('right', 'sprava', (1, 0, 0)),
         ('top', 'zhora', (0, 0, 1)), ('bottom', 'zdola', (0, 0, -1)))
AXES = 'Z smeruje hore; pohľad „spredu“ sa díva v smere +Y, „sprava“ v smere −X.'

TOUCHING = 0.05          # mm, boxes this close belong to one group
MIN_THIN_AREA = 0.5      # mm², smaller thin spots are only counted
MIN_OVERHANG_AREA = 1.0  # mm²
BIG_OVERHANG = 10.0      # mm², below this an overhang is only worth a mention
WALL_ANGLE = 10          # degrees: sides further from parallel are a sharp edge, not a wall
FLAT = 0.9               # |normal z| above this: a lying sheet, printed in layers
FLOOR_LAYERS = 3         # a lying sheet of at least this many layers is normal
MIN_EDGE_AREA = 1.0      # mm²
TOLERANCE = 0.01         # mm, a wall this close to a threshold is not under it

LIMITS = (
    'Meria len geometriu. Pevnosť ani namáhanie nepočíta: nepozná materiál, nastavenia tlače, '
    'smer a veľkosť zaťaženia ani to, na čo diel slúži.',
    'Predpokladá, že sa tlačí tak, ako je v súbore: os Z hore, najnižší bod na podložke. '
    'Pri inom otočení budú previsy, dosadacia plocha a stabilita iné.',
    'Ťažisko sa počíta pre plný rovnomerný materiál; výplň ho môže posunúť.',
    'Neskúša pretínajúce sa steny ani úzke štrbiny, ktoré sa pri tlači zlejú.',
)


@dataclass
class Options:
    wall: float = 1.2
    nozzle: float = 0.4
    layer: float = 0.2            # printed layer height
    overhang: float = 45.0        # degrees from vertical
    bed: tuple = (220.0, 220.0, 250.0)
    units: str = 'mm'             # of STL files
    tip_angle: float = 10.0       # degrees of lean the part should survive
    min_contact: float = 100.0    # mm²
    bed_tolerance: float = 0.05   # mm
    samples: int = 150_000
    max_findings: int = 8         # per kind
    weld: float = 0.001           # mm
    limits: Limits = field(default_factory=Limits)


def num(value, digits=1):
    """A number the Slovak way."""
    text = '%.*f' % (digits, value)
    if text.startswith('-') and float(text) == 0:
        text = text[1:]
    return text.replace('.', ',')


def times(values, digits=1):
    return ' × '.join(num(v, digits) for v in values)


def plural(n, one, few, many):
    return '%d %s' % (n, one if n == 1 else few if 2 <= n <= 4 else many)


def _unit(v):
    length = math.hypot(*v)
    return tuple(c / length for c in v) if length > 1e-12 else (0.0, 0.0, 1.0)


def _view_name(direction):
    return max(VIEWS, key=lambda view: sum(a * b for a, b in zip(view[2], direction)))


def _fixed(point, direction):
    return lambda: (point, direction, False)


class Report:
    """Collects findings, keeping only the worst few of each kind. Where a
    finding is and from where to look (`aim`) is worked out only for those kept:
    it costs rays."""

    def __init__(self, options):
        self.options = options
        self.kinds = {}   # kind -> [(rank, -weight, order, finding, aim)]
        self.omitted = {}
        self.order = 0

    def add(self, kind, severity, value, unit, threshold, aim, message, weight=0.0, **extra):
        finding = {'kind': kind, 'severity': severity, 'value': round(value, 3), 'unit': unit,
                   'threshold': round(threshold, 3), 'message': message, **extra}
        self.order += 1
        entries = self.kinds.setdefault(kind, [])
        entries.append((SEVERITIES.index(severity), -weight, self.order, finding, aim))
        if len(entries) > 4 * self.options.max_findings:
            self._cut(kind)

    def _cut(self, kind):
        entries = self.kinds[kind]
        entries.sort(key=lambda e: e[:3])
        extra = len(entries) - self.options.max_findings
        if extra > 0:
            self.omitted[kind] = self.omitted.get(kind, 0) + extra
            del entries[self.options.max_findings:]

    def findings(self):
        """Worst first, at most `max_findings` of a kind; also what was left out."""
        for kind in self.kinds:
            self._cut(kind)
        out = []
        for *_, finding, aim in sorted((e for entries in self.kinds.values() for e in entries),
                                       key=lambda e: e[:3]):
            point, direction, hidden = aim()
            name, label, _ = _view_name(direction)
            finding['position'] = [round(c, 3) for c in point]
            finding['view'] = {'from': name, 'label': label,
                               'direction': [round(c, 3) for c in direction], 'hidden': hidden}
            out.append(finding)
        return out, self.omitted


class Analysis:
    def __init__(self, model, options):
        self.model = model
        self.o = options
        self.counts = len(model.triangles), len(model.vertices)
        self.mesh = Mesh(model, options.weld)
        model.triangles = model.tri_object = None  # the mesh has its own copy
        self.tree = self.mesh.tree
        self.report = Report(options)
        self.notes = list(model.notes)
        self.sampling = None
        self.objects = {}  # object -> its bodies
        for body in self.mesh.bodies:
            self.objects.setdefault(body.object, []).append(body)
        if not self.mesh.tris:
            self.lo = self.hi = list(model.vertices[0])
            self.bed = {}
            return
        self.lo, self.hi = self._box(self.mesh.bodies)
        self.bed = {obj: self._box(bodies)[0][2] for obj, bodies in self.objects.items()}

    @staticmethod
    def _box(bodies):
        return ([min(b.lo[k] for b in bodies) for k in range(3)],
                [max(b.hi[k] for b in bodies) for k in range(3)])

    def name(self, obj):
        return self.model.objects[obj] if len(self.objects) > 1 else None

    # ---- where to look from ----

    def hidden(self, point, direction):
        start = tuple(p + d * 0.002 for p, d in zip(point, direction))
        return next(self.tree.hits(start, direction), None) is not None

    def view(self, point, normal):
        """The direction to look from: along the normal, else from a side that
        sees the spot, else along the normal and marked as hidden."""
        normal = _unit(normal)
        sides = sorted((v[2] for v in VIEWS), key=lambda d: -sum(a * b for a, b in zip(d, normal)))
        for direction in [normal] + [d for d in sides if sum(a * b for a, b in zip(d, normal)) > 0.2]:
            if not self.hidden(point, direction):
                return direction, False
        return normal, True

    def aim(self, point, normal):
        return (point, *self.view(point, normal))

    def spot_triangles(self, ids):
        mesh = self.mesh
        return self.spot([(mesh.centroid(i), mesh.normals[i], mesh.areas[i]) for i in ids])

    def spot(self, samples):
        """From (point, normal, weight), a real surface point near the middle of
        the region that can be seen if any can."""
        total = sum(s[2] for s in samples) or 1.0
        middle = [sum(s[0][k] * s[2] for s in samples) / total for k in range(3)]
        ordered = sorted(samples, key=lambda s: math.dist(s[0], middle))
        first = None
        for point, normal, _ in ordered[:4] + ordered[::max(1, len(ordered) // 60)]:
            direction, hidden = self.view(point, normal)
            if not hidden:
                return point, direction, False
            first = first or (point, direction, True)
        return first

    # ---- topology ----

    def topology(self):
        mesh, report, vertices = self.mesh, self.report, self.mesh.vertices
        if mesh.degenerate:
            n = mesh.degenerate
            report.add('degenerate', 'info', n, 'ks', 0, _fixed(mesh.degenerate_at, (0, 0, 1)),
                       'Vynechané %s s dvoma rovnakými rohmi.' % plural(n, 'stena', 'steny', 'stien'))
        for edges, kind, text in (
                (mesh.open_edges, 'open_edges', 'Diera v sieti: otvorené hrany, obvod %s mm (%s).'),
                (mesh.non_manifold, 'non_manifold', 'Hrany, kde sa stretá viac ako dve steny: %s mm (%s).')):
            sets = Sets()
            for a, b, _ in edges:
                sets.join(a, b)
            groups = {}
            for edge in edges:
                groups.setdefault(sets.find(edge[0]), []).append(edge)
            for group in groups.values():
                self._edge_finding(kind, text, group)
        for body in mesh.bodies:
            self._flipped(body)
        if mesh.twisted:
            self.notes.append('Časť siete sa nedá jednotne zorientovať (ako Möbiova páska).')
        if mesh.nesting_skipped:
            self.notes.append('Telies je priveľa, neskúšalo sa, ktoré leží vnútri ktorého.')

    def _edge_finding(self, kind, text, group):
        vertices = self.mesh.vertices
        lengths = [math.dist(vertices[a], vertices[b]) for a, b, _ in group]
        total = sum(lengths)
        middles = [[(vertices[a][k] + vertices[b][k]) / 2 for k in range(3)] for a, b, _ in group]
        centre = [sum(m[k] * l for m, l in zip(middles, lengths)) / (total or 1.0) for k in range(3)]
        body = self.mesh.bodies[self.mesh.body_of[group[0][2]]]
        outward = [centre[k] - (body.lo[k] + body.hi[k]) / 2 for k in range(3)]
        if math.hypot(*outward) < 1e-3:
            outward = [sum(self.mesh.normals[i][k] for _, _, i in group) for k in range(3)]
        if kind == 'non_manifold':
            centre = min(middles, key=lambda m: math.dist(m, centre))
        self.report.add(kind, 'error', total, 'mm', 0, partial(self.aim, centre, outward),
                        text % (num(total), plural(len(group), 'hrana', 'hrany', 'hrán')),
                        weight=total, edges=len(group), object=self.name(body.object))

    def _flipped(self, body):
        mesh = self.mesh
        if not body.flipped:
            return
        everything = len(body.flipped) == len(body.tris)
        sets = Sets()
        flipped = set(body.flipped)
        for i in body.flipped:
            sets.find(i)
            for j in mesh.neighbours(i):
                if j in flipped:
                    sets.join(i, j)
        for group in sets.groups(body.flipped):
            n = len(group)
            message = ('Celé teleso má normály naruby (%s).' % plural(n, 'stena', 'steny', 'stien')
                       if everything else
                       'Otočené normály: %s opačne ako okolie.' % plural(n, 'stena smeruje', 'steny smerujú', 'stien smeruje'))
            self.report.add('flipped_normals', 'error', n, 'ks', 0, partial(self.spot_triangles, group),
                            message, weight=n, triangles=n, object=self.name(body.object))

    # ---- bodies and groups ----

    def groups(self, bodies):
        """Bodies whose boxes touch or overlap count as one printed piece."""
        def touching(a, b):
            return all(a.lo[k] <= b.hi[k] + TOUCHING and b.lo[k] <= a.hi[k] + TOUCHING for k in (0, 1, 2))

        # A body is compared with a group only until one member touches it:
        # thousands of bodies in one place must not be compared pair by pair.
        ordered = sorted(bodies, key=lambda b: b.lo[0])
        reaching, done = [], []  # groups: (low corner, high corner, members)
        for b in ordered:
            x0, y0, z0 = (c - TOUCHING for c in b.lo)
            x1, y1, z1 = (c + TOUCHING for c in b.hi)
            hits, past = [], False
            for group in reaching:
                lo, hi, members = group
                if hi[0] < x0:
                    past = True  # nothing further along can reach it
                elif (lo[1] <= y1 and y0 <= hi[1] and lo[2] <= z1 and z0 <= hi[2]
                        and any(touching(a, b) for a in reversed(members))):
                    hits.append(group)
            if past:
                done.extend(g for g in reaching if g[1][0] < x0)
                reaching = [g for g in reaching if g[1][0] >= x0]
            lo, hi, members = list(b.lo), list(b.hi), [b]
            for group in hits:
                lo = list(map(min, lo, group[0]))
                hi = list(map(max, hi, group[1]))
                small, large = sorted((members, group[2]), key=len)
                large.extend(small)
                members = large
            if hits:
                gone = {id(g) for g in hits}
                reaching = [g for g in reaching if id(g) not in gone]
            reaching.append((lo, hi, members))
        group_of = {a: n for n, (_, _, members) in enumerate(done + reaching) for a in members}
        out = {}
        for b in ordered:
            out.setdefault(group_of[b], []).append(b)
        return list(out.values())

    def bodies(self):
        for obj, bodies in self.objects.items():
            solid = [b for b in bodies if not b.cavity]
            for body in solid:
                if body.depth % 2 == 1:
                    centre = [(body.lo[k] + body.hi[k]) / 2 for k in range(3)]
                    self.report.add('internal_body', 'info', max(body.size()), 'mm', 0, _fixed(centre, (0, 0, 1)),
                                    'Teleso %s mm leží celé vnútri iného telesa.' % times(body.size()),
                                    object=self.name(obj))
            groups = self.groups(bodies)
            bed = self.bed[obj]
            for group in groups:
                lo, hi = self._box(group)
                if lo[2] > bed + self.o.bed_tolerance:
                    gap = lo[2] - bed
                    centre = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]
                    self.report.add('floating', 'error', gap, 'mm', self.o.bed_tolerance, _fixed(centre, (0, -1, 0)),
                                    'Časť %s mm visí %s mm nad podložkou a s ničím sa nedotýka.'
                                    % (times([h - l for l, h in zip(lo, hi)]), num(gap, 2)),
                                    weight=gap, object=self.name(obj))
            if len(solid) < 2:
                continue
            smallest = min(solid, key=lambda b: (b.size()[0] * b.size()[1] * b.size()[2], len(b.tris)))
            centre = [(smallest.lo[k] + smallest.hi[k]) / 2 for k in range(3)]
            joined = len(groups) == 1
            text = ('%s, ich obrysy sa prekrývajú: ak sa dotýkajú, slicer ich zvyčajne spojí, '
                    'inak sa vytlačia osobitne.' if joined else '%s, vytlačia sa ako oddelené kusy.')
            text = text % plural(len(solid), 'samostatné teleso', 'samostatné telesá', 'samostatných telies')
            self.report.add('bodies', 'info' if joined else 'warning', len(solid), 'ks', 1,
                            _fixed(centre, (0, 0, 1)),
                            '%s Najmenšie má %s mm.' % (text, times(smallest.size())),
                            object=self.name(obj))

    # ---- size ----

    def size(self):
        bed = self.o.bed
        bed_text = times(bed, 0)
        largest = None
        for obj, bodies in self.objects.items():
            lo, hi = self._box(bodies)
            dims = [h - l for l, h in zip(lo, hi)]
            straight = [dims[0] / bed[0], dims[1] / bed[1], dims[2] / bed[2]]
            turned = [dims[1] / bed[0], dims[0] / bed[1], dims[2] / bed[2]]
            centre = [(l + h) / 2 for l, h in zip(lo, hi)]
            if max(straight) <= 1.00001:
                if largest is None or max(straight) > largest[0]:
                    largest = (max(straight), dims, centre, obj)
            elif max(turned) <= 1.00001:
                axis = straight.index(max(straight))
                self.report.add('size', 'warning', dims[axis], 'mm', bed[axis], _fixed(centre, (0, 0, 1)),
                                'Rozmery %s mm sa na podložku %s mm zmestia až po otočení o 90° okolo osi Z.'
                                % (times(dims), bed_text), weight=max(straight), object=self.name(obj))
            else:
                ratios, swap = (straight, False) if max(straight) <= max(turned) else (turned, True)
                slot = ratios.index(max(ratios))
                axis = slot if slot == 2 or not swap else 1 - slot
                point = list(centre)
                point[axis] = hi[axis]
                self.report.add('size', 'error', dims[axis], 'mm', bed[slot],
                                _fixed(point, (0, -1, 0) if axis == 2 else (0, 0, 1)),
                                'Nezmestí sa: rozmery %s mm, podložka %s mm. Os %s presahuje.'
                                % (times(dims), bed_text, 'XYZ'[axis]),
                                weight=max(ratios), object=self.name(obj))
        if largest and 'size' not in self.report.kinds:
            _, dims, centre, obj = largest
            axis = dims.index(max(dims))
            what = 'Všetky objekty sa zmestia' if len(self.objects) > 1 else 'Zmestí sa'
            self.report.add('size', 'info', dims[axis], 'mm', bed[axis], _fixed(centre, (0, 0, 1)),
                            '%s na podložku %s mm (%s: %s mm).'
                            % (what, bed_text, 'najväčší' if len(self.objects) > 1 else 'rozmery', times(dims)),
                            object=self.name(obj))
        dims = [h - l for l, h in zip(self.lo, self.hi)]
        if len(self.objects) > 1 and (dims[0] > bed[0] or dims[1] > bed[1]):
            self.notes.append('Objekty spolu zaberajú %s mm, na jednu podložku sa v tomto rozložení nezmestia.'
                              % times(dims))
        if max(dims) < 5 or max(dims) > 2000:
            self.notes.append('Najväčší rozmer je %s mm. Ak to nie je zámer, skontroluj jednotky (--units).'
                              % num(max(dims), 2))

    # ---- overhangs ----

    def overhangs(self):
        mesh, o = self.mesh, self.o
        limit = -math.sin(math.radians(min(o.overhang + 0.1, 90.0)))
        flagged = []
        checks = 0
        for i, normal in enumerate(mesh.normals):
            if normal[2] >= limit or mesh.areas[i] <= 0:
                continue
            obj = mesh.tri_object[i]
            bed = self.bed[obj] + o.bed_tolerance
            if all(mesh.vertices[v][2] <= bed for v in mesh.tris[i]):
                continue
            if mesh.overlapping and checks < 20000:
                checks += 1
                x, y, z = mesh.centroid(i)
                if mesh.covered((x, y, z - 0.03), mesh.body_of[i]):
                    continue
            flagged.append(i)
        sets = Sets()
        chosen = set(flagged)
        for i in flagged:
            sets.find(i)
            for j in mesh.neighbours(i):
                if j in chosen:
                    sets.join(i, j)
        for group in sets.groups(flagged):
            area = sum(mesh.areas[i] for i in group)
            if area < MIN_OVERHANG_AREA:
                self.tiny['overhang'] = self.tiny.get('overhang', 0) + 1
                continue
            angle = max(math.degrees(math.asin(min(1.0, -mesh.normals[i][2]))) for i in group)
            corners = [mesh.vertices[v] for i in group for v in mesh.tris[i]]
            extent = [max(c[k] for c in corners) - min(c[k] for c in corners) for k in range(3)]
            obj = mesh.tri_object[group[0]]
            height = min(c[2] for c in corners) - self.bed[obj]
            message = ('Previs %s° (prah %s°), plocha %s mm², rozmery %s mm, najnižšie %s mm nad podložkou.'
                       % (num(angle, 0), num(o.overhang, 0), num(area, 0 if area >= 10 else 1),
                          times(extent), num(height)))
            if angle > 85:
                message += ' Ak je podopretý z dvoch strán, môže sa vytlačiť ako mostík.'
            self.report.add('overhang', 'warning' if area >= BIG_OVERHANG else 'info', angle, '°', o.overhang,
                            partial(self.spot_triangles, group), message, weight=area,
                            area_mm2=round(area, 2), extent_mm=[round(e, 3) for e in extent],
                            triangles=len(group), object=self.name(obj))

    # ---- standing on the bed ----

    def stability(self):
        mesh, o = self.mesh, self.o
        for obj, bodies in self.objects.items():
            bed = self.bed[obj]
            top = bed + o.bed_tolerance
            for group in self.groups(bodies):
                lo, hi = self._box(group)
                if lo[2] > top:
                    continue  # reported as floating
                area = 0.0
                middle = [0.0, 0.0]
                flat = []  # triangles lying on the bed
                standing = set()
                for body in group:
                    for i in body.tris:
                        corners = [mesh.vertices[v] for v in mesh.tris[i]]
                        standing.update((c[0], c[1]) for c in corners if c[2] <= top)
                        if mesh.normals[i][2] < -0.7 and all(c[2] <= top for c in corners):
                            area += mesh.areas[i]
                            flat.append(i)
                            centre = mesh.centroid(i)
                            middle[0] += centre[0] * mesh.areas[i]
                            middle[1] += centre[1] * mesh.areas[i]
                if area > 0:
                    point = [middle[0] / area, middle[1] / area, bed]
                    if not any(self._covers(i, point) for i in flat):  # a ring: point at material
                        near = min((mesh.centroid(i) for i in flat), key=lambda c: math.dist(c[:2], point[:2]))
                        point = [near[0], near[1], bed]
                else:
                    point = [sum(p[0] for p in standing) / len(standing),
                             sum(p[1] for p in standing) / len(standing), bed]
                small = area < o.min_contact
                message = 'Dosadacia plocha na podložke je %s mm².' % num(area, 0 if area >= 10 else 1)
                if small:
                    message += ' To je málo (prah %s mm²): môže sa odlepiť, pomôže lem alebo iné otočenie.' % num(o.min_contact, 0)
                self.report.add('contact_area', 'warning' if small else 'info', area, 'mm²', o.min_contact,
                                _fixed(point, (0, 0, -1)), message, weight=(hi[0] - lo[0]) * (hi[1] - lo[1]),
                                object=self.name(obj))
                self._tipping(obj, group, bed, _hull(standing))

    def _covers(self, i, point):
        """Is the point above or below triangle i?"""
        x, y = point[0], point[1]
        corners = [self.mesh.vertices[v] for v in self.mesh.tris[i]]
        sides = [(b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])
                 for a, b in zip(corners, corners[1:] + corners[:1])]
        return all(s >= -1e-9 for s in sides) or all(s <= 1e-9 for s in sides)

    def _tipping(self, obj, group, bed, hull):
        volume = sum(b.volume for b in group)
        if volume <= 1e-6 or not hull:
            return
        mass = [sum(b.moment[k] for b in group) / volume for k in range(3)]
        height = mass[2] - bed
        margin = _margin(hull, mass[0], mass[1])
        angle = math.degrees(math.atan2(margin, max(height, 1e-6)))
        if margin > 0 and angle >= self.o.tip_angle:
            return
        middle = [sum(p[k] for p in hull) / len(hull) for k in range(2)]
        lean_x = abs(mass[0] - middle[0]) >= abs(mass[1] - middle[1])
        approximate = any(not b.closed for b in group)
        if margin <= 0:
            severity, message = 'error', 'Ťažisko je mimo dosadacej plochy, diel sa sám neudrží a prevráti sa.'
        else:
            severity = 'warning'
            message = ('Hrozí prevrátenie: stačí náklon %s° (prah %s°), ťažisko je %s mm nad podložkou.'
                       % (num(angle), num(self.o.tip_angle, 0), num(height)))
        if approximate:
            message += ' Sieť nie je uzavretá, ťažisko je len odhad.'
        self.report.add('tipping', severity, angle, '°', self.o.tip_angle,
                        _fixed(mass, (0, -1, 0) if lean_x else (-1, 0, 0)), message, weight=-angle,
                        approximate=approximate, object=self.name(obj))

    # ---- thickness ----

    def walls(self):
        o = self.o
        floor = FLOOR_LAYERS * o.layer
        found, self.sampling = thickness.measure(self.mesh, max(o.wall, o.nozzle, floor), o.samples)
        if self.sampling['partial']:
            self.notes.append('Model je veľký, hrúbka sa merala na vzorke: %d bodov, rozostup asi %s mm. '
                              'Menšie tenké miesta mohli uniknúť (viac vzoriek: --samples).'
                              % (self.sampling['samples'], num(self.sampling['spacing_mm'])))
        if self.mesh.crowded:
            self.notes.append('Priveľa telies je na jednom mieste: niektoré tenké miesta môžu byť vnútri materiálu.')
        cell = max(2 * self.sampling['spacing_mm'], 2 * o.wall, 2.0)
        parallel = math.cos(math.radians(WALL_ANGLE))
        edges, under, thin, unprintable, floors = [], [], [], [], []
        for sample in found:
            d, normal, facing = sample[0], sample[2], sample[5]
            if facing < parallel:
                if d < o.wall - TOLERANCE:
                    edges.append(sample)
            elif abs(normal[2]) > FLAT:  # thickness runs upwards: layers count, not the nozzle
                if d < o.layer - TOLERANCE:
                    unprintable.append(sample)
                elif d < floor - TOLERANCE:
                    floors.append(sample)
            elif d < o.nozzle - TOLERANCE:
                under.append(sample)
            elif d < o.wall - TOLERANCE:
                thin.append(sample)

        def mm(value):
            return num(value, 2)

        self._thin(under, cell, 'small_detail', o.nozzle, lambda d: ('error',
                   'Detail tenší ako tryska: %s mm (tryska %s mm)' % (mm(d), mm(o.nozzle)),
                   'Nevytlačí sa alebo len nitkou.'))
        self._thin(thin, cell, 'thin_wall', o.wall, lambda d: ('warning',
                   'Tenká stena %s mm (prah %s mm)' % (mm(d), mm(o.wall)), ''))
        self._thin(unprintable, cell, 'small_detail', o.layer, lambda d: ('error',
                   'Vodorovná plocha tenšia ako jedna vrstva: %s mm (vrstva %s mm)' % (mm(d), mm(o.layer)),
                   'Nevytlačí sa.'))

        def sheet(d):
            layers = max(1, int(d / o.layer + 0.05))
            return ('warning' if d < 2 * o.layer - TOLERANCE else 'info',
                    'Tenké dno alebo strecha %s mm (pri vrstve %s mm %s)'
                    % (mm(d), mm(o.layer), plural(layers, 'vrstva', 'vrstvy', 'vrstiev')),
                    'Vytlačí sa, ale bude slabé.')

        self._thin(floors, cell, 'thin_floor', floor, sheet)
        self._sharp(edges)

    def _sharp(self, samples):
        """Where two faces meet at a small angle the thickness goes to nothing.
        That is an edge, not a wall: worth one line."""
        area = sum(s[3] for s in samples) / 2
        if area < MIN_EDGE_AREA:
            return
        angle = math.degrees(math.acos(min(1.0, _median([(s[5], s[3]) for s in samples]))))
        self.report.add('sharp_edge', 'info', angle, '°', WALL_ANGLE,
                        partial(self.spot, [(s[1], s[2], s[3]) for s in samples]),
                        'Ostré hrany: na ploche asi %s mm² hrúbka klesá k nule, steny zvierajú okolo %s°. '
                        'Tryska hrot zaoblí, zvyčajne to neškodí.' % (num(area, 0), num(angle, 0)),
                        area_mm2=round(area, 2))

    def _thin(self, samples, cell, kind, threshold, describe):
        sets = Sets()
        keys = []
        objects = self.mesh.tri_object
        for d, p, n, _, i, _ in samples:
            key = (objects[i], *(int(c // cell) for c in p))
            far = (objects[i], *(int((c - m * d) // cell) for c, m in zip(p, n)))
            sets.join(key, far)
            keys.append(key)
        cells = set(sets.parent)
        for obj, x, y, z in cells:
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for dz in (-1, 0, 1):
                        if (obj, x + dx, y + dy, z + dz) in cells:
                            sets.join((obj, x, y, z), (obj, x + dx, y + dy, z + dz))
        regions = {}
        for sample, key in zip(samples, keys):
            regions.setdefault(sets.find(key), []).append(sample)
        for region in regions.values():
            area = sum(s[3] for s in region) / 2  # a wall has two faces
            if area < MIN_THIN_AREA:
                self.tiny[kind] = self.tiny.get(kind, 0) + 1
                continue
            value = _median([(s[0], s[3]) for s in region])  # the typical thickness
            least = min(s[0] for s in region)
            severity, what, outcome = describe(value)
            if least < 0.75 * value:
                what += ', miestami len %s mm' % num(least, 2)
            extent = [max(s[1][k] for s in region) - min(s[1][k] for s in region) for k in range(3)]
            digits = 0 if area >= 10 else 1
            self.report.add(kind, severity, value, 'mm', threshold,
                            partial(self.spot, [(s[1], s[2], s[3]) for s in region]),
                            '%s, plocha asi %s mm².%s' % (what, num(area, digits),
                                                          ' ' + outcome if outcome else ''),
                            weight=area, area_mm2=round(area, 2), min_mm=round(least, 3),
                            extent_mm=[round(e, 3) for e in extent],
                            object=self.name(objects[region[0][4]]))

    # ---- all of it ----

    def run(self):
        self.tiny = {}
        if self.mesh.tris:
            self.topology()
            self.size()
            self.walls()
            self.overhangs()
            self.bodies()
            self.stability()
        else:
            self.notes.append('Po vynechaní degenerovaných stien nezostalo čo merať.')
        findings, omitted = self.report.findings()
        dims = [h - l for l, h in zip(self.lo, self.hi)]
        for finding in findings:
            finding['in_box'] = [round((p - l) / d, 3) if d > 0 else 0.5
                                 for p, l, d in zip(finding['position'], self.lo, dims)]
        mesh = self.mesh
        return {
            'format': self.model.format,
            'units': self.model.units,
            'axes': AXES,
            'thresholds': {
                'wall_mm': self.o.wall, 'nozzle_mm': self.o.nozzle, 'layer_mm': self.o.layer,
                'overhang_deg': self.o.overhang,
                'bed_mm': list(self.o.bed), 'tip_angle_deg': self.o.tip_angle,
                'min_contact_mm2': self.o.min_contact, 'bed_tolerance_mm': self.o.bed_tolerance,
            },
            'model': {
                'triangles': self.counts[0],
                'vertices': self.counts[1],
                'objects': self.model.objects,
                'bodies': sum(1 for b in mesh.bodies if not b.cavity),
                'cavities': sum(1 for b in mesh.bodies if b.cavity),
                'size_mm': [round(d, 3) for d in dims],
                'bbox_mm': {'min': [round(v, 3) for v in self.lo], 'max': [round(v, 3) for v in self.hi]},
                'area_mm2': round(sum(mesh.areas), 2),
                'volume_mm3': round(sum(b.volume for b in mesh.bodies if b.closed), 2),
                'watertight': bool(mesh.tris) and not mesh.open_edges and not mesh.non_manifold,
            },
            'sampling': self.sampling,
            'findings': findings,
            'omitted': omitted,
            'tiny': self.tiny,
            'notes': self.notes,
            'limits': list(LIMITS),
        }


def _median(weighted):
    """The value in the middle of (value, weight) pairs."""
    weighted = sorted(weighted)
    half = sum(w for _, w in weighted) / 2
    for value, weight in weighted:
        half -= weight
        if half <= 0:
            return value
    return weighted[-1][0]


def _hull(points):
    """Convex hull, counter-clockwise (monotone chain)."""
    points = sorted(points)
    if len(points) < 3:
        return points
    def half(seq):
        out = []
        for p in seq:
            while len(out) >= 2 and ((out[-1][0] - out[-2][0]) * (p[1] - out[-2][1])
                                     - (out[-1][1] - out[-2][1]) * (p[0] - out[-2][0])) <= 0:
                out.pop()
            out.append(p)
        return out[:-1]
    return half(points) + half(reversed(points))


def _segment_distance(x, y, a, b):
    ux, uy = b[0] - a[0], b[1] - a[1]
    length = ux * ux + uy * uy
    t = max(0.0, min(1.0, ((x - a[0]) * ux + (y - a[1]) * uy) / length)) if length else 0.0
    return math.hypot(x - a[0] - t * ux, y - a[1] - t * uy)


def _margin(hull, x, y):
    """How far inside the support polygon the point is; negative outside."""
    edges = [(hull[i], hull[(i + 1) % len(hull)]) for i in range(len(hull))]
    nearest = min(_segment_distance(x, y, a, b) for a, b in edges)
    within = len(hull) >= 3 and all(
        (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0 for a, b in edges)
    return nearest if within else -nearest


def analyze(path, options=None):
    """Measures one file. Raises loader.ModelError with a Slovak message."""
    options = options or Options()
    collecting = gc.isenabled()
    gc.disable()  # millions of small tuples and no cycles to find
    try:
        model = load(path, units=options.units, limits=options.limits)
        report = Analysis(model, options).run()
    finally:
        if collecting:
            gc.enable()
    return {'file': os.path.basename(path), **report}

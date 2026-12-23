"""Generated test shapes with known answers, and writers for STL and 3MF files.

Used by the tests only. A shape is a list of triangles, a triangle is three
(x, y, z) points, counter-clockwise when seen from outside.
"""
import math
import struct
import zipfile

CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'
PROD_NS = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06'
MODEL_REL = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel'


def quad(a, b, c, d):
    return [(a, b, c), (a, c, d)]


def box(x0, y0, z0, sx, sy, sz):
    x1, y1, z1 = x0 + sx, y0 + sy, z0 + sz
    a, b, c, d = (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)
    e, f, g, h = (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)
    return (quad(a, d, c, b)     # bottom
            + quad(e, f, g, h)   # top
            + quad(a, b, f, e)   # front (-y)
            + quad(c, d, h, g)   # back (+y)
            + quad(a, e, h, d)   # left (-x)
            + quad(b, c, g, f))  # right (+x)


def cube(size=20.0, at=(0.0, 0.0, 0.0)):
    return box(at[0], at[1], at[2], size, size, size)


def inverted(tris):
    return [(a, c, b) for a, b, c in tris]


def upright(tris):
    """Turns a shape 90 degrees about x, so that what lay flat now stands:
    (x, y, z) -> (x, -z, y)."""
    return [tuple((x, -z, y) for x, y, z in t) for t in tris]


def prism(profile, depth, caps):
    """Extrude an (x, z) profile along +y. `profile` runs counter-clockwise in
    the x-z plane; `caps` are index triples over it, also counter-clockwise."""
    out = []
    n = len(profile)
    front = [(x, 0.0, z) for x, z in profile]
    back = [(x, float(depth), z) for x, z in profile]
    for i in range(n):
        j = (i + 1) % n
        out += quad(front[i], back[i], back[j], front[j])
    for i, j, k in caps:
        out.append((front[i], front[j], front[k]))
        out.append((back[i], back[k], back[j]))
    return out


def leaning_block(height=5.0, angle=60.0, width=10.0, depth=10.0):
    """A block whose right face leans out: `angle` degrees from vertical."""
    reach = height * math.tan(math.radians(angle))
    profile = [(0.0, 0.0), (width, 0.0), (width + reach, height), (0.0, height)]
    return prism(profile, depth, [(0, 1, 2), (0, 2, 3)])


def t_shape():
    """Stem 10 x 10 x 20 with a 30 x 10 x 5 bar on top: two 10 x 10 ears."""
    profile = [(10.0, 0.0), (20.0, 0.0), (20.0, 20.0), (30.0, 20.0),
               (30.0, 25.0), (0.0, 25.0), (0.0, 20.0), (10.0, 20.0)]
    caps = [(0, 1, 2), (0, 2, 7),
            (5, 6, 7), (5, 7, 2), (5, 2, 3), (5, 3, 4)]
    return prism(profile, 10.0, caps)


def tube(outer=10.0, wall=0.8, height=30.0, segments=96):
    inner = outer - wall
    out = []

    def p(r, i, z):
        a = 2 * math.pi * (i % segments) / segments
        return (r * math.cos(a), r * math.sin(a), z)

    for i in range(segments):
        out += quad(p(outer, i, 0.0), p(outer, i + 1, 0.0), p(outer, i + 1, height), p(outer, i, height))
        out += quad(p(inner, i + 1, 0.0), p(inner, i, 0.0), p(inner, i, height), p(inner, i + 1, height))
        out += quad(p(outer, i, height), p(outer, i + 1, height), p(inner, i + 1, height), p(inner, i, height))
        out += quad(p(outer, i + 1, 0.0), p(outer, i, 0.0), p(inner, i, 0.0), p(inner, i + 1, 0.0))
    return out


def sphere(r=10.0, rings=40, segments=80, at=(0.0, 0.0, 0.0)):
    def p(i, j):
        t = math.pi * i / rings
        f = 2 * math.pi * (j % segments) / segments
        if i == 0 or i == rings:
            return (at[0], at[1], at[2] + (r if i == 0 else -r))
        return (at[0] + r * math.sin(t) * math.cos(f),
                at[1] + r * math.sin(t) * math.sin(f),
                at[2] + r * math.cos(t))

    out = []
    for i in range(rings):
        for j in range(segments):
            a, b, c, d = p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)
            if i != rings - 1:
                out.append((a, b, c))
            if i != 0:
                out.append((a, c, d))
    return out


# ---- writers ----

def binary_stl(tris, header=b'model-check test'):
    parts = [header[:80].ljust(80, b'\0'), struct.pack('<I', len(tris))]
    for t in tris:
        parts.append(struct.pack('<12fH', 0.0, 0.0, 0.0, *t[0], *t[1], *t[2], 0))
    return b''.join(parts)


def ascii_stl(tris, name='shape'):
    lines = ['solid %s' % name]
    for t in tris:
        lines.append('  facet normal 0 0 0\n    outer loop')
        for v in t:
            lines.append('      vertex %.9g %.9g %.9g' % v)
        lines.append('    endloop\n  endfacet')
    lines.append('endsolid %s\n' % name)
    return '\n'.join(lines).encode()


def mesh_xml(tris):
    index = {}
    for t in tris:
        for v in t:
            index.setdefault(v, len(index))
    verts = ''.join('<vertex x="%.9g" y="%.9g" z="%.9g"/>' % v for v in index)
    faces = ''.join('<triangle v1="%d" v2="%d" v3="%d"/>' % tuple(index[v] for v in t) for t in tris)
    return '<mesh><vertices>%s</vertices><triangles>%s</triangles></mesh>' % (verts, faces)


def model_xml(resources, build, unit='millimeter', prolog=''):
    return ('<?xml version="1.0" encoding="UTF-8"?>\n%s'
            '<model unit="%s" xmlns="%s" xmlns:p="%s"><resources>%s</resources><build>%s</build></model>'
            % (prolog, unit, CORE_NS, PROD_NS, resources, build))


def three_mf(path, model, extra=None, rels=True):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        if rels:
            z.writestr('_rels/.rels',
                       '<?xml version="1.0" encoding="UTF-8"?>'
                       '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                       '<Relationship Id="r0" Target="/3D/3dmodel.model" Type="%s"/></Relationships>' % MODEL_REL)
        z.writestr('3D/3dmodel.model', model)
        for name, data in (extra or {}).items():
            z.writestr(name, data)


def simple_3mf(path, tris, unit='millimeter', transform=None, name=None):
    attr = ' transform="%s"' % transform if transform else ''
    label = ' name="%s"' % name if name else ''
    res = '<object id="1" type="model"%s>%s</object>' % (label, mesh_xml(tris))
    three_mf(path, model_xml(res, '<item objectid="1"%s/>' % attr, unit))

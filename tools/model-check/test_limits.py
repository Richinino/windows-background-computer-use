"""Small or odd files that ask for far more work than their size.

Every hostile file goes through check.py in its own process, which must end
within SECONDS and stay under PEAK_MB. The files are generated next to this one
(not in the system's temporary folder, which can be in memory) and removed.
"""
import json
import os
import random
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile

import shapes
from analysis import TOUCHING, Analysis
from loader import Limits, ModelError, load
from mesh import Body, Sets

HERE = os.path.dirname(os.path.abspath(__file__))
SECONDS, PEAK_MB = 5, 500
# Runs check.py and reports the most memory it held. VmHWM starts anew with the
# program; getrusage would also count the test runner it was forked from.
RUN = '''import runpy, sys
sys.argv = sys.argv[1:]
try:
    runpy.run_path(sys.argv[0], run_name='__main__')
finally:
    try:
        with open('/proc/self/status') as f:
            print(next(l for l in f if l.startswith('VmHWM')).split()[1], file=sys.stderr)
    except OSError:
        print(0, file=sys.stderr)  # not Linux: memory is not checked
'''


def vertex_rows(count):
    return ''.join('<vertex x="%d" y="%d" z="%d"/>' % (i % 100, i // 100 % 100, i // 10000) for i in range(count))


def heavy_object(vertices=100_000, ident=1):
    """Many vertices and a single triangle."""
    return ('<object id="%d"><mesh><vertices>%s</vertices><triangles><triangle v1="0" v2="1" v3="100"/>'
            '</triangles></mesh></object>' % (ident, vertex_rows(vertices)))


def mesh_object(tris, ident=1):
    return '<object id="%d">%s</object>' % (ident, shapes.mesh_xml(tris))


def group(ident, parts):
    """An object made of components: (object id, how far along x)."""
    rows = ''.join('<component objectid="%d" transform="1 0 0 0 1 0 0 0 1 %g 0 0"/>' % p for p in parts)
    return '<object id="%d"><components>%s</components></object>' % (ident, rows)


def items(ident, count=1, step=1.0):
    return ''.join('<item objectid="%d" transform="1 0 0 0 1 0 0 0 1 %g 0 0"/>' % (ident, i * step)
                   for i in range(count))


class Files(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix='.hostile-', dir=HERE)
        self.addCleanup(folder.cleanup)
        self.dir = folder.name

    def write(self, data, name='a.stl'):
        path = os.path.join(self.dir, name)
        with open(path, 'wb') as f:
            f.write(data)
        return path

    def zipped(self, xml, compression=zipfile.ZIP_DEFLATED):
        """A 3MF with one model part, written from a string or from pieces."""
        path = os.path.join(self.dir, 'a.3mf')
        with zipfile.ZipFile(path, 'w', compression) as z:
            with z.open('3D/3dmodel.model', 'w') as f:
                for piece in [xml] if isinstance(xml, str) else xml:
                    f.write(piece.encode())
        return path

    def model(self, resources, build, **kw):
        return self.zipped(shapes.model_xml(resources, build), **kw)

    def check(self, path, *args):
        """(exit code, report or error, message) of check.py, within the bounds."""
        start = time.monotonic()
        run = subprocess.run([sys.executable, '-c', RUN, os.path.join(HERE, 'check.py'), path, '--json', *args],
                             capture_output=True, encoding='utf-8', timeout=60)
        seconds = time.monotonic() - start
        *messages, peak = run.stderr.strip().splitlines()
        self.assertLess(seconds, SECONDS)
        self.assertLess(int(peak) / 1024, PEAK_MB)
        self.assertIn(run.returncode, (0, 2), run.stderr)
        return run.returncode, json.loads(run.stdout), ' '.join(messages)

    def refused(self, path, code, says='', *args):
        status, out, message = self.check(path, *args)
        self.assertEqual((status, out.get('error', {}).get('code')), (2, code), message or out)
        self.assertIn(says, message)

    def measured(self, path, *args):
        status, out, message = self.check(path, *args)
        self.assertEqual(status, 0, message)
        return out


class Copies(Files):
    def test_one_object_placed_a_few_times_is_measured(self):
        for copies in (1, 10):
            report = self.measured(self.model(heavy_object(), items(1, copies, 200)))
            self.assertEqual(report['model']['triangles'], copies)

    def test_one_object_placed_thousands_of_times(self):
        self.refused(self.model(heavy_object(), items(1, 10_000)), 'too_many', 'vrcholov, limit je 1500000')

    def test_copies_are_counted_through_nested_components(self):
        nested = heavy_object() + group(2, [(1, i) for i in range(100)]) + group(3, [(2, i) for i in range(100)])
        self.refused(self.model(nested, items(3)), 'too_many', 'vrcholov')
        cubes = mesh_object(shapes.cube(1)) + group(2, [(1, i) for i in range(100)])
        cubes += group(3, [(2, i) for i in range(100)]) + group(4, [(3, i) for i in range(100)])
        self.refused(self.model(cubes, items(4)), 'too_many', 'limit')

    def test_billions_of_empty_copies(self):
        res = '<object id="1"><mesh><vertices/><triangles/></mesh></object>'
        for ident in range(2, 16):
            res += group(ident, [(ident - 1, 0)] * 700)
        self.refused(self.model(res, items(15)), 'too_many', 'kópií súčiastok')
        wide = group(1, [(2, 0)] * 9990) + '<object id="2"><mesh><vertices/><triangles/></mesh></object>'
        self.refused(self.model(wide, items(1, 10_000)), 'too_many', 'kópií súčiastok')

    def test_deep_and_circular_chains(self):
        def chain(length, first=1):
            return ''.join(group(i, [(i - 1, 0)]) for i in range(first + 1, first + length))

        cube = mesh_object(shapes.cube(5))
        self.assertEqual(self.measured(self.model(cube + chain(16), items(16)))['model']['triangles'], 12)
        self.refused(self.model(cube + chain(17), items(17)), 'format', 'hlboko')
        self.refused(self.model(cube + chain(4000), items(4000)), 'format', 'hlboko')
        self.refused(self.model(group(1, [(1, 0)]), items(1)), 'format', 'kruhu')
        ring = group(1, [(3, 0)]) + group(2, [(1, 0)]) + group(3, [(2, 0)])
        self.refused(self.model(ring, items(3)), 'format', 'kruhu')
        # A chain already counted as fine, used again further down.
        self.refused(self.model(cube + chain(17), items(10) + items(17)), 'format', 'hlboko')

    def test_the_limits_are_exact(self):
        path = self.model(mesh_object(shapes.cube(1)) + group(2, [(1, 2 * i) for i in range(5)]), items(2))
        self.assertEqual(len(load(path, limits=Limits(max_triangles=60)).triangles), 60)
        with self.assertRaises(ModelError):
            load(path, limits=Limits(max_triangles=59))
        path = self.model(heavy_object(300), items(1, 4, 200))
        self.assertEqual(len(load(path, limits=Limits(max_triangles=400)).triangles), 4)
        with self.assertRaises(ModelError):
            load(path, limits=Limits(max_triangles=399))

    def test_vertices_no_triangle_names_are_not_placed(self):
        model = load(self.model(heavy_object(), items(1, 15, 200)))
        self.assertEqual((len(model.vertices), len(model.triangles)), (45, 15))

    def test_thousands_of_cubes_apart(self):
        self.refused(self.model(mesh_object(shapes.cube(10)), items(1, 10_000, 20)), 'broken', 'kúskov')


class Piles(Files):
    """Copies in the same place: within every limit, but each against each."""

    def crowded(self, report):
        self.assertTrue(any('na jednom mieste' in n for n in report['notes']), report['notes'])

    def test_thousands_of_plates_in_one_object(self):
        res = mesh_object(shapes.box(0, 0, 0, 10, 10, 0.5)) + group(2, [(1, i * 0.001) for i in range(4999)])
        report = self.measured(self.model(res, items(2)))
        self.assertEqual(report['model']['bodies'], 4999)
        self.crowded(report)

    def test_thousands_of_solids_and_cavities_in_one_place(self):
        res = mesh_object(shapes.cube(10)) + mesh_object(shapes.inverted(shapes.cube(9, at=(0.5, 0.5, 0.5))), 2)
        res += group(3, [(1 + i % 2, i * 0.0001) for i in range(4999)])
        self.crowded(self.measured(self.model(res, items(3))))

    def test_the_same_triangles_thousands_of_times(self):
        self.refused(self.write(shapes.binary_stl(shapes.cube(10) * 2000)), 'broken', 'mnohokrát')

    def test_touching_groups_are_the_same_as_pair_by_pair(self):
        r = random.Random(3)
        for _ in range(200):
            bodies = []
            for _ in range(r.randrange(1, 40)):
                body = Body([], 0)
                body.lo = [r.uniform(0, 20) for _ in range(3)]
                body.hi = [c + r.choice((0.1, 2, 8)) for c in body.lo]
                bodies.append(body)
            sets = Sets()
            ordered = sorted(bodies, key=lambda b: b.lo[0])
            for n, a in enumerate(ordered):
                sets.find(a)
                for b in ordered[n + 1:]:
                    if all(a.lo[k] <= b.hi[k] + TOUCHING and b.lo[k] <= a.hi[k] + TOUCHING for k in range(3)):
                        sets.join(a, b)
            self.assertEqual(Analysis.groups(None, bodies), sets.groups(ordered))


class TextStl(Files):
    def one_loop(self, vertices):
        path = os.path.join(self.dir, 'a.stl')
        with open(path, 'w') as f:
            f.write('solid a\nfacet normal 0 0 1\nouter loop\n')
            for i in range(vertices):
                f.write('vertex %d %d 0\n' % (i % 1_000_000, i // 1_000_000))
        return path

    def test_a_loop_with_a_fourth_vertex(self):
        for vertices in (4, 1_000_000, 4_000_000):
            self.refused(self.one_loop(vertices), 'format', 'štvrtý vrchol (riadok 7)')

    def test_millions_of_empty_lines(self):
        self.refused(self.write(b'solid facet\n' + b'\n' * 6_000_000), 'too_many', 'riadkov')

    def test_too_big_for_a_text_file(self):
        path = os.path.join(self.dir, 'a.stl')
        with open(path, 'wb') as f:
            f.write(b'solid facet\n' + b' ' * 5000)
            f.truncate(250_000_000)  # sparse: takes no room on disk
        self.refused(path, 'too_large', 'Textové STL')
        data = shapes.ascii_stl(shapes.cube(5) * 200)
        self.refused(self.write(data + b' \n' * 200_000), 'too_large', 'Textové STL', '--max-triangles', '1000')

    def test_more_facets_than_allowed(self):
        facet = 'facet normal 0 0 1\nouter loop\nvertex %d 0 0\nvertex %d 1 0\nvertex %d 0 1\nendloop\nendfacet\n'
        data = 'solid a\n' + ''.join(facet % (i, i, i) for i in range(500_001)) + 'endsolid\n'
        self.refused(self.write(data.encode()), 'too_many', 'trojuholníkov')

    def test_a_very_long_line(self):
        self.refused(self.write(b'solid a\nfacet normal 0 0 1\n' + b'x' * 50_000_000), 'format', 'dlhý riadok')

    def test_numbers_that_are_not_coordinates(self):
        data = shapes.ascii_stl(shapes.cube(5))
        for word in (b'nan', b'inf', b'-inf', b'1e308', b'1e400'):
            self.refused(self.write(data.replace(b'vertex 0 ', b'vertex %s ' % word, 1)), 'numbers')


class Xml(Files):
    def test_an_entry_that_unpacks_to_hundreds_of_megabytes(self):
        xml = ['<model xmlns="%s">' % shapes.CORE_NS] + [' ' * 1_000_000] * 320 + ['</model>']
        self.refused(self.zipped(xml), 'too_large', 'Rozbalený obsah')

    def test_compression_that_unpacks_without_a_limit(self):
        for kind in (zipfile.ZIP_BZIP2, zipfile.ZIP_LZMA):
            self.refused(self.zipped([' ' * 1_000_000] * 100, kind), 'format', 'kompresiu')

    def test_millions_of_elements(self):
        self.refused(self.zipped(['<a>'] + ['<b/>' * 100_000] * 32 + ['</a>']), 'too_many', 'prvkov')

    def test_names_namespaces_and_depth(self):
        unique = '<m>%s</m>' % ''.join('<a%d b%d=""/>' % (i, i) for i in range(500_000))
        for xml in (unique,
                    '<a>' * 2_000_000,
                    '<m %s/>' % ' '.join('a%d=""' % i for i in range(500_000)),
                    '<m %s/>' % ' '.join('xmlns:a%d="u"' % i for i in range(300_000)),
                    # every use of the prefix would copy the whole address
                    '<m xmlns:a="%s">%s</m>' % ('x' * 1_000_000, '<a:b/>' * 20_000)):
            self.refused(self.zipped(xml), 'unsafe')

    def test_very_long_values(self):
        cube = mesh_object(shapes.cube(5))
        long = '1' * 8_000_000
        self.refused(self.model(cube, '<item objectid="1" transform="%s"/>' % ('12 ' * 2_000_000)),
                     'format', 'transformácia')
        self.refused(self.model(cube, '<item objectid="%s"/>' % long), 'format', 'číslo objektu')
        self.refused(self.model(group(1, [(1, 0)]).replace('objectid="1"', 'objectid="1" p:path="%s"' % long),
                                items(1)), 'format', 'cesta')
        named = cube.replace('id="1"', 'id="1" name="%s"' % long)
        self.assertEqual(self.measured(self.model(named, items(1)))['model']['objects'], ['1' * 80])

    def test_numbers_that_are_not_coordinates(self):
        cube = mesh_object(shapes.cube(5))
        for word in ('nan', 'inf', '-inf', '1e308', '1e400'):
            self.refused(self.model(cube.replace('x="0', 'x="%s' % word, 1), items(1)), 'numbers')
            item = '<item objectid="1" transform="%s 0 0 0 1 0 0 0 1 0 0 0"/>' % word
            self.refused(self.model(cube, item), 'format', 'transformácia')
        # Each step is allowed, together they leave every range.
        res = cube
        for ident in range(2, 17):
            res += group(ident, [(ident - 1, 0)]).replace('"1 0 0 0 1 0 0 0 1', '"1e6 0 0 0 1e6 0 0 0 1e6')
        self.refused(self.model(res, items(16)), 'numbers')


if __name__ == '__main__':
    unittest.main()

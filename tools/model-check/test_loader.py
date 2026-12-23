import os
import struct
import tempfile
import unittest
import zipfile
from unittest import mock

import loader
import shapes
from loader import Limits, ModelError, load


class Files(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def path(self, name, data=None):
        p = os.path.join(self.dir.name, name)
        if data is not None:
            with open(p, 'wb') as f:
                f.write(data)
        return p

    def refused(self, path, code, **kw):
        with self.assertRaises(ModelError) as ctx:
            load(path, **kw)
        self.assertEqual(ctx.exception.code, code, str(ctx.exception))
        return str(ctx.exception)


def bounds(model):
    lo = [min(v[i] for v in model.vertices) for i in range(3)]
    hi = [max(v[i] for v in model.vertices) for i in range(3)]
    return lo, hi


class Stl(Files):
    def test_binary_and_ascii_give_the_same_mesh(self):
        tris = shapes.cube(20)
        a = load(self.path('a.stl', shapes.binary_stl(tris)))
        b = load(self.path('b.stl', shapes.ascii_stl(tris)))
        self.assertEqual((a.format, b.format), ('stl-binary', 'stl-ascii'))
        for m in (a, b):
            self.assertEqual(len(m.triangles), 12)
            self.assertEqual(len(m.vertices), 8)
            self.assertEqual(bounds(m), ([0, 0, 0], [20, 20, 20]))

    def test_binary_file_that_starts_with_solid(self):
        data = shapes.binary_stl(shapes.cube(5), header=b'solid made by some CAD')
        m = load(self.path('a.stl', data))
        self.assertEqual(m.format, 'stl-binary')
        self.assertEqual(len(m.triangles), 12)

    def test_units_scale_stl_coordinates(self):
        m = load(self.path('a.stl', shapes.binary_stl(shapes.cube(1))), units='in')
        self.assertAlmostEqual(bounds(m)[1][0], 25.4, places=4)

    def test_truncated_binary_is_refused(self):
        data = shapes.binary_stl(shapes.cube(5))[:-30]
        msg = self.refused(self.path('a.stl', data), 'truncated')
        self.assertIn('skrátený', msg)

    def test_truncated_ascii_is_refused(self):
        data = shapes.ascii_stl(shapes.cube(5))
        for cut in (len(data) // 2, len(data) - 40):
            self.refused(self.path('a.stl', data[:cut]), 'truncated')

    def test_junk_and_empty_files_are_refused(self):
        self.refused(self.path('a.stl', b''), 'format')
        self.refused(self.path('a.stl', b'hello'), 'format')
        self.refused(self.path('a.stl', b'solid x\nendsolid x\n'), 'empty')
        self.refused(self.path('a.stl', shapes.binary_stl([])), 'empty')
        self.refused(os.path.join(self.dir.name, 'missing.stl'), 'missing')

    def test_bad_numbers_are_refused(self):
        nan = shapes.binary_stl([((float('nan'), 0, 0), (1, 0, 0), (0, 1, 0))])
        self.refused(self.path('a.stl', nan), 'numbers')
        huge = shapes.binary_stl([((1e30, 0, 0), (1, 0, 0), (0, 1, 0))])
        self.refused(self.path('b.stl', huge), 'numbers')
        word = shapes.ascii_stl(shapes.cube(5)).replace(b'vertex 0 ', b'vertex x ', 1)
        self.refused(self.path('c.stl', word), 'format')

    def test_limits(self):
        data = shapes.binary_stl(shapes.cube(5))
        p = self.path('a.stl', data)
        self.refused(p, 'too_large', limits=Limits(max_bytes=100))
        self.refused(p, 'too_many', limits=Limits(max_triangles=11))
        q = self.path('b.stl', shapes.ascii_stl(shapes.cube(5)))
        self.refused(q, 'too_many', limits=Limits(max_triangles=11))

    def test_declared_count_far_beyond_the_file_does_not_allocate(self):
        data = b'\0' * 80 + struct.pack('<I', 4_000_000_000) + b'\0' * 50
        self.refused(self.path('a.stl', data), 'too_many')


class ThreeMf(Files):
    def test_inches_and_transform(self):
        side = 20 / 25.4
        p = self.path('c.3mf')
        # 90 degrees about z, then move by (2, 3, 0) inches.
        shapes.simple_3mf(p, shapes.cube(side), unit='inch', transform='0 1 0 -1 0 0 0 0 1 2 3 0')
        m = load(p)
        self.assertEqual(m.format, '3mf')
        lo, hi = bounds(m)
        for got, want in zip(lo, [2 * 25.4 - 20, 3 * 25.4, 0]):
            self.assertAlmostEqual(got, want, places=5)
        for got, want in zip(hi, [2 * 25.4, 3 * 25.4 + 20, 20]):
            self.assertAlmostEqual(got, want, places=5)

    def test_mirroring_keeps_triangles_facing_out(self):
        p = self.path('c.3mf')
        shapes.simple_3mf(p, shapes.cube(10), transform='-1 0 0 0 1 0 0 0 1 0 0 0')
        m = load(p)
        volume = 0.0
        for a, b, c in m.triangles:
            u, v, w = m.vertices[a], m.vertices[b], m.vertices[c]
            volume += (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0])
                       + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6
        self.assertAlmostEqual(volume, 1000, places=6)

    def test_components_several_objects_and_a_second_model_part(self):
        part = shapes.model_xml('<object id="7">%s</object>' % shapes.mesh_xml(shapes.cube(1)), '',
                                unit='centimeter')
        res = ('<object id="1" name="kocka">%s</object>'
               '<object id="2" name="dvojica"><components>'
               '<component p:path="/3D/Objects/part.model" objectid="7" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
               '<component p:path="/3D/Objects/part.model" objectid="7" transform="1 0 0 0 1 0 0 0 1 30 0 0"/>'
               '</components></object>' % shapes.mesh_xml(shapes.cube(5)))
        build = '<item objectid="1"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 40 0"/>'
        p = self.path('c.3mf')
        shapes.three_mf(p, shapes.model_xml(res, build), {'3D/Objects/part.model': part})
        m = load(p)
        self.assertEqual(m.objects, ['kocka', 'dvojica'])
        self.assertEqual(len(m.triangles), 36)
        self.assertEqual(sorted(set(m.tri_object)), [0, 1])
        lo, hi = bounds(m)
        self.assertEqual((lo, hi), ([0, 0, 0], [40, 50, 10]))

    def test_support_objects_are_left_out_with_a_note(self):
        res = ('<object id="1">%s</object><object id="2" type="support">%s</object>'
               % (shapes.mesh_xml(shapes.cube(5)), shapes.mesh_xml(shapes.cube(5, at=(10, 0, 0)))))
        p = self.path('c.3mf')
        shapes.three_mf(p, shapes.model_xml(res, '<item objectid="1"/><item objectid="2"/>'))
        m = load(p)
        self.assertEqual(len(m.triangles), 12)
        self.assertTrue(any('podpor' in n for n in m.notes), m.notes)

    def test_works_without_the_relationship_file(self):
        p = self.path('c.3mf')
        res = '<object id="1">%s</object>' % shapes.mesh_xml(shapes.cube(5))
        shapes.three_mf(p, shapes.model_xml(res, '<item objectid="1"/>'), rels=False)
        self.assertEqual(len(load(p).triangles), 12)

    def test_doctype_and_entities_are_refused(self):
        bomb = ('<!DOCTYPE model [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]>\n')
        res = '<object id="1">%s</object>' % shapes.mesh_xml(shapes.cube(5))
        xml = shapes.model_xml(res, '<item objectid="1"/>', prolog=bomb)
        p = self.path('c.3mf')
        shapes.three_mf(p, xml)
        self.assertIn('DTD', self.refused(p, 'unsafe'))
        # A byte search would miss this one: the same file in UTF-16.
        shapes.three_mf(p, xml.replace('UTF-8', 'UTF-16').encode('utf-16'))
        self.refused(p, 'unsafe')

    def test_broken_archives_and_xml(self):
        self.refused(self.path('a.3mf', b'PK\x03\x04 not a zip'), 'format')
        p = self.path('b.3mf')
        shapes.simple_3mf(p, shapes.cube(5))
        with open(p, 'rb') as f:
            data = f.read()
        self.refused(self.path('c.3mf', data[:len(data) // 2]), 'format')
        with zipfile.ZipFile(p, 'w') as z:
            z.writestr('hello.txt', 'x')
        self.refused(p, 'format')
        shapes.three_mf(p, '<model xmlns="%s"><resources><object id="1">' % shapes.CORE_NS)
        self.refused(p, 'format')

    def test_bad_references_are_refused(self):
        p = self.path('a.3mf')
        shapes.three_mf(p, shapes.model_xml('', '<item objectid="9"/>'))
        self.refused(p, 'format')
        mesh = '<mesh><vertices><vertex x="0" y="0" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh>'
        shapes.three_mf(p, shapes.model_xml('<object id="1">%s</object>' % mesh, '<item objectid="1"/>'))
        self.refused(p, 'format')
        shapes.three_mf(p, shapes.model_xml('<object id="1">%s</object>' % shapes.mesh_xml(shapes.cube(1)),
                                            '<item objectid="1" transform="1 0 0"/>'))
        self.refused(p, 'format')

    def test_component_cycle_is_refused(self):
        res = ('<object id="1"><components><component objectid="2"/></components></object>'
               '<object id="2"><components><component objectid="1"/></components></object>')
        p = self.path('a.3mf')
        shapes.three_mf(p, shapes.model_xml(res, '<item objectid="1"/>'))
        self.refused(p, 'format')

    def test_exponential_components_hit_the_limit(self):
        for leaf in (shapes.mesh_xml(shapes.cube(1)), '<mesh><vertices/><triangles/></mesh>'):
            res = '<object id="1">%s</object>' % leaf
            for i in range(2, 14):
                ref = '<component objectid="%d"/>' % (i - 1)
                res += '<object id="%d"><components>%s</components></object>' % (i, ref * 4)
            p = self.path('a.3mf')
            shapes.three_mf(p, shapes.model_xml(res, '<item objectid="13"/>'))
            self.refused(p, 'too_many', limits=Limits(max_triangles=5000))

    def test_uncompressed_size_is_limited(self):
        p = self.path('a.3mf')
        shapes.simple_3mf(p, shapes.cube(5))
        with zipfile.ZipFile(p, 'a', zipfile.ZIP_DEFLATED) as z:
            z.writestr('3D/padding.model', ' ' * 10)
        self.refused(p, 'too_large', limits=Limits(max_xml_bytes=200))

    def test_a_zip_with_a_huge_directory_is_refused_before_it_is_read(self):
        p = self.path('a.3mf')
        shapes.simple_3mf(p, shapes.cube(5))
        with zipfile.ZipFile(p, 'a') as z:
            for i in range(200):
                z.writestr('junk/%d' % i, '')
        for force64 in (False, True):
            if force64:  # the same directory announced the zip64 way
                with mock.patch.object(zipfile, 'ZIP_FILECOUNT_LIMIT', 10), zipfile.ZipFile(p, 'a') as z:
                    z.writestr('junk/last', '')
            with mock.patch.object(loader, 'MAX_DIRECTORY_BYTES', 4000), \
                    mock.patch.object(zipfile, 'ZipFile', side_effect=AssertionError('opened')):
                self.refused(p, 'too_many')
        load(p)

    def test_giant_token_is_refused(self):
        p = self.path('a.3mf')
        res = '<object id="1">%s</object>' % shapes.mesh_xml(shapes.cube(5))
        xml = shapes.model_xml(res, '<item objectid="1"/>')
        shapes.three_mf(p, xml.replace('<resources>', '<!--%s--><resources>' % ('x' * 9_000_000)))
        self.refused(p, 'unsafe')

    def test_reads_nothing_onto_disk(self):
        p = self.path('a.3mf')
        shapes.simple_3mf(p, shapes.cube(5))
        before = sorted(os.listdir(self.dir.name))
        load(p)
        self.assertEqual(sorted(os.listdir(self.dir.name)), before)


if __name__ == '__main__':
    unittest.main()

import unittest

import shapes
from support import Case


class Closed(Case):
    def test_generated_shapes_have_no_mesh_faults(self):
        for tris in (shapes.cube(20), shapes.tube(), shapes.sphere(10), shapes.t_shape(),
                     shapes.leaning_block()):
            report = self.run_stl(tris)
            for kind in ('open_edges', 'non_manifold', 'flipped_normals', 'degenerate'):
                self.assertEqual(self.of(report, kind), [])

    def test_cube_is_clean(self):
        report = self.run_stl(shapes.cube(20))
        self.assertEqual(self.problems(report), [])
        model = report['model']
        self.assertTrue(model['watertight'])
        self.assertEqual(model['bodies'], 1)
        self.near(model['size_mm'], [20, 20, 20])
        self.assertAlmostEqual(model['volume_mm3'], 8000, places=1)

    def test_every_finding_has_the_full_shape(self):
        report = self.run_stl(shapes.cube(20)[:-2] + shapes.cube(2, at=(40, 0, 0)))
        self.assertTrue(report['findings'])
        for f in report['findings']:
            for key in ('kind', 'severity', 'value', 'unit', 'threshold', 'position', 'view', 'message'):
                self.assertIn(key, f)
            self.assertIn(f['severity'], ('error', 'warning', 'info'))
            self.assertEqual(len(f['position']), 3)
            self.assertIn(f['view']['from'], ('front', 'back', 'left', 'right', 'top', 'bottom'))
            self.assertEqual(len(f['view']['direction']), 3)

    def test_tiny_gaps_between_vertices_are_welded(self):
        tris = shapes.cube(20)
        a, b, c = tris[0]
        tris[0] = ((a[0] + 2e-5, a[1], a[2]), b, c)
        report = self.run_stl(tris)
        self.assertEqual(self.of(report, 'open_edges'), [])
        self.assertTrue(report['model']['watertight'])


class OpenAndNonManifold(Case):
    def test_missing_face(self):
        report = self.run_stl(shapes.cube(20)[:2] + shapes.cube(20)[4:])  # no top
        f = self.one(report, 'open_edges')
        self.assertEqual((f['severity'], f['unit']), ('error', 'mm'))
        self.assertAlmostEqual(f['value'], 80, places=2)
        self.near(f['position'], [10, 10, 20])
        self.assertEqual(f['view']['from'], 'top')
        self.assertFalse(report['model']['watertight'])
        self.assertEqual(self.of(report, 'flipped_normals'), [])

    def test_two_holes_are_two_findings(self):
        tris = shapes.cube(20)[:2] + shapes.cube(20)[4:]  # no top
        tris = tris[2:]                                    # and no bottom
        report = self.run_stl(tris)
        self.assertEqual(len(self.of(report, 'open_edges')), 2)

    def test_fin_on_an_edge_is_non_manifold(self):
        fin = ((0.0, 0.0, 20.0), (20.0, 0.0, 20.0), (10.0, -5.0, 25.0))
        report = self.run_stl(shapes.cube(20) + [fin])
        f = self.one(report, 'non_manifold')
        self.assertEqual(f['severity'], 'error')
        self.assertAlmostEqual(f['value'], 20, places=2)
        self.near(f['position'], [10, 0, 20])

    def test_degenerate_triangles_do_not_open_the_mesh(self):
        report = self.run_stl(shapes.cube(20) + [((0, 0, 0), (0, 0, 0), (20, 0, 0))])
        self.assertTrue(report['model']['watertight'])
        self.assertEqual(self.one(report, 'degenerate')['value'], 1)

    def test_many_findings_are_cut_and_counted(self):
        tris = []
        for i in range(15):
            tris += shapes.cube(5, at=(8.0 * i, 0, 0))[:-2]
        report = self.run_stl(tris, max_findings=4)
        self.assertEqual(len(self.of(report, 'open_edges')), 4)
        self.assertEqual(report['omitted']['open_edges'], 11)


class Orientation(Case):
    def test_one_flipped_triangle(self):
        tris = shapes.cube(20)
        a, b, c = tris[0]  # bottom
        tris[0] = (a, c, b)
        report = self.run_stl(tris)
        f = self.one(report, 'flipped_normals')
        self.assertEqual((f['value'], f['unit']), (1, 'ks'))
        self.near(f['position'], [sum(p[i] for p in (a, b, c)) / 3 for i in range(3)])
        self.assertEqual(f['view']['from'], 'bottom')
        self.assertEqual(self.problems(report), ['flipped_normals'])
        self.assertAlmostEqual(report['model']['volume_mm3'], 8000, places=1)

    def test_whole_body_inside_out(self):
        report = self.run_stl(shapes.inverted(shapes.cube(20)))
        f = self.one(report, 'flipped_normals')
        self.assertEqual(f['value'], 12)
        self.assertIn('naruby', f['message'])
        self.assertAlmostEqual(report['model']['volume_mm3'], 8000, places=1)

    def test_cavity_is_not_a_flipped_body(self):
        report = self.run_stl(shapes.cube(20) + shapes.inverted(shapes.cube(10, at=(5, 5, 5))))
        self.assertEqual(self.problems(report), ['overhang'])  # the ceiling of the cavity
        self.assertEqual(report['model']['bodies'], 1)
        self.assertEqual(report['model']['cavities'], 1)
        self.assertAlmostEqual(report['model']['volume_mm3'], 7000, places=1)


class Bodies(Case):
    def test_two_separate_bodies(self):
        report = self.run_stl(shapes.cube(20) + shapes.cube(10, at=(40, 0, 0)))
        f = self.one(report, 'bodies')
        self.assertEqual((f['value'], f['unit'], f['severity']), (2, 'ks', 'warning'))
        self.near(f['position'], [45, 5, 5], delta=5.01)
        self.assertGreaterEqual(f['position'][0], 40)  # points at the smaller one
        self.assertEqual(report['model']['bodies'], 2)

    def test_overlapping_boxes_are_not_claimed_to_touch(self):
        ring = shapes.tube(outer=20, wall=2, height=5)
        report = self.run_stl(ring + shapes.cube(5, at=(-2.5, -2.5, 0)))
        f = self.one(report, 'bodies')
        self.assertEqual(f['severity'], 'info')
        self.assertIn('ak sa dotýkajú', f['message'])

    def test_body_floating_above_the_bed(self):
        report = self.run_stl(shapes.cube(20) + shapes.cube(5, at=(40, 0, 7)))
        f = self.one(report, 'floating')
        self.assertEqual((f['unit'], f['severity']), ('mm', 'error'))
        self.assertAlmostEqual(f['value'], 7, places=3)


if __name__ == '__main__':
    unittest.main()

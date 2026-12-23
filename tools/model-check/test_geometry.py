import math
import unittest

import shapes
from analysis import Options, analyze
from support import Case


class Size(Case):
    def test_fits_the_default_bed(self):
        report = self.run_stl(shapes.cube(20))
        f = self.one(report, 'size')
        self.assertEqual(f['severity'], 'info')

    def test_too_long(self):
        report = self.run_stl(shapes.box(0, 0, 0, 300, 20, 20))
        f = self.one(report, 'size')
        self.assertEqual((f['severity'], f['unit'], f['threshold']), ('error', 'mm', 220))
        self.assertAlmostEqual(f['value'], 300, places=2)
        self.assertAlmostEqual(f['position'][0], 300, places=2)

    def test_too_tall_uses_the_third_bed_number(self):
        report = self.run_stl(shapes.box(0, 0, 0, 20, 20, 90), bed=(100, 100, 80))
        f = self.one(report, 'size')
        self.assertEqual((f['severity'], f['threshold']), ('error', 80))

    def test_fits_after_turning(self):
        report = self.run_stl(shapes.box(0, 0, 0, 100, 240, 20), bed=(250, 120, 100))
        f = self.one(report, 'size')
        self.assertEqual(f['severity'], 'warning')
        self.assertIn('90°', f['message'])

    def test_odd_scale_is_pointed_out(self):
        report = self.run_stl(shapes.cube(1))
        self.assertTrue(any('jednotk' in n for n in report['notes']), report['notes'])

    def test_every_object_of_a_plate_is_checked_alone(self):
        res = '<object id="1">%s</object>' % shapes.mesh_xml(shapes.cube(20))
        build = '<item objectid="1"/><item objectid="1" transform="1 0 0 0 1 0 0 0 1 400 0 0"/>'
        path = self.file('plate.3mf')
        shapes.three_mf(path, shapes.model_xml(res, build))
        report = analyze(path, Options())
        self.assertEqual([f['severity'] for f in self.of(report, 'size')], ['info'])
        self.assertEqual(self.of(report, 'bodies'), [])  # two items are meant to be two


class Overhang(Case):
    def test_sixty_degrees(self):
        report = self.run_stl(shapes.leaning_block(height=5, angle=60))
        f = self.one(report, 'overhang')
        self.assertEqual((f['severity'], f['unit'], f['threshold']), ('warning', '°', 45))
        self.assertAlmostEqual(f['value'], 60, delta=0.1)
        self.assertAlmostEqual(f['area_mm2'], 10 * 5 / math.cos(math.radians(60)), delta=0.1)
        x, y, z = f['position']
        self.assertTrue(10 < x < 18.7 and 0 < y < 10 and 0 < z < 5, f['position'])
        self.assertAlmostEqual(x, 10 + z * math.tan(math.radians(60)), delta=0.002)  # on the face
        self.assertGreater(f['view']['direction'][0], 0)
        self.assertLess(f['view']['direction'][2], 0)

    def test_threshold_is_a_parameter(self):
        tris = shapes.leaning_block(height=5, angle=60)
        self.assertEqual(self.of(self.run_stl(tris, overhang=65), 'overhang'), [])
        self.assertEqual(self.of(self.run_stl(tris, overhang=60), 'overhang'), [])
        self.assertEqual(len(self.of(self.run_stl(tris, overhang=59), 'overhang')), 1)

    def test_exactly_45_degrees_is_allowed(self):
        self.assertEqual(self.of(self.run_stl(shapes.leaning_block(angle=45)), 'overhang'), [])

    def test_t_shape_has_two_ears(self):
        report = self.run_stl(shapes.t_shape())
        found = sorted(self.of(report, 'overhang'), key=lambda f: f['position'][0])
        self.assertEqual(len(found), 2)
        for f, x in zip(found, (5, 25)):
            self.assertAlmostEqual(f['value'], 90, places=1)
            self.assertAlmostEqual(f['area_mm2'], 100, delta=0.1)
            self.assertEqual(f['view']['from'], 'bottom')
            self.assertAlmostEqual(f['position'][2], 20, places=3)
            self.assertAlmostEqual(f['position'][0], x, delta=5)
        self.assertTrue(report['model']['watertight'])

    def test_bottom_face_on_the_bed_is_not_an_overhang(self):
        self.assertEqual(self.of(self.run_stl(shapes.cube(20, at=(0, 0, -7))), 'overhang'), [])

    def test_face_resting_on_another_body_is_not_an_overhang(self):
        stacked = shapes.cube(20) + shapes.box(5, 5, 19.99, 10, 10, 10)
        self.assertEqual(self.of(self.run_stl(stacked), 'overhang'), [])


class Stability(Case):
    def test_contact_area(self):
        report = self.run_stl(shapes.t_shape())
        f = self.one(report, 'contact_area')
        self.assertEqual((f['unit'], f['threshold']), ('mm²', 100))
        self.assertAlmostEqual(f['value'], 100, delta=0.01)
        self.near(f['position'], [15, 5, 0])
        self.assertEqual(f['view']['from'], 'bottom')

    def test_ring_contact_points_at_material_not_at_the_hole(self):
        f = self.one(self.run_stl(shapes.tube(outer=10, wall=2, height=10)), 'contact_area')
        x, y, z = f['position']
        self.assertTrue(8 <= math.hypot(x, y) <= 10 and z == 0, f['position'])

    def test_sphere_barely_touches_the_bed(self):
        f = self.one(self.run_stl(shapes.sphere(10)), 'contact_area')
        self.assertEqual(f['severity'], 'warning')
        self.assertLess(f['value'], 5)

    def test_leaning_far_tips_over(self):
        report = self.run_stl(shapes.leaning_block(height=20, angle=60))
        f = self.one(report, 'tipping')
        self.assertEqual(f['severity'], 'error')
        self.assertLessEqual(f['value'], 0)

    def test_low_lean_stands(self):
        report = self.run_stl(shapes.leaning_block(height=5, angle=60))
        self.assertEqual(self.of(report, 'tipping'), [])

    def test_tall_thin_pole_is_a_tipping_risk(self):
        report = self.run_stl(shapes.box(0, 0, 0, 12, 12, 100))
        f = self.one(report, 'tipping')
        self.assertEqual((f['severity'], f['unit'], f['threshold']), ('warning', '°', 10))
        self.assertAlmostEqual(f['value'], math.degrees(math.atan(6 / 50)), delta=0.1)


if __name__ == '__main__':
    unittest.main()

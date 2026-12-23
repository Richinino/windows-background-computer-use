import math
import unittest

import shapes
from analysis import analyze
from support import Case


class Walls(Case):
    def test_tube_with_a_thin_wall_is_one_finding(self):
        report = self.run_stl(shapes.tube(outer=10, wall=0.8, height=30))
        f = self.one(report, 'thin_wall')
        self.assertEqual((f['severity'], f['unit'], f['threshold']), ('warning', 'mm', 1.2))
        self.assertAlmostEqual(f['value'], 0.8, delta=0.01)
        x, y, z = f['position']
        self.assertTrue(9.1 < math.hypot(x, y) < 10.01 and 0 <= z <= 30, f['position'])
        self.assertEqual(self.of(report, 'small_detail'), [])
        self.assertEqual(self.problems(report), ['contact_area', 'thin_wall'])  # a narrow ring on the bed
        self.assertGreater(report['sampling']['samples'], 0)

    def test_the_view_looks_at_the_face_from_outside(self):
        f = self.one(self.run_stl(shapes.tube(outer=10, wall=0.8, height=30)), 'thin_wall')
        x, y, _ = f['position']
        direction = f['view']['direction']
        self.assertFalse(f['view']['hidden'])
        # Seen from there, nothing of the tube is in the way: it is on the same side.
        self.assertGreater(direction[0] * x + direction[1] * y, 0)

    def test_wall_threshold_is_a_parameter(self):
        tris = shapes.tube(wall=0.8)
        self.assertEqual(self.of(self.run_stl(tris, wall=0.7), 'thin_wall'), [])
        self.assertEqual(self.of(self.run_stl(shapes.tube(wall=1.2)), 'thin_wall'), [])

    def test_a_wall_within_rounding_noise_of_the_threshold_is_not_thin(self):
        self.assertEqual(self.of(self.run_stl(shapes.box(0, 0, 0, 20, 1.194, 20)), 'thin_wall'), [])
        self.assertEqual(self.of(self.run_stl(shapes.box(0, 0, 0, 20, 0.394, 20)), 'small_detail'), [])
        self.one(self.run_stl(shapes.box(0, 0, 0, 20, 1.18, 20)), 'thin_wall')

    def test_a_speck_is_counted_but_not_listed(self):
        report = self.run_stl(shapes.cube(10) + shapes.box(10, 4, 0, 0.6, 0.3, 0.6))
        self.assertEqual(self.of(report, 'small_detail'), [])
        self.assertEqual(report['tiny']['small_detail'], 1)

    def test_cube_and_t_shape_are_not_thin(self):
        for tris in (shapes.cube(20), shapes.t_shape(), shapes.sphere(10), shapes.leaning_block()):
            report = self.run_stl(tris)
            self.assertEqual(self.of(report, 'thin_wall') + self.of(report, 'small_detail'), [])

    def wedge(self, degrees):
        """A standing blade: thickness grows from nothing at x=0."""
        rise = 30 * math.tan(math.radians(degrees))
        return shapes.upright(shapes.prism([(0.0, 0.0), (30.0, 0.0), (30.0, rise)], 20.0, [(0, 1, 2)]))

    def thin(self, report):
        return [f for f in report['findings']
                if f['kind'] in ('thin_wall', 'small_detail', 'thin_floor', 'sharp_edge')]

    def test_a_long_shallow_blade_is_a_thin_wall(self):
        report = self.run_stl(self.wedge(6))
        self.assertLess(self.one(report, 'thin_wall')['position'][0], 12)

    def test_a_sharp_edge_is_only_mentioned(self):
        report = self.run_stl(self.wedge(18))
        f = self.one(report, 'sharp_edge')
        self.assertEqual((f['severity'], f['unit'], f['threshold']), ('info', '°', 10))
        self.assertAlmostEqual(f['value'], 18, delta=0.5)
        self.assertEqual([g['kind'] for g in self.thin(report)], ['sharp_edge'])

    def test_a_30_degree_edge_is_not_mentioned_at_all(self):
        self.assertEqual(self.thin(self.run_stl(self.wedge(30))), [])

    def test_plate_under_the_nozzle_width(self):
        report = self.run_stl(shapes.box(0, 0, 0, 20, 0.3, 20))
        f = self.one(report, 'small_detail')
        self.assertEqual((f['severity'], f['unit'], f['threshold']), ('error', 'mm', 0.4))
        self.assertAlmostEqual(f['value'], 0.3, delta=0.005)
        self.assertEqual(self.of(report, 'thin_wall'), [])

    def test_flat_sheets_are_measured_in_layers(self):
        def flat(height, **options):
            return self.run_stl(shapes.box(0, 0, 0, 20, 20, height), **options)

        f = self.one(flat(0.1), 'small_detail')
        self.assertEqual((f['severity'], f['threshold']), ('error', 0.2))
        self.assertIn('vrstva', f['message'])
        for height, severity in ((0.3, 'warning'), (0.45, 'info')):
            f = self.one(flat(height), 'thin_floor')
            self.assertEqual((f['severity'], f['threshold']), (severity, 0.6))
            self.assertAlmostEqual(f['value'], height, delta=0.005)
        self.assertEqual(self.thin(flat(0.8)), [])
        self.assertEqual(self.thin(flat(0.45, layer=0.1)), [])

    def test_only_the_thin_part_of_a_large_face_is_reported(self):
        # A 40 x 40 x 10 block with a pocket that leaves a 0.6 mm skin, 10 x 10 wide,
        # turned so that the skin stands upright.
        lo, hi = 25.0, 35.0
        outer = shapes.box(0, 0, 0, 40, 40, 10)[2:]  # no bottom yet
        out_ring = [(0.0, 0.0, 0.0), (40.0, 0.0, 0.0), (40.0, 40.0, 0.0), (0.0, 40.0, 0.0)]
        in_ring = [(lo, lo, 0.0), (hi, lo, 0.0), (hi, hi, 0.0), (lo, hi, 0.0)]
        bottom = []
        for k in range(4):
            n = (k + 1) % 4
            bottom += shapes.quad(out_ring[k], in_ring[k], in_ring[n], out_ring[n])
        pocket = shapes.inverted(shapes.box(lo, lo, 0.0, 10, 10, 9.4))[2:]
        report = self.run_stl(shapes.upright(outer + bottom + pocket))
        self.assertTrue(report['model']['watertight'])
        f = self.one(report, 'thin_wall')
        self.assertAlmostEqual(f['value'], 0.6, delta=0.005)
        x, y, z = f['position']
        self.assertTrue(25 <= x <= 35 and y <= -9.39 and 25 <= z <= 35, f['position'])
        self.assertAlmostEqual(f['area_mm2'], 100, delta=40)

    def test_wall_between_a_shell_and_its_cavity(self):
        report = self.run_stl(shapes.cube(10) + shapes.inverted(shapes.cube(8.8, at=(0.6, 0.6, 0.6))))
        f = self.one(report, 'thin_wall')
        self.assertAlmostEqual(f['value'], 0.6, delta=0.005)
        self.assertAlmostEqual(f['min_mm'], 0.6, delta=0.005)

    def test_faces_of_two_overlapping_bodies_are_not_a_wall(self):
        report = self.run_stl(shapes.cube(10) + shapes.cube(10, at=(9.99, 0.0, 0.0)))
        self.assertEqual(self.thin(report), [])

    def test_a_thin_part_buried_in_another_body_is_not_reported(self):
        report = self.run_stl(shapes.cube(10) + shapes.box(2, 5, 2, 6, 0.3, 6))
        self.assertEqual(self.thin(report), [])

    def test_only_the_part_of_a_fin_that_sticks_out_is_reported(self):
        report = self.run_stl(shapes.cube(10) + shapes.box(4, 5, 0, 16, 0.6, 10))
        f = self.one(report, 'thin_wall')
        self.assertGreater(f['position'][0], 10)
        self.assertAlmostEqual(f['area_mm2'], 100, delta=15)

    def test_small_budget_says_it_sampled(self):
        report = self.run_stl(shapes.sphere(30, rings=60, segments=120), samples=2000)
        self.assertLessEqual(report['sampling']['samples'], 2600)
        self.assertTrue(report['sampling']['partial'])
        self.assertTrue(any('vzor' in n.lower() for n in report['notes']), report['notes'])


if __name__ == '__main__':
    unittest.main()

import math
import os
import random
import time
import unittest
from unittest import mock

import mesh
import shapes
from loader import ModelError
from support import Case


def soup(n, size=100.0, edge=3.0, seed=1):
    r = random.Random(seed)
    out = []
    for _ in range(n):
        a = tuple(r.uniform(0, size) for _ in range(3))
        out.append((a, tuple(c + r.uniform(-edge, edge) for c in a), tuple(c + r.uniform(-edge, edge) for c in a)))
    return out


class Hostile(Case):
    def quick(self, tris, seconds, **options):
        start = time.monotonic()
        report = self.run_stl(tris, **options)
        self.assertLess(time.monotonic() - start, seconds)
        return report

    def test_a_shattered_mesh_is_refused_quickly(self):
        start = time.monotonic()
        with self.assertRaises(ModelError) as ctx:
            self.run_stl(soup(20000))
        self.assertEqual(ctx.exception.code, 'broken')
        self.assertIn('kúskov', str(ctx.exception))
        self.assertLess(time.monotonic() - start, 10)

    def test_a_big_loose_mesh_is_refused_before_it_is_welded(self):
        with mock.patch.object(mesh, 'LOOSE_CHECK_FROM', 1000), \
                mock.patch.object(mesh.Mesh, '_half_edges', side_effect=AssertionError('built edges')):
            with self.assertRaises(ModelError) as ctx:
                self.run_stl(soup(2000))
        self.assertEqual(ctx.exception.code, 'broken')

    def test_thousands_of_holes_are_cut_to_a_few(self):
        report = self.quick(soup(4000), 20)
        self.assertEqual(len(self.of(report, 'open_edges')), 8)
        self.assertGreater(report['omitted']['open_edges'], 3900)

    def test_thousands_of_stacked_bodies(self):
        tris = []
        for i in range(3000):
            tris += shapes.cube(1, at=(0.0, 0.0, 2.0 * i))
        report = self.quick(tris, 20, bed=(10, 10, 10000))
        self.assertEqual(report['model']['bodies'], 3000)

    def test_many_bodies_in_the_same_place_stay_fast(self):
        tris = []
        for i in range(16):
            tris += shapes.sphere(20, rings=40, segments=80, at=(0.3 * i, 0.0, 0.0))
        self.quick(tris, 25, samples=40000)

    def test_all_points_in_one_place(self):
        report = self.run_stl([((1, 1, 1), (1, 1, 1), (1, 1, 1))] * 5)
        self.assertEqual(report['model']['volume_mm3'], 0)
        self.assertEqual([f['kind'] for f in report['findings']], [])
        self.assertTrue(report['notes'])

    def test_flat_and_needle_triangles(self):
        line = [((0, 0, 0), (10, 0, 0), (20, 0, 0)), ((0, 0, 0), (1e-7, 0, 0), (0, 1e-7, 0))]
        self.run_stl(line)
        self.run_stl(shapes.cube(10) + line)

    def test_damaged_bytes_never_crash(self):
        r = random.Random(7)
        path = self.file('x.3mf')
        shapes.simple_3mf(path, shapes.cube(5))
        with open(path, 'rb') as f:
            samples = [f.read(), shapes.binary_stl(shapes.cube(5)), shapes.ascii_stl(shapes.cube(5))]
        from analysis import analyze
        for data in samples:
            for _ in range(300):
                bad = bytearray(data)
                for _ in range(r.choice((1, 2, 8))):
                    bad[r.randrange(len(bad))] = r.randrange(256)
                if r.random() < 0.3:
                    del bad[r.randrange(len(bad)):]
                with open(path, 'wb') as f:
                    f.write(bad)
                try:
                    analyze(path)
                except ModelError:
                    pass


if __name__ == '__main__':
    unittest.main()

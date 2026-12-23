"""Shared helpers for the model-check tests."""
import os
import tempfile
import unittest

import shapes
from analysis import Options, analyze


class Case(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def file(self, name):
        return os.path.join(self.dir.name, name)

    def run_stl(self, tris, **options):
        path = self.file('shape.stl')
        with open(path, 'wb') as f:
            f.write(shapes.binary_stl(tris))
        return analyze(path, Options(**options))

    def of(self, report, kind):
        return [f for f in report['findings'] if f['kind'] == kind]

    def one(self, report, kind):
        found = self.of(report, kind)
        self.assertEqual(len(found), 1, '%s: %r' % (kind, found or report['findings']))
        return found[0]

    def problems(self, report):
        return sorted({f['kind'] for f in report['findings'] if f['severity'] != 'info'})

    def near(self, got, want, delta=1e-3):
        self.assertEqual(len(got), len(want))
        for g, w in zip(got, want):
            self.assertAlmostEqual(g, w, delta=delta, msg='%r != %r' % (got, want))

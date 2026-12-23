import json
import os
import subprocess
import sys
import unittest

import shapes
from support import Case

CHECK = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'check.py')


class Command(Case):
    def write(self, name, data):
        with open(self.file(name), 'wb') as f:
            f.write(data)
        return self.file(name)

    def check(self, *args, **env):
        return subprocess.run([sys.executable, CHECK, *args], capture_output=True, encoding='utf-8',
                              env={**os.environ, **env}, timeout=60)

    def test_text_report_in_slovak(self):
        path = self.write('rura.stl', shapes.binary_stl(shapes.tube()))
        done = self.check(path)
        self.assertEqual(done.returncode, 0, done.stderr)
        text = done.stdout
        for part in ('rura.stl', 'Tenká stena 0,80 mm', 'pohľad', 'POZOR', 'Pevnosť'):
            self.assertIn(part, text)
        self.assertLess(len(text.splitlines()), 30)

    def test_clean_cube_says_nothing_is_wrong(self):
        path = self.write('kocka.stl', shapes.binary_stl(shapes.cube(20)))
        text = self.check(path).stdout
        self.assertIn('Nenašiel som žiadny problém', text)
        self.assertNotIn('CHYBA', text)

    def test_volume_of_an_open_mesh_is_not_passed_off_as_the_whole(self):
        open_box = shapes.cube()[2:]
        path = self.write('open.stl', shapes.binary_stl(open_box))
        self.assertIn('objem sa nedá určiť', self.check(path).stdout)
        both = self.write('both.stl', shapes.binary_stl(open_box + shapes.cube(10.0, at=(40.0, 0.0, 0.0))))
        self.assertIn('objem uzavretých telies 1,00 cm³', self.check(both).stdout)

    def test_json_for_the_agent(self):
        path = self.write('t.stl', shapes.binary_stl(shapes.t_shape()))
        done = self.check(path, '--json', '--overhang', '50', '--wall', '2', '--bed', '100x100x100')
        self.assertEqual(done.returncode, 0, done.stderr)
        report = json.loads(done.stdout)
        self.assertEqual(report['thresholds']['overhang_deg'], 50)
        self.assertEqual(report['thresholds']['wall_mm'], 2)
        self.assertEqual(report['thresholds']['bed_mm'], [100, 100, 100])
        self.assertIn('overhang', [f['kind'] for f in report['findings']])

    def test_broken_file_gives_a_message_not_a_traceback(self):
        path = self.write('zly.stl', shapes.binary_stl(shapes.cube(5))[:-10])
        done = self.check(path)
        self.assertEqual(done.returncode, 2)
        self.assertIn('skrátený', done.stderr)
        self.assertNotIn('Traceback', done.stderr)
        done = self.check(path, '--json')
        self.assertEqual(done.returncode, 2)
        self.assertEqual(json.loads(done.stdout)['error']['code'], 'truncated')

    def test_runs_in_isolated_mode(self):
        # The way to run it on a downloaded file: nothing is imported from where the file is.
        path = self.write('k.stl', shapes.binary_stl(shapes.cube(5)))
        self.write('analysis.py', b'raise SystemExit("planted module ran")')
        done = subprocess.run([sys.executable, '-I', CHECK, path], capture_output=True, encoding='utf-8',
                              cwd=self.dir.name, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_wrong_arguments_are_explained_in_slovak(self):
        path = self.write('k.stl', shapes.binary_stl(shapes.cube(5)))
        for args in (['--bed', '10x10'], ['--wall', '-1'], ['--overhang', '120'], ['--wall', 'nan'],
                     ['--units', 'yd'], ['--unknown']):
            done = self.check(path, *args)
            self.assertEqual(done.returncode, 2, args)
            self.assertIn('Chyba v zadaní', done.stderr, args)
            self.assertNotIn('Traceback', done.stderr)
        self.assertIn('--wall', self.check('--help').stdout)

    def test_prints_on_a_console_that_cannot_show_the_accents(self):
        # A Windows console with a legacy code page must not crash the report.
        path = self.write('k.stl', shapes.binary_stl(shapes.tube()))
        done = subprocess.run([sys.executable, CHECK, path], capture_output=True,
                              env={**os.environ, 'PYTHONIOENCODING': 'ascii'}, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_control_characters_from_the_file_do_not_reach_the_terminal(self):
        res = ('<object id="1" name="a&#27;[2Jb&#10;CHYBA: vymazat">%s</object>'
               '<object id="2" name="druhy">%s</object>'
               % (shapes.mesh_xml(shapes.tube()), shapes.mesh_xml(shapes.cube(5, at=(40, 0, 0)))))
        path = self.file('n.3mf')
        shapes.three_mf(path, shapes.model_xml(res, '<item objectid="1"/><item objectid="2"/>'))
        for extra in ([], ['--json']):
            out = self.check(path, *extra).stdout
            self.assertNotIn('\x1b', out)
            self.assertNotIn('\nCHYBA: vymazat', out)


if __name__ == '__main__':
    unittest.main()

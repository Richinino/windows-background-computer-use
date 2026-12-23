"""Times one large generated model and reports the peak memory of the check.

    python3 tools/model-check/bench.py CASE [DIR] [stl|ascii|3mf]

The model file is written to DIR (default bench-out/, which git ignores) and
deleted afterwards. Run one case at a time.
"""
import json
import os
import subprocess
import sys
import time

import shapes

HERE = os.path.dirname(os.path.abspath(__file__))


def grid_box(n=129, size=100.0):
    """A closed box with every face cut into n x n squares: about 200,000 triangles."""
    out = []
    s = size
    for origin, u, v in (((0, 0, 0), (0, s, 0), (s, 0, 0)), ((0, 0, s), (s, 0, 0), (0, s, 0)),
                         ((0, 0, 0), (s, 0, 0), (0, 0, s)), ((0, s, 0), (0, 0, s), (s, 0, 0)),
                         ((0, 0, 0), (0, 0, s), (0, s, 0)), ((s, 0, 0), (0, s, 0), (0, 0, s))):
        def p(a, b):
            return tuple(origin[k] + u[k] * a / n + v[k] * b / n for k in range(3))
        for i in range(n):
            for j in range(n):
                out += shapes.quad(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1))
    return out


def cubes(count=4000):
    side = int(round(count ** (1 / 3))) + 1
    out = []
    for i in range(count):
        out += shapes.cube(2, at=(4 * (i % side), 4 * (i // side % side), 4 * (i // side // side)))
    return out


CASES = {
    'sphere': lambda: shapes.sphere(50, rings=318, segments=316),
    'needles': lambda: shapes.tube(outer=40, wall=0.8, height=100, segments=25000),
    'box': grid_box,
    'thin-plate': lambda: shapes.sphere(50, rings=225, segments=225) + shapes.inverted(shapes.sphere(49.2, rings=225, segments=225)),
    'cubes': cubes,
    'sphere-500k': lambda: shapes.sphere(50, rings=501, segments=500),
    'plate-500k': lambda: shapes.sphere(50, rings=354, segments=354) + shapes.inverted(shapes.sphere(49.2, rings=354, segments=354)),
    'needles-500k': lambda: shapes.tube(outer=40, wall=0.8, height=100, segments=62500),
    'soup-500k': lambda: __import__('test_hostile').soup(500000, size=300),
    'soup': lambda: __import__('test_hostile').soup(200000, size=200),
}


def main():
    name = sys.argv[1]
    folder = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, '..', '..', 'bench-out')
    form = sys.argv[3] if len(sys.argv) > 3 else 'stl'
    path = os.path.join(folder, 'bench-%s.%s' % (name, '3mf' if form == '3mf' else 'stl'))
    os.makedirs(folder, exist_ok=True)
    # The model is made in its own process so that its memory is not counted.
    subprocess.run([sys.executable, __file__, '--make', name, path, form], check=True)
    try:
        code = ('import resource, subprocess, sys\n'
                'done = subprocess.run(sys.argv[1:], capture_output=True, text=True)\n'
                'print(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)\n'
                'print(done.stdout or done.stderr)')
        start = time.monotonic()
        done = subprocess.run([sys.executable, '-c', code, sys.executable, os.path.join(HERE, 'check.py'), path, '--json', '--max-triangles', '2000000'],
                              capture_output=True, text=True, timeout=300)
        seconds = time.monotonic() - start
        peak, output = done.stdout.split('\n', 1)
        report = json.loads(output)
    finally:
        os.remove(path)
    print('%s (%s): %.1f s, peak %d MB' % (name, form, seconds, int(peak) // 1024))
    if 'error' in report:
        print('  refused:', report['error']['message'])
        return
    sampling = report['sampling']
    print('  %d triangles, %d samples, spacing %s mm, partial %s' % (
        report['model']['triangles'], sampling['samples'], sampling['spacing_mm'], sampling['partial']))
    for finding in report['findings'][:8]:
        print('  %s %s %s %s' % (finding['severity'], finding['kind'], finding['value'], finding['unit']))


if __name__ == '__main__':
    if sys.argv[1] == '--make':
        name, path, form = sys.argv[2:5]
        tris = CASES[name]()
        if form == '3mf':
            shapes.simple_3mf(path, tris)
        else:
            with open(path, 'wb') as f:
                f.write((shapes.ascii_stl if form == 'ascii' else shapes.binary_stl)(tris))
    else:
        main()

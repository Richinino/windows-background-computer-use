#!/usr/bin/env python3
"""Measures an STL or 3MF model for 3D printing problems.

    python3 tools/model-check/check.py FILE [--json]

Exit code 0: measured (findings or not). 2: the file or the arguments are wrong,
with a Slovak message. 3: the tool itself failed.
"""
import argparse
import json
import math
import os
import sys

# Under `python3 -I` the script's folder is not searched; add it, and only it.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from analysis import Options, analyze, num, times
from loader import STL_UNITS, Limits, ModelError

WORDS = {'error': 'CHYBA', 'warning': 'POZOR', 'info': 'info '}
KINDS = {'open_edges': 'dier', 'non_manifold': 'hrán s viacerými stenami', 'flipped_normals': 'otočených plôch',
         'thin_wall': 'tenkých stien', 'small_detail': 'drobných detailov', 'overhang': 'previsov',
         'contact_area': 'dosadacích plôch', 'tipping': 'rizík prevrátenia', 'floating': 'visiacich častí',
         'bodies': 'objektov s viacerými telesami', 'internal_body': 'vnútorných telies',
         'size': 'objektov mimo podložky', 'degenerate': 'degenerovaných stien',
         'thin_floor': 'tenkých dien', 'sharp_edge': 'ostrých hrán'}


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, 'Chyba v zadaní: %s\nNápoveda: python3 %s --help\n' % (message, self.prog))


def _positive(text):
    value = float(text)
    if not (math.isfinite(value) and value > 0):
        raise argparse.ArgumentTypeError('%r nie je kladné číslo' % text)
    return value


def _count(text):
    value = int(text)
    if value <= 0:
        raise argparse.ArgumentTypeError('%r nie je kladné celé číslo' % text)
    return value


def _angle(text):
    value = _positive(text)
    if value >= 90:
        raise argparse.ArgumentTypeError('uhol musí byť menší ako 90°')
    return value


def _bed(text):
    parts = text.lower().replace('×', 'x').split('x')
    if len(parts) != 3:
        raise argparse.ArgumentTypeError('podložka sa zadáva ako ŠxHxV, napríklad 220x220x250')
    return tuple(_positive(p) for p in parts)


def parser():
    d = Options()
    p = _Parser(prog='check.py', allow_abbrev=False,
                description='Zmeria STL alebo 3MF model a vypíše, čo môže robiť problém pri 3D tlači.')
    p.add_argument('file', metavar='SÚBOR', help='model .stl alebo .3mf')
    p.add_argument('--json', action='store_true', help='výstup pre agenta')
    p.add_argument('--wall', type=_positive, default=d.wall, help='najtenšia prijateľná stena v mm (%(default)s)')
    p.add_argument('--nozzle', type=_positive, default=d.nozzle, help='priemer trysky v mm (%(default)s)')
    p.add_argument('--layer', type=_positive, default=d.layer, help='výška vrstvy v mm (%(default)s)')
    p.add_argument('--overhang', type=_angle, default=d.overhang,
                   help='prah previsu v stupňoch od zvislice (%(default)s)')
    p.add_argument('--bed', type=_bed, default=d.bed, help='podložka a výška tlačiarne v mm (220x220x250)')
    p.add_argument('--units', choices=sorted(STL_UNITS), default=d.units,
                   help='jednotky STL súboru; 3MF si ich nesie so sebou (%(default)s)')
    p.add_argument('--tip-angle', type=_angle, default=d.tip_angle,
                   help='aký náklon v stupňoch má diel ustáť (%(default)s)')
    p.add_argument('--min-contact', type=_positive, default=d.min_contact,
                   help='najmenšia dosadacia plocha v mm² (%(default)s)')
    p.add_argument('--bed-tolerance', type=_positive, default=d.bed_tolerance,
                   help='čo je ešte na podložke, mm (%(default)s)')
    p.add_argument('--samples', type=_count, default=d.samples,
                   help='najviac vzoriek na meranie hrúbky (%(default)s)')
    p.add_argument('--max-findings', type=_count, default=d.max_findings,
                   help='najviac nálezov jedného druhu (%(default)s)')
    p.add_argument('--max-triangles', type=_count, default=d.limits.max_triangles,
                   help='väčší model sa odmietne (%(default)s)')
    p.add_argument('--max-mb', type=_count, default=d.limits.max_bytes // 1048576,
                   help='väčší súbor sa odmietne (%(default)s)')
    return p


def clean(text):
    """Names come from the file: no control characters, no new lines."""
    return ''.join(c if c.isprintable() else ' ' for c in text)


def render(report):
    """The short Slovak report for a person."""
    model = report['model']
    # The volume counts closed bodies only; say so when something is open.
    volume = 'objem %s cm³' % num(model['volume_mm3'] / 1000, 2)
    if not model['watertight']:
        volume = (volume.replace('objem', 'objem uzavretých telies') if model['volume_mm3'] > 0
                  else 'objem sa nedá určiť')
    lines = [
        'Kontrola modelu: %s' % clean(report['file']),
        'Rozmery %s mm, %s, %d trojuholníkov, telies: %d, sieť %s.'
        % (times(model['size_mm']), volume, model['triangles'], model['bodies'],
           'uzavretá' if model['watertight'] else 'NIE JE uzavretá'),
        '',
    ]
    findings = report['findings']
    if not any(f['severity'] != 'info' for f in findings):
        lines.append('Nenašiel som žiadny problém v tom, čo viem zmerať.')
    for f in findings:
        where = 'X %s  Y %s  Z %s' % tuple(num(c) for c in f['position'])
        side = 'pohľad %s' % f['view']['label']
        if f['view']['hidden']:
            side += ', miesto je zakryté (treba rez alebo priehľadnosť)'
        owner = '[%s] ' % clean(f['object']) if f.get('object') else ''
        lines.append('%s  %s%s Kde: %s (%s).' % (WORDS[f['severity']], owner, f['message'], where, side))
    left_out = ['%d %s' % (n, KINDS.get(kind, kind)) for kind, n in report['omitted'].items()]
    if left_out:
        lines.append('Ďalšie sa nevypísali: %s (viac: --max-findings).' % ', '.join(left_out))
    if report['tiny']:
        lines.append('Drobné miestočka pod hranicou hlásenia: %d.' % sum(report['tiny'].values()))
    lines.append('')
    lines.extend('Pozn.: %s' % note for note in report['notes'])
    lines.append('Súradnice sú v mm v sústave modelu. %s' % report['axes'])
    lines.append('Čo z toho neviem: %s' % ' '.join(report['limits']))
    return '\n'.join(lines) + '\n'


def options_from(args):
    return Options(
        wall=args.wall, nozzle=args.nozzle, layer=args.layer, overhang=args.overhang, bed=args.bed, units=args.units,
        tip_angle=args.tip_angle, min_contact=args.min_contact, bed_tolerance=args.bed_tolerance,
        samples=args.samples, max_findings=args.max_findings,
        limits=Limits(max_bytes=args.max_mb * 1048576, max_triangles=args.max_triangles))


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8', errors='replace')
    args = parser().parse_args(argv)
    try:
        report = analyze(args.file, options_from(args))
        report['file'] = clean(report['file'])
        report['model']['objects'] = [clean(n) for n in report['model']['objects']]
        for finding in report['findings']:
            if finding.get('object'):
                finding['object'] = clean(finding['object'])
        if args.json:
            sys.stdout.write(json.dumps(report, ensure_ascii=False, allow_nan=False, indent=1) + '\n')
        else:
            sys.stdout.write(render(report))
        return 0
    except ModelError as e:
        return _fail(args, e.code, str(e), 2)
    except MemoryError:
        return _fail(args, 'too_large', 'Na tento model nestačí pamäť.', 2)
    except Exception as e:  # a hostile file must not end in a traceback
        return _fail(args, 'internal', 'Meranie zlyhalo (chyba nástroja: %s).' % type(e).__name__, 3)


def _fail(args, code, message, status):
    if args.json:
        sys.stdout.write(json.dumps({'error': {'code': code, 'message': message}}, ensure_ascii=False) + '\n')
    sys.stderr.write(message + '\n')
    return status


if __name__ == '__main__':
    sys.exit(main())

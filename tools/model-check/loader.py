"""Reads STL and 3MF into one indexed triangle mesh in millimetres.

The files come from the internet: every size is bounded, copies are counted
before they are built, the zip is never extracted to disk, and XML with a DTD
or entities is refused.
"""
import math
import os
import struct
import zipfile
import zlib
from array import array
from dataclasses import dataclass, field
from xml.parsers import expat

MAX_COORD = 1e6  # mm; anything further out is a broken file, not a print

STL_UNITS = {'mm': 1.0, 'cm': 10.0, 'm': 1000.0, 'in': 25.4}
MF_UNITS = {'micron': 0.001, 'millimeter': 1.0, 'centimeter': 10.0,
            'inch': 25.4, 'foot': 304.8, 'meter': 1000.0}

CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'
PATH_ATTR = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06 path'
MODEL_REL = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel'
IDENTITY = (1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0)

MAX_ZIP_ENTRIES = 10000
MAX_DIRECTORY_BYTES = 4 * 1024 * 1024  # of the zip's list of entries
MAX_OBJECTS = 10000
MAX_INSTANCES = 20000
MAX_DEPTH = 16
MAX_REF = 200          # characters of an object id
MAX_PATH = 1000        # of a part's path or a transform
# Text STL: a facet is about 250 bytes on 7 lines.
TEXT_BYTES_PER_TRIANGLE = 400
TEXT_LINES_PER_TRIANGLE = 10
# XML: expat keeps every name and every open element, and copies the namespace
# into each name, so all of these are bounded.
MAX_XML_DEPTH = 64
MAX_XML_NAMES = 1000   # different element and attribute names, or namespace declarations
MAX_XML_NAME = 1200    # characters, the namespace included
MAX_XML_NAMESPACE = 1000


class ModelError(Exception):
    """A file that cannot be measured. The message is Slovak, for the user."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


@dataclass
class Limits:
    max_bytes: int = 300 * 1024 * 1024
    max_triangles: int = 500_000       # about 500 MB of memory at most
    max_xml_bytes: int = 300 * 1024 * 1024


class Triples:
    """Rows of three numbers in one flat array: a fraction of the memory of a
    list of tuples."""
    __slots__ = ('data',)

    def __init__(self, code):
        self.data = array(code)

    def __len__(self):
        return len(self.data) // 3

    def __getitem__(self, i):
        k = 3 * i
        data = self.data
        return data[k], data[k + 1], data[k + 2]

    def append(self, row):
        self.data.extend(row)

    def __iter__(self):
        values = iter(self.data)
        return zip(values, values, values)


@dataclass
class Model:
    format: str
    units: str
    vertices: Triples = field(default_factory=lambda: Triples('d'))   # x, y, z in mm
    triangles: Triples = field(default_factory=lambda: Triples('i'))  # corner numbers
    tri_object: array = field(default_factory=lambda: array('i'))     # index into objects
    objects: list = field(default_factory=list)    # names
    notes: list = field(default_factory=list)      # Slovak remarks


def _truncated(detail):
    return ModelError('truncated', 'Súbor je skrátený alebo poškodený: %s.' % detail)


def _format(detail):
    return ModelError('format', 'Toto nie je čitateľné STL ani 3MF: %s.' % detail)


def _numbers():
    return ModelError('numbers', 'Súbor obsahuje neplatné čísla (NaN, nekonečno alebo súradnicu nad 1 km).')


def _unsupported_zip():
    return _format('zip v 3MF je zašifrovaný alebo má nepodporovanú kompresiu')


def _bloated(detail):
    return ModelError('unsafe', 'Odmietnuté: XML v 3MF má neprimerane %s.' % detail)


def _too_many(limit, what='trojuholníkov', hint=True):
    """`hint`: the limit grows with --max-triangles; say so."""
    tail = ' Dá sa zmeniť cez --max-triangles.' if hint else ''
    return ModelError('too_many', 'Model má priveľa %s, limit je %d.%s' % (what, limit, tail))


class _Welder:
    """Gives equal points one number."""

    def __init__(self, vertices):
        self.vertices = vertices
        self.index = {}

    def add(self, p):
        i = self.index.get(p)
        if i is None:
            i = self.index[p] = len(self.vertices)
            self.vertices.append(p)
        return i


def load(path, units='mm', limits=None):
    limits = limits or Limits()
    try:
        if not os.path.isfile(path):
            raise ModelError('missing', 'Súbor sa nenašiel alebo to nie je obyčajný súbor.')
        size = os.path.getsize(path)
        if size > limits.max_bytes:
            raise ModelError('too_large', 'Súbor je príliš veľký (%d MB), limit je %d MB (--max-mb).'
                             % (size // 1048576, limits.max_bytes // 1048576))
        with open(path, 'rb') as f:
            head = f.read(4096)
            if head[:2] == b'PK':
                return _load_3mf(path, limits)
            f.seek(0)
            return _load_stl(f, head, size, units, limits)
    except OSError as e:
        raise ModelError('missing', 'Súbor sa nedá prečítať: %s.' % (e.strerror or 'chyba systému'))


# ---- STL ----

def _load_stl(f, head, size, units, limits):
    """Reads in pieces: the file is never held in memory as a whole."""
    scale = STL_UNITS[units]
    declared = struct.unpack_from('<I', head, 80)[0] if size >= 84 else None
    if declared is not None and size == 84 + 50 * declared:
        model = _binary_stl(f, declared, scale, limits)
    elif _looks_ascii(head):
        model = _ascii_stl(f, scale, limits)
    elif declared is None:
        raise _format('súbor je prikrátky a nezačína sa ako textové STL')
    elif declared > limits.max_triangles:
        raise _too_many(limits.max_triangles)
    elif size < 84 + 50 * declared:
        raise _truncated('hlavička sľubuje %d trojuholníkov, v súbore je ich %d' % (declared, (size - 84) // 50))
    else:
        model = _binary_stl(f, declared, scale, limits)
        model.notes.append('Za poslednou stenou STL sú ešte ďalšie dáta, ignorujú sa.')
    if not model.triangles:
        raise ModelError('empty', 'V súbore nie sú žiadne trojuholníky.')
    model.units = units
    model.objects = ['model']
    model.tri_object = array('i', bytes(4 * len(model.triangles)))
    return model


def _looks_ascii(head):
    return (head.lstrip()[:5].lower() == b'solid' and b'\0' not in head
            and (b'facet' in head or b'endsolid' in head))


def _binary_stl(f, count, scale, limits):
    if count > limits.max_triangles:
        raise _too_many(limits.max_triangles)
    model = Model('stl-binary', 'mm')
    vertices, corners = model.vertices.data, model.triangles.data
    index = {}  # the 12 bytes of a corner -> its number
    limit = MAX_COORD / scale
    unpack = struct.Struct('<3f').unpack
    f.seek(84)
    left = count
    while left:
        block = f.read(50 * min(left, 4096))
        if not block or len(block) % 50:
            raise _truncated('súbor sa skončil skôr, než mal')
        left -= len(block) // 50
        for start in range(12, len(block), 50):
            for at in (start, start + 12, start + 24):
                raw = block[at:at + 12]
                number = index.get(raw)
                if number is None:
                    x, y, z = unpack(raw)
                    if not (-limit <= x <= limit and -limit <= y <= limit and -limit <= z <= limit):
                        raise _numbers()  # also reached for NaN
                    number = index[raw] = len(index)
                    vertices.extend((x * scale, y * scale, z * scale))
                corners.append(number)
    return model


def _ascii_stl(f, scale, limits):
    size = os.fstat(f.fileno()).st_size
    most = TEXT_BYTES_PER_TRIANGLE * limits.max_triangles + 65536
    if size > most:
        raise ModelError('too_large', 'Textové STL je príliš veľké (%d MB), limit je %d MB. Ulož ho ako '
                         'binárne STL, alebo limit zvýš cez --max-triangles.' % (size // 1048576, most // 1048576))
    max_lines = TEXT_LINES_PER_TRIANGLE * limits.max_triangles + 1000
    model = Model('stl-ascii', 'mm')
    weld = _Welder(model.vertices)
    triangles = 0
    # state: 0 outside, 1 in solid, 2 in facet, 3 in loop, 4 after loop
    state = 0
    corner = []
    number = 0
    while True:
        raw = f.readline(4096)
        if not raw:
            break
        number += 1
        if number > max_lines:
            raise _too_many(max_lines, 'riadkov v textovom STL')
        if len(raw) == 4096 and not raw.endswith(b'\n'):
            raise _format('priveľmi dlhý riadok v textovom STL')
        words = raw.split(None, 4)  # no line needs more
        if not words:
            continue
        key = words[0].lower()
        ok = True
        if key == b'vertex' and state == 3 and len(words) == 4:
            if len(corner) == 3:
                raise _format('stena v textovom STL má štvrtý vrchol (riadok %d)' % number)
            try:
                p = (float(words[1]) * scale, float(words[2]) * scale, float(words[3]) * scale)
            except ValueError:
                ok = False
            else:
                if not all(-MAX_COORD <= v <= MAX_COORD for v in p):
                    raise _numbers()
                corner.append(weld.add(p))
        elif key == b'facet' and state == 1:
            state = 2
        elif key == b'outer' and state == 2:
            state, corner = 3, []
        elif key == b'endloop' and state == 3 and len(corner) == 3:
            state = 4
        elif key == b'endfacet' and state == 4:
            state = 1
            triangles += 1
            if triangles > limits.max_triangles:
                raise _too_many(limits.max_triangles)
            model.triangles.data.extend(corner)
        elif key == b'solid' and state == 0:
            state = 1
        elif key == b'endsolid' and state == 1:
            state = 0
        else:
            ok = False
        if not ok:
            if not f.read(4096).strip():
                raise _truncated('textové STL sa končí uprostred riadka')
            raise _format('nečakaný riadok %d v textovom STL' % number)
    if state != 0:
        raise _truncated('textové STL nemá koniec (endsolid)')
    return model


# ---- 3MF ----

@dataclass
class _Object:
    name: str
    kind: str
    vertices: Triples = field(default_factory=lambda: Triples('d'))
    triangles: Triples = field(default_factory=lambda: Triples('i'))
    components: list = field(default_factory=list)  # (path, id, matrix)


@dataclass
class _Part:
    scale: float = 1.0
    objects: dict = field(default_factory=dict)
    items: list = field(default_factory=list)  # (path, id, matrix)


class _Budget:
    def __init__(self, limits):
        self.limits = limits
        self.xml_bytes = 0
        self.triangles = 0
        self.vertices = 0
        self.objects = 0
        self.elements = 0
        self.namespaces = 0
        self.names = set()


def _refuse(*_):
    raise ModelError('unsafe', 'Odmietnuté: XML v 3MF obsahuje DTD alebo entity, ktoré model nepotrebuje.')


MAX_XML_WITHOUT_ELEMENT = 8 * 1024 * 1024


def _check_entry(info):
    """3MF allows stored and deflated entries only. zipfile unpacks the other
    kinds without a limit: a few kB can become gigabytes in one read."""
    if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
        raise _unsupported_zip()


def _parse_xml(archive, info, budget, start, end=None):
    """Streams one zip entry through expat; nothing is written to disk."""
    _check_entry(info)
    most_bytes = budget.limits.max_xml_bytes
    too_big = ModelError('too_large', 'Rozbalený obsah 3MF je príliš veľký, limit je %d MB.' % (most_bytes // 1048576))
    # zipfile never returns more than the size the entry declares.
    if budget.xml_bytes + info.file_size > most_bytes:
        raise too_big
    # Room for every vertex and triangle allowed, and as much again for the rest.
    most_elements = 6 * budget.limits.max_triangles + 100_000
    names = budget.names
    parser = expat.ParserCreate(namespace_separator=' ')
    parser.StartDoctypeDeclHandler = _refuse
    parser.EntityDeclHandler = _refuse
    parser.UnparsedEntityDeclHandler = _refuse
    parser.ExternalEntityRefHandler = _refuse
    quiet = depth = 0

    def namespace(prefix, uri):
        budget.namespaces += 1
        if budget.namespaces > MAX_XML_NAMES or len(prefix or '') > MAX_XML_NAME or len(uri or '') > MAX_XML_NAMESPACE:
            raise _bloated('veľa alebo dlhé menné priestory')

    def element(tag, attrs):
        nonlocal quiet, depth
        quiet = 0
        depth += 1
        budget.elements += 1
        if budget.elements > most_elements:
            raise _too_many(most_elements, 'prvkov v XML')
        if depth > MAX_XML_DEPTH:
            raise _bloated('hlboko vnorené prvky')
        known = len(names)
        names.add(tag)
        names.update(attrs)
        if len(names) != known and (len(names) > MAX_XML_NAMES or len(tag) > MAX_XML_NAME
                                    or any(len(a) > MAX_XML_NAME for a in attrs)):
            raise _bloated('veľa rôznych alebo dlhé názvy')
        start(tag, attrs)

    def close(tag):
        nonlocal depth
        depth -= 1
        if end:
            end(tag)

    parser.StartNamespaceDeclHandler = namespace
    parser.StartElementHandler = element
    parser.EndElementHandler = close
    with archive.open(info) as stream:
        while True:
            chunk = stream.read(1 << 16)
            quiet += len(chunk)
            if quiet > MAX_XML_WITHOUT_ELEMENT:
                raise ModelError('unsafe', 'Odmietnuté: XML v 3MF má neprimerane dlhý text bez jediného prvku.')
            budget.xml_bytes += len(chunk)
            if budget.xml_bytes > most_bytes:
                raise too_big
            parser.Parse(chunk, not chunk)
            if not chunk:
                return


def _matrix(text, scale):
    if text is None:
        return IDENTITY
    if len(text) > MAX_PATH:
        raise _format('transformácia nemá 12 platných čísel')
    values = [float(v) for v in text.split()]
    if len(values) != 12 or not all(-MAX_COORD <= v <= MAX_COORD for v in values):
        raise _format('transformácia nemá 12 platných čísel')
    return tuple(values[:9]) + tuple(v * scale for v in values[9:])


def _part_path(text, default):
    if text is None:
        return default
    if len(text) > MAX_PATH:
        raise _format('priveľmi dlhá cesta k časti modelu')
    return text.lstrip('/').lower()


def _ref(text):
    if len(text) > MAX_REF:
        raise _format('priveľmi dlhé číslo objektu')
    return text


def _read_part(archive, names, path, budget):
    info = names.get(path)
    if info is None:
        raise _format('chýba časť modelu, na ktorú sa súbor odkazuje')
    part = _Part()
    current = [None]
    seen = budget.limits.max_triangles
    prefix = CORE_NS + ' '

    def start(tag, attrs):
        if not tag.startswith(prefix):
            return
        tag = tag[len(prefix):]
        obj = current[0]
        if tag == 'vertex' and obj is not None:
            budget.vertices += 1
            if budget.vertices > 3 * seen:
                raise _too_many(3 * seen, 'vrcholov')
            s = part.scale
            x, y, z = float(attrs['x']) * s, float(attrs['y']) * s, float(attrs['z']) * s
            if not (-MAX_COORD <= x <= MAX_COORD and -MAX_COORD <= y <= MAX_COORD and -MAX_COORD <= z <= MAX_COORD):
                raise _numbers()
            obj.vertices.data.extend((x, y, z))
        elif tag == 'triangle' and obj is not None:
            budget.triangles += 1
            if budget.triangles > seen:
                raise _too_many(seen)
            a, b, c = int(attrs['v1']), int(attrs['v2']), int(attrs['v3'])
            n = len(obj.vertices.data) // 3
            if not (0 <= a < n and 0 <= b < n and 0 <= c < n):
                raise _format('trojuholník sa odkazuje na vrchol, ktorý neexistuje')
            obj.triangles.data.extend((a, b, c))
        elif tag == 'object':
            budget.objects += 1
            if budget.objects > MAX_OBJECTS:
                raise _too_many(MAX_OBJECTS, 'objektov', False)
            current[0] = part.objects[_ref(attrs['id'])] = _Object(attrs.get('name', '')[:80],
                                                                   attrs.get('type', 'model')[:20])
        elif tag == 'component' and obj is not None:
            budget.objects += 1
            if budget.objects > MAX_OBJECTS:
                raise _too_many(MAX_OBJECTS, 'objektov', False)
            obj.components.append((_part_path(attrs.get(PATH_ATTR), path), _ref(attrs['objectid']),
                                   _matrix(attrs.get('transform'), part.scale)))
        elif tag == 'item':
            if len(part.items) >= MAX_OBJECTS:
                raise _too_many(MAX_OBJECTS, 'položiek', False)
            part.items.append((_part_path(attrs.get(PATH_ATTR), path), _ref(attrs['objectid']),
                               _matrix(attrs.get('transform'), part.scale)))
        elif tag == 'model':
            unit = attrs.get('unit', 'millimeter')
            if unit not in MF_UNITS:
                raise _format('neznáma jednotka v 3MF')
            part.scale = MF_UNITS[unit]

    def end(tag):
        if tag == prefix + 'object':
            current[0] = None

    _parse_xml(archive, info, budget, start, end)
    return part


def _root_part(archive, names, budget):
    rels = names.get('_rels/.rels')
    found = []
    if rels is not None:
        def start(tag, attrs):
            if tag.endswith(' Relationship') and attrs.get('Type') == MODEL_REL:
                target = attrs.get('Target', '')
                if len(found) < 16 and len(target) <= MAX_PATH:
                    found.append(target.lstrip('/').lower())
        _parse_xml(archive, rels, budget, start)
    for path in found + ['3d/3dmodel.model']:
        if path in names:
            return path
    for path in names:
        if path.endswith('.model'):
            return path
    raise _format('v zipe nie je 3D model')


def _compose(child, parent):
    """Row vectors, as in 3MF: first `child`, then `parent`."""
    out = []
    for row in range(4):
        x, y, z = child[3 * row:3 * row + 3]
        for col in range(3):
            v = x * parent[col] + y * parent[3 + col] + z * parent[6 + col]
            if row == 3:
                v += parent[9 + col]
            out.append(v)
    return tuple(out)


def _append(model, obj, m, index):
    a, b, c, d, e, f, g, h, i, tx, ty, tz = m
    mirrored = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) < 0
    weld = _Welder(model.vertices)
    ids = array('i', bytes(4 * len(obj.vertices)))
    used = bytearray(len(obj.vertices))  # a vertex no triangle names is not part of the model
    for n in obj.triangles.data:
        used[n] = 1
    for n, ((x, y, z), wanted) in enumerate(zip(obj.vertices, used)):
        if wanted:
            u = x * a + y * d + z * g + tx
            v = x * b + y * e + z * h + ty
            w = x * c + y * f + z * i + tz
            if not (-MAX_COORD <= u <= MAX_COORD and -MAX_COORD <= v <= MAX_COORD and -MAX_COORD <= w <= MAX_COORD):
                raise _numbers()
            ids[n] = weld.add((u, v, w))
    for p, q, r in obj.triangles:
        model.triangles.append((ids[p], ids[r], ids[q]) if mirrored else (ids[p], ids[q], ids[r]))
    model.tri_object.extend([index] * len(obj.triangles))


def _check_directory(path):
    """ZipFile reads the whole list of entries at once, and a small file can
    list millions. Ask for its size first, the same way ZipFile finds it."""
    with open(path, 'rb') as f:
        record = zipfile._EndRecData(f)
    if record is None:
        raise _format('zip v 3MF je poškodený alebo skrátený')
    if record[zipfile._ECD_SIZE] > MAX_DIRECTORY_BYTES:
        raise _too_many(MAX_ZIP_ENTRIES, 'súborov v zipe', False)


def _read_3mf(path, limits):
    budget = _Budget(limits)
    model = Model('3mf', 'mm')
    _check_directory(path)
    with zipfile.ZipFile(path) as archive:
        infos = archive.infolist()
        if len(infos) > MAX_ZIP_ENTRIES:
            raise _too_many(MAX_ZIP_ENTRIES, 'súborov v zipe', False)
        names = {i.filename.lstrip('/').lower(): i for i in infos}
        root_path = _root_part(archive, names, budget)
        parts = {root_path: _read_part(archive, names, root_path, budget)}
        root = parts[root_path]
        skipped = set()

        def part_at(p):
            if p not in parts:
                parts[p] = _read_part(archive, names, p, budget)
            return parts[p]

        def object_at(key):
            obj = part_at(key[0]).objects.get(key[1])
            if obj is None:
                raise _format('odkaz na objekt, ktorý neexistuje')
            if obj.kind not in ('model', 'solidsupport'):
                skipped.add(key)
                return None
            return obj

        # Count first: a few lines of XML can ask for billions of copies. Each
        # object is counted once, however often it is placed.
        counted = {}  # key -> (copies, triangles, vertices, levels) of it and all inside it
        most = (MAX_INSTANCES, limits.max_triangles, 3 * limits.max_triangles)

        def add(total, more):
            total = tuple(a + b for a, b in zip(total, more))
            for value, limit, what in zip(total, most, ('kópií súčiastok', 'trojuholníkov', 'vrcholov')):
                if value > limit:
                    raise _too_many(limit, what, limit != MAX_INSTANCES)
            return total

        def count(key, trail):
            deep = _format('súčiastky sa odkazujú do kruhu alebo priveľmi hlboko')
            if key in trail or len(trail) >= MAX_DEPTH:
                raise deep
            known = counted.get(key)
            if known is None:
                obj = object_at(key)
                total, levels = (1, 0, 0), 1
                if obj is not None:
                    if obj.triangles:
                        total = add(total, (0, len(obj.triangles), len(obj.vertices)))
                    inside = trail | {key}
                    for child_path, child_id, _ in obj.components:
                        child = count((child_path, child_id), inside)
                        total = add(total, child[:3])
                        levels = max(levels, 1 + child[3])
                known = counted[key] = (*total, levels)
            if len(trail) + known[3] > MAX_DEPTH:
                raise deep
            return known

        total = (0, 0, 0)
        for part_path, object_id, _ in root.items:
            total = add(total, count((part_path, object_id), frozenset())[:3])

        def place(key, matrix, index):
            obj = object_at(key)
            if obj is None:
                return
            if obj.triangles:
                _append(model, obj, matrix, index)
            for child_path, child_id, child in obj.components:
                place((child_path, child_id), _compose(child, matrix), index)

        for part_path, object_id, matrix in root.items:
            before = len(model.triangles)
            index = len(model.objects)
            place((part_path, object_id), matrix, index)
            if len(model.triangles) > before:
                obj = part_at(part_path).objects[object_id]
                model.objects.append(obj.name or 'objekt %d' % (index + 1))

        if skipped:
            model.notes.append('Objekty označené ako podpory alebo pomocné plochy (%d) sa nemerali.' % len(skipped))
        settings = names.get('metadata/model_settings.config')
        if settings is not None:
            _check_entry(settings)
            with archive.open(settings) as stream:
                text = stream.read(1 << 22)
            if b'modifier_part' in text or b'negative_part' in text:
                model.notes.append('Súbor zo slicera má modifikátory alebo záporné telesá; '
                                   'tu sa rátajú ako obyčajné telesá, čísla pri nich neplatia.')
    if not model.triangles:
        raise ModelError('empty', 'V súbore nie sú žiadne trojuholníky na tlač.')
    return model


def _load_3mf(path, limits):
    try:
        return _read_3mf(path, limits)
    except (zipfile.BadZipFile, zlib.error, EOFError):
        raise _format('zip v 3MF je poškodený alebo skrátený')
    except (RuntimeError, NotImplementedError):
        raise _unsupported_zip()
    except expat.ExpatError as e:
        raise _format('chybné XML na riadku %d' % e.lineno)
    except (KeyError, ValueError, LookupError):
        raise _format('v XML chýba alebo je chybný povinný údaj')

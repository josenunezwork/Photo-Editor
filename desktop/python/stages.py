"""What a program in stages needs of its process: the memory as it was before a stage, and what a stage left."""
import ast
import copy
import io
import types

import cv2
import numpy as np
from PIL import Image, ImageDraw

from cg.sets import left_now

SEEN, LARGE, ROWS, LEAST, MOST_NAMES = 480, 1600, 256, 24, 60
LOOKS = ('print', 'show')


def missing_said(error):
    """Of a program that stopped after photos were left out: that may be why."""
    left = list(left_now()) if isinstance(error, (AssertionError, LookupError, StopIteration)) else []
    return f'\nBefore this cg.each or cg.same had left out {", ".join(left)}: what came back is without {"it" if len(left) == 1 else "them"}. Do not assert that all came back, and look nothing up by such a name: they are in .left, and the note of cg.finish names them.' if left else ''


class Marks:
    """The names before each stage, with a copy of all that a stage could change in place. A picture that stayed as it was is copied once for all marks."""

    def __init__(self, room):
        self.names, self.at, self.copies = room.__dict__, {}, {}

    def take(self, cell):
        try:
            kept, self.copies = _copied(self.names, self.copies)
        except Exception:
            # Something in memory cannot be copied: the way back is then to run the earlier stages again.
            kept = None
        self.at[cell] = kept

    def go_back(self, cell):
        kept = self.at.get(cell)
        self.at = {one: names for one, names in self.at.items() if one < cell}
        if kept is None:
            return False
        fresh, _ = _copied(kept, {})
        self.names.clear()
        self.names.update(fresh)
        self.copies = {}
        return True


def _root(array):
    while isinstance(array.base, np.ndarray):
        array = array.base
    return array


def _inside(value, seen):
    """The arrays and drawing pens in a value, however deep in lists and plain objects."""
    if id(value) in seen or isinstance(value, (types.ModuleType, type, types.FunctionType, str, bytes, int, float)):
        return
    seen.add(id(value))
    if isinstance(value, (np.ndarray, ImageDraw.ImageDraw)):
        yield value
    elif isinstance(value, dict):
        for one in value.values():
            yield from _inside(one, seen)
    elif isinstance(value, (list, tuple, set)):
        for one in value:
            yield from _inside(one, seen)
    elif not isinstance(value, Image.Image) and hasattr(value, '__dict__'):
        yield from _inside(vars(value), seen)


def _copied(names, before):
    """`before`: the copies of the last mark, by the id of what they are copies of."""
    memo, roots = {}, {}
    for value in names.values():
        # A module is shared, and so is a file that was closed: nothing of either changes.
        if isinstance(value, types.ModuleType) or (isinstance(value, io.IOBase) and value.closed):
            memo[id(value)] = value
    memo[id(names.get('__builtins__'))] = names.get('__builtins__')
    pens = []
    for value in _inside({name: one for name, one in names.items() if name != '__builtins__'}, set()):
        if isinstance(value, ImageDraw.ImageDraw):
            pens.append(value)
            continue
        if value.dtype.hasobject:
            continue
        root = _root(value)
        if id(root) not in roots:
            old = before.get(id(root))
            is_same = old is not None and old.shape == root.shape and old.dtype == root.dtype and old.strides == root.strides and np.array_equal(old, root)
            roots[id(root)] = old if is_same else np.array(root, order='K', copy=True, subok=False)
            if roots[id(root)].strides != root.strides:
                raise ValueError('an array that is not in one piece')
        made = roots[id(root)]
        # Two names for one piece of memory stay two names for one piece of memory.
        begins = value.__array_interface__['data'][0] - root.__array_interface__['data'][0]
        twin = np.ndarray(value.shape, value.dtype, made.data, begins, value.strides) if value is not root else made
        twin = twin.view(type(value))
        twin.flags.writeable = value.flags.writeable
        if getattr(value, '__dict__', None):
            twin.__dict__.update(value.__dict__)
        memo[id(value)] = twin
    for pen in pens:
        made = ImageDraw.Draw(copy.deepcopy(pen._image, memo), pen.mode)
        made.ink, made.fill, made.font, made.fontmode = pen.ink, pen.fill, copy.deepcopy(pen.font, memo), pen.fontmode
        memo[id(pen)] = made
    return {name: copy.deepcopy(value, memo) for name, value in names.items()}, roots


def _touched(code):
    """The names that the stage itself gave a value or changed, the last one last. What only a function of it does inside is not counted."""
    order = []

    def base(node):
        while isinstance(node, (ast.Subscript, ast.Attribute, ast.Starred)):
            node = node.value
        if isinstance(node, ast.Name):
            order.append(node.id)
        elif isinstance(node, (ast.Tuple, ast.List)):
            for one in node.elts:
                base(one)

    def walk(nodes):
        for node in nodes:
            if isinstance(node, ast.Assign):
                for target in node.targets:
                    base(target)
            elif isinstance(node, (ast.AugAssign, ast.AnnAssign)):
                base(node.target)
            elif isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) and getattr(node.value.func, 'attr', getattr(node.value.func, 'id', '')) not in LOOKS:
                if isinstance(node.value.func, ast.Attribute):
                    base(node.value.func.value)
                # cv2 and cg.finish take what they work on as their first value.
                for one in node.value.args[:1]:
                    base(one)
            for part in ('body', 'orelse', 'finalbody'):
                if not isinstance(node, (ast.FunctionDef, ast.ClassDef, ast.Lambda)) and isinstance(getattr(node, part, None), list):
                    walk(getattr(node, part))
    walk(ast.parse(code).body)
    return [name for at, name in enumerate(order) if name not in order[at + 1:]]


def _dots(value):
    """The array of what can be seen as a picture or a mask, or None."""
    if isinstance(value, Image.Image):
        value = np.asarray(value.convert('L' if value.mode in ('1', 'L') else 'RGBA'))
    if not isinstance(value, np.ndarray) or value.ndim not in (2, 3) or min(value.shape[:2]) < LEAST or (value.ndim == 3 and value.shape[2] not in (3, 4)) or value.dtype.kind not in 'buf':
        return None
    return value


def _packed(picture, quality):
    out = io.BytesIO()
    picture.save(out, 'JPEG', quality=quality, subsampling=0)
    return out.getvalue()


def _seen(value):
    """A small JPEG of it with its clear parts on white, what its numbers are multiplied by to come to 255, and its facts; None for numbers that no mask has."""
    height, width = value.shape[:2]
    hop = max(1, max(height, width) // (SEEN * 2))
    part = np.nan_to_num(np.asarray(value[::hop, ::hop], np.float32))
    most, least = float(part.max()), float(part.min())
    if value.ndim == 2 and (least < 0 or most > (1.001 if value.dtype.kind in 'bf' else 255)):
        return None
    by = 255 if most <= 1.001 and value.dtype.kind in 'bf' else 1
    part = np.clip(part * by, 0, 255).astype(np.uint8)
    if value.ndim == 3 and value.shape[2] == 4:
        ground = Image.new('RGB', (part.shape[1], part.shape[0]), (255, 255, 255))
        ground.paste(Image.fromarray(part[..., :3].copy()), mask=Image.fromarray(part[..., 3].copy()))
        small = ground
    else:
        small = Image.fromarray(part).convert('RGB')
    small.thumbnail((SEEN, SEEN), Image.Resampling.LANCZOS)
    return _packed(small, 90), by, {'width': width, 'height': height, 'isMask': value.ndim == 2}


def _large(value, by):
    """The same picture for the person's screen. Nothing hangs on it, so whatever goes wrong here costs only this."""
    try:
        height, width = value.shape[:2]
        scale = min(1, LARGE / max(height, width))
        size = (max(1, round(width * scale)), max(1, round(height * scale)))
        narrow = np.empty((height, size[0], 3), np.uint8)
        # Some rows at a time: a copy of all of them would count against the memory of the step, and could end it.
        for top in range(0, height, ROWS):
            part = value[top:top + ROWS]
            if part.dtype != np.uint8:
                part = np.float32(part)
                part = cv2.addWeighted(part, by, part, 0, 0, dtype=cv2.CV_8U)
            part = np.ascontiguousarray(part)
            if part.shape[2] == 4 and (light := cv2.extractChannel(part, 3)).min() < 255:
                # On white before it is made smaller: the hidden color beside an edge would make a rim.
                light = np.float32(light) / 255
                part = cv2.blendLinear(part, np.full_like(part, 255), light, 1 - light)
            narrow[top:top + ROWS] = cv2.resize(part, (size[0], len(part)), interpolation=cv2.INTER_AREA)[..., :3]
        return _packed(Image.fromarray(cv2.resize(narrow, size, interpolation=cv2.INTER_AREA)), 88)
    except Exception:
        return None


def _told(value):
    if isinstance(value, np.ndarray):
        if not value.size or value.dtype.kind not in 'buif':
            return f'array {value.shape} {value.dtype}'
        return f'array {value.shape} {value.dtype}, {value.min():.4g} to {value.max():.4g}'
    if isinstance(value, Image.Image):
        return f'PIL picture {value.mode}, {value.width} wide, {value.height} high'
    if isinstance(value, (types.FunctionType, type)):
        return 'function' if isinstance(value, types.FunctionType) else 'class'
    if isinstance(value, (list, tuple, dict, set, str)) and len(value) > 12:
        return f'{type(value).__name__} of {len(value)}'
    said = repr(value) if isinstance(value, (bool, int, float, str, list, tuple, dict, np.generic)) or value is None else type(value).__name__
    return said if len(said) <= 80 else f'{said[:70]}…'


def what_is_left(code, names, whole=None):
    """All names with what they are, and as JPEGs the last picture or mask that the stage made. Of a picture as large as `whole` (width, height) a larger one comes behind the small one, for the person alone."""
    try:
        told = [[name, _told(value)] for name, value in names.items() if not name.startswith('_') and not isinstance(value, types.ModuleType)][-MOST_NAMES:]
        for name in reversed(_touched(code)):
            dots = _dots(names.get(name))
            made = None if dots is None else _seen(dots)
            if made:
                small, by, facts = made
                is_whole = whole is not None and [facts['width'], facts['height']] == list(whole) and not facts['isMask'] and max(whole) > SEEN
                large = _large(dots, by) if is_whole else None
                return {'names': told, 'name': name, **facts}, [small, *([large] if large else [])]
        return {'names': told}, []
    except Exception:
        return {'names': []}, []

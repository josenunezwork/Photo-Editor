"""What a program in stages needs of its process: the memory as it was before a stage, and what a stage left."""
import ast
import builtins
import copy
import io
import types

import numpy as np
from PIL import Image, ImageDraw

from cg.sets import left_now

SEEN, LEAST, MOST_NAMES = 480, 24, 60
LOOKS = ('print', 'show')


def _is_len(node):
    return isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'len'


def _is_short_by_left(line, have, want):
    """Whether as many are missing as cg.each or cg.same left out, or fewer: the program counts what it was told it would not get."""
    left = list(left_now())
    if not 0 < want - have <= len(left):
        return False
    print(f'Line {line} counts {want}, and there are {have}: left out was {", ".join(left)}. It goes on without, and the note names what was left out. Do not assert that all came back.')
    return True


def read_cell(code, name):
    """The cell, ready to run. An assert that only counts what came back does not throw away what is finished: that is so only in the open, for within the work on one photo it may count its pieces."""
    tree = ast.parse(code, name)
    for one in tree.body:
        test = one.test if isinstance(one, ast.Assert) else None
        if not isinstance(test, ast.Compare) or len(test.ops) != 1:
            continue
        have, want = test.left, test.comparators[0]
        if isinstance(test.ops[0], (ast.Eq, ast.LtE)) and not _is_len(have):
            have, want = want, have
        elif not isinstance(test.ops[0], (ast.Eq, ast.GtE)):
            continue
        if _is_len(have):
            call = ast.Call(ast.Name('_is_short_by_left', ast.Load()), [ast.Constant(one.lineno), copy.deepcopy(have), copy.deepcopy(want)], [])
            one.test = ast.fix_missing_locations(ast.copy_location(ast.BoolOp(ast.Or(), [test, ast.copy_location(call, test)]), test))
    return compile(tree, name, 'exec')


def missing_said(error):
    """Of a program that stopped after photos were left out: that may be why."""
    left = list(left_now()) if isinstance(error, (AssertionError, LookupError, StopIteration)) else []
    return f'\nBefore this cg.each or cg.same had left out {", ".join(left)}: what came back is without {"it" if len(left) == 1 else "them"}. Do not assert that all came back, and look nothing up by such a name: they are in .left, and the note of cg.finish names them.' if left else ''


# Not among the names of the program, which are copied and told.
builtins._is_short_by_left = _is_short_by_left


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


def _seen(value):
    """As a small picture without see-through parts, and whether it is a mask; or None."""
    if isinstance(value, Image.Image):
        value = np.asarray(value.convert('L' if value.mode in ('1', 'L') else 'RGBA'))
    if not isinstance(value, np.ndarray) or value.ndim not in (2, 3) or min(value.shape[:2]) < LEAST or (value.ndim == 3 and value.shape[2] not in (3, 4)) or value.dtype.kind not in 'buf':
        return None
    height, width = value.shape[:2]
    hop = max(1, max(height, width) // (SEEN * 2))
    part = np.nan_to_num(np.asarray(value[::hop, ::hop], np.float32))
    most, least = float(part.max()), float(part.min())
    if value.ndim == 2 and (least < 0 or most > (1.001 if value.dtype.kind in 'bf' else 255)):
        return None
    part = np.clip(part * (255 if most <= 1.001 and value.dtype.kind in 'bf' else 1), 0, 255).astype(np.uint8)
    if value.ndim == 3 and value.shape[2] == 4:
        ground = Image.new('RGB', (part.shape[1], part.shape[0]), (255, 255, 255))
        ground.paste(Image.fromarray(part[..., :3].copy()), mask=Image.fromarray(part[..., 3].copy()))
        small = ground
    else:
        small = Image.fromarray(part).convert('RGB')
    small.thumbnail((SEEN, SEEN), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    small.save(out, 'JPEG', quality=90, subsampling=0)
    return out.getvalue(), {'width': width, 'height': height, 'isMask': value.ndim == 2}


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


def what_is_left(code, names):
    """All names with what they are, and the last picture or mask that the stage made."""
    try:
        told = [[name, _told(value)] for name, value in names.items() if not name.startswith('_') and not isinstance(value, types.ModuleType)][-MOST_NAMES:]
        for name in reversed(_touched(code)):
            made = _seen(names.get(name))
            if made:
                return {'names': told, 'name': name, **made[1]}, made[0]
        return {'names': told}, None
    except Exception:
        return {'names': []}, None

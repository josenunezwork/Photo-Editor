"""Which lines of a program its finished picture is made of. A tool's doubt about its own work is about nothing that anybody gets once the program has made that
thing anew, and pixels alone cannot tell: a second cut-out of a cup has the colors of the first.

It goes back from what cg.finish was given, through each name, to where that name got its value or was changed. Where it cannot be sure a line counts as feeding the picture,
and where a program does what cannot be followed so (files, functions of `cg` that work through files, classes, `exec`), nobody is told anything: None."""
import ast
from functools import lru_cache
import inspect
import re

import cv2
import numpy as np

GIVES_ANEW = {'open', 'show', 'from_view', 'find', 'cutout', 'parts', 'lay', 'goals', 'look', 'finish', 'recolor', 'match', 'relight', 'shadow', 'clear', 'text', 'sheet', 'grid', 'fit', 'frame',
              'print_on', 'free_room', 'paragraph', 'text_size', 'text_on_arc', 'plate', 'write_on', 'sticker', 'shading_of', 'apply_shading'}
"""Of `cg`: they write no file and leave what they are given as it was."""
WRITES_INTO = {'copyto', 'put', 'place', 'putmask', 'fill_diagonal', 'put_along_axis', 'at', 'shuffle', 'line', 'arrowedLine', 'polylines', 'fillPoly', 'fillConvexPoly', 'rectangle', 'circle', 'ellipse',
               'drawContours', 'drawMarker', 'putText', 'floodFill', 'grabCut', 'accumulate', 'accumulateWeighted', 'accumulateSquare', 'accumulateProduct', 'randu', 'randn', 'randShuffle', 'setIdentity',
               'patchNaNs', 'completeSymm', 'insertChannel', 'mixChannels', 'watershed', 'cornerSubPix'}
"""Of numpy and OpenCV. All else of them gives something new, unless it is told where to (`out`, `dst`) by name or by position."""
LOST = {'exit', 'quit', 'exec', 'eval', 'globals', 'locals', 'vars', 'setattr', 'delattr', 'save', 'savez', 'savez_compressed', 'savetxt', 'imwrite', 'imwritemulti', 'tofile', 'write', 'writelines', 'write_bytes', 'write_text', 'dump', 'memmap'}
LIBRARIES = {'np', 'numpy', 'cv2'}
VIEWS = {'asarray', 'asanyarray', 'ascontiguousarray', 'asfortranarray', 'asarray_chkfinite', 'asmatrix', 'masked_array', 'MaskedArray', 'recarray', 'chararray', 'flatiter',
         'require', 'array', 'nan_to_num', 'reshape', 'ravel', 'transpose', 'permute_dims', 'matrix_transpose', 'squeeze', 'expand_dims', 'flip', 'fliplr', 'flipud', 'rot90',
         'atleast_1d', 'atleast_2d', 'atleast_3d', 'moveaxis', 'swapaxes', 'rollaxis', 'broadcast_to', 'broadcast_arrays', 'split', 'array_split', 'hsplit', 'vsplit', 'dsplit', 'unstack', 'diagonal', 'diag',
         'real', 'imag', 'nditer', 'as_strided', 'sliding_window_view', 'frombuffer'}
"""Of numpy: what they give may be the memory of what they were given."""
NUMBERS = {'print', 'len', 'int', 'float', 'str', 'bool', 'repr', 'abs', 'round', 'sum', 'any', 'all', 'range', 'isinstance', 'divmod', 'pow', 'format', 'ord', 'chr', 'type', 'hasattr'}
HOLDS = {'list', 'tuple', 'set', 'dict', 'zip', 'enumerate', 'sorted', 'reversed', 'min', 'max', 'getattr', 'map', 'filter', 'iter', 'next', 'slice'}
"""Of Python: the first give something new, the second may hold what they were given, and neither changes it."""
ASKS = {'copy', 'astype', 'mean', 'std', 'var', 'sum', 'any', 'all', 'prod', 'cumsum', 'argmax', 'argmin', 'nonzero', 'round', 'clip', 'tolist', 'flatten', 'format', 'join', 'split', 'strip', 'lower', 'upper', 'startswith', 'endswith', 'count', 'index'}
"""Of a picture or a text: they leave it as it is and give something new, unless given `out` by position or called as `.copy()` on a container."""
ASKS_OUT = {'round': 2, 'any': 2, 'all': 2, 'argmax': 2, 'argmin': 2, 'clip': 3, 'sum': 3, 'mean': 3, 'std': 3, 'var': 3, 'prod': 3, 'cumsum': 3}
"""Minimum positional argument count at which an ndarray method in ASKS receives `out` by position."""
CONTAINER_MUTATORS = {'append', 'extend', 'insert', 'update', 'setdefault', 'add'}
STOPS = {'look', 'ask'}
_CV2_SIG = re.compile(r'^\s*(\w+)\(([^)]*)\)')


def _root(node):
    while isinstance(node, (ast.Attribute, ast.Subscript, ast.Starred, ast.Call)):
        node = node.func if isinstance(node, ast.Call) else node.value
    return node.id if isinstance(node, ast.Name) else None


def _attr_chain(node):
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id)
        return tuple(reversed(parts))
    return ()


def _names(nodes, way=ast.Load):
    return {one.id for node in nodes for one in ast.walk(node) if isinstance(one, ast.Name) and isinstance(one.ctx, way)}


def _target_names(targets):
    """Names bound or mutated by assignment targets, including the container root of `out[k] = ...` and `box.page = ...`."""
    roots = {_root(sub) for target in targets for sub in ast.walk(target) if isinstance(sub, (ast.Subscript, ast.Attribute)) and isinstance(sub.ctx, ast.Store)}
    roots.discard(None)
    return _names(targets, ast.Store) | roots


def _of_cg(node):
    """The name of the tool where this is a call such as cg.cutout(…)."""
    is_it = isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name) and node.func.value.id == 'cg'
    return node.func.attr if is_it else None


def _is_none_const(node):
    return isinstance(node, ast.Constant) and node.value is None


@lru_cache(maxsize=256)
def _np_out_index(chain):
    """Positional index of `out` for a numpy callable, None if it takes no positional `out`, or -1 if unknown."""
    obj = np
    for part in chain[1:]:
        obj = getattr(obj, part, None)
        if obj is None:
            return -1
    if isinstance(obj, np.ufunc):
        return obj.nin
    try:
        params = list(inspect.signature(obj).parameters.values())
    except (TypeError, ValueError):
        return -1
    for idx, param in enumerate(params):
        if param.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD) and param.name in ('out', 'dst'):
            return idx
    return None


@lru_cache(maxsize=256)
def _cv2_dst_indices(chain):
    """Positional indices of `dst`/`out` across cv2 overload signatures, or None if unknown."""
    obj = cv2
    for part in chain[1:]:
        obj = getattr(obj, part, None)
        if obj is None:
            return None
    doc = getattr(obj, '__doc__', None) or ''
    name = chain[-1]
    found, indices = False, set()
    for line in doc.splitlines():
        match = _CV2_SIG.match(line)
        if not match or match.group(1) != name:
            continue
        found = True
        params = [one.strip(' []').split('=')[0].strip() for one in match.group(2).split(',') if one.strip(' []')]
        for idx, param in enumerate(params):
            if param in ('dst', 'out'):
                indices.add(idx)
    return tuple(sorted(indices)) if found else None


def _writes_by_place(call):
    if call.func.attr in WRITES_INTO:
        return True
    chain = _attr_chain(call.func)
    if len(chain) < 2:
        return True
    if chain[0] in ('np', 'numpy'):
        idx = _np_out_index(chain)
        if idx == -1:
            return len(call.args) >= 2
        return idx is not None and len(call.args) > idx and not _is_none_const(call.args[idx])
    if chain[0] == 'cv2':
        indices = _cv2_dst_indices(chain)
        if indices is None:
            return len(call.args) >= 2
        return any(len(call.args) > idx and not _is_none_const(call.args[idx]) for idx in indices)
    return True


def _is_np_view(call):
    chain = _attr_chain(call.func)
    return call.func.attr in VIEWS or (len(chain) >= 3 and chain[0] in ('np', 'numpy') and 'ma' in chain[1:-1])


def _is_container_expr(node, functions, containers):
    if isinstance(node, (ast.List, ast.Dict, ast.Set, ast.Tuple, ast.ListComp, ast.DictComp, ast.SetComp)):
        return True
    if isinstance(node, ast.Name):
        return node.id in containers
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Mult, ast.BitOr)):
        return _is_container_expr(node.left, functions, containers) or _is_container_expr(node.right, functions, containers)
    if isinstance(node, ast.Call):
        if _of_cg(node):
            return False
        if isinstance(node.func, ast.Name):
            return node.func.id in HOLDS or node.func.id in functions or node.func.id not in NUMBERS
        if isinstance(node.func, ast.Attribute):
            if _root(node.func) in LIBRARIES:
                return False
            if node.func.attr == 'copy':
                return _is_container_expr(node.func.value, functions, containers)
            return node.func.attr not in ASKS
    return False


def _find_containers(trees, functions):
    """Variable names that may hold a Python container (whose shallow `.copy()` still shares its elements)."""
    containers = set()
    changed = True
    while changed:
        changed = False
        for tree in trees:
            for one in ast.walk(tree):
                if isinstance(one, (ast.Assign, ast.AnnAssign, ast.NamedExpr)) and one.value is not None:
                    targets = one.targets if isinstance(one, ast.Assign) else [one.target]
                    if _is_container_expr(one.value, functions, containers):
                        added = _names(targets, ast.Store) - containers
                        if added:
                            containers |= added
                            changed = True
                elif isinstance(one, ast.Call) and isinstance(one.func, ast.Attribute) and one.func.attr in CONTAINER_MUTATORS:
                    root = _root(one.func.value)
                    if root and root not in containers and root not in LIBRARIES and root != 'cg':
                        containers.add(root)
                        changed = True
    return containers


def _is_plain(call, names, methods, tools, functions, containers, for_shares=False):
    """`names` of Python, `methods` of a value, `tools`: whether one of numpy or OpenCV counts."""
    if {'out', 'dst', 'copy'} & {one.arg for one in call.keywords}:
        return False
    if isinstance(call.func, ast.Name):
        return call.func.id in names and call.func.id not in functions
    if not isinstance(call.func, ast.Attribute):
        return False
    if _root(call.func) in LIBRARIES:
        return tools(call)
    attr = call.func.attr
    if attr not in methods:
        return False
    if attr in ASKS_OUT and len(call.args) >= ASKS_OUT[attr]:
        return False
    if for_shares and attr == 'copy' and _is_container_expr(call.func.value, functions, containers):
        return False
    return True


def _shares(node, functions, containers):
    """Names whose memory the value may be a part of."""
    if isinstance(node, ast.Name):
        return {node.id} - LIBRARIES - {'cg'}
    if isinstance(node, ast.BinOp) and not isinstance(node.op, (ast.Add, ast.Mult, ast.BitOr)):
        return set()
    if isinstance(node, (ast.UnaryOp, ast.Compare, ast.Constant, ast.JoinedStr)) or _of_cg(node) or isinstance(node, ast.Call) and _is_plain(node, NUMBERS, ASKS, lambda c: not _is_np_view(c), functions, containers, for_shares=True):
        return set()
    # Of a function that is called by its name only what it is given.
    parts = [*node.args, *(one.value for one in node.keywords)] if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) else ast.iter_child_nodes(node)
    return set().union(*(_shares(one, functions, containers) for one in parts))


class _Line:
    """A statement at the top of a cell, with all that is inside it."""

    def __init__(self, cell, node, functions, of_functions, containers):
        self.cell, self.node, self.changed, self.together = cell, node, set(), []
        self.reads, self.given = _names([node]), _names([node], ast.Store)
        self.anew = set()
        if isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None:
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            self.anew = {one.id for target in targets for one in (target.elts if isinstance(target, (ast.Tuple, ast.List)) else [target]) if isinstance(one, ast.Name)}
        for one in ast.walk(node):
            if isinstance(one, (ast.FunctionDef, ast.AsyncFunctionDef)):
                self.given.add(one.name)
            elif isinstance(one, (ast.Import, ast.ImportFrom)):
                self.given |= {(name.asname or name.name).split('.')[0] for name in one.names}
            elif isinstance(one, (ast.Subscript, ast.Attribute)) and not isinstance(one.ctx, ast.Load):
                self.changed.add(_root(one))
            elif isinstance(one, ast.AugAssign):
                root = _root(one.target)
                self.changed.add(root)
                self.together.append(({root} - {None}) | _shares(one.value, functions, containers))
            elif isinstance(one, ast.Call):
                self._call(one, functions, of_functions, containers)
            if isinstance(one, (ast.Assign, ast.AnnAssign, ast.NamedExpr)) and one.value is not None:
                targets = one.targets if isinstance(one, ast.Assign) else [one.target]
                self.together.append(_target_names(targets) | _shares(one.value, functions, containers))
            elif isinstance(one, (ast.For, ast.comprehension)):
                self.together.append(_target_names([one.target]) | _shares(one.iter, functions, containers))
            elif isinstance(one, ast.withitem) and one.optional_vars is not None:
                self.together.append(_target_names([one.optional_vars]) | _shares(one.context_expr, functions, containers))
        self.changed.discard(None)

    def _call(self, call, functions, of_functions, containers):
        # A function of the program may be called here, also where it is only handed on, as to map.
        if _names([call]) & functions:
            self.changed |= of_functions
            self.together.append(of_functions)
        if _of_cg(call) or _is_plain(call, NUMBERS | HOLDS, ASKS, lambda c: not _writes_by_place(c), functions, containers):
            return
        # It may change whatever it is given, and what it is a part of (including a bound callable such as partial), and may keep the one in the other.
        owner = {_root(call.func)}
        touched = owner.union(*(_shares(one, functions, containers) for one in (*call.args, *(one.value for one in call.keywords)))) - LIBRARIES - {None}
        self.changed |= touched
        self.together.append(touched)


def _has_ended(body):
    """What a cell ran: behind cg.look at its top nothing did."""
    for at, node in enumerate(body):
        if isinstance(node, ast.Expr) and _of_cg(node.value) in STOPS:
            return body[:at + 1], True
        if any(_of_cg(one) in STOPS for one in ast.walk(node)):
            return body, False
    return body, True


def _can_follow(trees):
    for one in (one for tree in trees for one in ast.walk(tree)):
        if isinstance(one, (ast.ClassDef, ast.Global, ast.Nonlocal, ast.Delete, ast.Match)) or isinstance(one, ast.Name) and one.id == 'SystemExit' or isinstance(one, ast.ImportFrom) and one.names[0].name == '*':
            return False
        if isinstance(one, ast.Call) and ((one.func.attr if isinstance(one.func, ast.Attribute) else getattr(one.func, 'id', None)) in LOST or isinstance(one.func, ast.Name) and one.func.id == 'open'):
            return False
        if isinstance(one, ast.Attribute) and isinstance(one.value, ast.Name) and one.value.id == 'cg' and one.attr not in GIVES_ANEW | {'check', 'NoFinder', 'NothingFound', 'WrongCall', 'ask'}:
            return False
        # Under another name, or handed on as it is, nobody sees here what is called.
        if isinstance(one, ast.Name) and one.id == 'cg' and isinstance(one.ctx, ast.Store) or isinstance(one, (ast.Import, ast.ImportFrom)) and 'cg' in {(name.name if isinstance(one, ast.Import) else one.module or '').split('.')[0] for name in one.names}:
            return False
    return True


def _groups(lines):
    """Names that may be two for one piece of memory, in the whole program."""
    group = {}
    for names in (names for line in lines for names in line.together if names):
        whole = set(names).union(*(group.get(name, ()) for name in names))
        for name in whole:
            group[name] = whole
    return group


def feeding(codes, line):
    """`codes`: {cell: its code}, None for one that broke off. cg.finish was called in the last of them, in this line. Gives {(cell, line)}, or None."""
    if line is None or not codes or any(code is None for code in codes.values()):
        return None
    trees = {cell: ast.parse(code) for cell, code in sorted(codes.items())}
    last = max(trees)
    if not _can_follow(trees.values()):
        return None
    functions = [one for tree in trees.values() for one in ast.walk(tree) if isinstance(one, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda))]
    # When a function runs nobody knows here, so what it reads always counts.
    of_functions = _names(functions)
    called = {one.name for one in functions if not isinstance(one, ast.Lambda)} | {name for tree in trees.values() for one in ast.walk(tree) if isinstance(one, ast.Assign) and isinstance(one.value, ast.Lambda) for name in _names(one.targets, ast.Store)}
    containers = _find_containers(trees.values(), called)
    lines, end = [], None
    for cell, tree in trees.items():
        body, is_sure = _has_ended(tree.body)
        if not is_sure:
            return None
        for node in body:
            if cell == last and node.lineno <= line <= node.end_lineno:
                end = node
                break
            lines.append(_Line(cell, node, called, of_functions, containers))
    finish = end and next((one for one in ast.walk(end) if _of_cg(one) == 'finish' and one.lineno <= line <= one.end_lineno), None)
    if finish is None or isinstance(end, (ast.FunctionDef, ast.AsyncFunctionDef)):
        return None
    given = [*finish.args[:1], *(one.value for one in finish.keywords if one.arg == 'result')] if isinstance(end, ast.Expr) else [end]
    if not given:
        return None
    alive, group = _names(given) | of_functions, _groups(lines)
    fed = {(last, at) for at in range(end.lineno, end.end_lineno + 1)}
    for one in reversed(lines):
        if not (one.given & alive or any((group.get(name, {name})) & alive for name in one.changed)):
            continue
        fed |= {(one.cell, at) for at in range(one.node.lineno, one.node.end_lineno + 1)}
        alive = (alive - (one.anew - of_functions)) | one.reads
    return fed

"""Which lines of a program its finished picture is made of. A tool's doubt about its own work is about nothing that anybody gets once the program has made that
thing anew, and pixels alone cannot tell: a second cut-out of a cup has the colors of the first.

It goes back from what cg.finish was given, through each name, to where that name got its value or was changed. Where it cannot be sure a line counts as feeding the picture,
and where a program does what cannot be followed so (files, functions of `cg` that work through files, classes, `exec`), nobody is told anything: None."""
import ast

GIVES_ANEW = {'open', 'show', 'from_view', 'find', 'cutout', 'lay', 'goals', 'look', 'finish', 'recolor', 'match', 'relight', 'shadow', 'clear', 'text', 'grid', 'fit',
              'print_on', 'free_room', 'paragraph', 'text_size', 'text_on_arc', 'plate', 'write_on', 'sticker', 'shading_of', 'apply_shading'}
"""Of `cg`: they write no file and leave what they are given as it was."""
WRITES_INTO = {'copyto', 'put', 'place', 'putmask', 'fill_diagonal', 'put_along_axis', 'at', 'shuffle', 'line', 'arrowedLine', 'polylines', 'fillPoly', 'fillConvexPoly', 'rectangle', 'circle', 'ellipse',
               'drawContours', 'drawMarker', 'putText', 'floodFill', 'grabCut', 'accumulate', 'accumulateWeighted', 'accumulateSquare', 'accumulateProduct', 'randu', 'randn', 'randShuffle', 'setIdentity',
               'patchNaNs', 'completeSymm', 'insertChannel', 'mixChannels', 'watershed', 'cornerSubPix'}
"""Of numpy and OpenCV. All else of them gives something new, unless it is told where to (`out`, `dst`)."""
LOST = {'exit', 'quit', 'exec', 'eval', 'globals', 'locals', 'vars', 'setattr', 'delattr', 'save', 'savez', 'savez_compressed', 'savetxt', 'imwrite', 'imwritemulti', 'tofile', 'write', 'writelines', 'write_bytes', 'write_text', 'dump', 'memmap'}
LIBRARIES = {'np', 'numpy', 'cv2'}
VIEWS = {'asarray', 'asanyarray', 'ascontiguousarray', 'asfortranarray', 'require', 'array', 'nan_to_num', 'reshape', 'ravel', 'transpose', 'permute_dims', 'matrix_transpose', 'squeeze', 'expand_dims', 'flip', 'fliplr', 'flipud', 'rot90',
         'atleast_1d', 'atleast_2d', 'atleast_3d', 'moveaxis', 'swapaxes', 'rollaxis', 'broadcast_to', 'broadcast_arrays', 'split', 'array_split', 'hsplit', 'vsplit', 'dsplit', 'unstack', 'diagonal', 'diag',
         'real', 'imag', 'nditer', 'as_strided', 'sliding_window_view', 'frombuffer'}
"""Of numpy: what they give may be the memory of what they were given."""
NUMBERS = {'print', 'len', 'int', 'float', 'str', 'bool', 'repr', 'abs', 'round', 'sum', 'any', 'all', 'range', 'isinstance', 'divmod', 'pow', 'format', 'ord', 'chr', 'type', 'hasattr'}
HOLDS = {'list', 'tuple', 'set', 'dict', 'zip', 'enumerate', 'sorted', 'reversed', 'min', 'max', 'getattr', 'map', 'filter', 'iter', 'next', 'slice'}
"""Of Python: the first give something new, the second may hold what they were given, and neither changes it."""
ASKS = {'copy', 'astype', 'mean', 'std', 'var', 'sum', 'any', 'all', 'prod', 'cumsum', 'argmax', 'argmin', 'nonzero', 'round', 'clip', 'tolist', 'flatten', 'format', 'join', 'split', 'strip', 'lower', 'upper', 'startswith', 'endswith', 'count', 'index'}
"""Of a picture or a text: they leave it as it is and give something new."""
STOPS = {'look', 'ask'}


def _root(node):
    while isinstance(node, (ast.Attribute, ast.Subscript, ast.Starred, ast.Call)):
        node = node.func if isinstance(node, ast.Call) else node.value
    return node.id if isinstance(node, ast.Name) else None


def _names(nodes, way=ast.Load):
    return {one.id for node in nodes for one in ast.walk(node) if isinstance(one, ast.Name) and isinstance(one.ctx, way)}


def _of_cg(node):
    """The name of the tool where this is a call such as cg.cutout(…)."""
    is_it = isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name) and node.func.value.id == 'cg'
    return node.func.attr if is_it else None


def _is_plain(call, names, methods, tools):
    """`names` of Python, `methods` of a value, `tools`: whether one of numpy or OpenCV counts."""
    if {'out', 'dst', 'copy'} & {one.arg for one in call.keywords}:
        return False
    if isinstance(call.func, ast.Name):
        return call.func.id in names
    return isinstance(call.func, ast.Attribute) and (tools(call.func.attr) if _root(call.func) in LIBRARIES else call.func.attr in methods)


def _shares(node):
    """Names whose memory the value may be a part of."""
    if isinstance(node, ast.Name):
        return {node.id} - LIBRARIES - {'cg'}
    if isinstance(node, (ast.BinOp, ast.UnaryOp, ast.Compare, ast.Constant, ast.JoinedStr)) or _of_cg(node) or isinstance(node, ast.Call) and _is_plain(node, NUMBERS, ASKS, lambda tool: tool not in VIEWS):
        return set()
    # Of a function that is called by its name only what it is given.
    parts = [*node.args, *(one.value for one in node.keywords)] if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) else ast.iter_child_nodes(node)
    return set().union(*(_shares(one) for one in parts))


class _Line:
    """A statement at the top of a cell, with all that is inside it."""

    def __init__(self, cell, node, functions, of_functions):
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
                self.changed.add(_root(one.target))
            elif isinstance(one, ast.Call):
                self._call(one, functions, of_functions)
            if isinstance(one, (ast.Assign, ast.AnnAssign, ast.NamedExpr)) and one.value is not None:
                self.together.append(_names(one.targets if isinstance(one, ast.Assign) else [one.target], ast.Store) | _shares(one.value))
            elif isinstance(one, (ast.For, ast.comprehension)):
                self.together.append(_names([one.target], ast.Store) | _shares(one.iter))
            elif isinstance(one, ast.withitem) and one.optional_vars is not None:
                self.together.append(_names([one.optional_vars], ast.Store) | _shares(one.context_expr))
        self.changed.discard(None)

    def _call(self, call, functions, of_functions):
        # A function of the program may be called here, also where it is only handed on, as to map.
        if _names([call]) & functions:
            self.changed |= of_functions
            self.together.append(of_functions)
        if _of_cg(call) or _is_plain(call, NUMBERS | HOLDS, ASKS, lambda tool: tool not in WRITES_INTO):
            return
        # It may change whatever it is given, and what it is a part of, and may keep the one in the other.
        owner = {_root(call.func)} if isinstance(call.func, ast.Attribute) else set()
        touched = owner.union(*(_shares(one) for one in (*call.args, *(one.value for one in call.keywords)))) - LIBRARIES - {None}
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
    lines, end = [], None
    for cell, tree in trees.items():
        body, is_sure = _has_ended(tree.body)
        if not is_sure:
            return None
        for node in body:
            if cell == last and node.lineno <= line <= node.end_lineno:
                end = node
                break
            lines.append(_Line(cell, node, called, of_functions))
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

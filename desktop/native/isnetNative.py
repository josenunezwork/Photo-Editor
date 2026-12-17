# IS-Net for the desktop app's `models` section: the editor's pinned LiteRT file, run natively on the Mac GPU (PyTorch
# MPS) instead of the LiteRT WASM worker. Nothing is downloaded and nothing leaves the device: the weights are the
# cached file the command-line runner already keeps, checked against the same SHA-256 and byte length as
# `src/lib/segmentation/salientObjectModel.ts` before a single byte is used.
#
# The file is read with a small FlatBuffers reader (no TensorFlow), and its nine operator kinds are run with torch:
# CONV_2D, CONCATENATION, RESIZE_BILINEAR, MAX_POOL_2D, ADD, LOGISTIC, TRANSPOSE, PAD, RESHAPE. Anything else refuses.
# Preprocessing mirrors `preprocessForSalientObject` (area average to 1024 square, x / 255 - 0.5) and the answer is the
# model's raw output plane decoded exactly as `salientObjectProbability`, so the editor's own code reads it unchanged.
#
# Protocol (stdin/stdout, one process, one request at a time):
#   ready     -> {"kind":"ready","model":"isnet","backend":"mps"}
#   request   <- one JSON line {"id":n,"width":w,"height":h} then exactly w*h*4 raw RGBA bytes
#   reply     -> one JSON line {"id":n,"ok":true,"width":1024,"height":1024} then 1024*1024 raw alpha bytes
#             -> or {"id":n,"ok":false,"code":"failed"}; a code only, never text.
# Exit 2: bad arguments, wrong weights or no MPS.
import argparse, hashlib, json, os, struct, sys

import numpy as np
import torch
import torch.nn.functional as F

SHA256 = '0c3c93b6a2a65e7c69137ec82596944e6bfb97d982c75bab03acb0738dbaa087'
BYTE_LENGTH = 176_223_448
SIZE = 1024
MAX_EDGE = 16_384
HEADER_LIMIT = 256

CONV_2D, CONCATENATION, RESIZE_BILINEAR, MAX_POOL_2D, ADD, LOGISTIC, TRANSPOSE, PAD, RESHAPE = 3, 2, 23, 17, 0, 14, 39, 34, 22
FLOAT32, INT32 = 0, 2


class Flat:
    """Just enough of the FlatBuffers wire format to read a .tflite model."""

    def __init__(self, data):
        self.b = data

    def u8(self, p): return self.b[p]
    def u16(self, p): return struct.unpack_from('<H', self.b, p)[0]
    def u32(self, p): return struct.unpack_from('<I', self.b, p)[0]
    def i32(self, p): return struct.unpack_from('<i', self.b, p)[0]

    def field(self, table, index):
        vtable = table - self.i32(table)
        offset = 4 + 2 * index
        if offset >= self.u16(vtable):
            return None
        relative = self.u16(vtable + offset)
        return table + relative if relative else None

    def table(self, table, index):
        p = self.field(table, index)
        return None if p is None else p + self.u32(p)

    def vector(self, table, index):
        p = self.field(table, index)
        if p is None:
            return 0, 0
        start = p + self.u32(p)
        return start + 4, self.u32(start)

    def tables(self, table, index):
        start, count = self.vector(table, index)
        return [start + 4 * k + self.u32(start + 4 * k) for k in range(count)]

    def ints(self, table, index):
        start, count = self.vector(table, index)
        return list(struct.unpack_from('<%di' % count, self.b, start)) if count else []

    def scalar(self, table, index, kind, default):
        p = self.field(table, index)
        if p is None:
            return default
        return {'u8': self.u8, 'i32': self.i32, 'u32': self.u32}[kind](p)


def same_pads(size, kernel, stride, dilation):
    effective = (kernel - 1) * dilation + 1
    out = -(-size // stride)
    total = max((out - 1) * stride + effective - size, 0)
    return total // 2, total - total // 2


class Model:
    def __init__(self, data, device):
        f = Flat(data)
        root = f.u32(0)
        codes = []
        for code in f.tables(root, 1):
            codes.append(max(f.scalar(code, 3, 'i32', 0), f.scalar(code, 0, 'u8', 0)))
        buffers = f.tables(root, 4)
        graph = f.tables(root, 2)[0]
        self.device = device
        self.tensors = []
        for tensor in f.tables(graph, 0):
            shape = f.ints(tensor, 0)
            kind = f.scalar(tensor, 1, 'u8', 0)
            start, count = f.vector(buffers[f.scalar(tensor, 2, 'u32', 0)], 0)
            value = None
            if count:
                dtype = {FLOAT32: np.float32, INT32: np.int32}[kind]
                value = np.frombuffer(data, dtype=dtype, count=count // np.dtype(dtype).itemsize, offset=start).reshape(shape)
            self.tensors.append(value)
        self.inputs = f.ints(graph, 1)
        self.outputs = f.ints(graph, 2)
        self.ops = []
        for op in f.tables(graph, 3):
            code = codes[f.scalar(op, 0, 'u32', 0)]
            options = f.table(op, 4)
            opt = lambda index, kind='u8', default=0: default if options is None else f.scalar(options, index, kind, default)
            if code == CONV_2D:
                o = {'same': opt(0) == 0, 'sw': opt(1, 'i32', 1), 'sh': opt(2, 'i32', 1), 'act': opt(3), 'dw': opt(4, 'i32', 1), 'dh': opt(5, 'i32', 1)}
            elif code == MAX_POOL_2D:
                o = {'same': opt(0) == 0, 'sw': opt(1, 'i32', 1), 'sh': opt(2, 'i32', 1), 'fw': opt(3, 'i32', 1), 'fh': opt(4, 'i32', 1), 'act': opt(5)}
            elif code == CONCATENATION:
                o = {'axis': opt(0, 'i32', 0), 'act': opt(1)}
            elif code == ADD:
                o = {'act': opt(0)}
            elif code == RESIZE_BILINEAR:
                o = {'align': opt(2) == 1, 'half': opt(3) == 1}
            elif code in (LOGISTIC, TRANSPOSE, PAD, RESHAPE):
                o = {}
            else:
                raise ValueError('operator')
            if o.get('act', 0) not in (0, 1):
                raise ValueError('activation')
            self.ops.append((code, f.ints(op, 1), f.ints(op, 2), o))
        self.last_use = {}
        for step, (_, inputs, _, _) in enumerate(self.ops):
            for i in inputs:
                if i not in self.outputs:
                    self.last_use[i] = step
        # Conv weights to the device once, OHWI -> OIHW.
        self.weights = {}
        for code, inputs, _, _ in self.ops:
            if code == CONV_2D:
                w, b = self.tensors[inputs[1]], self.tensors[inputs[2]] if len(inputs) > 2 and inputs[2] >= 0 else None
                self.weights[inputs[1]] = torch.from_numpy(np.ascontiguousarray(w.transpose(0, 3, 1, 2))).to(device)
                if b is not None:
                    self.weights[inputs[2]] = torch.from_numpy(np.array(b)).to(device)

    def run(self, x):
        # Activations are stored NCHW; `nhwc` marks tensors the file treats as NHWC (all of them after its TRANSPOSE).
        values = {self.inputs[0]: x}
        nhwc = {self.inputs[0]: False}
        act = lambda t, a: F.relu(t) if a == 1 else t
        for step, (code, inputs, outputs, o) in enumerate(self.ops):
            a = values.get(inputs[0])
            if code == TRANSPOSE:
                if list(self.tensors[inputs[1]]) != [0, 2, 3, 1] or nhwc[inputs[0]]:
                    raise ValueError('transpose')
                y, layout = a, True
            elif code == PAD:
                pads = self.tensors[inputs[1]]
                if nhwc[inputs[0]]:
                    (n0, n1), (h0, h1), (w0, w1), (c0, c1) = pads
                else:
                    (n0, n1), (c0, c1), (h0, h1), (w0, w1) = pads
                if n0 or n1 or c0 or c1:
                    raise ValueError('pad')
                y, layout = F.pad(a, (int(w0), int(w1), int(h0), int(h1))), nhwc[inputs[0]]
            elif code == CONV_2D:
                if not nhwc[inputs[0]]:
                    raise ValueError('layout')
                w = self.weights[inputs[1]]
                b = self.weights.get(inputs[2]) if len(inputs) > 2 and inputs[2] >= 0 else None
                if o['same']:
                    kh, kw = w.shape[2], w.shape[3]
                    ph = same_pads(a.shape[2], kh, o['sh'], o['dh'])
                    pw = same_pads(a.shape[3], kw, o['sw'], o['dw'])
                    if ph[0] == ph[1] and pw[0] == pw[1]:
                        y = F.conv2d(a, w, b, (o['sh'], o['sw']), (ph[0], pw[0]), (o['dh'], o['dw']))
                    else:
                        y = F.conv2d(F.pad(a, (pw[0], pw[1], ph[0], ph[1])), w, b, (o['sh'], o['sw']), 0, (o['dh'], o['dw']))
                else:
                    y = F.conv2d(a, w, b, (o['sh'], o['sw']), 0, (o['dh'], o['dw']))
                y, layout = act(y, o['act']), True
            elif code == MAX_POOL_2D:
                if o['same']:
                    ph = same_pads(a.shape[2], o['fh'], o['sh'], 1)
                    pw = same_pads(a.shape[3], o['fw'], o['sw'], 1)
                    a = F.pad(a, (pw[0], pw[1], ph[0], ph[1]), value=float('-inf'))
                y, layout = act(F.max_pool2d(a, (o['fh'], o['fw']), (o['sh'], o['sw'])), o['act']), nhwc[inputs[0]]
            elif code == CONCATENATION:
                if not all(nhwc[i] for i in inputs) or o['axis'] not in (3, -1):
                    raise ValueError('concat')
                y, layout = act(torch.cat([values[i] for i in inputs], 1), o['act']), True
            elif code == ADD:
                other = values.get(inputs[1])
                if other is None or nhwc[inputs[0]] != nhwc[inputs[1]] or a.shape != other.shape:
                    raise ValueError('add')
                y, layout = act(a + other, o['act']), nhwc[inputs[0]]
            elif code == RESIZE_BILINEAR:
                h, w = (int(v) for v in self.tensors[inputs[1]])
                if not nhwc[inputs[0]] or o['align'] or not o['half']:
                    raise ValueError('resize')
                y = a if (h, w) == tuple(a.shape[2:]) else F.interpolate(a, size=(h, w), mode='bilinear', align_corners=False)
                layout = True
            elif code == LOGISTIC:
                y, layout = torch.sigmoid(a), nhwc[inputs[0]]
            elif code == RESHAPE:
                # Only the final plane is reshaped; a single channel has the same element order in either layout.
                if a.shape[0] != 1 or a.shape[1] != 1:
                    raise ValueError('reshape')
                y, layout = a, nhwc[inputs[0]]
            values[outputs[0]], nhwc[outputs[0]] = y, layout
            # Free each activation after its last reader, so the device holds only what is still needed.
            for i in inputs:
                if self.last_use.get(i) == step:
                    values.pop(i, None)
        return values[self.outputs[0]].reshape(-1)


def area_average(rgba, width, height):
    """`preprocessForSalientObject`: the same spans, summed in float64, scaled once, then x / 255 - 0.5."""
    def span(count, source):
        i = np.arange(count, dtype=np.float64)
        a, b = (i * source) / count, ((i + 1) * source) / count
        start = np.minimum(source - 1, np.floor(a)).astype(np.int64)
        end = np.maximum(start + 1, np.minimum(source, np.ceil(b))).astype(np.int64)
        return start, end
    cs, ce = span(SIZE, width)
    rs, re_ = span(SIZE, height)
    image = rgba.reshape(height, width, 4)
    out = np.empty((3, SIZE, SIZE), dtype=np.float32)
    for y in range(SIZE):
        y0, y1 = int(rs[y]), int(re_[y])
        row = image[y0:y1, :, :3].sum(axis=0, dtype=np.float64)
        cumulative = np.concatenate([np.zeros((1, 3)), np.cumsum(row, axis=0)])
        sums = cumulative[ce] - cumulative[cs]
        scale = 1.0 / (255.0 * (ce - cs) * (y1 - y0))
        out[:, y, :] = (sums * scale[:, None] - 0.5).T
    return out


def probability(values):
    """`salientObjectProbability`: invert the file's outer sigmoid, refuse anything outside its range."""
    v = values.astype(np.float64)
    ceiling = 1 / (1 + np.exp(-1))
    if not np.isfinite(v).all() or v.min() < 0.4999 or v.max() > ceiling + 1e-4:
        raise ValueError('output')
    p = np.log(v / (1 - v))
    # Math.round: half rounds up.
    return np.floor(np.clip(p, 0, 1) * 255 + 0.5).astype(np.uint8)


def read_exact(stream, count):
    chunks, left = [], count
    while left:
        chunk = stream.read(min(left, 1 << 24))
        if not chunk:
            raise EOFError
        chunks.append(chunk)
        left -= len(chunk)
    return b''.join(chunks)


def write(line, payload=b''):
    sys.stdout.buffer.write((json.dumps(line, separators=(',', ':')) + '\n').encode('ascii') + payload)
    sys.stdout.buffer.flush()


def load(path, device):
    if not os.path.isabs(path):
        raise SystemExit(2)
    with open(path, 'rb') as handle:
        data = handle.read()
    if len(data) != BYTE_LENGTH or hashlib.sha256(data).hexdigest() != SHA256:
        raise SystemExit(2)
    return Model(data, device)


def segment(model, rgba, width, height):
    x = torch.from_numpy(area_average(rgba, width, height)).unsqueeze(0).to(model.device)
    with torch.no_grad():
        values = model.run(x).to('cpu').numpy()
    if values.size != SIZE * SIZE:
        raise ValueError('output')
    return probability(values)


def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--model', required=True)
    parser.add_argument('--device', default='mps', choices=['mps', 'cpu'])
    args = parser.parse_args()
    if args.device == 'mps' and not torch.backends.mps.is_available():
        raise SystemExit(2)
    try:
        model = load(args.model, torch.device(args.device))
    except (OSError, ValueError, KeyError, IndexError, struct.error):
        raise SystemExit(2)
    # Warm the kernels once so the first person-visible answer is not the slow one.
    segment(model, np.full((8 * 8 * 4,), 128, dtype=np.uint8), 8, 8)
    write({'kind': 'ready', 'model': 'isnet', 'backend': args.device})
    stdin = sys.stdin.buffer
    while True:
        header = stdin.readline(HEADER_LIMIT + 1)
        if not header:
            return
        try:
            request = json.loads(header)
            rid, width, height = request['id'], request['width'], request['height']
            if set(request) != {'id', 'width', 'height'} or not all(isinstance(v, int) and not isinstance(v, bool) for v in (rid, width, height)) or not (0 < width <= MAX_EDGE and 0 < height <= MAX_EDGE):
                raise ValueError
        except (ValueError, KeyError, TypeError):
            # A malformed header leaves the stream unframed; the parent restarts this process.
            raise SystemExit(3)
        rgba = np.frombuffer(read_exact(stdin, width * height * 4), dtype=np.uint8)
        try:
            alpha = segment(model, rgba, width, height)
        except (ValueError, RuntimeError):
            write({'id': rid, 'ok': False, 'code': 'failed'})
            continue
        write({'id': rid, 'ok': True, 'width': SIZE, 'height': SIZE}, alpha.tobytes())


if __name__ == '__main__':
    try:
        main()
    except (EOFError, BrokenPipeError, KeyboardInterrupt):
        pass

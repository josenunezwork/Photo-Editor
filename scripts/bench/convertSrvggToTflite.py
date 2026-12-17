#!/usr/bin/env python3
"""
Offline converter from Real-ESRGAN SRVGGNetCompact PyTorch checkpoints (.pth)
to a LiteRT-compatible TFLite FlatBuffer v3 (.tflite) without TensorFlow or flatc.

Architecture supported (realesr-general-x4v3, BSD-3-Clause):
  body: Conv2d(3->F, 3x3) -> PReLU -> [Conv2d(F->F, 3x3) -> PReLU] x N -> Conv2d(F->3*r^2, 3x3)
  upsampler: PixelShuffle(r)          -> TFLite DEPTH_TO_SPACE(block_size=r)
  residual:  F.interpolate(nearest)   -> TFLite RESIZE_NEAREST_NEIGHBOR(align_corners=False)
  output:    upsampler(body(x)) + base -> TFLite ADD (all FP32, no DEQUANTIZE/BROADCAST_TO)

Notice the channel layout conversion for PixelShuffle(r) -> DEPTH_TO_SPACE(r):
  PyTorch PixelShuffle orders channels as (C, r, r), whereas TFLite DEPTH_TO_SPACE
  consumes NHWC channels in (r, r, C) order. The final Conv2d weights and bias are
  permuted accordingly so the emitted .tflite matches PyTorch numerically.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import struct
import sys
from pathlib import Path
from typing import Any

import numpy as np

HELD_OUT_RE = re.compile(r"hold-?out|held-?out|tests/fixtures/photos", re.IGNORECASE)

# TFLite schema v3 constants (verified against shipped LiteRT models)
TFLITE_SCHEMA_VERSION = 3
TFLITE_FILE_IDENTIFIER = b"TFL3"

TENSOR_TYPE_FLOAT32 = 0
TENSOR_TYPE_INT32 = 2

BUILTIN_OP_ADD = 0
BUILTIN_OP_CONV_2D = 3
BUILTIN_OP_DEPTH_TO_SPACE = 5
BUILTIN_OP_PRELU = 54
BUILTIN_OP_RESIZE_NEAREST_NEIGHBOR = 97

BUILTIN_OPTS_NONE = 0
BUILTIN_OPTS_CONV_2D = 1
BUILTIN_OPTS_ADD = 11
BUILTIN_OPTS_RESIZE_NEAREST_NEIGHBOR = 74
BUILTIN_OPTS_DEPTH_TO_SPACE = 94

PADDING_SAME = 0
ACT_NONE = 0


def refuse_forbidden_path(path: str | Path) -> None:
    text = str(path).replace("\\", "/")
    if HELD_OUT_RE.search(text):
        raise ValueError(f"Refusing forbidden path: {path}")


class FastFlatBufferBuilder:
    """O(N) back-to-front FlatBuffer encoder using a list of reversed chunks."""

    def __init__(self) -> None:
        self._chunks: list[bytes] = []
        self._size = 0
        self._vtables: dict[bytes, int] = {}

    @property
    def offset(self) -> int:
        return self._size

    def _write_raw(self, data: bytes) -> int:
        if data:
            self._chunks.append(data)
            self._size += len(data)
        return self._size

    def _pad(self, align: int, additional: int = 0) -> None:
        # Ensure (self._size + additional) is divisible by align
        rem = (self._size + additional) % align
        if rem:
            pad_len = align - rem
            self._chunks.append(b"\x00" * pad_len)
            self._size += pad_len

    def create_byte_vector(self, data: bytes, align: int = 16) -> int:
        # Align data payload itself to `align` bytes (16-byte alignment for tensor buffers)
        self._pad(align, len(data))
        self._write_raw(data)
        self._pad(4, 4)
        return self._write_raw(struct.pack("<I", len(data)))

    def create_string(self, text: str) -> int:
        raw = text.encode("utf-8") + b"\x00"
        self._pad(4, len(raw) + 4)
        self._write_raw(raw)
        return self._write_raw(struct.pack("<I", len(raw) - 1))

    def create_int32_vector(self, values: list[int]) -> int:
        n = len(values)
        self._pad(4, 4 * (n + 1))
        if n:
            self._write_raw(struct.pack(f"<{n}i", *values))
        return self._write_raw(struct.pack("<I", n))

    def create_offset_vector(self, targets: list[int]) -> int:
        n = len(targets)
        self._pad(4, 4 * (n + 1))
        # Write from last element to first so each relative uoffset32 is exact.
        for target in reversed(targets):
            elem_pos = self._size + 4
            self._write_raw(struct.pack("<I", elem_pos - target))
        return self._write_raw(struct.pack("<I", n))

    def create_table(self, num_fields: int, fields: list[tuple[int, str, Any]]) -> int:
        """
        fields: list of (field_index, kind, value) where kind is one of:
          'u8', 'i8', 'bool', 'i32', 'u32', 'offset'
        Absent fields default to 0 and are omitted from the table payload.
        """
        sizes = {"u8": 1, "i8": 1, "bool": 1, "i32": 4, "u32": 4, "offset": 4}
        present = [(idx, kind, val) for idx, kind, val in fields if val is not None]
        # Place 4-byte fields first (higher alignment) then 1-byte fields for compact packing.
        present.sort(key=lambda item: (-sizes[item[1]], item[0]))

        # Compute table size (starts with soffset32 to vtable at offset 0 of table)
        cur = 4
        field_offsets: dict[int, int] = {}
        for idx, kind, _ in present:
            sz = sizes[kind]
            if cur % sz:
                cur += sz - (cur % sz)
            field_offsets[idx] = cur
            cur += sz
        table_size = (cur + 3) & ~3

        # Align so table start is 4-byte aligned
        self._pad(4, table_size)
        table_end = self._size
        table_start = table_end + table_size

        # Build table bytes (except the leading soffset32, which we compute after vtable placement)
        body = bytearray(table_size)
        for idx, kind, val in present:
            off = field_offsets[idx]
            if kind == "u8":
                struct.pack_into("<B", body, off, int(val))
            elif kind == "i8":
                struct.pack_into("<b", body, off, int(val))
            elif kind == "bool":
                struct.pack_into("<B", body, off, 1 if val else 0)
            elif kind == "i32":
                struct.pack_into("<i", body, off, int(val))
            elif kind == "u32":
                struct.pack_into("<I", body, off, int(val))
            elif kind == "offset":
                # Position of this uoffset32 in back-to-front coordinates is table_start - off
                field_pos = table_start - off
                struct.pack_into("<I", body, off, field_pos - int(val))
            else:
                raise ValueError(f"Unknown field kind: {kind}")

        # Build vtable bytes
        vtable_size = 4 + 2 * num_fields
        vtable = bytearray(vtable_size)
        struct.pack_into("<HH", vtable, 0, vtable_size, table_size)
        for idx in range(num_fields):
            struct.pack_into("<H", vtable, 4 + 2 * idx, field_offsets.get(idx, 0))
        vtable_bytes = bytes(vtable)

        # Deduplicate vtables (safe because vtables live at lower offsets than later tables)
        existing_vt = self._vtables.get(vtable_bytes)
        if existing_vt is not None:
            vt_pos = existing_vt
            # soffset32 = table_start - vt_pos (positive means vtable is AFTER table in file,
            # wait: in FlatBuffers, table_addr - soffset32 = vtable_addr!
            # File address = total_size - offset.
            # So file_table - file_vtable = (total - table_start) - (total - vt_pos) = vt_pos - table_start!
            soff = vt_pos - table_start
            struct.pack_into("<i", body, 0, soff)
            self._write_raw(bytes(body))
            return table_start

        # Write table body first, then vtable immediately before it in file (higher offset)
        # Wait: if vtable is written AFTER body (so at higher self._size, i.e. earlier in file):
        # We need vt_pos before writing body's soffset32!
        # Let's place vtable BEFORE body in back-to-front order (so vtable is AFTER table in file),
        # which lets us know vt_pos exactly!
        self._pad(2, len(vtable_bytes))
        vt_pos = self._write_raw(vtable_bytes)
        self._vtables[vtable_bytes] = vt_pos

        # Now pad for table_start alignment again
        self._pad(4, table_size)
        table_start = self._size + table_size
        # Recompute relative offsets inside body because table_start shifted after writing vtable!
        for idx, kind, val in present:
            if kind == "offset":
                off = field_offsets[idx]
                field_pos = table_start - off
                struct.pack_into("<I", body, off, field_pos - int(val))
        soff = vt_pos - table_start
        struct.pack_into("<i", body, 0, soff)
        self._write_raw(bytes(body))
        return table_start

    def finish(self, root_offset: int, file_identifier: bytes) -> bytes:
        assert len(file_identifier) == 4
        # Header is 8 bytes: uint32 root_offset_from_0 + 4-byte file_identifier
        self._pad(16, 8)
        total_size = self._size + 8
        root_file_pos = total_size - root_offset
        header = struct.pack("<I", root_file_pos) + file_identifier
        self._write_raw(header)
        return b"".join(reversed(self._chunks))


class TfliteGraphBuilder:
    """High-level builder for FP32 NHWC SRVGGNetCompact TFLite graphs."""

    def __init__(self, description: str) -> None:
        self.description = description
        self.buffers: list[bytes | None] = [None]  # buffer 0 is always empty
        self.tensors: list[dict[str, Any]] = []
        self.opcodes: list[tuple[int, int]] = []  # (builtin_code, version)
        self._opcode_map: dict[tuple[int, int], int] = {}
        self.operators: list[dict[str, Any]] = []

    def add_buffer(self, data: bytes) -> int:
        idx = len(self.buffers)
        self.buffers.append(data)
        return idx

    def add_tensor(
        self,
        name: str,
        shape: list[int],
        tensor_type: int = TENSOR_TYPE_FLOAT32,
        data: np.ndarray | None = None,
    ) -> int:
        buf_idx = 0
        if data is not None:
            if tensor_type == TENSOR_TYPE_FLOAT32:
                arr = np.ascontiguousarray(data, dtype="<f4")
            elif tensor_type == TENSOR_TYPE_INT32:
                arr = np.ascontiguousarray(data, dtype="<i4")
            else:
                raise ValueError(f"Unsupported tensor_type: {tensor_type}")
            buf_idx = self.add_buffer(arr.tobytes())
        idx = len(self.tensors)
        self.tensors.append(
            {"name": name, "shape": [int(d) for d in shape], "type": tensor_type, "buffer": buf_idx}
        )
        return idx

    def _opcode_index(self, builtin_code: int, version: int = 1) -> int:
        key = (builtin_code, version)
        if key not in self._opcode_map:
            self._opcode_map[key] = len(self.opcodes)
            self.opcodes.append(key)
        return self._opcode_map[key]

    def add_conv2d(self, x: int, weight: int, bias: int, out: int) -> None:
        self.operators.append(
            {
                "opcode_index": self._opcode_index(BUILTIN_OP_CONV_2D, 1),
                "inputs": [x, weight, bias],
                "outputs": [out],
                "options_type": BUILTIN_OPTS_CONV_2D,
                "options": ("conv2d",),
            }
        )

    def add_prelu(self, x: int, alpha: int, out: int) -> None:
        self.operators.append(
            {
                "opcode_index": self._opcode_index(BUILTIN_OP_PRELU, 1),
                "inputs": [x, alpha],
                "outputs": [out],
                "options_type": BUILTIN_OPTS_NONE,
                "options": None,
            }
        )

    def add_depth_to_space(self, x: int, out: int, block_size: int) -> None:
        self.operators.append(
            {
                "opcode_index": self._opcode_index(BUILTIN_OP_DEPTH_TO_SPACE, 1),
                "inputs": [x],
                "outputs": [out],
                "options_type": BUILTIN_OPTS_DEPTH_TO_SPACE,
                "options": ("depth_to_space", block_size),
            }
        )

    def add_resize_nearest(self, x: int, size_tensor: int, out: int) -> None:
        self.operators.append(
            {
                "opcode_index": self._opcode_index(BUILTIN_OP_RESIZE_NEAREST_NEIGHBOR, 3),
                "inputs": [x, size_tensor],
                "outputs": [out],
                "options_type": BUILTIN_OPTS_RESIZE_NEAREST_NEIGHBOR,
                "options": ("resize_nearest",),
            }
        )

    def add_add(self, a: int, b: int, out: int) -> None:
        self.operators.append(
            {
                "opcode_index": self._opcode_index(BUILTIN_OP_ADD, 1),
                "inputs": [a, b],
                "outputs": [out],
                "options_type": BUILTIN_OPTS_ADD,
                "options": ("add",),
            }
        )

    def serialize(self, graph_inputs: list[int], graph_outputs: list[int]) -> bytes:
        fb = FastFlatBufferBuilder()

        # 1. Buffers
        buffer_offsets: list[int] = []
        for raw in self.buffers:
            if raw is None:
                buffer_offsets.append(fb.create_table(1, []))
            else:
                data_vec = fb.create_byte_vector(raw, align=16)
                buffer_offsets.append(fb.create_table(1, [(0, "offset", data_vec)]))
        buffers_vec = fb.create_offset_vector(buffer_offsets)

        # 2. Tensors
        tensor_offsets: list[int] = []
        for t in self.tensors:
            shape_vec = fb.create_int32_vector(t["shape"])
            name_str = fb.create_string(t["name"])
            tensor_offsets.append(
                fb.create_table(
                    4,
                    [
                        (0, "offset", shape_vec),
                        (1, "i8", t["type"] if t["type"] != 0 else None),
                        (2, "u32", t["buffer"] if t["buffer"] != 0 else None),
                        (3, "offset", name_str),
                    ],
                )
            )
        tensors_vec = fb.create_offset_vector(tensor_offsets)

        # 3. Operators
        op_offsets: list[int] = []
        for op in self.operators:
            ins_vec = fb.create_int32_vector(op["inputs"])
            outs_vec = fb.create_int32_vector(op["outputs"])
            opts_table: int | None = None
            opts = op["options"]
            if opts is not None:
                kind = opts[0]
                if kind == "conv2d":
                    # Conv2DOptions: padding(0)=SAME(0), stride_w(1)=1, stride_h(2)=1,
                    # fused_activation_function(3)=NONE(0), dilation_w(4)=1, dilation_h(5)=1
                    opts_table = fb.create_table(
                        6,
                        [
                            (1, "i32", 1),
                            (2, "i32", 1),
                            (4, "i32", 1),
                            (5, "i32", 1),
                        ],
                    )
                elif kind == "depth_to_space":
                    opts_table = fb.create_table(1, [(0, "i32", int(opts[1]))])
                elif kind == "add":
                    opts_table = fb.create_table(2, [])
                elif kind == "resize_nearest":
                    # align_corners=False (default), half_pixel_centers=False (default)
                    opts_table = fb.create_table(2, [])
                else:
                    raise ValueError(f"Unknown options kind: {kind}")

            op_offsets.append(
                fb.create_table(
                    5,
                    [
                        (0, "u32", op["opcode_index"] if op["opcode_index"] != 0 else None),
                        (1, "offset", ins_vec),
                        (2, "offset", outs_vec),
                        (3, "u8", op["options_type"] if op["options_type"] != 0 else None),
                        (4, "offset", opts_table),
                    ],
                )
            )
        ops_vec = fb.create_offset_vector(op_offsets)

        # 4. SubGraph
        sg_inputs_vec = fb.create_int32_vector(graph_inputs)
        sg_outputs_vec = fb.create_int32_vector(graph_outputs)
        sg_name = fb.create_string("main")
        subgraph = fb.create_table(
            5,
            [
                (0, "offset", tensors_vec),
                (1, "offset", sg_inputs_vec),
                (2, "offset", sg_outputs_vec),
                (3, "offset", ops_vec),
                (4, "offset", sg_name),
            ],
        )
        subgraphs_vec = fb.create_offset_vector([subgraph])

        # 5. OperatorCodes
        opcode_offsets: list[int] = []
        for code, version in self.opcodes:
            dep_code = code if code < 127 else 127
            opcode_offsets.append(
                fb.create_table(
                    4,
                    [
                        (0, "i8", dep_code if dep_code != 0 else None),
                        (2, "i32", version if version != 1 else None),
                        (3, "i32", code if code != 0 else None),
                    ],
                )
            )
        opcodes_vec = fb.create_offset_vector(opcode_offsets)

        # 6. Model
        desc_str = fb.create_string(self.description)
        model = fb.create_table(
            5,
            [
                (0, "u32", TFLITE_SCHEMA_VERSION),
                (1, "offset", opcodes_vec),
                (2, "offset", subgraphs_vec),
                (3, "offset", desc_str),
                (4, "offset", buffers_vec),
            ],
        )
        return fb.finish(model, TFLITE_FILE_IDENTIFIER)


def extract_srvgg_state_dict(raw: dict[str, Any]) -> dict[str, np.ndarray]:
    if "params" in raw and isinstance(raw["params"], dict):
        state = raw["params"]
    elif "params_ema" in raw and isinstance(raw["params_ema"], dict):
        state = raw["params_ema"]
    elif "state_dict" in raw and isinstance(raw["state_dict"], dict):
        state = raw["state_dict"]
    else:
        state = raw
    result: dict[str, np.ndarray] = {}
    for key, value in state.items():
        if hasattr(value, "detach"):
            result[key] = value.detach().cpu().numpy().astype(np.float32)
        else:
            result[key] = np.asarray(value, dtype=np.float32)
    return result


def parse_srvgg_config(state: dict[str, np.ndarray]) -> dict[str, int]:
    """Validate SRVGGNetCompact body.* state dict keys and infer architecture dimensions."""
    conv_indices = sorted(
        int(m.group(1))
        for k in state
        if (m := re.fullmatch(r"body\.(\d+)\.weight", k))
        and state[k].ndim == 4
    )
    prelu_indices = sorted(
        int(m.group(1))
        for k in state
        if (m := re.fullmatch(r"body\.(\d+)\.weight", k))
        and state[k].ndim == 1
    )
    if len(conv_indices) < 2:
        raise ValueError(f"Expected >= 2 Conv2d layers in body.*, found {conv_indices}")
    if len(prelu_indices) != len(conv_indices) - 1:
        raise ValueError(
            f"Expected {len(conv_indices) - 1} PReLU layers, found {len(prelu_indices)}"
        )
    # Verify alternating Conv2d(2k) -> PReLU(2k+1) ending with Conv2d(2*M)
    for k, c_idx in enumerate(conv_indices):
        if c_idx != 2 * k:
            raise ValueError(f"Unexpected conv index {c_idx} at position {k}")
    for k, p_idx in enumerate(prelu_indices):
        if p_idx != 2 * k + 1:
            raise ValueError(f"Unexpected PReLU index {p_idx} at position {k}")

    first_w = state["body.0.weight"]
    last_w = state[f"body.{conv_indices[-1]}.weight"]
    num_feat, num_in_ch, kh, kw = first_w.shape
    if (kh, kw) != (3, 3):
        raise ValueError(f"Expected 3x3 first conv, got {(kh, kw)}")
    out_packed, last_in, lkh, lkw = last_w.shape
    if (lkh, lkw) != (3, 3) or last_in != num_feat:
        raise ValueError(f"Unexpected final conv shape {last_w.shape}")
    if out_packed % num_in_ch != 0:
        raise ValueError(f"Final conv channels {out_packed} not divisible by in_ch {num_in_ch}")
    upscale_sq = out_packed // num_in_ch
    upscale = int(round(math.sqrt(upscale_sq)))
    if upscale * upscale != upscale_sq:
        raise ValueError(f"Final conv upscale^2={upscale_sq} is not a square")
    num_conv = len(conv_indices) - 2
    return {
        "num_in_ch": int(num_in_ch),
        "num_out_ch": int(num_in_ch),
        "num_feat": int(num_feat),
        "num_conv": int(num_conv),
        "upscale": int(upscale),
        "total_convs": len(conv_indices),
    }


def permute_pixelshuffle_to_depth_to_space(
    weight_oihw: np.ndarray, bias_o: np.ndarray, out_ch: int, upscale: int
) -> tuple[np.ndarray, np.ndarray]:
    """
    PyTorch PixelShuffle(r) consumes (C, r, r) along channel axis.
    TFLite DEPTH_TO_SPACE(r) consumes (r, r, C) along NHWC channel axis.
    """
    o, i, kh, kw = weight_oihw.shape
    assert o == out_ch * upscale * upscale
    # (C, r, r, I, kH, kW) -> (r, r, C, kH, kW, I) -> (r*r*C, kH, kW, I)
    w = weight_oihw.reshape(out_ch, upscale, upscale, i, kh, kw)
    w = np.transpose(w, (1, 2, 0, 4, 5, 3)).reshape(o, kh, kw, i)
    b = bias_o.reshape(out_ch, upscale, upscale)
    b = np.transpose(b, (1, 2, 0)).reshape(o)
    return np.ascontiguousarray(w, dtype=np.float32), np.ascontiguousarray(b, dtype=np.float32)


def convert_srvgg_state_to_tflite(
    state: dict[str, np.ndarray], tile_size: int, description: str = "SRVGGNetCompact x4 FP32"
) -> tuple[bytes, dict[str, int]]:
    cfg = parse_srvgg_config(state)
    c = cfg["num_in_ch"]
    f = cfg["num_feat"]
    r = cfg["upscale"]
    total_convs = cfg["total_convs"]
    out_tile = tile_size * r

    gb = TfliteGraphBuilder(description)
    inp = gb.add_tensor("input", [1, tile_size, tile_size, c])
    cur = inp

    for k in range(total_convs):
        conv_idx = 2 * k
        w_pt = state[f"body.{conv_idx}.weight"]
        b_pt = state[f"body.{conv_idx}.bias"]
        is_last = k == total_convs - 1
        if is_last:
            w_nhwc, b_nhwc = permute_pixelshuffle_to_depth_to_space(w_pt, b_pt, c, r)
            out_ch = c * r * r
        else:
            # PyTorch [O, I, kH, kW] -> TFLite [O, kH, kW, I]
            w_nhwc = np.ascontiguousarray(np.transpose(w_pt, (0, 2, 3, 1)), dtype=np.float32)
            b_nhwc = np.ascontiguousarray(b_pt, dtype=np.float32)
            out_ch = f

        w_t = gb.add_tensor(f"body.{conv_idx}.weight", list(w_nhwc.shape), TENSOR_TYPE_FLOAT32, w_nhwc)
        b_t = gb.add_tensor(f"body.{conv_idx}.bias", list(b_nhwc.shape), TENSOR_TYPE_FLOAT32, b_nhwc)
        conv_out = gb.add_tensor(f"conv_{k}", [1, tile_size, tile_size, out_ch])
        gb.add_conv2d(cur, w_t, b_t, conv_out)
        cur = conv_out

        if not is_last:
            prelu_idx = 2 * k + 1
            alpha = np.ascontiguousarray(state[f"body.{prelu_idx}.weight"].reshape(1, 1, f), dtype=np.float32)
            alpha_t = gb.add_tensor(f"body.{prelu_idx}.alpha", [1, 1, f], TENSOR_TYPE_FLOAT32, alpha)
            prelu_out = gb.add_tensor(f"prelu_{k}", [1, tile_size, tile_size, f])
            gb.add_prelu(cur, alpha_t, prelu_out)
            cur = prelu_out

    d2s_out = gb.add_tensor("depth_to_space", [1, out_tile, out_tile, c])
    gb.add_depth_to_space(cur, d2s_out, block_size=r)

    size_const = gb.add_tensor(
        "resize_size", [2], TENSOR_TYPE_INT32, np.array([out_tile, out_tile], dtype=np.int32)
    )
    base_out = gb.add_tensor("residual_base", [1, out_tile, out_tile, c])
    gb.add_resize_nearest(inp, size_const, base_out)

    final_out = gb.add_tensor("output", [1, out_tile, out_tile, c])
    gb.add_add(d2s_out, base_out, final_out)

    tflite_bytes = gb.serialize([inp], [final_out])
    return tflite_bytes, cfg


def run_pytorch_srvgg(state: dict[str, np.ndarray], nhwc_input: np.ndarray) -> np.ndarray:
    """Reference PyTorch forward pass of SRVGGNetCompact on NHWC float32 input."""
    import torch
    import torch.nn.functional as F

    cfg = parse_srvgg_config(state)
    total_convs = cfg["total_convs"]
    r = cfg["upscale"]

    x = torch.from_numpy(np.transpose(nhwc_input, (0, 3, 1, 2)).copy())
    base = F.interpolate(x, scale_factor=r, mode="nearest")
    out = x
    for k in range(total_convs):
        w = torch.from_numpy(state[f"body.{2 * k}.weight"])
        b = torch.from_numpy(state[f"body.{2 * k}.bias"])
        out = F.conv2d(out, w, b, stride=1, padding=1)
        if k < total_convs - 1:
            alpha = torch.from_numpy(state[f"body.{2 * k + 1}.weight"])
            out = F.prelu(out, alpha)
    out = F.pixel_shuffle(out, r) + base
    return np.transpose(out.numpy(), (0, 2, 3, 1)).astype(np.float32)


def make_synthetic_srvgg_state(
    num_feat: int = 64,
    num_conv: int = 32,
    upscale: int = 4,
    mode: str = "random",
    seed: int = 42,
) -> dict[str, np.ndarray]:
    """
    Create deterministic synthetic SRVGGNetCompact weights for offline converter/runtime tests.
    - 'random': small seeded random weights (tests full conv + PReLU + PixelShuffle + residual path)
    - 'identity': exact zero-residual weights (output == nearest-neighbor 4x)
    """
    rng = np.random.default_rng(seed)
    c = 3
    state: dict[str, np.ndarray] = {}
    total_convs = num_conv + 2
    for k in range(total_convs):
        in_ch = c if k == 0 else num_feat
        out_ch = c * upscale * upscale if k == total_convs - 1 else num_feat
        if mode == "identity":
            w = np.zeros((out_ch, in_ch, 3, 3), dtype=np.float32)
            b = np.zeros((out_ch,), dtype=np.float32)
        else:
            scale = 0.08 / math.sqrt(in_ch * 9)
            w = rng.normal(0.0, scale, size=(out_ch, in_ch, 3, 3)).astype(np.float32)
            b = rng.normal(0.0, 0.01, size=(out_ch,)).astype(np.float32)
        state[f"body.{2 * k}.weight"] = w
        state[f"body.{2 * k}.bias"] = b
        if k < total_convs - 1:
            alpha = (
                np.full((num_feat,), 0.25, dtype=np.float32)
                if mode == "identity"
                else rng.uniform(0.05, 0.4, size=(num_feat,)).astype(np.float32)
            )
            state[f"body.{2 * k + 1}.weight"] = alpha
    return state


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description="Convert SRVGGNetCompact .pth to LiteRT .tflite")
    parser.add_argument("--pth", type=str, help="Path to official realesr-general-x4v3.pth checkpoint")
    parser.add_argument("--out", type=str, required=True, help="Output .tflite path")
    parser.add_argument("--tile-size", type=int, default=160, help="Square input tile edge (default 160)")
    parser.add_argument(
        "--synthetic",
        choices=["random", "identity"],
        help="Generate synthetic SRVGGNetCompact weights instead of reading --pth (for offline tests)",
    )
    parser.add_argument("--num-feat", type=int, default=64, help="Synthetic num_feat (default 64)")
    parser.add_argument("--num-conv", type=int, default=32, help="Synthetic num_conv (default 32)")
    parser.add_argument("--seed", type=int, default=42, help="Synthetic RNG seed")
    parser.add_argument("--save-pth", type=str, help="Optional path to save synthetic .pth before converting")
    parser.add_argument("--emit-reference", type=str, help="Optional JSON path for PyTorch parity input/output")
    args = parser.parse_args()

    refuse_forbidden_path(args.out)
    if args.pth:
        refuse_forbidden_path(args.pth)
    if args.save_pth:
        refuse_forbidden_path(args.save_pth)
    if args.emit_reference:
        refuse_forbidden_path(args.emit_reference)

    if bool(args.pth) == bool(args.synthetic):
        parser.error("Provide exactly one of --pth or --synthetic")

    pth_sha256: str | None = None
    if args.pth:
        import torch

        pth_bytes = Path(args.pth).read_bytes()
        pth_sha256 = sha256_hex(pth_bytes)
        raw = torch.load(args.pth, map_location="cpu", weights_only=True)
        state = extract_srvgg_state_dict(raw)
        desc = f"SRVGGNetCompact x4 FP32 (from {Path(args.pth).name})"
    else:
        state = make_synthetic_srvgg_state(
            num_feat=args.num_feat,
            num_conv=args.num_conv,
            upscale=4,
            mode=args.synthetic,
            seed=args.seed,
        )
        if args.save_pth:
            import torch

            save_path = Path(args.save_pth)
            save_path.parent.mkdir(parents=True, exist_ok=True)
            torch.save({"params": {k: torch.from_numpy(v) for k, v in state.items()}}, save_path)
            pth_sha256 = sha256_hex(save_path.read_bytes())
        desc = f"SRVGGNetCompact x4 FP32 synthetic ({args.synthetic}, f={args.num_feat}, c={args.num_conv})"

    tflite_bytes, cfg = convert_srvgg_state_to_tflite(state, tile_size=args.tile_size, description=desc)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(tflite_bytes)

    param_count = sum(int(v.size) for v in state.values())
    summary: dict[str, Any] = {
        "out": str(out_path),
        "tileSize": args.tile_size,
        "outputTileSize": args.tile_size * cfg["upscale"],
        "byteLength": len(tflite_bytes),
        "sha256": sha256_hex(tflite_bytes),
        "pthSha256": pth_sha256,
        "paramCount": param_count,
        "config": cfg,
    }

    if args.emit_reference:
        rng = np.random.default_rng(args.seed + 100)
        sample_in = rng.uniform(0.0, 1.0, size=(1, args.tile_size, args.tile_size, cfg["num_in_ch"])).astype(
            np.float32
        )
        sample_out = run_pytorch_srvgg(state, sample_in)
        ref_path = Path(args.emit_reference)
        ref_path.parent.mkdir(parents=True, exist_ok=True)
        # Save compact float32 binary companions alongside metadata json
        in_bin = ref_path.with_suffix(".in.f32")
        out_bin = ref_path.with_suffix(".out.f32")
        np.ascontiguousarray(sample_in, dtype="<f4").tofile(in_bin)
        np.ascontiguousarray(sample_out, dtype="<f4").tofile(out_bin)
        ref_path.write_text(
            json.dumps(
                {
                    "tileSize": args.tile_size,
                    "outputTileSize": args.tile_size * cfg["upscale"],
                    "channels": cfg["num_in_ch"],
                    "inPath": str(in_bin),
                    "outPath": str(out_bin),
                    "outMin": float(sample_out.min()),
                    "outMax": float(sample_out.max()),
                    "outMean": float(sample_out.mean()),
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        summary["referenceJson"] = str(ref_path)

    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

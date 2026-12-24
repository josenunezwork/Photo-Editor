"""BiRefNet V2 lite (birefnet-v2-lite) on the CPU: a warm child that outlines one product photo per stdin line.

The parent sends the photo already scaled to 1024 x 1024 RGB and scales the answer back, so this file only runs the model.
"""
import base64
import hashlib
import json
import os
import resource
import sys
import time

import numpy as np
import onnxruntime

VERSION = 'outline-native-v1'
MODEL = 'birefnet-v2-lite'
WEIGHTS_SHA256 = 'e43369393a48ff4fd4d3ece9bc5fb42fab89a94777a2115787edae3b87891a31'
SIZE = 1024
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
DEVIATION = np.array([0.229, 0.224, 0.225], np.float32)


def load(path):
    with open(path, 'rb') as source:
        raw = source.read()
    if hashlib.sha256(raw).hexdigest() != WEIGHTS_SHA256:
        raise ValueError('weights-digest')
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = max(1, min(4, os.cpu_count() or 1))
    # The arena keeps about 5 GB after the first photo. Without it the answer is the same, value for value.
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    # The bytes just checked are the bytes loaded.
    return onnxruntime.InferenceSession(raw, options, providers=['CPUExecutionProvider'])


def outline(session, rgb):
    """rgb uint8 1024 x 1024 x 3 -> uint8 1024 x 1024, 255 where the model is sure of the product."""
    image = (rgb.astype(np.float32) / 255 - MEAN) / DEVIATION
    logits = session.run(None, {session.get_inputs()[0].name: image.transpose(2, 0, 1)[None]})[0][0, 0].astype(np.float32)
    if logits.shape != (SIZE, SIZE) or not np.isfinite(logits).all():
        raise ValueError('model-output')
    return np.round(255 / (1 + np.exp(-np.clip(logits, -30, 30)))).astype(np.uint8)


def peak_rss_bytes():
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return int(peak if sys.platform == 'darwin' else peak * 1024)


def main():
    if len(sys.argv) != 2 or not os.path.isabs(sys.argv[1]):
        sys.exit(2)
    write = lambda value: print(json.dumps(value, separators=(',', ':')), flush=True)
    try:
        session = load(sys.argv[1])
    except ValueError:
        write({'kind': 'refused', 'reason': 'weights-digest'})
        sys.exit(3)
    write({'kind': 'ready', 'version': VERSION, 'modelId': MODEL, 'weightsSha256': WEIGHTS_SHA256,
           'runtime': 'onnxruntime ' + onnxruntime.__version__})
    for line in sys.stdin:
        request = json.loads(line)
        rgb = np.frombuffer(base64.b64decode(request['rgbBase64'], validate=True), np.uint8).reshape(SIZE, SIZE, 3)
        started = time.perf_counter()
        alpha = outline(session, rgb)
        write({'kind': 'outline', 'id': request['id'], 'alphaBase64': base64.b64encode(alpha.tobytes()).decode('ascii'),
               'elapsedMs': round((time.perf_counter() - started) * 1000), 'peakRssBytes': peak_rss_bytes()})


if __name__ == '__main__':
    main()

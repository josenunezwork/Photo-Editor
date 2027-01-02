import argparse, base64, contextlib, gc, hashlib, json, os, re, select, statistics, sys, time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import torch

VERSION = 'sam3.1-selection-v1'
MODEL = 'sam3.1-multiplex'
CHECKPOINT = '0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6'
MAX_SIDE = 1008
# Interactive prompts return SAM's four alternatives; text keeps up to twelve individual masks in `masks` while
# uniting up to MAX_UNION_INSTANCES accepted detections (bounded by MAX_UNION_AREA_FRACTION) before slicing.
MAX_INTERACTIVE_MASKS = 4
MAX_TEXT_MASKS = 12
MAX_UNION_INSTANCES = 128
MAX_UNION_AREA_FRACTION = 0.95
MIN_DETECTION_SCORE = 0.5
# Adaptive multi-instance recovery admits lower-confidence matches matching high-confidence seeds and runs a 2x2
# overlapping tile pass on large images when small repeated targets lose patch resolution at MAX_SIDE.
SECONDARY_DETECTION_SCORE = 0.22
SEED_DETECTION_SCORE = 0.45
SMALL_BOX_MEDIAN_AREA_FRACTION = 0.015
ADAPTIVE_MIN_PIXELS = 4096
ADAPTIVE_MAX_SEED_AREA_FRACTION = 0.15
SEED_SCALE_MIN = 0.4
SEED_SCALE_MAX = 2.5
TILE_MIN_LONG_SIDE = 900
TILE_OVERLAP_FRACTION = 0.20
NMS_IOU_THRESHOLD = 0.45
CLIPPED_CONTAINMENT_THRESHOLD = 0.70
# Hardware and person prompts stay at the strict 0.50 floor so lower thresholds never add false areas on keypads,
# handles, locks, hinges, people, animals, faces or hands (a watch dial or clock hand must not pass as one).
STRICT_THRESHOLD_PROMPT_RE = re.compile(
    r'\b(keypad|keypads|handle|handles|hinge|hinges|lock|locks|latch|latches|knob|knobs|nameplate|nameplates|hardware|person|people|human|worker|animal|animals|face|faces|hand|hands)\b',
    re.IGNORECASE,
)

def synchronize():
    torch.mps.synchronize()

def elapsed(start):
    synchronize()
    return (time.perf_counter() - start) * 1000

def source_image(source):
    width, height = source['width'], source['height']
    rgba = base64.b64decode(source['rgbaBase64'], validate=True)
    if hashlib.sha256(rgba).hexdigest() != source['sha256'] or len(rgba) != width * height * 4:
        raise ValueError('source')
    return np.frombuffer(rgba, dtype=np.uint8).reshape(height, width, 4)[:, :, [2, 1, 0]]

def half_state_dict(checkpoint):
    """The checkpoint's tensors as CPU fp16 (other dtypes copied), read through a memory map one tensor at a time.

    Every weight reaches MPS as fp16 anyway, and widening fp16 to the fp32 model and narrowing it again is exact, so
    the device weights are bit-identical to loading the fp32 file (sam31Native_load_test.py compares them). Holding
    1.6 GiB of fp16 instead of the 3.3 GiB fp32 dict beside the fp32 model lowers the load peak (RSS and
    phys_footprint) by about 1.6 GiB. The map is released before the model is built.
    """
    mapped = torch.load(checkpoint, map_location='cpu', mmap=True, weights_only=True)
    state, value = {}, None
    for name in list(mapped.keys()):
        value = mapped.pop(name)
        if isinstance(value, torch.Tensor):
            value = value.to(torch.float16) if value.is_floating_point() else value.clone()
        state[name] = value
    del mapped, value
    gc.collect()
    return state

def load_core(checkpoint, make):
    # The caller verified checkpoint_sha256 first. The fp16 dict lives only for the build: it is released here, before
    # the caller's device move, so the fp32 CPU model and the MPS copy never sit beside it.
    core = make(half_state_dict(checkpoint), strict_load=True, weights_only=True)
    gc.collect()
    return core

ENCODER_MPS = 'mps'
ENCODER_COREML = 'coreml-fp16'
# The compiled encoder's nine outputs, in the order image_projection returns them (v1, v2, v3; each 1x, 2x, 4x).
COREML_FEATURES = [f'v{v}_x{x}' for v in (1, 2, 3) for x in (1, 2, 4)]
COREML_MODEL_DIRECTORY = 'encoder.mlmodelc'
COREML_MANIFEST = 'manifest.json'

def coreml_cache_key(coremltools_version):
    # One compiled model per (checkpoint, coremltools version, OS major); sam31CoremlConvert.py writes it, nothing in a
    # request ever converts.
    return f'sam31-{CHECKPOINT[:16]}-ct{coremltools_version}-darwin{os.uname().release.split(".")[0]}'

def tree_sha256(root):
    digest = hashlib.sha256()
    for directory, names, files in os.walk(root):
        names.sort()
        for name in sorted(files):
            path = os.path.join(directory, name)
            if os.path.islink(path):
                raise ValueError('coreml-link')
            digest.update(os.path.relpath(path, root).encode('utf-8') + b'\0')
            with open(path, 'rb') as handle:
                digest.update(hashlib.file_digest(handle, 'sha256').digest())
    return digest.hexdigest()

class ImageEncoder:
    """SAM 3.1's image encoder: PyTorch on MPS, or the compiled Core ML fp16 model (ComputeUnit.ALL) when one was set up.

    Either way the nine projected features reach the unchanged MPS decoder as fp16 tensors. Any Core ML load or predict
    failure moves this process to MPS for good, with one stderr line.
    """
    def __init__(self, core, interactive, checkpoint):
        self.core, self.interactive, self.checkpoint = core, interactive, checkpoint
        self.name = ENCODER_MPS
        self.model = None
        self.freed = False

    def load_coreml(self, cache_root):
        try:
            import coremltools as ct
            directory = os.path.join(cache_root, coreml_cache_key(ct.__version__))
            with open(os.path.join(directory, COREML_MANIFEST)) as handle:
                manifest = json.load(handle)
            compiled = os.path.join(directory, COREML_MODEL_DIRECTORY)
            if manifest.get('key') != os.path.basename(directory) or manifest.get('checkpointSha256') != CHECKPOINT or manifest.get('features') != COREML_FEATURES or manifest.get('modelSha256') != tree_sha256(compiled):
                raise ValueError('coreml-manifest')
            self.model = ct.models.CompiledMLModel(compiled, compute_units=ct.ComputeUnit.ALL)
            self.name = ENCODER_COREML
        except Exception as error:
            self.fall_back(error)

    def fall_back(self, error):
        print(f'sam31: Core ML encoder unavailable ({type(error).__name__}); using MPS', file=sys.stderr, flush=True)
        self.model = None
        self.name = ENCODER_MPS
        if self.freed:
            self.restore_mps()

    def free_mps(self):
        # After a good Core ML predict the PyTorch encoder weights only hold MPS memory. prepare_image still runs here, so
        # its mean/scale buffers stay; every parameter becomes an empty tensor until restore_mps reloads them.
        for parameter in self.core.image_encoder.parameters():
            parameter.data = torch.empty(0, device=parameter.device, dtype=parameter.dtype)
        self.freed = True
        torch.mps.empty_cache()

    def restore_mps(self):
        from muggled_sam.v3p1_sam.make_sam_v3p1 import make_samv3p1_from_state_dict
        fresh = load_core(self.checkpoint, make_samv3p1_from_state_dict)
        fresh.image_encoder.to(device='mps', dtype=torch.float16)
        weights = dict(fresh.image_encoder.named_parameters())
        for name, parameter in self.core.image_encoder.named_parameters():
            parameter.data = weights[name].data
        del fresh, weights
        self.freed = False

    def __call__(self, image):
        if self.model is not None:
            try:
                return self.predict(image)
            except Exception as error:
                self.fall_back(error)
        return self.interactive.encode_image(image, max_side_length=MAX_SIDE, use_square_sizing=True)

    def predict(self, image):
        with torch.inference_mode():
            prepared = self.core.image_encoder.prepare_image(image, MAX_SIDE, True)
        result = self.model.predict({'image': prepared.float().cpu().numpy()})
        tensors = [torch.from_numpy(np.asarray(result[name])).to(device='mps', dtype=torch.float16) for name in COREML_FEATURES]
        if not all(bool(torch.isfinite(tensor).all()) for tensor in tensors):
            raise ValueError('nonfinite-encoding')
        encoded = [tuple(tensors[0:3]), tuple(tensors[3:6]), tuple(tensors[6:9])]
        if not self.freed:
            self.free_mps()
        return encoded

def encode(encoder, image, cache, cache_key):
    # Both contexts encode with the same shared image encoder and projection (muggled_sam's detector calls the interactive
    # encode_image on the same modules), so one encoding serves a box and a name on the same photo: a labelled box's
    # name cross-check no longer encodes the photo a second time.
    if cache.get('key') == cache_key:
        return cache['encoded'], 0.0
    cache.clear()
    synchronize()
    started = time.perf_counter()
    encoded = encoder(image)
    cache.update({'key': cache_key, 'encoded': encoded, 'image': image})
    return encoded, elapsed(started)

def warm(detector, interactive, encoder):
    # The first encode, box decode and text detection on MPS each pay a one-time kernel build (about 4.5 s in a live task,
    # against 0.6-0.8 s warm). Paying it before the ready line moves it off the first person's request.
    image = np.full((64, 64, 3), 127, dtype=np.uint8)
    encoded = encoder(image)
    interactive.generate_masks(encoded, interactive.encode_prompts([[[[0.25, 0.25], [0.75, 0.75]]]], [[0.5, 0.5]], []))
    detector.generate_detections(encoded, detector.encode_exemplars(encoded, text='object'))
    synchronize()

def binary_mask(mask, height, width):
    full = torch.nn.functional.interpolate(mask[None, None].float(), size=(height, width), mode='bilinear', align_corners=False)[0, 0] > 0
    return full.to('cpu').numpy()

def alpha(mask, height, width):
    return base64.b64encode((binary_mask(mask, height, width).astype(np.uint8) * 255).tobytes()).decode('ascii')

def build_text_union(flat_masks, accepted, score_values, height, width):
    if not accepted:
        return None, []
    total_pixels = height * width
    union = np.zeros((height, width), dtype=bool)
    union_area = 0
    boxes = []
    min_score = 1.0
    for index in accepted[:MAX_UNION_INSTANCES]:
        instance = binary_mask(flat_masks[index], height, width)
        ys, xs = np.nonzero(instance)
        area = int(xs.size)
        if area == 0:
            continue
        merged = np.logical_or(union, instance)
        merged_area = int(merged.sum())
        if boxes and merged_area / total_pixels > MAX_UNION_AREA_FRACTION:
            continue
        if not boxes and merged_area / total_pixels > MAX_UNION_AREA_FRACTION:
            continue
        union = merged
        union_area = merged_area
        score = max(0.0, min(1.0, float(score_values[index])))
        min_score = min(min_score, score)
        x0, x1 = int(xs.min()), int(xs.max())
        y0, y1 = int(ys.min()), int(ys.max())
        boxes.append({
            'score': score,
            'bbox': {'x': x0, 'y': y0, 'width': x1 - x0 + 1, 'height': y1 - y0 + 1},
            'area': area,
        })
    if not boxes:
        return None, []
    return {
        'alpha8Base64': base64.b64encode((union.astype(np.uint8) * 255).tobytes()).decode('ascii'),
        'instances': len(boxes),
        'minScore': min_score,
        'areaFraction': union_area / total_pixels,
    }, boxes

def is_strict_prompt(text):
    return bool(STRICT_THRESHOLD_PROMPT_RE.search(text or ''))

SINGLE_CONFIDENT_SCORE = 0.9
MULTI_INSTANCE_WORD_RE = re.compile(r'\b(all|every|each|many|multiple|several|any)\b', re.IGNORECASE)

def is_multi_instance_query(text):
    # Plural nouns ("crumbs", "fuel cans") and quantifiers ask for every instance, so a tile pass can still add some.
    words = re.findall(r"[a-z']+", (text or '').lower())
    if MULTI_INSTANCE_WORD_RE.search(text or ''):
        return True
    return bool(words) and words[-1].endswith('s') and not words[-1].endswith(('ss', 'us', 'is', 'as'))

def should_run_adaptive_text(accepted_boxes, width, height, text):
    if is_strict_prompt(text):
        return False
    # One confident (>= 0.9) primary-pass match for a singular name is the answer; tiling costs seconds. Measured on w15-backpack
    # the primary box is only 0.80 (tiling lifts it to 0.935), so that photo still tiles: this does not claim it.
    if len(accepted_boxes) == 1 and accepted_boxes[0]['score'] >= SINGLE_CONFIDENT_SCORE and not is_multi_instance_query(text):
        return False
    total_pixels = width * height
    if total_pixels < ADAPTIVE_MIN_PIXELS:
        return False
    if not accepted_boxes:
        return True
    median_fraction = statistics.median(box['area'] for box in accepted_boxes) / total_pixels
    if median_fraction >= ADAPTIVE_MAX_SEED_AREA_FRACTION:
        return False
    # The 2x2 pass costs about 2-3 s: run it only when the primary pass missed the object or found only tiny ones.
    # One to five clear objects (>= SMALL_BOX_MEDIAN_AREA_FRACTION of the frame) are already resolved at MAX_SIDE.
    return median_fraction < SMALL_BOX_MEDIAN_AREA_FRACTION

def compute_2x2_tiles(width, height):
    tile_w = min(width, max(1, int(round(width * (0.5 + TILE_OVERLAP_FRACTION / 2.0)))))
    tile_h = min(height, max(1, int(round(height * (0.5 + TILE_OVERLAP_FRACTION / 2.0)))))
    coords = [
        (0, 0, tile_w, tile_h),
        (width - tile_w, 0, width, tile_h),
        (0, height - tile_h, tile_w, height),
        (width - tile_w, height - tile_h, width, height),
    ]
    tiles = []
    for x0, y0, x1, y1 in coords:
        interior_edges = (x0 > 0, y0 > 0, x1 < width, y1 < height)
        tiles.append((x0, y0, x1, y1, interior_edges))
    return tiles

def extract_instance(mask_bool, score, offset_x=0, offset_y=0, full_width=None, full_height=None, interior_edges=(False, False, False, False)):
    ys, xs = np.nonzero(mask_bool)
    area = int(xs.size)
    if area == 0:
        return None
    tile_h, tile_w = mask_bool.shape
    lx0, lx1 = int(xs.min()), int(xs.max())
    ly0, ly1 = int(ys.min()), int(ys.max())
    edge_margin = 2
    edge_clipped = (
        (interior_edges[0] and lx0 <= edge_margin)
        or (interior_edges[1] and ly0 <= edge_margin)
        or (interior_edges[2] and lx1 >= tile_w - 1 - edge_margin)
        or (interior_edges[3] and ly1 >= tile_h - 1 - edge_margin)
    )
    if full_width is not None and full_height is not None and (offset_x != 0 or offset_y != 0 or tile_w != full_width or tile_h != full_height):
        full_mask = np.zeros((full_height, full_width), dtype=bool)
        full_mask[offset_y:offset_y + tile_h, offset_x:offset_x + tile_w] = mask_bool
        x0, x1 = offset_x + lx0, offset_x + lx1
        y0, y1 = offset_y + ly0, offset_y + ly1
    else:
        full_mask = mask_bool
        x0, x1, y0, y1 = lx0, lx1, ly0, ly1
    bw = x1 - x0 + 1
    bh = y1 - y0 + 1
    return {
        'mask': full_mask,
        'score': max(0.0, min(1.0, float(score))),
        'bbox': {'x': x0, 'y': y0, 'width': bw, 'height': bh},
        'area': area,
        'aspect': bw / max(1, bh),
        'edge_clipped': edge_clipped,
    }

def matches_seed_cluster(inst, seeds):
    if not seeds:
        return False
    area = inst['area']
    aspect = inst['aspect']
    for seed in seeds:
        area_ratio = area / max(1, seed['area'])
        aspect_ratio = aspect / max(1e-6, seed['aspect'])
        if SEED_SCALE_MIN <= area_ratio <= SEED_SCALE_MAX and SEED_SCALE_MIN <= aspect_ratio <= SEED_SCALE_MAX:
            return True
    return False

def filter_adaptive_instances(instances):
    seeds = [inst for inst in instances if inst['score'] >= SEED_DETECTION_SCORE]
    admitted = []
    for inst in instances:
        if inst['score'] >= MIN_DETECTION_SCORE:
            admitted.append(inst)
        elif inst['score'] >= SECONDARY_DETECTION_SCORE and matches_seed_cluster(inst, seeds):
            admitted.append(inst)
    return admitted

def nms_merge_instances(instances, iou_threshold=NMS_IOU_THRESHOLD):
    ordered = sorted(instances, key=lambda inst: (not inst['edge_clipped'], inst['score']), reverse=True)
    kept = []
    for inst in ordered:
        b = inst['bbox']
        x0, y0, x1, y1 = b['x'], b['y'], b['x'] + b['width'], b['y'] + b['height']
        m = inst['mask']
        area = inst['area']
        suppressed = False
        for prev in kept:
            pb = prev['bbox']
            px0, py0, px1, py1 = pb['x'], pb['y'], pb['x'] + pb['width'], pb['y'] + pb['height']
            if x1 <= px0 or px1 <= x0 or y1 <= py0 or py1 <= y0:
                continue
            ix0, iy0 = max(x0, px0), max(y0, py0)
            ix1, iy1 = min(x1, px1), min(y1, py1)
            inter = int(np.logical_and(m[iy0:iy1, ix0:ix1], prev['mask'][iy0:iy1, ix0:ix1]).sum())
            if inter == 0:
                continue
            union = area + prev['area'] - inter
            if inter / union >= iou_threshold:
                suppressed = True
                break
            if inst['edge_clipped'] and not prev['edge_clipped'] and inter / max(1, area) >= CLIPPED_CONTAINMENT_THRESHOLD:
                suppressed = True
                break
        if not suppressed:
            kept.append(inst)
    kept.sort(key=lambda inst: inst['score'], reverse=True)
    return kept

def build_text_results_from_instances(instances, height, width):
    if not instances:
        return [], 0, None, []
    total_pixels = height * width
    union = np.zeros((height, width), dtype=bool)
    union_area = 0
    boxes = []
    min_score = 1.0
    for inst in instances[:MAX_UNION_INSTANCES]:
        merged = np.logical_or(union, inst['mask'])
        merged_area = int(merged.sum())
        if merged_area / total_pixels > MAX_UNION_AREA_FRACTION:
            continue
        union = merged
        union_area = merged_area
        min_score = min(min_score, inst['score'])
        boxes.append({
            'score': inst['score'],
            'bbox': inst['bbox'],
            'area': inst['area'],
        })
    selected = instances[:MAX_TEXT_MASKS]
    candidates = [
        {
            'alpha8Base64': base64.b64encode((inst['mask'].astype(np.uint8) * 255).tobytes()).decode('ascii'),
            'score': inst['score'],
            'scoreKind': 'detector-confidence',
        }
        for inst in selected
    ]
    detected_count = len(instances)
    if not boxes:
        return candidates, detected_count, None, []
    accepted_union = {
        'alpha8Base64': base64.b64encode((union.astype(np.uint8) * 255).tobytes()).decode('ascii'),
        'instances': len(boxes),
        'minScore': min_score,
        'areaFraction': union_area / total_pixels,
    }
    return candidates, detected_count, accepted_union, boxes

def encode_tiles(encoder, image, cache, cache_key):
    if cache.get('key') == cache_key and 'tiles' in cache:
        return cache['tiles'], 0.0
    height, width = image.shape[:2]
    tile_specs = compute_2x2_tiles(width, height)
    synchronize()
    started = time.perf_counter()
    # Tiles the idle speculation already encoded for this photo are reused; only the rest are encoded here.
    encoded_tiles = list(cache.get('partialTiles', ())) if cache.get('key') == cache_key else []
    for x0, y0, x1, y1, interior_edges in tile_specs[len(encoded_tiles):]:
        crop = image[y0:y1, x0:x1]
        tile_encoded = encoder(crop)
        encoded_tiles.append((x0, y0, x1, y1, interior_edges, tile_encoded))
    tile_encode_ms = elapsed(started)
    if cache.get('key') == cache_key:
        cache.pop('partialTiles', None)
        cache['tiles'] = encoded_tiles
    return encoded_tiles, tile_encode_ms

# Idle speculation waits this long for a back-to-back request before encoding the first tile.
SPECULATION_GRACE_S = 0.25

def speculate_tiles(encoder, cache, waiting):
    """Encodes the cached photo's 2x2 tiles while no request waits, one tile at a time.

    Runs only between requests (StdinLines calls it before blocking on input) and only for a photo whose long side exceeds
    TILE_MIN_LONG_SIDE, so a later tiling text query reads cache['tiles'] exactly as a warm cache does. Input is checked
    before every tile and MPS is synchronized after it, so a request waits at most one tile encode. Partial tiles live in
    the same one-slot cache, which encode() clears when the photo changes. Returns the number of tiles encoded.
    """
    image = cache.get('image')
    if image is None or 'tiles' in cache or cache.get('speculationFailed'):
        return 0
    height, width = image.shape[:2]
    if max(width, height) <= TILE_MIN_LONG_SIDE:
        return 0
    tile_specs = compute_2x2_tiles(width, height)
    partial = cache.setdefault('partialTiles', [])
    if waiting(SPECULATION_GRACE_S):
        return 0
    count = 0
    while len(partial) < len(tile_specs) and not waiting(0):
        x0, y0, x1, y1, interior_edges = tile_specs[len(partial)]
        try:
            tile_encoded = encoder(image[y0:y1, x0:x1])
            synchronize()
        except Exception:
            # The request path encodes the tiles itself, as on main, and meets the same failure there.
            cache.pop('partialTiles', None)
            cache['speculationFailed'] = True
            return count
        partial.append((x0, y0, x1, y1, interior_edges, tile_encoded))
        count += 1
    if len(partial) == len(tile_specs):
        cache['tiles'] = cache.pop('partialTiles')
    return count

class StdinLines:
    """Request lines read straight from the stdin fd, so the idle check is exact.

    Iterating sys.stdin would leave lines in Python's text buffer where select() cannot see them. Here the only
    user-space buffer is self.buffer: a request is waiting exactly when that buffer holds bytes (a whole or partial
    line) or the fd is readable (data or EOF). Before blocking on an empty buffer, `idle(waiting)` may use the time.
    """
    def __init__(self, fd, idle=None):
        self.fd, self.idle, self.buffer = fd, idle, bytearray()

    def waiting(self, timeout=0):
        return bool(self.buffer) or bool(select.select([self.fd], [], [], timeout)[0])

    def __iter__(self):
        scanned = 0
        while True:
            end = self.buffer.find(b'\n', scanned)
            if end >= 0:
                line = bytes(self.buffer[:end + 1])
                del self.buffer[:end + 1]
                scanned = 0
                yield line.decode('utf-8')
                continue
            scanned = len(self.buffer)
            if not self.buffer and self.idle is not None:
                self.idle(self.waiting)
            chunk = os.read(self.fd, 1 << 20)
            if not chunk:
                if self.buffer:
                    yield bytes(self.buffer).decode('utf-8')
                return
            self.buffer += chunk

def refine_adaptive_text_detections(
    detector, encoder, image, cache, cache_key, text,
    flat_masks, score_values, indices,
    accepted_union, accepted_boxes, candidates, detected_count,
    encode_ms, decode_ms, height, width,
):
    if not should_run_adaptive_text(accepted_boxes, width, height, text):
        return candidates, detected_count, accepted_union, accepted_boxes, encode_ms, decode_ms
    raw_instances = []
    for index in indices:
        score = score_values[index]
        if score < SECONDARY_DETECTION_SCORE:
            break
        inst = extract_instance(binary_mask(flat_masks[index], height, width), score)
        if inst is not None:
            raw_instances.append(inst)
    if max(width, height) > TILE_MIN_LONG_SIDE:
        # The reported text `encode` includes these four crop encodes (about 1.3-1.7 s at long side 1000-1380), so a
        # tiling query shows a large encode even when the photo's own encoding was a cache hit: that is not a re-encode.
        encoded_tiles, tile_encode_ms = encode_tiles(encoder, image, cache, cache_key)
        encode_ms += tile_encode_ms
        synchronize()
        started = time.perf_counter()
        for x0, y0, x1, y1, interior_edges, tile_encoded in encoded_tiles:
            tile_exemplars = detector.encode_exemplars(tile_encoded, text=text)
            tile_masks, _, tile_scores, _ = detector.generate_detections(tile_encoded, tile_exemplars)
            if not bool(torch.isfinite(tile_masks).all()) or not bool(torch.isfinite(tile_scores).all()):
                raise ValueError('nonfinite-result')
            t_flat_masks = tile_masks.reshape((-1, tile_masks.shape[-2], tile_masks.shape[-1]))
            t_flat_scores = tile_scores.detach().float().reshape(-1)
            t_indices = torch.argsort(t_flat_scores, descending=True).tolist()
            t_scores = t_flat_scores.to('cpu').tolist()
            tile_h, tile_w = y1 - y0, x1 - x0
            for t_idx in t_indices:
                t_score = t_scores[t_idx]
                if t_score < SECONDARY_DETECTION_SCORE:
                    break
                inst = extract_instance(
                    binary_mask(t_flat_masks[t_idx], tile_h, tile_w),
                    t_score,
                    offset_x=x0,
                    offset_y=y0,
                    full_width=width,
                    full_height=height,
                    interior_edges=interior_edges,
                )
                if inst is not None:
                    raw_instances.append(inst)
        decode_ms += elapsed(started)
    admitted = filter_adaptive_instances(raw_instances)
    merged = nms_merge_instances(admitted, iou_threshold=NMS_IOU_THRESHOLD)
    new_candidates, new_detected_count, new_union, new_boxes = build_text_results_from_instances(merged, height, width)
    return new_candidates, new_detected_count, new_union, new_boxes, encode_ms, decode_ms

def ready(encoder_name):
    return {'kind': 'ready', 'version': VERSION, 'modelId': MODEL, 'checkpointSha256': CHECKPOINT, 'backend': 'mps', 'encoder': encoder_name, 'capabilities': ['interactive', 'text']}

def checkpoint_sha256(path):
    # The single integrity check of the 3.3 GiB checkpoint per process (the parent no longer hashes it too).
    with open(path, 'rb') as handle:
        if hasattr(hashlib, 'file_digest'):
            return hashlib.file_digest(handle, 'sha256').hexdigest()
        digest = hashlib.new('sha256')
        for chunk in iter(lambda: handle.read(4 * 1024 * 1024), b''):
            digest.update(chunk)
        return digest.hexdigest()

def resolve_source(source, cache):
    # A sourceRef names pixels the parent already verified and this process already encoded; anything else is decoded.
    ref = source.get('sourceRef')
    if ref is None:
        return source, source_image(source)
    if cache.get('key') == ref['sha256'] + ':' + str(ref['width']) + 'x' + str(ref['height']) and 'image' in cache:
        return ref, cache['image']
    return ref, None

def requests(lines, cache):
    for line in lines:
        request = json.loads(line)
        source, image = resolve_source(request['source'], cache)
        if image is None:
            # One miss answers the whole line; the parent resends the pixels once.
            print(json.dumps({'kind': 'cache-miss', 'sourceSha256': source['sha256']}, separators=(',', ':')), flush=True)
            continue
        if request['mode'] == 'text-batch':
            for prompt in request['prompts']:
                yield {'mode': 'text', **prompt}, source, image
        else:
            yield request, source, image

def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--checkpoint', required=True)
    parser.add_argument('--code-root', required=True)
    # Present only when the parent found a compiled Core ML encoder for this checkpoint and Python; absent means MPS.
    parser.add_argument('--coreml-cache')
    args = parser.parse_args()
    with ThreadPoolExecutor(1) as aside:
        checked = aside.submit(checkpoint_sha256, args.checkpoint)
        if args.coreml_cache is not None:
            # It takes a second, as the sum does. Nothing of the checkpoint is read for use before the sum is right.
            with contextlib.suppress(Exception):
                import coremltools  # noqa: F401 (load_coreml says what is wrong with it)
        if not os.path.isabs(args.code_root) or checked.result() != CHECKPOINT or not torch.backends.mps.is_available():
            raise SystemExit(2)
    sys.path.insert(0, args.code_root)
    from muggled_sam.v3p1_sam.make_sam_v3p1 import make_samv3p1_from_state_dict
    core = load_core(args.checkpoint, make_samv3p1_from_state_dict)
    core.to(device='mps', dtype=torch.float16)
    detector, interactive = core.get_detector_context(), core.get_interactive_context()
    cache = {}
    encoder = ImageEncoder(core, interactive, args.checkpoint)
    if args.coreml_cache is not None:
        if not os.path.isabs(args.coreml_cache):
            raise SystemExit(2)
        encoder.load_coreml(args.coreml_cache)
    warm(detector, interactive, encoder)
    print(json.dumps(ready(encoder.name), separators=(',', ':')), flush=True)
    lines = StdinLines(sys.stdin.fileno(), lambda waiting: speculate_tiles(encoder, cache, waiting))
    for request, source, image in requests(lines, cache):
        cache_key = source['sha256'] + ':' + str(source['width']) + 'x' + str(source['height'])
        if request['mode'] == 'interactive':
            encoded, encode_ms = encode(encoder, image, cache, cache_key)
            prompts = request['prompts']
            boxes = None if prompts['box'] is None else [[prompts['box']]]
            synchronize(); started = time.perf_counter()
            masks, scores = interactive.generate_masks(encoded, interactive.encode_prompts(boxes, prompts['foreground'], prompts['background']))
            decode_ms = elapsed(started)
            if not bool(torch.isfinite(masks).all()) or not bool(torch.isfinite(scores).all()):
                raise ValueError('nonfinite-result')
            candidates = [{'alpha8Base64': alpha(mask, source['height'], source['width']), 'score': max(0, min(1, float(score))), 'scoreKind': 'predicted-iou'} for mask, score in zip(masks[0][:MAX_INTERACTIVE_MASKS], scores[0][:MAX_INTERACTIVE_MASKS])]
            detected_count = len(candidates)
            accepted_union, accepted_boxes = None, None
        else:
            encoded, encode_ms = encode(encoder, image, cache, cache_key)
            synchronize(); started = time.perf_counter()
            exemplars = detector.encode_exemplars(encoded, text=request['text'])
            masks, _, scores, _ = detector.generate_detections(encoded, exemplars)
            decode_ms = elapsed(started)
            if not bool(torch.isfinite(masks).all()) or not bool(torch.isfinite(scores).all()):
                raise ValueError('nonfinite-result')
            flat_masks = masks.reshape((-1, masks.shape[-2], masks.shape[-1])); flat_scores = scores.detach().float().reshape(-1)
            indices = torch.argsort(flat_scores, descending=True).tolist()
            # Keep device argsort ordering, including ties; copy scores once for Python consumers.
            score_values = flat_scores.to('cpu').tolist()
            accepted = [index for index in indices if score_values[index] >= MIN_DETECTION_SCORE]
            selected = accepted[:MAX_TEXT_MASKS]
            candidates = [{'alpha8Base64': alpha(flat_masks[index], source['height'], source['width']), 'score': max(0, min(1, score_values[index])), 'scoreKind': 'detector-confidence'} for index in selected]
            # Text may produce no above-threshold instances. That is a valid no-match,
            # unlike an interactive prompt, which is required to produce candidates.
            detected_count = len(accepted)
            accepted_union, accepted_boxes = build_text_union(flat_masks, accepted, score_values, source['height'], source['width'])
        if request['mode'] == 'text':
            candidates, detected_count, accepted_union, accepted_boxes, encode_ms, decode_ms = refine_adaptive_text_detections(
                detector, encoder, image, cache, cache_key, request['text'],
                flat_masks, score_values, indices,
                accepted_union, accepted_boxes, candidates, detected_count,
                encode_ms, decode_ms, source['height'], source['width'],
            )
        payload = {'version': VERSION, 'requestId': request['requestId'], 'sourceSha256': source['sha256'], 'width': source['width'], 'height': source['height'], 'modelId': MODEL, 'checkpointSha256': CHECKPOINT, 'backend': 'mps', 'encoder': encoder.name, 'mode': request['mode'], 'masks': candidates, 'detectedCount': detected_count, 'hasMore': detected_count > len(candidates), 'elapsedMs': {'encode': encode_ms, 'decode': decode_ms}}
        if accepted_union is not None:
            payload['acceptedUnion'] = accepted_union
            payload['acceptedBoxes'] = accepted_boxes
        print(json.dumps(payload, separators=(',', ':')), flush=True)

if __name__ == '__main__':
    main()

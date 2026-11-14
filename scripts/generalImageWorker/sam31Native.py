import argparse, base64, hashlib, json, os, sys, time

import numpy as np
import torch

VERSION = 'sam3.1-selection-v1'
MODEL = 'sam3.1-multiplex'
CHECKPOINT = '0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6'
MAX_SIDE = 1008
# Interactive prompts return SAM's four alternatives; text keeps up to twelve detections (gia-sam-cross-check decision 2).
MAX_INTERACTIVE_MASKS = 4
MAX_TEXT_MASKS = 12
MIN_DETECTION_SCORE = 0.5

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

def encode(context, image, cache, cache_key):
    # Both contexts encode with the same shared image encoder and projection (muggled_sam's detector calls the interactive
    # encode_image on the same modules), so one encoding serves a box and a name on the same photo: a labelled box's
    # name cross-check no longer encodes the photo a second time.
    if cache.get('key') == cache_key:
        return cache['encoded'], 0.0
    cache.clear()
    synchronize()
    started = time.perf_counter()
    encoded = context.encode_image(image, max_side_length=MAX_SIDE, use_square_sizing=True)
    cache.update({'key': cache_key, 'encoded': encoded})
    return encoded, elapsed(started)

def warm(detector, interactive):
    # The first encode, box decode and text detection on MPS each pay a one-time kernel build (about 4.5 s in a live task,
    # against 0.6-0.8 s warm). Paying it before the ready line moves it off the first person's request.
    image = np.full((64, 64, 3), 127, dtype=np.uint8)
    encoded = interactive.encode_image(image, max_side_length=MAX_SIDE, use_square_sizing=True)
    interactive.generate_masks(encoded, interactive.encode_prompts([[[[0.25, 0.25], [0.75, 0.75]]]], [[0.5, 0.5]], []))
    detector.generate_detections(encoded, detector.encode_exemplars(encoded, text='object'))
    synchronize()

def alpha(mask, height, width):
    full = torch.nn.functional.interpolate(mask[None, None], size=(height, width), mode='bilinear', align_corners=False)[0, 0] > 0
    return base64.b64encode((full.to('cpu').numpy().astype(np.uint8) * 255).tobytes()).decode('ascii')

def ready():
    return {'kind': 'ready', 'version': VERSION, 'modelId': MODEL, 'checkpointSha256': CHECKPOINT, 'backend': 'mps', 'capabilities': ['interactive', 'text']}

def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--checkpoint', required=True)
    parser.add_argument('--code-root', required=True)
    args = parser.parse_args()
    if not os.path.isabs(args.code_root) or hashlib.sha256(open(args.checkpoint, 'rb').read()).hexdigest() != CHECKPOINT or not torch.backends.mps.is_available():
        raise SystemExit(2)
    sys.path.insert(0, args.code_root)
    from muggled_sam.v3p1_sam.make_sam_v3p1 import make_samv3p1_from_state_dict
    core = make_samv3p1_from_state_dict(args.checkpoint, strict_load=True, weights_only=True)
    core.to(device='mps', dtype=torch.float16)
    detector, interactive = core.get_detector_context(), core.get_interactive_context()
    cache = {}
    warm(detector, interactive)
    print(json.dumps(ready(), separators=(',', ':')), flush=True)
    for line in sys.stdin:
        request = json.loads(line)
        source = request['source']
        image = source_image(source)
        cache_key = source['sha256'] + ':' + str(source['width']) + 'x' + str(source['height'])
        if request['mode'] == 'interactive':
            encoded, encode_ms = encode(interactive, image, cache, cache_key)
            prompts = request['prompts']
            boxes = None if prompts['box'] is None else [[prompts['box']]]
            synchronize(); started = time.perf_counter()
            masks, scores = interactive.generate_masks(encoded, interactive.encode_prompts(boxes, prompts['foreground'], prompts['background']))
            decode_ms = elapsed(started)
            if not bool(torch.isfinite(masks).all()) or not bool(torch.isfinite(scores).all()):
                raise ValueError('nonfinite-result')
            candidates = [{'alpha8Base64': alpha(mask, source['height'], source['width']), 'score': max(0, min(1, float(score))), 'scoreKind': 'predicted-iou'} for mask, score in zip(masks[0][:MAX_INTERACTIVE_MASKS], scores[0][:MAX_INTERACTIVE_MASKS])]
            detected_count = len(candidates)
        else:
            encoded, encode_ms = encode(detector, image, cache, cache_key)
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
        print(json.dumps({'version': VERSION, 'requestId': request['requestId'], 'sourceSha256': source['sha256'], 'width': source['width'], 'height': source['height'], 'modelId': MODEL, 'checkpointSha256': CHECKPOINT, 'backend': 'mps', 'mode': request['mode'], 'masks': candidates, 'detectedCount': detected_count, 'hasMore': detected_count > len(candidates), 'elapsedMs': {'encode': encode_ms, 'decode': decode_ms}}, separators=(',', ':')), flush=True)

if __name__ == '__main__':
    main()

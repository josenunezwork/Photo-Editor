import argparse, base64, hashlib, json, os, sys, time
import numpy as np
import torch

VERSION = 'sam2-selection-v1'
MODEL = 'sam2.1-hiera-small'
CHECKPOINT = '6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38'

def main():
    parser = argparse.ArgumentParser(add_help=False); parser.add_argument('--checkpoint', required=True); parser.add_argument('--code-root', required=True); args = parser.parse_args()
    if not os.path.isabs(args.code_root): raise SystemExit(2)
    sys.path.insert(0, args.code_root)
    from muggled_sam.make_sam import make_sam_from_state_dict
    if not torch.backends.mps.is_available() or hashlib.sha256(open(args.checkpoint, 'rb').read()).hexdigest() != CHECKPOINT: raise SystemExit(2)
    model = make_sam_from_state_dict(args.checkpoint).get_interactive_context().to(device='mps', dtype=torch.float32)
    cached_key = None; cached_encoded = None
    torch.mps.synchronize()
    print(json.dumps({'kind': 'ready', 'version': VERSION, 'modelId': MODEL, 'checkpointSha256': CHECKPOINT, 'backend': 'mps'}, separators=(',', ':')), flush=True)
    for line in sys.stdin:
        request = json.loads(line); source = request['source']; width, height = source['width'], source['height']; rgba = base64.b64decode(source['rgbaBase64'], validate=True)
        if hashlib.sha256(rgba).hexdigest() != source['sha256'] or len(rgba) != width * height * 4: raise ValueError('source')
        image = np.frombuffer(rgba, dtype=np.uint8).reshape(height, width, 4)[:, :, [2, 1, 0]]
        cache_key = source['sha256'] + ':' + str(width) + 'x' + str(height) + ':1024-square-f32'
        if cached_key == cache_key and cached_encoded is not None:
            encoded = cached_encoded; encode = 0.0
        else:
            # One source embedding avoids repeat MPS encodes for prompt refinement;
            # replacing it releases the previous source instead of accumulating images.
            torch.mps.synchronize(); start = time.perf_counter(); encoded = model.encode_image(image, max_side_length=1024, use_square_sizing=True); torch.mps.synchronize(); encode = (time.perf_counter() - start) * 1000
            cached_key, cached_encoded = cache_key, encoded
        prompts = request['prompts']; boxes = None if prompts['box'] is None else [[prompts['box']]]
        prompt = model.encode_prompts(boxes, prompts['foreground'], prompts['background'])
        torch.mps.synchronize(); start = time.perf_counter(); masks, scores = model.generate_masks(encoded, prompt, mask_hint=None); torch.mps.synchronize(); decode = (time.perf_counter() - start) * 1000
        if not bool(torch.isfinite(masks).all()) or not bool(torch.isfinite(scores).all()): raise ValueError('nonfinite-result')
        output = []
        for mask, score in zip(masks[0], scores[0]):
            full = torch.nn.functional.interpolate(mask[None, None], size=(height, width), mode='bilinear', align_corners=False)[0, 0] > 0
            alpha = (full.to('cpu').numpy().astype(np.uint8) * 255).tobytes(); output.append({'alpha8Base64': base64.b64encode(alpha).decode(), 'confidence': max(0, min(1, float(score)))})
        print(json.dumps({'version': VERSION, 'requestId': request['requestId'], 'sourceSha256': source['sha256'], 'width': width, 'height': height, 'modelId': MODEL, 'checkpointSha256': CHECKPOINT, 'backend': 'mps', 'masks': output[:4], 'elapsedMs': {'encode': encode, 'decode': decode}}, separators=(',', ':')), flush=True)
if __name__ == '__main__': main()

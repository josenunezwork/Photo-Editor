"""Independent local qualification of prepared native JPEG appearance candidates.

Requires the already installed Pillow/LittleCMS and NumPy research tools. These
are qualification prerequisites, never production decoder dependencies.
"""
import argparse
import hashlib
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms, ImageDraw, ImageOps, features


def sha(data):
    return hashlib.sha256(data).hexdigest()


def hashes(value):
    if isinstance(value, dict):
        for key, child in value.items():
            if key == 'sha256' and isinstance(child, str):
                yield child
            yield from hashes(child)
    elif isinstance(value, list):
        for child in value:
            yield from hashes(child)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--prepared', required=True, type=Path)
    parser.add_argument('--frozen', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    args.out.mkdir(mode=0o700)
    report = json.loads((args.prepared / 'report.json').read_text())
    operator = json.loads((args.prepared / 'operator.json').read_text())
    frozen = set(hashes(json.loads(args.frozen.read_text())))
    sources = {s['id']: s for s in operator['sources']}
    results, pictures = [], []
    target = ImageCms.createProfile('sRGB')
    for row in report['rows']:
        if row['status'] != 'candidate':
            continue
        source = sources[row['id']]
        b = (Path(operator['options']['input']) / source['name']).read_bytes()
        assert sha(b) == row['sourceSha256'] == source['sha256']
        assert sha(b) in frozen, 'candidate must be an unchanged frozen original'
        with Image.open(io.BytesIO(b)) as image:
            image.load()
            assert image.mode == 'RGB'
            icc = image.info.get('icc_profile')
            oriented = ImageOps.exif_transpose(image)
            reference = (ImageCms.profileToProfile(oriented, ImageCms.ImageCmsProfile(io.BytesIO(icc)), target,
                         renderingIntent=0, outputMode='RGB') if icc else oriented.convert('RGB'))
        output = (args.prepared / row['candidate']).read_bytes()
        assert sha(output) == row['candidateSha256']
        assert output == (args.prepared / row['display']).read_bytes()
        pos, chunks = 8, []
        assert output[:8] == b'\x89PNG\r\n\x1a\n'
        while pos < len(output):
            size = struct.unpack_from('>I', output, pos)[0]
            chunks.append(output[pos + 4:pos + 8].decode('ascii'))
            pos += 12 + size
        assert pos == len(output) and set(chunks) == {'IHDR', 'IDAT', 'IEND'}
        with Image.open(io.BytesIO(output)) as decoded:
            decoded.load()
            assert decoded.mode == 'RGBA' and decoded.getchannel('A').getextrema() == (255, 255)
            assert sha(decoded.tobytes()) == row['pixelSha256']
            actual = decoded.convert('RGB')
        assert actual.size == reference.size == (row['width'], row['height'])
        delta = np.abs(np.asarray(actual).astype(np.int16) - np.asarray(reference).astype(np.int16))
        results.append({'id': row['id'], 'sourceSha256': sha(b), 'profileSha256': sha(icc) if icc else None,
                        'newlyAccepted': not row['actualStrictConsumer'], 'dimensions': actual.size,
                        'outputSha256': sha(output), 'maxDelta': int(delta.max()), 'meanDelta': float(delta.mean()),
                        'channelsOver1': int(np.count_nonzero(delta > 1)), 'chunks': chunks})
        if not row['actualStrictConsumer']:
            reference.save(args.out / (row['id'] + '-independent.png'))
            ref_small, actual_small = reference.copy(), actual.copy()
            ref_small.thumbnail((520, 380), Image.Resampling.LANCZOS)
            actual_small.thumbnail((520, 380), Image.Resampling.LANCZOS)
            pictures.append((row['id'], ref_small, actual_small))
    result = {'pillow': Image.__version__, 'littlecms': features.version('littlecms2'), 'rows': results,
              'scope': 'Independent full native pixel comparison. Reference thumbnails are presentation only.',
              'allWithinOne': all(r['maxDelta'] <= 1 for r in results),
              'newlyAccepted': sum(r['newlyAccepted'] for r in results)}
    (args.out / 'comparison.json').write_text(json.dumps(result, indent=2) + '\n')
    for page in range(0, len(pictures), 3):
        rows = pictures[page:page + 3]
        sheet = Image.new('RGB', (1080, 420 * len(rows)), '#202024')
        draw = ImageDraw.Draw(sheet)
        for y, (ident, reference, actual) in enumerate(rows):
            for x, (label, picture) in enumerate([('Independent Pillow + LittleCMS', reference), ('Actual candidate PNG', actual)]):
                sheet.paste(picture, (x * 540 + (540 - picture.width) // 2, y * 420 + 30))
                draw.text((x * 540 + 12, y * 420 + 8), ident + ' ' + label, fill='white')
        sheet.save(args.out / ('visual-' + str(page // 3 + 1) + '.png'))
    print(json.dumps({k: v for k, v in result.items() if k != 'rows'}))
    if not result['allWithinOne']:
        raise SystemExit('Independent comparison outside the predeclared one-level envelope')


if __name__ == '__main__':
    main()

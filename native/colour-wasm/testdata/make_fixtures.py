"""Writes the synthetic decode fixtures from pattern.json with Pillow (libjpeg + libwebp). Run from anywhere:

    python3 native/colour-wasm/testdata/make_fixtures.py

Writes next to this script: webp-lossy.webp (q95, opaque), webp-lossless-alpha.webp (RGBA, exact), webp-lossless-rot6.webp
(opaque, EXIF orientation 6, stored rotated), cmyk-adobe.jpg (untagged CMYK, Adobe APP14 inverted samples, q95 4:4:4)
and grey.jpg (one-component, q95). No ICC profile is written: the test splices the profile under test into each file.
"""
import io
import json
import os
import struct
import sys

from PIL import Image

here = os.path.dirname(os.path.abspath(__file__))
for path in [here]:
    if 'holdout' in path.lower() or 'heldout' in path.lower():
        raise SystemExit('refused held-out path')
with open(os.path.join(here, 'pattern.json')) as handle:
    pattern = json.load(handle)
size, cols, rows = pattern['patch'], pattern['columns'], pattern['rows']
width, height = cols * size, rows * size


def chart(mode, values):
    image = Image.new(mode, (width, height))
    pixels = image.load()
    for index, value in enumerate(values):
        px, py = (index % cols) * size, (index // cols) * size
        for y in range(py, py + size):
            for x in range(px, px + size):
                pixels[x, y] = tuple(value) if isinstance(value, list) else value
    return image


def exif_orientation(orientation):
    ifd = struct.pack('<2sHI', b'II', 42, 8) + struct.pack('<HHHIHHI', 1, 0x0112, 3, 1, orientation, 0, 0)
    return b'Exif\x00\x00' + ifd


rgba = chart('RGBA', pattern['rgba'])
opaque = rgba.convert('RGB')
opaque.save(os.path.join(here, 'webp-lossy.webp'), 'WEBP', quality=95, method=6)
rgba.save(os.path.join(here, 'webp-lossless-alpha.webp'), 'WEBP', lossless=True, exact=True)
# Orientation 6 means "rotate 90 clockwise to display": store the upright chart rotated 90 counter-clockwise.
opaque.transpose(Image.Transpose.ROTATE_90).save(
    os.path.join(here, 'webp-lossless-rot6.webp'), 'WEBP', lossless=True, exif=exif_orientation(6))
chart('CMYK', pattern['cmyk']).save(os.path.join(here, 'cmyk-adobe.jpg'), 'JPEG', quality=95, subsampling=0)
chart('L', pattern['grey']).save(os.path.join(here, 'grey.jpg'), 'JPEG', quality=95)
print('Pillow', Image.__version__ if hasattr(Image, '__version__') else '')

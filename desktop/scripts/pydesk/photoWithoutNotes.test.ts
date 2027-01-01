/** The copies are held against their photos by the desk's own Python, as a program reads them: pixels, colors and dots the same, and not a word of a person left. Skipped, or failing, as pyDesk.test.ts is. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { inspectEmbeddedColorTransform } from '../../../scripts/marketplaceBatch/iccConvert';
import { canTestDesk, deskEnv } from './lockedPython';
import { copyWithoutNotes, withoutNotes } from './photoWithoutNotes';

/** Every kind of note says ZQ somewhere, so one search finds whatever stayed. */
const MAKE = String.raw`
import io, random, struct, sys, zlib
import numpy as np
from PIL import Image, ImageCms, PngImagePlugin
random.seed(5)
y, x = np.mgrid[0:90, 0:140]
img = Image.fromarray(np.dstack([x * 255 // 139, y * 255 // 89, (x * y) % 256]).astype(np.uint8))
icc = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
def notes(turn=6, more=True):
    e = Image.Exif()
    if turn: e[0x112] = turn
    e[0x11a] = e[0x11b] = 300.0; e[0x128] = 2
    e[0x10e] = 'ZQ words'; e[0x13b] = 'ZQ Anna'; e[0x10f] = 'ZQ camera'; e[0x132] = '2026:12:31 ZQ'
    d = e.get_ifd(0x8769); d[0xa431] = 'ZQ number'; d[0xa430] = 'ZQ owner'; d[0x927c] = b'ZQ maker' * 9; d[0xa001] = 0xffff
    g = e.get_ifd(0x8825); g[1] = 'N'; g[2] = (52.0, 31.0, 12.0); g[0x1d] = 'ZQ date'
    return e
xmp = b'<x:xmpmeta xmlns:tiff="http://ns.adobe.com/tiff/1.0/"><a tiff:Orientation="%d" by="ZQ"/></x:xmpmeta>'
seg = lambda m, body: bytes([255, m]) + struct.pack('>H', len(body) + 2) + body
XMP = b'http://ns.adobe.com/xap/1.0/\0'
def jpeg(**how):
    f = io.BytesIO(); img.save(f, 'JPEG', **how); return f.getvalue()
preview = jpeg(quality=20)
def full(data, turn=3, ids=None):
    """Right behind the start, between the scans, and behind the end."""
    extra = b''.join([seg(0xe0, b'JFXX\0\x10ZQ' + preview[:900]), seg(0xe1, XMP + xmp % turn), seg(0xe2, b'MPF\0ZQ'), seg(0xe2, b'FPXR\0ZQ'), seg(0xed, b'Photoshop 3.0\x008BIM\x04\x04ZQ'), seg(0xec, b'Ducky ZQ'), seg(0xeb, b'JP ZQ'), seg(0xfe, b'ZQ said'), b'\xff\xff', seg(0xe5, b'ZQ')])
    at = data.index(b'\xff\xdb')
    data = data[:at] + extra + data[at:]
    scans = [n for n in range(len(data) - 1) if data[n:n + 2] == b'\xff\xda']
    if len(scans) > 2: data = data[:scans[-1]] + seg(0xfe, b'ZQ between') + data[scans[-1]:]
    return data + b'ZQ' + preview + b'ftypmp42 ZQ film'
adobe = io.BytesIO(); img.convert('CMYK').save(adobe, 'JPEG', exif=notes())
files = {
    'plain.jpg': jpeg(), 'full.jpg': full(jpeg(exif=notes(), icc_profile=icc, dpi=(240, 240))), 'scans.jpg': full(jpeg(exif=notes(8), progressive=True, icc_profile=icc)),
    'starts.jpg': full(jpeg(exif=notes(2), restart_marker_blocks=3)), 'xmp-turn.jpg': full(jpeg(), 6), 'xmp-not.jpg': full(jpeg(exif=notes(1)), 6), 'cmyk.jpg': full(adobe.getvalue()), 'no-turn.jpg': full(jpeg(exif=notes(None)), 1),
}
little = struct.pack('<2sHIH', b'II', 42, 8, 2) + struct.pack('<HHIHH', 0x112, 3, 1, 5, 0) + struct.pack('<HHII', 0x10e, 2, 9, 38) + b'\0' * 4 + b'ZQ words\0'
files['little.jpg'] = jpeg()[:2] + seg(0xe1, b'Exif\0\0' + little) + jpeg()[2:]
# The color space that only the Exif tells.
at = lambda n: struct.pack('>I', n)
wide = b'MM\0*' + at(8) + b'\0\1' + struct.pack('>HHII', 0x8769, 4, 1, 26) + at(0) + b'\0\2' + struct.pack('>HHIHH', 0xa001, 3, 1, 0xffff, 0) + struct.pack('>HHII', 0xa005, 4, 1, 56) + at(0) + b'\0\1' + struct.pack('>HHI4s', 1, 2, 4, b'R03\0') + at(0)
files['adobe-rgb.jpg'] = jpeg()[:2] + seg(0xe1, b'Exif\0\0' + wide) + jpeg()[2:]
chunk = lambda n, b: struct.pack('>I', len(b)) + n + b + struct.pack('>I', zlib.crc32(n + b))
def png(how, *more, late=()):
    f = io.BytesIO(); how.pop('img', img).save(f, 'PNG', **how); d = f.getvalue(); end = d.rindex(b'IEND') - 4
    return d[:33] + b''.join(chunk(*one) for one in more) + d[33:end] + b''.join(chunk(*one) for one in late) + d[end:] + b'ZQ behind'
text = PngImagePlugin.PngInfo(); text.add_text('Author', 'ZQ'); text.add_text('Comment', 'ZQ', zip=True); text.add_itxt('Title', 'ZQ')
clear = img.convert('RGBA'); clear.putalpha(77)
raw = b'Exif\0\0' + little
files.update({
    'full.png': png(dict(pnginfo=text, exif=notes(), icc_profile=icc, dpi=(300, 300)), (b'tIME', b'ZQ12345'), (b'prVt', b'ZQ'), (b'gAMA', struct.pack('>I', 45455)), late=((b'tEXt', b'End\0ZQ'),)),
    'late.png': png(dict(img=clear), late=((b'eXIf', notes().tobytes()[6:]),)), 'raw.png': png({}, (b'zTXt', b'Raw profile type exif\0\0' + zlib.compress(b'\nexif\n %d\n' % len(raw) + raw.hex().encode()))),
    'colors.png': png(dict(img=img.quantize(40), transparency=3, pnginfo=text)), 'xmp.png': png({}, (b'iTXt', b'XML:com.adobe.xmp\0\1\0\0\0' + zlib.compress(xmp % 8))),
})
def webp(**how):
    f = io.BytesIO(); how.pop('img', img).save(f, 'WEBP', **how); return f.getvalue()
def riff(data, *more):
    data += b''.join(n + struct.pack('<I', len(b)) + b + b'\0' * (len(b) % 2) for n, b in more)
    return data[:4] + struct.pack('<I', len(data) - 8) + data[8:] + b'ZQ'
files.update({
    'plain.webp': webp(), 'full.webp': riff(webp(img=clear, exif=notes(), xmp=xmp % 1, icc_profile=icc), (b'ZQzq', b'ZQ1')), 'lossless.webp': riff(webp(lossless=True), (b'NOTE', b'ZQ')),
    'xmp.webp': webp(xmp=xmp % 6), 'moves.webp': webp(save_all=True, append_images=[img.rotate(180)], exif=notes()),
})
# Broken ones: cut off, and with bytes that somebody else wrote.
for name in ['full.jpg', 'scans.jpg', 'starts.jpg', 'full.png', 'full.webp', 'moves.webp']:
    whole = files[name]; stem, kind = name.split('.')
    for n in range(MANY):
        part = bytearray(whole[:random.randrange(40, len(whole))] if n % 3 == 0 else whole)
        for _ in range(0 if n % 6 == 0 else random.choice([1, 2, 9])): part[random.randrange(12, len(part))] = random.choice([255, 0, 225, random.randrange(256)])
        if n % 5 == 0:
            spot = random.randrange(len(part) // 2, len(part)); part[spot:spot] = random.choice([seg(0xe1, b'Exif\0\0' + little), seg(0xfe, b'x' * 40), b'\xff\xd3', b'\xff\xff\xff'])
        files[f'broken-{stem}-{n}.{kind}'] = bytes(part)
for name, data in files.items(): open(name, 'wb').write(data)`;
const COMPARE = String.raw`
import json, sys, warnings
import numpy as np
import cv2
from PIL import Image, ImageOps
warnings.simplefilter('ignore')
def seen(path):
    said = {}
    try:
        with Image.open(path) as one:
            frames = []
            for n in range(getattr(one, 'n_frames', 1) if path.endswith('webp') else 1):
                if n: one.seek(n)
                frames.append(np.asarray(ImageOps.exif_transpose(one)).tobytes())
            said = {'pixels': hash(tuple(frames)), 'mode': one.mode, 'icc': hash(one.info.get('icc_profile')), 'dpi': str(one.info.get('dpi')), 'gamma': one.info.get('gamma'), 'clear': hash(str(one.info.get('transparency')))}
    except Exception as error: said = {'pixels': None}
    try: other = cv2.imread(path, cv2.IMREAD_COLOR)
    except cv2.error: other = None
    return said, None if other is None else hash(other.tobytes())
out = {}
for name in json.loads(sys.argv[1]):
    a, b = seen(name), seen('clean-' + name)
    if name.startswith('broken'): a[0].pop('dpi', 0), b[0].pop('dpi', 0)
    out[name] = [a[0]['pixels'] is not None, a[0] == b[0], a[1] is not None, a[1] == b[1]]
print(json.dumps(out))`;

describe.runIf(canTestDesk())('the copy of a photo without its notes', () => {
  const folder = mkdtempSync(join(tmpdir(), 'without-notes-')), python = (code: string, ...args: readonly string[]): string => execFileSync(join(deskEnv(), 'bin/python'), ['-c', code, ...args], { cwd: folder, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', OPENCV_LOG_LEVEL: 'SILENT' }, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1e8 });
  const clean = new Map<string, Buffer | null>();
  let said: Record<string, readonly [opens: boolean, same: boolean, opensThere: boolean, sameThere: boolean]> = {};
  beforeAll(async () => {
    python(MAKE.replace('MANY', process.env.NOTES_TRIES ?? '12'));
    for (const name of readdirSync(folder)) { clean.set(name, withoutNotes(readFileSync(join(folder, name)))); await copyWithoutNotes(join(folder, name), join(folder, `clean-${name}`)); }
    said = JSON.parse(python(COMPARE, JSON.stringify([...clean.keys()]))) as typeof said;
  }, 120_000);
  afterAll(() => { rmSync(folder, { recursive: true, force: true }); });
  const whole = (): readonly string[] => [...clean.keys()].filter((name) => !name.startsWith('broken-'));

  it('has no word of them left, from wherever in the file', () => {
    expect(whole().filter((name) => readFileSync(join(folder, name)).includes('ZQ')).length).toBeGreaterThan(14);
    expect(whole().filter((name) => { const left = clean.get(name); return !left || /ZQ|Anna|2026|ftyp/u.test(left.toString('latin1')); })).toEqual([]);
  });

  it('opens with the same pixels, colors, turn and dots', () => {
    expect(whole().filter((name) => !said[name]!.every(Boolean))).toEqual([]);
    const space = (bytes: Buffer): string => JSON.stringify(inspectEmbeddedColorTransform(bytes)), file = readFileSync(join(folder, 'adobe-rgb.jpg'));
    expect(space(clean.get('adobe-rgb.jpg')!)).toEqual(space(file));
    expect(space(file)).not.toEqual(space(readFileSync(join(folder, 'plain.jpg'))));
    // What has no notes stays byte for byte.
    for (const name of ['plain.jpg', 'plain.webp']) expect(clean.get(name)!.equals(readFileSync(join(folder, name)))).toBe(true);
  });

  it('opens a broken file as it was, or says that it is not sure of it', () => {
    const broken = [...clean.keys()].filter((name) => name.startsWith('broken-')), opening = broken.filter((name) => said[name]![0]);
    expect(opening.length).toBeGreaterThan(10);
    expect(opening.filter((name) => !said[name]![1])).toEqual([]);
  });

  it('says so of a kind that it cannot clean, and takes a large file', async () => {
    writeFileSync(join(folder, 'notes.tif'), 'II*\0 Anna');
    expect([withoutNotes(Buffer.from('II*\0 Anna')), withoutNotes(Buffer.alloc(0)), withoutNotes(Buffer.from([0xff, 0xd8])), await copyWithoutNotes(join(folder, 'notes.tif'), join(folder, 'copy.tif')), readFileSync(join(folder, 'copy.tif'), 'latin1')]).toEqual([null, null, Buffer.from([0xff, 0xd8]), false, 'II*\0 Anna']);
    // A film of 90 MB behind the end of a photo, as some phones write it.
    const photo = readFileSync(join(folder, 'full.jpg'));
    expect(withoutNotes(Buffer.concat([photo, Buffer.alloc(90_000_000, 0xff)]))!.equals(clean.get('full.jpg')!)).toBe(true);
  });
});

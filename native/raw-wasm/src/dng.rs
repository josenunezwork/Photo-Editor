//! DNG container reader: tags, tiles and strips to one sensor image, following the DNG 1.4 specification. It replaces
//! rawloader's DNG path, which ignores what real camera files rely on: LinearizationTable, per-position BlackLevel,
//! DefaultCrop, BaselineExposure, lens-shading GainMaps, calibration illuminants, monochrome sensors, big-endian and
//! packed samples. The result is a `RawImage`, so both demosaics develop it like any other camera's file.
//!
//! No panics on a damaged file: every read is bounds-checked and answers `Refusal::Damaged`.

use crate::ljpeg;
use rawloader::{Orientation, RawImage, RawImageData, CFA};

#[derive(Debug, PartialEq)]
pub(crate) enum Refusal {
    /// Cut short or inconsistent.
    Damaged,
    /// A sound DNG in a form this reader does not decode (lossy JPEG, JPEG XL, floating point, more than 3 planes).
    Unsupported,
    TooLarge,
}
use Refusal::{Damaged, Unsupported};

pub(crate) struct Dng {
    pub(crate) raw: RawImage,
    /// `BaselineExposure` in stops.
    pub(crate) exposure: f32,
}

#[derive(Clone, Copy)]
struct Entry {
    tag: u16,
    kind: u16,
    count: usize,
    at: usize,
}

struct Ifd(Vec<Entry>);

struct Tiff<'a> {
    data: &'a [u8],
    little: bool,
}

const D65: [f32; 3] = [0.950_47, 1.0, 1.088_83];

impl Tiff<'_> {
    fn u16(&self, at: usize) -> Option<u16> {
        let b: [u8; 2] = self.data.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(if self.little { u16::from_le_bytes(b) } else { u16::from_be_bytes(b) })
    }

    fn u32(&self, at: usize) -> Option<u32> {
        let b: [u8; 4] = self.data.get(at..at.checked_add(4)?)?.try_into().ok()?;
        Some(if self.little { u32::from_le_bytes(b) } else { u32::from_be_bytes(b) })
    }

    /// The directory at `at` and the offset of the next one.
    fn ifd(&self, at: usize) -> Option<(Ifd, usize)> {
        let n = self.u16(at)? as usize;
        let mut entries = Vec::with_capacity(n);
        for i in 0..n {
            let e = at + 2 + i * 12;
            let (tag, kind, count) = (self.u16(e)?, self.u16(e + 2)?, self.u32(e + 4)? as usize);
            let size = match kind {
                1 | 2 | 6 | 7 => 1,
                3 | 8 => 2,
                4 | 9 | 11 | 13 => 4,
                5 | 10 | 12 => 8,
                _ => continue,
            };
            let bytes = count.checked_mul(size)?;
            let value = if bytes <= 4 { e + 8 } else { self.u32(e + 8)? as usize };
            // An entry pointing outside the file is dropped; the tags that matter are then missing, which refuses.
            if value.checked_add(bytes).is_some_and(|end| end <= self.data.len()) {
                entries.push(Entry { tag, kind, count, at: value });
            }
        }
        Some((Ifd(entries), self.u32(at + 2 + n * 12).unwrap_or(0) as usize))
    }

    fn number(&self, entry: &Entry, i: usize) -> Option<f64> {
        if i >= entry.count {
            return None;
        }
        let at = entry.at;
        Some(match entry.kind {
            1 | 7 => *self.data.get(at + i)? as f64,
            3 => self.u16(at + i * 2)? as f64,
            8 => self.u16(at + i * 2)? as i16 as f64,
            4 | 13 => self.u32(at + i * 4)? as f64,
            9 => self.u32(at + i * 4)? as i32 as f64,
            11 => f32::from_bits(self.u32(at + i * 4)?) as f64,
            5 => self.u32(at + i * 8)? as f64 / self.u32(at + i * 8 + 4)? as f64,
            10 => self.u32(at + i * 8)? as i32 as f64 / self.u32(at + i * 8 + 4)? as i32 as f64,
            _ => return None,
        })
    }

    fn numbers(&self, ifd: &Ifd, tag: u16) -> Option<Vec<f64>> {
        let entry = ifd.0.iter().find(|e| e.tag == tag)?;
        (0..entry.count).map(|i| self.number(entry, i).filter(|v| v.is_finite())).collect()
    }

    fn first(&self, ifd: &Ifd, tag: u16) -> Option<usize> {
        self.numbers(ifd, tag)?.first().filter(|v| **v >= 0.0).map(|v| *v as usize)
    }
}

/// IFD0 and the directory of the full-size sensor image (`NewSubfileType` 0 and a sensor photometric).
fn directories(tiff: &Tiff) -> Option<(Ifd, Option<Ifd>)> {
    let (root, mut next) = tiff.ifd(tiff.u32(4)? as usize)?;
    let is_sensor = |ifd: &Ifd| {
        tiff.first(ifd, 254).unwrap_or(0) == 0 && matches!(tiff.first(ifd, 262), Some(32803 | 34892))
    };
    let mut sensor = None;
    for at in tiff.numbers(&root, 330).unwrap_or_default().into_iter().take(16) {
        if let Some((ifd, _)) = tiff.ifd(at as usize) {
            if sensor.is_none() && is_sensor(&ifd) {
                sensor = Some(ifd);
            }
        }
    }
    for _ in 0..16 {
        if sensor.is_some() || next == 0 {
            break;
        }
        let Some((ifd, after)) = tiff.ifd(next) else { break };
        next = after;
        if is_sensor(&ifd) {
            sensor = Some(ifd);
        }
    }
    Some((root, sensor))
}

pub(crate) fn is_dng(data: &[u8]) -> bool {
    tiff_of(data).and_then(|tiff| tiff.ifd(tiff.u32(4)? as usize)).is_some_and(|(root, _)| root.0.iter().any(|e| e.tag == 50706))
}

fn tiff_of(data: &[u8]) -> Option<Tiff<'_>> {
    match data.get(..4)? {
        [0x49, 0x49, 42, 0] => Some(Tiff { data, little: true }),
        [0x4d, 0x4d, 0, 42] => Some(Tiff { data, little: false }),
        _ => None,
    }
}

pub(crate) fn read(data: &[u8], max_pixels: u64) -> Result<Dng, Refusal> {
    let tiff = tiff_of(data).ok_or(Damaged)?;
    let (root, sensor) = directories(&tiff).ok_or(Damaged)?;
    // Some cameras keep the sensor image in IFD0 itself.
    let ifd = match &sensor {
        Some(ifd) => ifd,
        None if matches!(tiff.first(&root, 262), Some(32803 | 34892)) => &root,
        None => return Err(Unsupported),
    };
    let width = tiff.first(ifd, 256).ok_or(Damaged)?;
    let height = tiff.first(ifd, 257).ok_or(Damaged)?;
    let planes = tiff.first(ifd, 277).unwrap_or(1);
    let bits = tiff.first(ifd, 258).ok_or(Damaged)?;
    if width == 0 || height == 0 {
        return Err(Damaged);
    }
    if width as u64 * height as u64 > max_pixels {
        return Err(Refusal::TooLarge);
    }
    let mosaic = tiff.first(ifd, 262) == Some(32803);
    if !(planes == 1 || (planes == 3 && !mosaic)) || !(8..=16).contains(&bits) || tiff.first(ifd, 339).unwrap_or(1) != 1
        || (planes > 1 && tiff.first(ifd, 284).unwrap_or(1) != 1) {
        return Err(Unsupported);
    }
    let mut samples = unpack(&tiff, ifd, width, height, planes, bits)?;

    let area = tiff.numbers(ifd, 50829).map(|v| v.iter().map(|x| *x as usize).collect::<Vec<_>>());
    let [top, left, bottom, right] = match area.as_deref() {
        Some(&[t, l, b, r]) if t < b && l < r && b <= height && r <= width => [t, l, b, r],
        Some(_) => return Err(Damaged),
        None => [0, 0, height, width],
    };
    let cfa = if mosaic { sensor_cfa(&tiff, ifd, top, left)? } else { CFA::new("") };
    let (black, white) = linearize(&tiff, ifd, &mut samples, Layout { width, planes, bits, area: [top, left, bottom, right] })?;
    let crops = default_crop(&tiff, ifd, [top, left, bottom, right], width, height);
    let monochrome = planes == 1 && !mosaic;
    let matrix = if monochrome { None } else { color_matrix(&tiff, &root) };
    let text = |tag| root.0.iter().find(|e: &&Entry| e.tag == tag && e.kind == 2)
        .and_then(|e| data.get(e.at..e.at + e.count))
        .map(|b| String::from_utf8_lossy(b).trim_end_matches(['\0', ' ']).to_string()).unwrap_or_default();
    let raw = RawImage {
        make: text(271),
        model: text(272),
        clean_make: text(271),
        clean_model: text(272),
        width,
        height,
        cpp: planes,
        wb_coeffs: if monochrome { [1.0, 1.0, 1.0, f32::NAN] } else { white_balance(&tiff, &root, matrix.as_ref()) },
        whitelevels: [white; 4],
        blacklevels: [black; 4],
        // No matrix: the camera space is taken as sRGB (the develop step turns a zero matrix into the identity).
        xyz_to_cam: matrix.map_or([[0.0; 3]; 4], |m| [m[0], m[1], m[2], [0.0; 3]]),
        cfa,
        crops,
        blackareas: Vec::new(),
        orientation: Orientation::from_u16(tiff.first(&root, 274).unwrap_or(1) as u16),
        data: RawImageData::Integer(samples),
    };
    let exposure = tiff.numbers(&root, 50730).and_then(|v| v.first().copied()).unwrap_or(0.0).clamp(-4.0, 4.0) as f32;
    Ok(Dng { raw, exposure })
}

/// All tiles or strips, decoded into one `width * planes` by `height` image.
fn unpack(tiff: &Tiff, ifd: &Ifd, width: usize, height: usize, planes: usize, bits: usize) -> Result<Vec<u16>, Refusal> {
    let compression = tiff.first(ifd, 259).unwrap_or(1);
    if compression != 1 && compression != 7 {
        return Err(Unsupported);
    }
    let tiled = tiff.first(ifd, 322).is_some();
    let (block_w, block_h) = if tiled {
        (tiff.first(ifd, 322).ok_or(Damaged)?, tiff.first(ifd, 323).ok_or(Damaged)?)
    } else {
        (width, tiff.first(ifd, 278).unwrap_or(height).min(height))
    };
    // A tile may overhang the image, by less than its own size.
    if block_w == 0 || block_h == 0 || block_w > width + 65_535 || block_h > height + 65_535 {
        return Err(Damaged);
    }
    let offsets = tiff.numbers(ifd, if tiled { 324 } else { 273 }).ok_or(Damaged)?;
    let lengths = tiff.numbers(ifd, if tiled { 325 } else { 279 }).ok_or(Damaged)?;
    let columns = width.div_ceil(block_w);
    if offsets.len() < columns * height.div_ceil(block_h) || lengths.len() < columns * height.div_ceil(block_h) {
        return Err(Damaged);
    }
    let stride = width * planes;
    let mut out = vec![0u16; stride * height];
    for index in 0..columns * height.div_ceil(block_h) {
        let (x0, y0) = (index % columns * block_w, index / columns * block_h);
        // Strips end with the image; tiles are always whole.
        let rows = if tiled { block_h } else { block_h.min(height - y0) };
        let (offset, length) = (offsets[index] as usize, lengths[index] as usize);
        let bytes = offset.checked_add(length).and_then(|end| tiff.data.get(offset..end)).ok_or(Damaged)?;
        let block_stride = block_w * planes;
        let used = block_stride.min(stride - x0 * planes);
        let kept = rows.min(height - y0);
        if compression == 7 {
            let decoded = ljpeg::decode(bytes, block_stride * rows).ok_or(Damaged)?;
            for y in 0..kept {
                let to = (y0 + y) * stride + x0 * planes;
                out[to..to + used].copy_from_slice(&decoded[y * block_stride..y * block_stride + used]);
            }
        } else {
            let row_bytes = (block_stride * bits).div_ceil(8);
            if bytes.len() < row_bytes * kept {
                return Err(Damaged);
            }
            for y in 0..kept {
                let to = (y0 + y) * stride + x0 * planes;
                unpack_row(&bytes[y * row_bytes..(y + 1) * row_bytes], bits, tiff.little, &mut out[to..to + used]);
            }
        }
    }
    Ok(out)
}

/// 16-bit samples follow the file's byte order; narrower ones are packed from the high bit down in either order.
fn unpack_row(bytes: &[u8], bits: usize, little: bool, out: &mut [u16]) {
    if bits == 16 {
        for (value, pair) in out.iter_mut().zip(bytes.chunks_exact(2)) {
            *value = if little { u16::from_le_bytes([pair[0], pair[1]]) } else { u16::from_be_bytes([pair[0], pair[1]]) };
        }
        return;
    }
    let (mut hold, mut count, mut at) = (0u32, 0usize, 0usize);
    for value in out {
        while count < bits {
            hold = hold << 8 | bytes[at] as u32;
            at += 1;
            count += 8;
        }
        count -= bits;
        *value = (hold >> count & ((1 << bits) - 1)) as u16;
    }
}

/// The colour filter pattern in sensor coordinates. A DNG gives it from the active area's corner, the develop step reads
/// it from the sensor's, so an odd margin shifts it.
fn sensor_cfa(tiff: &Tiff, ifd: &Ifd, top: usize, left: usize) -> Result<CFA, Refusal> {
    let pattern = tiff.numbers(ifd, 33422).ok_or(Damaged)?;
    let dim = tiff.numbers(ifd, 33421).unwrap_or_else(|| vec![2.0, 2.0]);
    let (rows, columns) = (dim[0] as usize, *dim.get(1).unwrap_or(&0.0) as usize);
    // 2x2 Bayer and 6x6 X-Trans; CFALayout 1 is the square grid.
    if !matches!((rows, columns), (2, 2) | (6, 6)) || tiff.first(ifd, 50711).unwrap_or(1) != 1 {
        return Err(Unsupported);
    }
    if pattern.len() != rows * columns {
        return Err(Damaged);
    }
    let mut name = String::new();
    for value in &pattern {
        name.push(match *value as u32 { 0 => 'R', 1 => 'G', 2 => 'B', _ => return Err(Unsupported) });
    }
    let cfa = CFA::new(&name);
    let (dx, dy) = ((columns - left % columns) % columns, (rows - top % rows) % rows);
    Ok(if dx == 0 && dy == 0 { cfa } else { cfa.shift(dx, dy) })
}

struct Layout {
    width: usize,
    planes: usize,
    bits: usize,
    /// Active area: top, left, bottom, right.
    area: [usize; 4],
}

/// One lens-shading map (opcode 9 of `OpcodeList2`), in active-area coordinates.
struct GainMap {
    area: [usize; 4],
    pitch: [usize; 2],
    first_plane: usize,
    plane_count: usize,
    points: [usize; 2],
    spacing: [f64; 2],
    origin: [f64; 2],
    map_planes: usize,
    gains: Vec<f32>,
}

/// Applies the linearization table, per-position black levels and gain maps in place, and returns the one black and white
/// level the samples then have. A file with one black level and neither of the others keeps its samples untouched.
fn linearize(tiff: &Tiff, ifd: &Ifd, samples: &mut [u16], layout: Layout) -> Result<(u16, u16), Refusal> {
    let Layout { width, planes, bits, area: [top, left, bottom, right] } = layout;
    let table = tiff.numbers(ifd, 50712).filter(|t| !t.is_empty());
    let white = tiff.first(ifd, 50717).unwrap_or((1 << bits) - 1).min(65_535);
    let blacks = tiff.numbers(ifd, 50714).filter(|b| !b.is_empty()).unwrap_or_else(|| vec![0.0]);
    let repeat = tiff.numbers(ifd, 50713).unwrap_or_else(|| vec![1.0, 1.0]);
    let (rows, columns) = (repeat[0] as usize, *repeat.get(1).unwrap_or(&1.0) as usize);
    let maps = gain_maps(tiff, ifd)?;
    let uniform = blacks.iter().all(|b| *b == blacks[0]);
    if blacks.iter().any(|b| *b >= white as f64) {
        return Err(Damaged);
    }
    if !uniform && (rows == 0 || columns == 0 || blacks.len() != rows * columns * planes) {
        return Err(Damaged);
    }
    if table.is_none() && uniform && maps.is_empty() {
        return Ok((blacks[0].max(0.0) as u16, white as u16));
    }
    let table: Option<Vec<f32>> = table.map(|t| t.iter().map(|v| *v as f32).collect());
    let stride = width * planes;
    let mut row_gains = vec![1.0f32; (right - left) * planes];
    for y in top..bottom {
        let row = y - top;
        row_gains.fill(1.0);
        for map in &maps {
            map.multiply_row(row, right - left, bottom - top, planes, &mut row_gains);
        }
        for x in 0..right - left {
            for plane in 0..planes {
                let black = if uniform { blacks[0] } else { blacks[((row % rows) * columns + x % columns) * planes + plane] } as f32;
                let sample = &mut samples[y * stride + (left + x) * planes + plane];
                let value = match &table {
                    Some(t) => t[(*sample as usize).min(t.len() - 1)],
                    None => *sample as f32,
                };
                let level = (value - black) / (white as f32 - black) * row_gains[x * planes + plane];
                *sample = (level.clamp(0.0, 1.0) * 65_535.0 + 0.5) as u16;
            }
        }
    }
    Ok((0, 65_535))
}

/// The gain maps of `OpcodeList2`. Opcodes are big-endian in either file order. Every other opcode of the list refines
/// the image (defects, lens geometry) without being needed to show it, so it is skipped.
fn gain_maps(tiff: &Tiff, ifd: &Ifd) -> Result<Vec<GainMap>, Refusal> {
    let Some(list) = ifd.0.iter().find(|e| e.tag == 51009) else { return Ok(Vec::new()) };
    let list = tiff.data.get(list.at..list.at + list.count).ok_or(Damaged)?;
    let int = |b: &[u8], at: usize| b.get(at..at + 4).map(|v| u32::from_be_bytes([v[0], v[1], v[2], v[3]]) as usize).ok_or(Damaged);
    let double = |b: &[u8], at: usize| b.get(at..at + 8).and_then(|v| v.try_into().ok()).map(f64::from_be_bytes)
        .filter(|v: &f64| v.is_finite()).ok_or(Damaged);
    let mut maps = Vec::new();
    let mut at = 4usize;
    for _ in 0..int(list, 0)?.min(256) {
        let (id, length) = (int(list, at)?, int(list, at + 12)?);
        let body = (at + 16).checked_add(length).and_then(|end| list.get(at + 16..end)).ok_or(Damaged)?;
        at += 16 + length;
        if id != 9 {
            continue;
        }
        let points = [int(body, 32)?, int(body, 36)?];
        let map_planes = int(body, 72)?;
        let n = points[0].checked_mul(points[1]).and_then(|n| n.checked_mul(map_planes)).ok_or(Damaged)?;
        let bytes = n.checked_mul(4).and_then(|size| body.get(76..76 + size)).ok_or(Damaged)?;
        let map = GainMap {
            area: [int(body, 0)?, int(body, 4)?, int(body, 8)?, int(body, 12)?],
            first_plane: int(body, 16)?,
            plane_count: int(body, 20)?,
            pitch: [int(body, 24)?, int(body, 28)?],
            points,
            spacing: [double(body, 40)?, double(body, 48)?],
            origin: [double(body, 56)?, double(body, 64)?],
            map_planes,
            gains: bytes.chunks_exact(4).map(|v| f32::from_be_bytes([v[0], v[1], v[2], v[3]])).collect(),
        };
        if n == 0 || map.pitch.contains(&0) || map.gains.iter().any(|g| !g.is_finite() || *g < 0.0) {
            return Err(Damaged);
        }
        maps.push(map);
    }
    Ok(maps)
}

impl GainMap {
    /// Multiplies one active-area row by the map, interpolated between its points (positions are fractions of the area).
    fn multiply_row(&self, row: usize, width: usize, height: usize, planes: usize, gains: &mut [f32]) {
        let [top, left, bottom, right] = self.area;
        if row < top || row >= bottom || (row - top) % self.pitch[0] != 0 {
            return;
        }
        let place = |position: usize, size: usize, axis: usize| {
            let last = self.points[axis] - 1;
            let spacing = if self.spacing[axis] > 0.0 { self.spacing[axis] } else { 1.0 };
            let p = (((position as f64 + 0.5) / size as f64 - self.origin[axis]) / spacing).clamp(0.0, last as f64);
            let i = (p as usize).min(last);
            (i, (i + 1).min(last), (p - i as f64) as f32)
        };
        let (v0, v1, fv) = place(row, height, 0);
        for x in (left..right.min(width)).step_by(self.pitch[1]) {
            let (h0, h1, fh) = place(x, width, 1);
            for plane in self.first_plane..(self.first_plane + self.plane_count).min(planes) {
                let map_plane = (plane - self.first_plane).min(self.map_planes - 1);
                let at = |v: usize, h: usize| self.gains[(v * self.points[1] + h) * self.map_planes + map_plane];
                let upper = at(v0, h0) * (1.0 - fh) + at(v0, h1) * fh;
                let lower = at(v1, h0) * (1.0 - fh) + at(v1, h1) * fh;
                gains[x * planes + plane] *= upper * (1.0 - fv) + lower * fv;
            }
        }
    }
}

/// Margins (top, right, bottom, left) that leave the picture the camera shows: `DefaultCrop` inside the active area.
fn default_crop(tiff: &Tiff, ifd: &Ifd, [top, left, bottom, right]: [usize; 4], width: usize, height: usize) -> [usize; 4] {
    let active = [top, width - right, height - bottom, left];
    let (Some(origin), Some(size)) = (tiff.numbers(ifd, 50719), tiff.numbers(ifd, 50720)) else { return active };
    let (&[ox, oy], &[w, h]) = (origin.as_slice(), size.as_slice()) else { return active };
    let (ox, oy, w, h) = (ox.round() as usize, oy.round() as usize, w.round() as usize, h.round() as usize);
    if w == 0 || h == 0 || left + ox + w > right || top + oy + h > bottom {
        return active;
    }
    [top + oy, width - (left + ox + w), height - (top + oy + h), left + ox]
}

/// XYZ-to-camera for the calibration light nearest daylight. Which of the two is daylight is the camera's choice, so the
/// second is not assumed to be.
fn color_matrix(tiff: &Tiff, root: &Ifd) -> Option<[[f32; 3]; 3]> {
    let kelvin = |tag: u16, missing: f64| match tiff.first(root, tag) {
        Some(3 | 17) => 2856.0,
        Some(24) => 3200.0,
        Some(2 | 14 | 15 | 16) => 4000.0,
        Some(23) => 5000.0,
        Some(1 | 4 | 9 | 13 | 18 | 20) => 5500.0,
        Some(10 | 12 | 19 | 21) => 6500.0,
        Some(11 | 22) => 7500.0,
        _ => missing,
    };
    let read = |tag: u16| {
        let v = tiff.numbers(root, tag)?;
        (v.len() == 9).then(|| [0, 1, 2].map(|r: usize| [0, 1, 2].map(|c: usize| v[r * 3 + c] as f32)))
    };
    match (read(50721), read(50722)) {
        (Some(a), Some(b)) => {
            let far = |k: f64| (1.0 / k - 1.0 / 6500.0f64).abs();
            Some(if far(kelvin(50778, 2856.0)) < far(kelvin(50779, 6500.0)) { a } else { b })
        }
        (a, b) => b.or(a),
    }
}

/// Camera multipliers from `AsShotNeutral`, or from `AsShotWhiteXY`, or for daylight when the file gives neither.
fn white_balance(tiff: &Tiff, root: &Ifd, matrix: Option<&[[f32; 3]; 3]>) -> [f32; 4] {
    let inverse = |n: [f32; 3]| n.iter().all(|v| *v > 0.0).then(|| [1.0 / n[0], 1.0 / n[1], 1.0 / n[2], f32::NAN]);
    if let Some(&[r, g, b]) = tiff.numbers(root, 50728).as_deref() {
        if let Some(wb) = inverse([r as f32, g as f32, b as f32]) {
            return wb;
        }
    }
    let light = match tiff.numbers(root, 50729).as_deref() {
        Some(&[x, y]) if y > 0.0 => [(x / y) as f32, 1.0, ((1.0 - x - y) / y) as f32],
        _ => D65,
    };
    matrix.and_then(|m| inverse([0, 1, 2].map(|r: usize| (0..3).map(|c| m[r][c] * light[c]).sum()))).unwrap_or([1.0, 1.0, 1.0, f32::NAN])
}

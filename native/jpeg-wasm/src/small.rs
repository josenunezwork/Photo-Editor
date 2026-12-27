//! The browser export's JPEG: 4:4:4, the same Annex K tables scaled by quality as `jpeg-encoder`, but smaller at the
//! same look. Three things save the bytes: a lone faint coefficient that costs more bits than it gives is dropped
//! (`worth`), a run of pure white or black may overshoot where the decoder clips it anyway (`soften`), and the
//! coefficients go into progressive scans (or one scan) with Huffman tables made for this picture.
//!
//! Coefficients are kept as a list of the nonzero ones, so memory and every pass grow with the detail, not the pixels.

use core::arch::wasm32::*;

const ZIGZAG: [u8; 64] = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const LUMA: [u8; 64] = [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const CHROMA: [u8; 64] = [
    17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

/// What the encoder is steered by; `for_quality` is what ships.
#[derive(Clone, Copy)]
pub struct Settings {
    /// How dear a bit is against an error, for light and for color.
    pub bit_light: f32,
    pub bit_color: f32,
    /// Steps of the color table against Annex K, at the broadest and at the finest detail.
    pub color_broad: f32,
    pub color_fine: f32,
    pub light_fine: f32,
    pub soften: bool,
    /// Bits of the light and of the color coefficients that wait for a later scan.
    pub low_light: u32,
    pub low_color: u32,
}

impl Settings {
    #[cfg(feature = "tune")]
    pub fn tuned(v: &[f32; 8]) -> Self {
        Settings { bit_light: v[0], bit_color: v[1], color_broad: v[2], color_fine: v[3], light_fine: v[4], soften: v[5] > 0.0, low_light: v[6] as u32, low_color: v[7] as u32 }
    }

    pub fn for_quality(_quality: u8) -> Self {
        Settings { bit_light: 0.05, bit_color: 0.05, color_broad: 1.0, color_fine: 1.0, light_fine: 1.0, soften: true, low_light: 1, low_color: 0 }
    }
}

/// One component: its DC values, and for each block the nonzero others in zigzag order.
struct Plane {
    dc: Vec<i16>,
    count: Vec<u8>,
    place: Vec<u8>,
    value: Vec<i16>,
}

struct Table {
    /// Step of each coefficient in natural order, as written into the file.
    step: [u16; 64],
    scale: [f32; 64],
    bit: f32,
}

fn table(base: &[u8; 64], quality: u8, bit: f32, broad: f32, fine: f32, limit: u16) -> Table {
    let q = quality as u32;
    let percent = if q < 50 { 5000 / q } else { 200 - 2 * q };
    const AAN: [f32; 8] = [1.0, 1.387_039_9, 1.306_563, 1.175_875_6, 1.0, 0.785_694_96, 0.541_196_1, 0.275_899_38];
    let mut out = Table { step: [0; 64], scale: [0.0; 64], bit };
    for i in 0..64 {
        let (u, v) = (i % 8, i / 8);
        let far = ((u * u + v * v) as f32).sqrt() / 9.899_495;
        let bend = broad + (fine - broad) * far;
        let step = (((base[i] as u32 * percent) as f32 * bend + 50.0) / 100.0) as u32;
        out.step[i] = step.clamp(1, limit as u32) as u16;
        out.scale[i] = 1.0 / (out.step[i] as f32 * AAN[u] * AAN[v] * 8.0);
    }
    out
}

#[inline(always)]
unsafe fn transpose4(a: v128, b: v128, c: v128, d: v128) -> [v128; 4] {
    let ab_low = i32x4_shuffle::<0, 4, 1, 5>(a, b);
    let ab_high = i32x4_shuffle::<2, 6, 3, 7>(a, b);
    let cd_low = i32x4_shuffle::<0, 4, 1, 5>(c, d);
    let cd_high = i32x4_shuffle::<2, 6, 3, 7>(c, d);
    [
        i64x2_shuffle::<0, 2>(ab_low, cd_low),
        i64x2_shuffle::<1, 3>(ab_low, cd_low),
        i64x2_shuffle::<0, 2>(ab_high, cd_high),
        i64x2_shuffle::<1, 3>(ab_high, cd_high),
    ]
}

/// `m[row][half]`, the eight rows of a block in two halves each.
type Block = [[v128; 2]; 8];

#[inline(always)]
unsafe fn transpose(m: &Block) -> Block {
    let a = transpose4(m[0][0], m[1][0], m[2][0], m[3][0]);
    let b = transpose4(m[0][1], m[1][1], m[2][1], m[3][1]);
    let c = transpose4(m[4][0], m[5][0], m[6][0], m[7][0]);
    let d = transpose4(m[4][1], m[5][1], m[6][1], m[7][1]);
    [[a[0], c[0]], [a[1], c[1]], [a[2], c[2]], [a[3], c[3]], [b[0], d[0]], [b[1], d[1]], [b[2], d[2]], [b[3], d[3]]]
}

/// Arai, Agui and Nakajima down the columns; `Table::scale` takes their factors out again.
#[inline(always)]
unsafe fn dct_down(m: &mut Block) {
    let k = |v: f32| f32x4_splat(v);
    for half in 0..2 {
        let at = |row: usize| m[row][half];
        let (s0, d0) = (f32x4_add(at(0), at(7)), f32x4_sub(at(0), at(7)));
        let (s1, d1) = (f32x4_add(at(1), at(6)), f32x4_sub(at(1), at(6)));
        let (s2, d2) = (f32x4_add(at(2), at(5)), f32x4_sub(at(2), at(5)));
        let (s3, d3) = (f32x4_add(at(3), at(4)), f32x4_sub(at(3), at(4)));
        let (e0, e3) = (f32x4_add(s0, s3), f32x4_sub(s0, s3));
        let (e1, e2) = (f32x4_add(s1, s2), f32x4_sub(s1, s2));
        let z1 = f32x4_mul(f32x4_add(e2, e3), k(0.707_106_77));
        m[0][half] = f32x4_add(e0, e1);
        m[4][half] = f32x4_sub(e0, e1);
        m[2][half] = f32x4_add(e3, z1);
        m[6][half] = f32x4_sub(e3, z1);
        let (o0, o1, o2) = (f32x4_add(d3, d2), f32x4_add(d2, d1), f32x4_add(d1, d0));
        let z5 = f32x4_mul(f32x4_sub(o0, o2), k(0.382_683_43));
        let z2 = f32x4_add(f32x4_mul(o0, k(0.541_196_1)), z5);
        let z4 = f32x4_add(f32x4_mul(o2, k(1.306_563)), z5);
        let z3 = f32x4_mul(o1, k(0.707_106_77));
        let (z11, z13) = (f32x4_add(d0, z3), f32x4_sub(d0, z3));
        m[5][half] = f32x4_add(z13, z2);
        m[3][half] = f32x4_sub(z13, z2);
        m[1][half] = f32x4_add(z11, z4);
        m[7][half] = f32x4_sub(z11, z4);
    }
}

/// Bits a lone small coefficient takes after `run` zeros, about, in tables made for the picture.
const fn run_bits() -> [f32; 64] {
    let mut out = [0.0; 64];
    let mut run = 0;
    while run < 64 {
        out[run] = 3.0 + if run < 16 { run as f32 * 0.55 } else { 8.8 + (run - 16) as f32 * 0.2 };
        run += 1;
    }
    out
}
const RUN_BITS: [f32; 64] = run_bits();

impl Plane {
    fn new(blocks: usize) -> Self {
        Plane { dc: Vec::with_capacity(blocks), count: Vec::with_capacity(blocks), place: Vec::with_capacity(blocks * 4), value: Vec::with_capacity(blocks * 4) }
    }

    /// Transforms and rounds one block of samples (0 in the middle).
    #[inline(always)]
    unsafe fn push(&mut self, block: &mut Block, table: &Table) {
        dct_down(block);
        *block = transpose(block);
        dct_down(block);
        *block = transpose(block);
        let mut exact = [0f32; 64];
        let mut rounded = [0i16; 64];
        let mut there = 0u64;
        for row in 0..8 {
            let mut whole = [i32x4_splat(0); 2];
            for half in 0..2 {
                let at = row * 8 + half * 4;
                let v = f32x4_mul(block[row][half], v128_load(table.scale.as_ptr().add(at) as *const v128));
                v128_store(exact.as_mut_ptr().add(at) as *mut v128, v);
                whole[half] = i32x4_trunc_sat_f32x4(f32x4_nearest(v));
            }
            let narrow = i16x8_max(i16x8_min(i16x8_narrow_i32x4(whole[0], whole[1]), i16x8_splat(1023)), i16x8_splat(-1023));
            v128_store(rounded.as_mut_ptr().add(row * 8) as *mut v128, narrow);
            there |= ((!i16x8_bitmask(i16x8_eq(narrow, i16x8_splat(0))) & 0xff) as u64) << (row * 8);
        }
        self.dc.push(rounded[0]);
        let mut left = there & !1;
        let mut zigzag = 0u64;
        while left != 0 {
            zigzag |= 1 << PLACE[left.trailing_zeros() as usize];
            left &= left - 1;
        }
        let (mut count, mut before) = (0u8, 0usize);
        while zigzag != 0 {
            let place = zigzag.trailing_zeros() as usize;
            zigzag &= zigzag - 1;
            let natural = ZIGZAG[place] as usize;
            let (mut value, size) = (rounded[natural], exact[natural].abs());
            // One step less: the error it adds, against the bits it saves.
            let whole = value.unsigned_abs() as f32;
            let bits = if whole == 1.0 { RUN_BITS[place - before - 1] } else if (value.unsigned_abs()).is_power_of_two() { 1.5 } else { 0.4 };
            if 2.0 * (size - whole) + 1.0 < table.bit * bits {
                value -= value.signum();
                if value == 0 {
                    continue;
                }
            }
            self.place.push(place as u8);
            self.value.push(value);
            count += 1;
            before = place;
        }
        self.count.push(count);
    }
}

const fn places() -> [u8; 64] {
    let mut out = [0u8; 64];
    let mut i = 0;
    while i < 64 {
        out[ZIGZAG[i] as usize] = i as u8;
        i += 1;
    }
    out
}
const PLACE: [u8; 64] = places();

/// Where part of a block is pure white (or black) and part is not, the white may swing a little past white: the decoder
/// cuts it off there, and the swing is what the edge beside it needs. As MozJPEG does it, along the zigzag.
#[inline(always)]
unsafe fn soften(block: &mut Block, dc_step: u16) {
    let white = f32x4_splat(126.5);
    let mut mask = 0u64;
    for row in 0..8 {
        mask |= ((i32x4_bitmask(f32x4_gt(block[row][0], white)) | i32x4_bitmask(f32x4_gt(block[row][1], white)) << 4) as u64) << (row * 8);
    }
    if mask == 0 || mask == u64::MAX {
        return;
    }
    let mut flat = [0f32; 64];
    let mut sum = 0.0;
    for row in 0..8 {
        v128_store(flat.as_mut_ptr().add(row * 8) as *mut v128, block[row][0]);
        v128_store(flat.as_mut_ptr().add(row * 8 + 4) as *mut v128, block[row][1]);
    }
    for v in flat {
        sum += v;
    }
    let whites = mask.count_ones() as f32;
    let top = 127.0;
    let most = 31.0f32.min(2.0 * dc_step as f32).min((top * 64.0 - sum) / whites);
    if most <= 0.0 {
        return;
    }
    let sample = |flat: &[f32; 64], n: i32| flat[ZIGZAG[n.clamp(0, 63) as usize] as usize];
    let mut n = 0i32;
    while n < 64 {
        if mask >> ZIGZAG[n as usize] & 1 == 0 {
            n += 1;
            continue;
        }
        let start = n;
        while n < 64 && mask >> ZIGZAG[n as usize] & 1 == 1 {
            n += 1;
        }
        let end = n;
        // How steeply the picture climbs into the white from either side.
        let mut up = (top - sample(&flat, start - 1)).max(sample(&flat, start - 1) - sample(&flat, start - 2));
        let mut down = (top - sample(&flat, end)).max(sample(&flat, end) - sample(&flat, end + 1));
        if start == 0 {
            up = down;
        }
        if end == 64 {
            down = up;
        }
        let length = (end - start) as f32;
        let (up, down) = (up * length, -down * length);
        let step = 1.0 / (length + 1.0);
        for i in start..end {
            let t = (i - start + 1) as f32 * step;
            let (t2, t3) = (t * t, t * t * t);
            let swing = top + (t3 - 2.0 * t2 + t) * up + (t3 - t2) * down;
            flat[ZIGZAG[i as usize] as usize] = swing.ceil().clamp(top, top + most);
        }
    }
    for row in 0..8 {
        block[row][0] = v128_load(flat.as_ptr().add(row * 8) as *const v128);
        block[row][1] = v128_load(flat.as_ptr().add(row * 8 + 4) as *const v128);
    }
}

/// Eight pixels of RGBA to light and the two colors.
#[inline(always)]
unsafe fn convert(at: *const u8, light: &mut [v128; 2], blue: &mut [v128; 2], red: &mut [v128; 2]) {
    for half in 0..2 {
        let px = v128_load(at.add(half * 16) as *const v128);
        let byte = u32x4_splat(255);
        let r = f32x4_convert_i32x4(v128_and(px, byte));
        let g = f32x4_convert_i32x4(v128_and(u32x4_shr(px, 8), byte));
        let b = f32x4_convert_i32x4(v128_and(u32x4_shr(px, 16), byte));
        let mix = |x: f32, y: f32, z: f32| f32x4_add(f32x4_add(f32x4_mul(r, f32x4_splat(x)), f32x4_mul(g, f32x4_splat(y))), f32x4_mul(b, f32x4_splat(z)));
        light[half] = f32x4_sub(mix(0.299, 0.587, 0.114), f32x4_splat(128.0));
        blue[half] = mix(-0.168_735_89, -0.331_264_11, 0.5);
        red[half] = mix(0.5, -0.418_687_59, -0.081_312_41);
    }
}

struct Bits<'a> {
    out: &'a mut Vec<u8>,
    held: u64,
    count: u32,
}

impl Bits<'_> {
    #[inline(always)]
    fn put(&mut self, value: u32, bits: u32) {
        self.held = self.held << bits | value as u64;
        self.count += bits;
        while self.count >= 8 {
            self.count -= 8;
            let byte = (self.held >> self.count) as u8;
            self.out.push(byte);
            if byte == 0xff {
                self.out.push(0);
            }
        }
    }

    fn finish(mut self) {
        if self.count > 0 {
            let fill = 8 - self.count;
            self.put((1 << fill) - 1, fill);
        }
    }
}

/// A scan is walked twice by the same code: once to count its symbols, once to write them.
trait Sink {
    fn symbol(&mut self, table: usize, symbol: u8);
    fn bits(&mut self, value: u32, bits: u32);
}

/// Tables 0 and 1 are for the DC values of light and color, 2 and 3 for everything else.
const AC: usize = 2;
struct Counting([[u32; 257]; 4]);
impl Sink for Counting {
    #[inline(always)]
    fn symbol(&mut self, table: usize, symbol: u8) {
        self.0[table][symbol as usize] += 1;
    }
    #[inline(always)]
    fn bits(&mut self, _: u32, _: u32) {}
}

struct Huffman {
    lengths: [u8; 16],
    symbols: Vec<u8>,
    code: [(u16, u8); 256],
}

/// Annex K.2 with K.3's cut to 16 bits: the shortest codes for these counts, none of them all ones.
fn huffman(counts: &[u32; 257]) -> Huffman {
    if counts.iter().all(|&count| count == 0) {
        return Huffman { lengths: [0; 16], symbols: Vec::new(), code: [(0, 0); 256] };
    }
    let mut freq = *counts;
    freq[256] = 1;
    let mut size = [0u32; 257];
    let mut next = [usize::MAX; 257];
    loop {
        let (mut a, mut b) = (usize::MAX, usize::MAX);
        for i in 0..257 {
            if freq[i] == 0 {
                continue;
            }
            if a == usize::MAX || freq[i] <= freq[a] {
                b = a;
                a = i;
            } else if b == usize::MAX || freq[i] <= freq[b] {
                b = i;
            }
        }
        if b == usize::MAX {
            break;
        }
        freq[a] += freq[b];
        freq[b] = 0;
        let mut at = a;
        loop {
            size[at] += 1;
            if next[at] == usize::MAX {
                break;
            }
            at = next[at];
        }
        next[at] = b;
        at = b;
        loop {
            size[at] += 1;
            if next[at] == usize::MAX {
                break;
            }
            at = next[at];
        }
    }
    let mut lengths = [0i32; 64];
    for s in size {
        if s > 0 {
            lengths[(s as usize).min(63)] += 1;
        }
    }
    for i in (17..64).rev() {
        while lengths[i] > 0 {
            let mut j = i - 2;
            while lengths[j] == 0 {
                j -= 1;
            }
            lengths[i] -= 2;
            lengths[i - 1] += 1;
            lengths[j + 1] += 2;
            lengths[j] -= 1;
        }
    }
    let mut longest = 16;
    while lengths[longest] == 0 {
        longest -= 1;
    }
    lengths[longest] -= 1;
    let mut symbols: Vec<u8> = (0..256).filter(|&i| size[i] > 0).map(|i| i as u8).collect();
    symbols.sort_by_key(|&s| size[s as usize]);
    let mut out = Huffman { lengths: [0; 16], symbols, code: [(0, 0); 256] };
    let (mut code, mut at) = (0u32, 0);
    for length in 1..=16 {
        out.lengths[length - 1] = lengths[length] as u8;
        for _ in 0..lengths[length] {
            out.code[out.symbols[at] as usize] = (code as u16, length as u8);
            code += 1;
            at += 1;
        }
        code <<= 1;
    }
    out
}

struct Writing<'a> {
    bits: Bits<'a>,
    tables: [Huffman; 4],
}
impl Sink for Writing<'_> {
    #[inline(always)]
    fn symbol(&mut self, table: usize, symbol: u8) {
        let (code, length) = self.tables[table].code[symbol as usize];
        self.bits.put(code as u32, length as u32);
    }
    #[inline(always)]
    fn bits(&mut self, value: u32, bits: u32) {
        if bits > 0 {
            self.bits.put(value, bits);
        }
    }
}

#[inline(always)]
fn size_of(value: i32) -> u32 {
    32 - value.unsigned_abs().leading_zeros()
}
#[inline(always)]
fn low_bits(value: i32, size: u32) -> u32 {
    (if value < 0 { value - 1 } else { value }) as u32 & ((1 << size) - 1)
}

#[derive(Clone, Copy)]
enum Scan {
    /// Everything of all three components in one pass.
    Whole,
    DcFirst { low: u32 },
    DcRest { low: u32 },
    Ac { of: usize, from: u8, to: u8, low: u32 },
    AcRest { of: usize, from: u8, to: u8, low: u32 },
}

fn end_run(run: &mut u32, sink: &mut impl Sink) {
    if *run > 0 {
        let size = 31 - run.leading_zeros();
        sink.symbol(AC, (size << 4) as u8);
        sink.bits(*run & ((1 << size) - 1), size);
        *run = 0;
    }
}

fn walk(scan: Scan, planes: &[Plane; 3], sink: &mut impl Sink) {
    let blocks = planes[0].dc.len();
    match scan {
        Scan::Whole => {
            let (mut last, mut at) = ([0i32; 3], [0usize; 3]);
            for block in 0..blocks {
                for c in 0..3 {
                    let (plane, kind) = (&planes[c], AC + c.min(1));
                    let dc = plane.dc[block] as i32;
                    let (diff, size) = (dc - last[c], size_of(dc - last[c]));
                    last[c] = dc;
                    sink.symbol(c.min(1), size as u8);
                    sink.bits(low_bits(diff, size), size);
                    let end = at[c] + plane.count[block] as usize;
                    let mut before = 0u8;
                    for i in at[c]..end {
                        let (place, value) = (plane.place[i], plane.value[i] as i32);
                        let mut run = place - before - 1;
                        while run > 15 {
                            sink.symbol(kind, 0xf0);
                            run -= 16;
                        }
                        let size = size_of(value);
                        sink.symbol(kind, run << 4 | size as u8);
                        sink.bits(low_bits(value, size), size);
                        before = place;
                    }
                    at[c] = end;
                    if before != 63 {
                        sink.symbol(kind, 0);
                    }
                }
            }
        }
        Scan::DcFirst { low } => {
            let mut last = [0i32; 3];
            for block in 0..blocks {
                for c in 0..3 {
                    let dc = planes[c].dc[block] as i32 >> low;
                    let (diff, size) = (dc - last[c], size_of(dc - last[c]));
                    last[c] = dc;
                    sink.symbol(c.min(1), size as u8);
                    sink.bits(low_bits(diff, size), size);
                }
            }
        }
        Scan::DcRest { low } => {
            for block in 0..blocks {
                for plane in planes {
                    sink.bits((plane.dc[block] >> low) as u32 & 1, 1);
                }
            }
        }
        Scan::Ac { of, from, to, low } => {
            let plane = &planes[of];
            let (mut at, mut blank) = (0usize, 0u32);
            for block in 0..blocks {
                let end = at + plane.count[block] as usize;
                let mut before = from - 1;
                for i in at..end {
                    let place = plane.place[i];
                    if place < from {
                        continue;
                    }
                    if place > to {
                        break;
                    }
                    let value = plane.value[i] as i32;
                    let part = value.abs() >> low;
                    if part == 0 {
                        continue;
                    }
                    end_run(&mut blank, sink);
                    let mut run = place - before - 1;
                    while run > 15 {
                        sink.symbol(AC, 0xf0);
                        run -= 16;
                    }
                    let size = size_of(part);
                    sink.symbol(AC, run << 4 | size as u8);
                    sink.bits(low_bits(if value < 0 { -part } else { part }, size), size);
                    before = place;
                }
                at = end;
                if before != to {
                    blank += 1;
                    if blank == 0x7fff {
                        end_run(&mut blank, sink);
                    }
                }
            }
            end_run(&mut blank, sink);
        }
        Scan::AcRest { of, from, to, low } => {
            let plane = &planes[of];
            let (mut at, mut blank) = (0usize, 0u32);
            // The next bits of coefficients that are there already wait until the symbol before them is out.
            let mut waiting: Vec<u8> = Vec::with_capacity(1100);
            let mut here: Vec<u8> = Vec::with_capacity(64);
            for block in 0..blocks {
                let end = at + plane.count[block] as usize;
                let mut last_new = 0u8;
                for i in at..end {
                    if plane.place[i] >= from && plane.place[i] <= to && plane.value[i].unsigned_abs() >> low == 1 {
                        last_new = plane.place[i];
                    }
                }
                let mut run = 0u32;
                let mut before = from - 1;
                here.clear();
                for i in at..end {
                    let place = plane.place[i];
                    if place < from {
                        continue;
                    }
                    if place > to {
                        break;
                    }
                    let part = plane.value[i].unsigned_abs() >> low;
                    if part == 0 {
                        continue;
                    }
                    run += (place - before - 1) as u32;
                    before = place;
                    while run > 15 && place <= last_new {
                        end_run(&mut blank, sink);
                        flush(&mut waiting, sink);
                        sink.symbol(AC, 0xf0);
                        run -= 16;
                        flush(&mut here, sink);
                    }
                    if part > 1 {
                        here.push((part & 1) as u8);
                        continue;
                    }
                    end_run(&mut blank, sink);
                    flush(&mut waiting, sink);
                    sink.symbol(AC, (run << 4) as u8 | 1);
                    sink.bits((plane.value[i] > 0) as u32, 1);
                    flush(&mut here, sink);
                    run = 0;
                }
                at = end;
                // Places left open after the last coefficient count as a run too.
                if before != to || run > 0 || !here.is_empty() {
                    blank += 1;
                    waiting.append(&mut here);
                    if blank == 0x7fff || waiting.len() > 937 {
                        end_run(&mut blank, sink);
                        flush(&mut waiting, sink);
                    }
                }
            }
            end_run(&mut blank, sink);
            flush(&mut waiting, sink);
        }
    }
}

fn flush(bits: &mut Vec<u8>, sink: &mut impl Sink) {
    for &bit in bits.iter() {
        sink.bits(bit as u32, 1);
    }
    bits.clear();
}

fn segment(out: &mut Vec<u8>, marker: u8, body: &[u8]) {
    let length = (body.len() + 2) as u16;
    out.extend_from_slice(&[0xff, marker, (length >> 8) as u8, length as u8]);
    out.extend_from_slice(body);
}

fn write_scan(out: &mut Vec<u8>, scan: Scan, planes: &[Plane; 3]) {
    let mut counting = Counting([[0; 257]; 4]);
    walk(scan, planes, &mut counting);
    let tables = [0, 1, 2, 3].map(|i| huffman(&counting.0[i]));
    let mut body = Vec::new();
    for (i, table) in tables.iter().enumerate() {
        if !table.symbols.is_empty() {
            body.push((i as u8 / 2) << 4 | i as u8 % 2);
            body.extend_from_slice(&table.lengths);
            body.extend_from_slice(&table.symbols);
        }
    }
    if !body.is_empty() {
        segment(out, 0xc4, &body);
    }
    let all: &[u8] = &[3, 1, 0x00, 2, 0x11, 3, 0x11];
    let (mut head, end) = match scan {
        Scan::Whole => (all.to_vec(), [0, 63, 0]),
        Scan::DcFirst { low } => (all.to_vec(), [0, 0, low as u8]),
        Scan::DcRest { low } => (all.to_vec(), [0, 0, (low as u8 + 1) << 4 | low as u8]),
        Scan::Ac { of, from, to, low } => (vec![1, of as u8 + 1, 0], [from, to, low as u8]),
        Scan::AcRest { of, from, to, low } => (vec![1, of as u8 + 1, 0], [from, to, (low as u8 + 1) << 4 | low as u8]),
    };
    head.extend_from_slice(&end);
    segment(out, 0xda, &head);
    let mut writing = Writing { bits: Bits { out, held: 0, count: 0 }, tables };
    walk(scan, planes, &mut writing);
    writing.bits.finish();
}

/// `pixels` is RGBA, its alpha ignored; the sides and the length are checked by the caller.
pub fn encode(out: &mut Vec<u8>, pixels: &[u8], width: usize, height: usize, quality: u8, progressive: bool, set: Settings) {
    let limit = 255;
    let light = table(&LUMA, quality, set.bit_light, 1.0, set.light_fine, limit);
    let color = table(&CHROMA, quality, set.bit_color, set.color_broad, set.color_fine, limit);
    let (across, down) = (width.div_ceil(8), height.div_ceil(8));
    let mut planes = [0; 3].map(|_: i32| Plane::new(across * down));
    let mut edge = [0u8; 256];
    for by in 0..down {
        for bx in 0..across {
            let (x, y) = (bx * 8, by * 8);
            let mut from = [core::ptr::null::<u8>(); 8];
            if x + 8 <= width && y + 8 <= height {
                for (row, at) in from.iter_mut().enumerate() {
                    *at = unsafe { pixels.as_ptr().add(((y + row) * width + x) * 4) };
                }
            } else {
                // Past the edge of the picture its last pixels go on.
                for row in 0..8 {
                    for column in 0..8 {
                        let at = ((y + row).min(height - 1) * width + (x + column).min(width - 1)) * 4;
                        edge[(row * 8 + column) * 4..][..4].copy_from_slice(&pixels[at..at + 4]);
                    }
                    from[row] = unsafe { edge.as_ptr().add(row * 32) };
                }
            }
            unsafe {
                let zero = [[f32x4_splat(0.0); 2]; 8];
                let (mut l, mut b, mut r) = (zero, zero, zero);
                for row in 0..8 {
                    convert(from[row], &mut l[row], &mut b[row], &mut r[row]);
                }
                if set.soften {
                    soften(&mut l, light.step[0]);
                }
                planes[0].push(&mut l, &light);
                planes[1].push(&mut b, &color);
                planes[2].push(&mut r, &color);
            }
        }
    }
    out.extend_from_slice(&[0xff, 0xd8]);
    segment(out, 0xe0, b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
    let mut body = Vec::with_capacity(130);
    for (id, table) in [&light, &color].iter().enumerate() {
        body.push(id as u8);
        body.extend(ZIGZAG.iter().map(|&at| table.step[at as usize] as u8));
    }
    segment(out, 0xdb, &body);
    let (h, w) = (height as u16, width as u16);
    segment(out, if progressive { 0xc2 } else { 0xc0 }, &[
        8, (h >> 8) as u8, h as u8, (w >> 8) as u8, w as u8, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1,
    ]);
    if progressive {
        let dc = 0;
        write_scan(out, Scan::DcFirst { low: dc }, &planes);
        write_scan(out, Scan::Ac { of: 0, from: 1, to: 5, low: set.low_light }, &planes);
        for of in 1..3 {
            write_scan(out, Scan::Ac { of, from: 1, to: 63, low: set.low_color }, &planes);
        }
        write_scan(out, Scan::Ac { of: 0, from: 6, to: 63, low: set.low_light }, &planes);
        for low in (0..set.low_light).rev() {
            write_scan(out, Scan::AcRest { of: 0, from: 1, to: 63, low }, &planes);
        }
        for low in (0..set.low_color).rev() {
            for of in 1..3 {
                write_scan(out, Scan::AcRest { of, from: 1, to: 63, low }, &planes);
            }
        }
    } else {
        write_scan(out, Scan::Whole, &planes);
    }
    out.extend_from_slice(&[0xff, 0xd9]);
}

//! The browser export's JPEG, smaller than `jpeg-encoder`'s at the same look. What saves the bytes: tables that follow the
//! eye better than Annex K's (`Settings`), a lone faint coefficient that costs more bits than it gives is dropped
//! (`Plane::push`), pure white may swing past white where the decoder cuts it off anyway (`soften`), color goes at half
//! size below quality 90 where the picture loses nothing by it (`Half`), and the coefficients go into progressive scans
//! (or one scan) with Huffman tables made for this picture.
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
    /// The same for the table of the light.
    pub broad: f32,
    /// Bits of the light and of the color coefficients that wait for a later scan.
    pub low_light: u32,
    pub low_color: u32,
    /// Color may go at half size where hardly a place in the picture loses more than this by it (in code values); 0 never.
    pub half_color: f32,
    /// Fine color step when color could have been halved but the picture kept full color.
    pub color_fine_full: f32,
}

impl Settings {
    /// `color_fine_full` shares `v[3]` with `color_fine` until a 10th tuning slot is added.
    #[cfg(feature = "tune")]
    pub fn tuned(v: &[f32; 9]) -> Self {
        Settings { bit_light: v[0], bit_color: v[1], color_broad: v[2], color_fine: v[3], light_fine: v[4], broad: v[5], low_light: v[6] as u32, low_color: v[7] as u32, half_color: v[8], color_fine_full: v[3] }
    }

    /// Measured with `scripts/score/export.ts` so that a number asks for the same look as it did with Annex K's tables:
    /// those are too coarse for fine light and, at the lower numbers, too fine for fine color. From 90 on color always keeps its full size.
    pub fn for_quality(quality: u8) -> Self {
        // Close to 100 every step is one or two, and dropping a coefficient would be the largest error left.
        let bit = ((100 - quality) as f32 / 5.0).min(1.0);
        let (full, print) = (quality >= 90, quality >= 95);
        let (broad, light_fine) = if full { (1.05, 0.62) } else { (1.02, 0.54) };
        // Coarser fine color saves little more and turns thin red letters brown.
        let (bit_color, color_broad, color_fine) = if print { (0.06, 1.0, 1.0) } else if full { (0.08, 1.05, 1.5) } else { (0.1, 0.98, 2.0) };
        Settings {
            bit_light: 0.08 * bit, bit_color: bit_color * bit, broad, light_fine, color_broad, color_fine,
            low_light: 2, low_color: 0, half_color: if full { 0.0 } else { 9.0 },
            // Below 90, pictures that keep full color (thin colored words, red signs) need finer chroma detail than 4:2:0's 2.0.
            // At 89, 1.37 keeps 22 * 1.37 = 30.14 >= 90's 20 * 1.5 = 30.0 so chroma steps never coarsen from 89 to 90.
            color_fine_full: if full { color_fine } else if quality == 89 { 1.37 } else { 1.3 },
        }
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
}

#[inline(never)]
fn table(base: &[u8; 64], quality: u8, need: f32, broad: f32, fine: f32) -> Table {
    let q = quality as u32;
    let percent = if q < 50 { 5000 / q } else { 200 - 2 * q };
    const AAN: [f32; 8] = [1.0, 1.387_039_9, 1.306_563, 1.175_875_6, 1.0, 0.785_694_96, 0.541_196_1, 0.275_899_38];
    let mut out = Table { step: [0; 64], scale: [0.0; 64] };
    for i in 0..64 {
        let (u, v) = (i % 8, i / 8);
        let far = ((u * u + v * v) as f32).sqrt() / 9.899_495;
        let bend = broad + (fine - broad) * far;
        let step = (((base[i] as u32 * percent) as f32 * bend * need + 50.0) / 100.0) as u32;
        out.step[i] = step.clamp(1, 255) as u16;
        out.scale[i] = 1.0 / (out.step[i] as f32 * AAN[u] * AAN[v] * 8.0);
    }
    out
}

#[inline]
#[target_feature(enable = "simd128")]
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

#[inline]
#[target_feature(enable = "simd128")]
unsafe fn transpose(m: &Block) -> Block {
    let a = transpose4(m[0][0], m[1][0], m[2][0], m[3][0]);
    let b = transpose4(m[0][1], m[1][1], m[2][1], m[3][1]);
    let c = transpose4(m[4][0], m[5][0], m[6][0], m[7][0]);
    let d = transpose4(m[4][1], m[5][1], m[6][1], m[7][1]);
    [[a[0], c[0]], [a[1], c[1]], [a[2], c[2]], [a[3], c[3]], [b[0], d[0]], [b[1], d[1]], [b[2], d[2]], [b[3], d[3]]]
}

/// Arai, Agui and Nakajima down the columns; `Table::scale` takes their factors out again.
#[inline]
#[target_feature(enable = "simd128")]
unsafe fn dct_down(m: &mut Block) {
    for half in 0..2 {
        let at = |row: usize| m[row][half];
        let (s0, d0) = (f32x4_add(at(0), at(7)), f32x4_sub(at(0), at(7)));
        let (s1, d1) = (f32x4_add(at(1), at(6)), f32x4_sub(at(1), at(6)));
        let (s2, d2) = (f32x4_add(at(2), at(5)), f32x4_sub(at(2), at(5)));
        let (s3, d3) = (f32x4_add(at(3), at(4)), f32x4_sub(at(3), at(4)));
        let (e0, e3) = (f32x4_add(s0, s3), f32x4_sub(s0, s3));
        let (e1, e2) = (f32x4_add(s1, s2), f32x4_sub(s1, s2));
        let z1 = f32x4_mul(f32x4_add(e2, e3), f32x4_splat(0.707_106_77));
        m[0][half] = f32x4_add(e0, e1);
        m[4][half] = f32x4_sub(e0, e1);
        m[2][half] = f32x4_add(e3, z1);
        m[6][half] = f32x4_sub(e3, z1);
        let (o0, o1, o2) = (f32x4_add(d3, d2), f32x4_add(d2, d1), f32x4_add(d1, d0));
        let z5 = f32x4_mul(f32x4_sub(o0, o2), f32x4_splat(0.382_683_43));
        let z2 = f32x4_add(f32x4_mul(o0, f32x4_splat(0.541_196_1)), z5);
        let z4 = f32x4_add(f32x4_mul(o2, f32x4_splat(1.306_563)), z5);
        let z3 = f32x4_mul(o1, f32x4_splat(0.707_106_77));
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
    #[target_feature(enable = "simd128")]
    unsafe fn push(&mut self, block: &mut Block, table: &Table, dear: f32) {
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
            if 2.0 * (size - whole) + 1.0 < dear * bits {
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
#[inline(never)]
#[target_feature(enable = "simd128")]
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
            flat[ZIGZAG[i as usize] as usize] = swing.ceil().max(top).min(top + most);
        }
    }
    for row in 0..8 {
        block[row][0] = v128_load(flat.as_ptr().add(row * 8) as *const v128);
        block[row][1] = v128_load(flat.as_ptr().add(row * 8 + 4) as *const v128);
    }
}

/// Eight pixels of RGBA to light and the two colors.
#[inline]
#[target_feature(enable = "simd128")]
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

/// Tables 0 and 1 are for the DC values of light and color, 2 and 3 for everything else.
const AC: usize = 2;

struct Huffman {
    lengths: [u8; 16],
    symbols: Vec<u8>,
    code: [(u16, u8); 256],
}

/// Annex K.2 with K.3's cut to 16 bits: the shortest codes for these counts, none of them all ones.
#[inline(never)]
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
    let mut symbols = Vec::with_capacity(256);
    for length in 1..64 {
        symbols.extend((0..=255u8).filter(|&symbol| size[symbol as usize] == length));
    }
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

/// A scan is walked twice by the same code: first to count its symbols, then, with the tables made of that, to write them.
struct Sink<'a> {
    counts: [[u32; 257]; 4],
    tables: Option<[Huffman; 4]>,
    bits: Bits<'a>,
}

impl Sink<'_> {
    #[inline(always)]
    fn symbol(&mut self, table: usize, symbol: u8) {
        match &self.tables {
            None => self.counts[table][symbol as usize] += 1,
            Some(tables) => {
                let (code, length) = tables[table].code[symbol as usize];
                self.bits.put(code as u32, length as u32);
            }
        }
    }
    #[inline(always)]
    fn bits(&mut self, value: u32, bits: u32) {
        if self.tables.is_some() {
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
    /// `one`: a component on its own, as their numbers of blocks differ when color has half the size.
    Dc { one: Option<usize> },
    Ac { of: usize, from: u8, to: u8, low: u32 },
    AcRest { of: usize, from: u8, to: u8, low: u32 },
}

#[inline(never)]
fn end_run(run: &mut u32, sink: &mut Sink) {
    if *run > 0 {
        let size = 31 - run.leading_zeros();
        sink.symbol(AC, (size << 4) as u8);
        sink.bits(*run & ((1 << size) - 1), size);
        *run = 0;
    }
}

#[inline(never)]
fn walk(scan: Scan, planes: &[Plane; 3], sink: &mut Sink) {
    match scan {
        Scan::Whole => {
            let blocks = planes[0].dc.len();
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
        Scan::Dc { one } => {
            let (first, end) = one.map_or((0, 3), |c| (c, c + 1));
            let mut last = [0i32; 3];
            for block in 0..planes[first].dc.len() {
                for c in first..end {
                    let dc = planes[c].dc[block] as i32;
                    let (diff, size) = (dc - last[c], size_of(dc - last[c]));
                    last[c] = dc;
                    sink.symbol(c.min(1), size as u8);
                    sink.bits(low_bits(diff, size), size);
                }
            }
        }
        Scan::Ac { of, from, to, low } => {
            let plane = &planes[of];
            let blocks = plane.dc.len();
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
            let blocks = plane.dc.len();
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

fn flush(bits: &mut Vec<u8>, sink: &mut Sink) {
    for &bit in bits.iter() {
        sink.bits(bit as u32, 1);
    }
    bits.clear();
}

#[inline(never)]
fn segment(out: &mut Vec<u8>, marker: u8, body: &[u8]) {
    let length = (body.len() + 2) as u16;
    out.extend_from_slice(&[0xff, marker, (length >> 8) as u8, length as u8]);
    out.extend_from_slice(body);
}

fn write_scan(out: &mut Vec<u8>, scan: Scan, planes: &[Plane; 3]) {
    let mut sink = Sink { counts: [[0; 257]; 4], tables: None, bits: Bits { out, held: 0, count: 0 } };
    walk(scan, planes, &mut sink);
    let tables = [0, 1, 2, 3].map(|i| huffman(&sink.counts[i]));
    let mut body = Vec::new();
    for (i, table) in tables.iter().enumerate() {
        if !table.symbols.is_empty() {
            body.push((i as u8 / 2) << 4 | i as u8 % 2);
            body.extend_from_slice(&table.lengths);
            body.extend_from_slice(&table.symbols);
        }
    }
    if !body.is_empty() {
        segment(sink.bits.out, 0xc4, &body);
    }
    let all: &[u8] = &[3, 1, 0x00, 2, 0x11, 3, 0x11];
    let (mut head, end) = match scan {
        Scan::Whole => (all.to_vec(), [0, 63, 0]),
        Scan::Dc { one: None } => (all.to_vec(), [0, 0, 0]),
        Scan::Dc { one: Some(c) } => (vec![1, c as u8 + 1, (c.min(1) as u8) << 4], [0, 0, 0]),
        Scan::Ac { of, from, to, low } => (vec![1, of as u8 + 1, 0], [from, to, low as u8]),
        Scan::AcRest { of, from, to, low } => (vec![1, of as u8 + 1, 0], [from, to, (low as u8 + 1) << 4 | low as u8]),
    };
    head.extend_from_slice(&end);
    segment(sink.bits.out, 0xda, &head);
    sink.tables = Some(tables);
    walk(scan, planes, &mut sink);
    sink.bits.finish();
}

/// One block of the picture as light, blue and red. Past the edge of the picture its last pixels go on.
#[inline(never)]
#[target_feature(enable = "simd128")]
fn block_at(pixels: &[u8], width: usize, height: usize, x: usize, y: usize) -> [Block; 3] {
    let mut parts = [[[f32x4_splat(0.0); 2]; 8]; 3];
    let inside = x + 8 <= width && y + 8 <= height;
    let mut edge = [0u8; 32];
    for row in 0..8 {
        let line = (y + row).min(height - 1) * width;
        if !inside {
            for column in 0..8 {
                let at = (line + (x + column).min(width - 1)) * 4;
                edge[column * 4..][..4].copy_from_slice(&pixels[at..at + 4]);
            }
        }
        let [light, blue, red] = &mut parts;
        unsafe { convert(if inside { pixels.as_ptr().add((line + x) * 4) } else { edge.as_ptr() }, &mut light[row], &mut blue[row], &mut red[row]) };
    }
    parts
}

/// Color at half size, sixteen steps to a code value.
struct Half {
    width: usize,
    samples: [Vec<i16>; 2],
}

/// Writes a block of color at half size to `out` (four by four) and returns the sum of the squares it loses.
#[inline(never)]
#[target_feature(enable = "simd128")]
unsafe fn halve(block: &Block, out: *mut i16, stride: usize) -> f32 {
    let mut lost = f32x4_splat(0.0);
    for pair in 0..4 {
        let (up, down) = (&block[pair * 2], &block[pair * 2 + 1]);
        let (left, right) = (f32x4_add(up[0], down[0]), f32x4_add(up[1], down[1]));
        let mean = f32x4_mul(f32x4_add(i32x4_shuffle::<0, 2, 4, 6>(left, right), i32x4_shuffle::<1, 3, 5, 7>(left, right)), f32x4_splat(0.25));
        let wide = [i32x4_shuffle::<0, 0, 1, 1>(mean, mean), i32x4_shuffle::<2, 2, 3, 3>(mean, mean)];
        for half in 0..2 {
            for row in [up, down] {
                let off = f32x4_sub(row[half], wide[half]);
                lost = f32x4_add(lost, f32x4_mul(off, off));
            }
        }
        let whole = i32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_mul(mean, f32x4_splat(16.0))));
        v128_store64_lane::<0>(i16x8_narrow_i32x4(whole, whole), out.add(pair * stride) as *mut u64);
    }
    all(lost)
}

impl Half {
    #[inline(never)]
    #[target_feature(enable = "simd128")]
    fn plane(&self, of: usize, width: usize, height: usize, table: &Table, bit: f32) -> Plane {
        let (w, h) = (width.div_ceil(2), height.div_ceil(2));
        let (across, down) = (w.div_ceil(8), h.div_ceil(8));
        let mut plane = Plane::new(across * down);
        let stored = self.samples[of].len() / self.width;
        for by in 0..down {
            for bx in 0..across {
                unsafe {
                    let mut block = [[f32x4_splat(0.0); 2]; 8];
                    for (row, to) in block.iter_mut().enumerate() {
                        let y = (by * 8 + row).min(stored - 1) * self.width;
                        for (half, to) in to.iter_mut().enumerate() {
                            // The stored rows are as wide as the blocks of the light; the last four stand for what is missing.
                            let x = (bx * 8 + half * 4).min(self.width - 4);
                            *to = f32x4_mul(f32x4_convert_i32x4(i32x4_load_extend_i16x4(self.samples[of].as_ptr().add(y + x) as *const i16)), f32x4_splat(1.0 / 16.0));
                        }
                    }
                    plane.push(&mut block, table, bit);
                }
            }
        }
        plane
    }
}

/// How coarse the steps may be for this picture against others at the same quality: a lively one hides more than a smooth one.
/// From one block in nine; the line was laid through 25 photos (`scripts/score/export.ts` has the measure).
#[target_feature(enable = "simd128")]
fn need(pixels: &[u8], width: usize, height: usize) -> f32 {
    let (mut logs, mut blocks) = (0.0, 0.0);
    for y in (0..height.div_ceil(8)).step_by(3) {
        for x in (0..width.div_ceil(8)).step_by(3) {
            let [light, _, _] = block_at(pixels, width, height, x * 8, y * 8);
            let (mut sum, mut squares) = (f32x4_splat(0.0), f32x4_splat(0.0));
            for half in light.as_flattened() {
                sum = f32x4_add(sum, *half);
                squares = f32x4_add(squares, f32x4_mul(*half, *half));
            }
            let mean = all(sum) / 64.0;
            logs += (1.0 + (all(squares) / 64.0 - mean * mean).max(0.0).sqrt()).ln();
            blocks += 1.0;
        }
    }
    let contrast = (logs / blocks).exp() - 1.0;
    (0.89 + 0.1 * (contrast / 0.95).max(1.0).ln()).min(1.16)
}

/// The four numbers together.
#[inline]
#[target_feature(enable = "simd128")]
fn all(v: v128) -> f32 {
    f32x4_extract_lane::<0>(v) + f32x4_extract_lane::<1>(v) + f32x4_extract_lane::<2>(v) + f32x4_extract_lane::<3>(v)
}

/// `pixels` is RGBA, its alpha ignored; the sides and the length are checked by the caller.
#[target_feature(enable = "simd128")]
pub fn encode(out: &mut Vec<u8>, pixels: &[u8], width: usize, height: usize, quality: u8, progressive: bool, set: Settings) {
    let need = need(pixels, width, height);
    let light = table(&LUMA, quality, need, set.broad, set.light_fine);
    let (across, down) = (width.div_ceil(8), height.div_ceil(8));
    let mut bright = Plane::new(across * down);
    let (mut blue, mut red) = (Plane::new(0), Plane::new(0));
    let try_half = progressive && set.half_color > 0.0;
    let mut color = table(&CHROMA, quality, need, set.color_broad, if try_half { set.color_fine } else { set.color_fine_full });
    let stride = across * 4;
    let mut half = Half { width: stride, samples: [0, 1].map(|_| vec![0i16; if try_half { stride * down * 4 } else { 0 }]) };
    // Blocks that lose more than `half_color`, as a root mean square; a few in a large picture are noise.
    let (mut spoiled, too_much) = (0usize, set.half_color * set.half_color * 64.0);
    for by in 0..down {
        for bx in 0..across {
            let [mut l, mut b, mut r] = block_at(pixels, width, height, bx * 8, by * 8);
            unsafe {
                soften(&mut l, light.step[0]);
                bright.push(&mut l, &light, set.bit_light);
                if try_half {
                    let at = by * 4 * stride + bx * 4;
                    let lost = halve(&b, half.samples[0].as_mut_ptr().add(at), stride) + halve(&r, half.samples[1].as_mut_ptr().add(at), stride);
                    spoiled += (lost > too_much) as usize;
                } else {
                    blue.push(&mut b, &color, set.bit_color);
                    red.push(&mut r, &color, set.bit_color);
                }
            }
        }
    }
    let halved = try_half && spoiled <= across * down / 500;
    if halved {
        blue = half.plane(0, width, height, &color, set.bit_color);
        red = half.plane(1, width, height, &color, set.bit_color);
    } else if try_half {
        drop(half);
        color = table(&CHROMA, quality, need, set.color_broad, set.color_fine_full);
        for by in 0..down {
            for bx in 0..across {
                let [_, mut b, mut r] = block_at(pixels, width, height, bx * 8, by * 8);
                unsafe {
                    blue.push(&mut b, &color, set.bit_color);
                    red.push(&mut r, &color, set.bit_color);
                }
            }
        }
    }
    let planes = [bright, blue, red];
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
        8, (h >> 8) as u8, h as u8, (w >> 8) as u8, w as u8, 3, 1, if halved { 0x22 } else { 0x11 }, 0, 2, 0x11, 1, 3, 0x11, 1,
    ]);
    if progressive {
        if halved {
            for c in 0..3 {
                write_scan(out, Scan::Dc { one: Some(c) }, &planes);
            }
        } else {
            write_scan(out, Scan::Dc { one: None }, &planes);
        }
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

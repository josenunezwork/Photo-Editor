//! The hot loops of the full-size texture fill (`src/lib/fill/textureFill.ts`), exported as plain `extern "C"`
//! functions (no wasm-bindgen).
//!
//! The TypeScript stays the reference and fallback, and the two give THE SAME BYTES. That holds because everything
//! that decides or is stored is computed here in the same order and precision as there (f64 sums of f32 values, or
//! whole numbers). SIMD floats only ever reject a candidate, with a margin wider than their rounding error; a
//! candidate they cannot reject is measured again exactly. Keep it that way: an approximate value that reaches a
//! comparison or a store makes the two paths drift apart after a few thousand pixels.
//!
//! Protocol: the host allocates with `alloc`, writes its arrays, passes one argument block, reads back and drops the
//! instance.

use core::arch::wasm32::*;
use core::arch::wasm32::v128 as f64x2;
use std::alloc::{alloc as raw_alloc, Layout};
use std::slice::{from_raw_parts, from_raw_parts_mut};

const HALF: i32 = 3;
const PATCH: usize = 7;
const AREA: usize = PATCH * PATCH;
const CHANNELS: usize = 5;
const SHIFT_LIMIT: f64 = 32.0;
const SHIFT_PRICE: f64 = 0.1;
const LIGHT_PRICE: f64 = 0.08;
/// Keeps rounding from dropping a candidate that would have tied; the same factor as the reference.
const HAIR: f64 = 1.0 + 1e-9;
/// Share of the running sum allowed for f32 rounding before SIMD may reject.
const SLACK: f32 = 6e-5;
const HOLE: u8 = 1;
const IGNORED: u8 = 2;
const KNOWN: u8 = 0;
/// Added to a pixel's role when its patch reaches the hole.
const TARGET: u8 = 4;
/// Added where the whole patch is known, so it can be a source.
const CLEAN: u8 = 8;
/// Clean, and allowed as a source by the coarser level.
const USABLE: u8 = 16;
/// An offset no pixel can have, for neighbours that are not targets.
const NONE: i32 = i32::MAX;

#[link(wasm_import_module = "host")]
extern "C" {
    /// The host's `Math.exp`: another implementation would differ in the last bit.
    fn exp(x: f64) -> f64;
    /// Tells the host that a round of `refine` begins.
    fn round(number: u32);
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    match Layout::from_size_align(len.max(16), 16) {
        Ok(layout) => unsafe { raw_alloc(layout) },
        Err(_) => core::ptr::null_mut(),
    }
}

/// `mulberry32`, continued from the host's state.
struct Rand(u32);
impl Rand {
    #[inline]
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
    /// `Math.round((rand() * 2 - 1) * reach)`.
    #[inline]
    fn around(&mut self, reach: i32) -> i32 {
        let v = (self.next() * 2.0 - 1.0) * f64::from(reach);
        let low = v.floor();
        (if v - low >= 0.5 { low + 1.0 } else { low }) as i32
    }
}

#[inline]
fn limit(v: f64) -> f64 {
    if v < -SHIFT_LIMIT { -SHIFT_LIMIT } else if v > SHIFT_LIMIT { SHIFT_LIMIT } else { v }
}
#[inline]
fn within(v: i32, low: i32, high: i32) -> i32 {
    if v < low { low } else if v > high { high } else { v }
}

/// Argument block of `search` and `peel`: pointers are byte addresses, 0 for an absent array.
#[repr(C)]
pub struct LevelArgs {
    width: u32,
    height: u32,
    px: u32,
    weight: u32,
    light: u32,
    allowed: u32,
    targets: u32,
    target_count: u32,
    source: u32,
    cost: u32,
    shift: u32,
    uses: u32,
    uses_width: u32,
    /// Read and written back.
    rand: u32,
    state: u32,
    depth: u32,
    sources: u32,
    source_count: u32,
    /// `peel`: step between the sources tried.
    stride: u32,
    /// `peel`: every sampled source is enough on its own.
    thorough: u32,
    /// `refine`: widest reach (i32) of each round.
    radii: u32,
    round_count: u32,
}

struct Level<'a> {
    width: i32,
    height: i32,
    px: &'a mut [f32],
    weight: &'a [f32],
    light: Option<&'a [f32]>,
    allowed: &'a [u8],
    targets: &'a [i32],
    source: &'a mut [i32],
    shift: &'a mut [f32],
    uses: &'a mut [u16],
    uses_width: i32,
    repeat_price: f64,
    place: i32,
    around: [f32; AREA],
    total: f64,
    in_picture: bool,
    last: [f32; 3],
}

impl<'a> Level<'a> {
    unsafe fn new(a: &LevelArgs) -> Level<'a> {
        let n = (a.width * a.height) as usize;
        let uses = a.uses_width as usize * ((a.height as usize >> 2) + 1);
        Level {
            width: a.width as i32,
            height: a.height as i32,
            px: from_raw_parts_mut(a.px as *mut f32, n * CHANNELS),
            weight: from_raw_parts(a.weight as *const f32, n),
            light: if a.light == 0 { None } else { Some(from_raw_parts(a.light as *const f32, n * 3)) },
            allowed: from_raw_parts(a.allowed as *const u8, n),
            targets: from_raw_parts(a.targets as *const i32, a.target_count as usize),
            source: from_raw_parts_mut(a.source as *mut i32, n),
            shift: from_raw_parts_mut(a.shift as *mut f32, n * 3),
            uses: from_raw_parts_mut(a.uses as *mut u16, uses),
            uses_width: a.uses_width as i32,
            repeat_price: 0.0,
            place: 0,
            around: [0.0; AREA],
            total: 0.0,
            in_picture: false,
            last: [0.0; 3],
        }
    }

    fn look(&mut self, p: i32, filled: Option<&[u8]>) {
        let (w, h) = (self.width, self.height);
        let (x, y) = (p % w, p / w);
        self.place = p;
        self.in_picture = x >= HALF && y >= HALF && x < w - HALF && y < h - HALF;
        let mut total = 0.0f64;
        let mut k = 0;
        for j in -HALF..=HALF {
            for i in -HALF..=HALF {
                let mut weight = 0.0f32;
                if self.in_picture || (x + i >= 0 && y + j >= 0 && x + i < w && y + j < h) {
                    let t = (p + j * w + i) as usize;
                    if filled.map_or(true, |f| f[t] != 0) { weight = self.weight[t]; }
                }
                self.around[k] = weight;
                total += f64::from(weight);
                k += 1;
            }
        }
        self.total = total;
    }

    /// True when the candidate certainly cannot beat `most`; false says nothing.
    #[inline]
    unsafe fn hopeless(&self, s: i32, cutoff: f64, most: f64) -> bool {
        let limit = most as f32;
        let stride = self.width as usize * CHANNELS;
        let back = (HALF * self.width + HALF) as usize;
        let mut a = self.px.as_ptr().add((self.place as usize - back) * CHANNELS);
        let mut b = self.px.as_ptr().add((s as usize - back) * CHANNELS);
        let mut w = self.around.as_ptr();
        let (mut squares, mut sums, mut rest, mut known) = (f32x4_splat(0.0), f32x4_splat(0.0), 0.0f32, 0.0f32);
        for _ in 0..PATCH {
            for i in 0..PATCH {
                let weight = *w.add(i);
                let d = f32x4_sub(v128_load(a.add(i * CHANNELS) as *const v128), v128_load(b.add(i * CHANNELS) as *const v128));
                let f = *a.add(i * CHANNELS + 4) - *b.add(i * CHANNELS + 4);
                let wd = f32x4_mul(f32x4_splat(weight), d);
                sums = f32x4_add(sums, wd);
                squares = f32x4_add(squares, f32x4_mul(wd, d));
                rest += weight * f * f;
                known += weight;
            }
            let sum = f32x4_extract_lane::<0>(squares) + f32x4_extract_lane::<1>(squares)
                + f32x4_extract_lane::<2>(squares) + f32x4_extract_lane::<3>(squares) + rest;
            if sum > limit {
                let m = f32x4_mul(sums, sums);
                let mean = f32x4_extract_lane::<0>(m) + f32x4_extract_lane::<1>(m) + f32x4_extract_lane::<2>(m);
                if (sum - sum * SLACK - limit * (1.0 + 1e-6)) * known > mean { return true; }
            }
            a = a.add(stride);
            b = b.add(stride);
            w = w.add(PATCH);
        }
        // On grain nearly every candidate gets this far, so the whole price is worked out before the exact sums are.
        let sum = f64::from(f32x4_extract_lane::<0>(squares) + f32x4_extract_lane::<1>(squares)
            + f32x4_extract_lane::<2>(squares) + f32x4_extract_lane::<3>(squares) + rest);
        let (r, g, b) = (f64::from(f32x4_extract_lane::<0>(sums)), f64::from(f32x4_extract_lane::<1>(sums)), f64::from(f32x4_extract_lane::<2>(sums)));
        self.price(self.place, s, sum, r, g, b).0 - 4.0 * f64::from(SLACK) * sum / self.total > cutoff * HAIR
    }

    /// The mean squared difference and the colour shift that goes with it, from the sums over a whole patch.
    #[inline]
    fn price(&self, p: i32, s: i32, mut sum: f64, r1: f64, g1: f64, b1: f64) -> (f64, f64, f64, f64) {
        let total = self.total;
        if let Some(light) = self.light {
            let mut d = 0.0f64;
            for c in 0..3 {
                let e = f64::from(light[p as usize * 3 + c]) - f64::from(light[s as usize * 3 + c]);
                d += e * e;
            }
            sum += total * LIGHT_PRICE * d;
        }
        let keep = 1.0 / (total * (1.0 + SHIFT_PRICE));
        let (r, g, b) = (limit(r1 * keep), limit(g1 * keep), limit(b1 * keep));
        ((sum - 2.0 * (r * r1 + g * g1 + b * b1)) / total + (1.0 + SHIFT_PRICE) * (r * r + g * g + b * b), r, g, b)
    }

    /// The exact sums of `distance` for a patch inside the picture. The five squares of a pixel are added one after
    /// another, as the reference does, so only the subtractions and products go two at a time.
    #[inline]
    unsafe fn sums(&self, s: i32, sum: &mut f64) -> (f64x2, f64) {
        let stride = self.width as usize * CHANNELS;
        let back = (HALF * self.width + HALF) as usize;
        let mut a = self.px.as_ptr().add((self.place as usize - back) * CHANNELS);
        let mut b = self.px.as_ptr().add((s as usize - back) * CHANNELS);
        let mut w = self.around.as_ptr();
        let (mut rg1, mut b1, mut all) = (f64x2_splat(0.0), 0.0f64, 0.0f64);
        for _ in 0..PATCH {
            for i in 0..PATCH {
                let weight = f64::from(*w.add(i));
                if weight == 0.0 { continue; }
                let (at, from) = (a.add(i * CHANNELS), b.add(i * CHANNELS));
                let (va, vb) = (v128_load(at as *const v128), v128_load(from as *const v128));
                let rg = f64x2_sub(f64x2_promote_low_f32x4(va), f64x2_promote_low_f32x4(vb));
                let ce = f64x2_sub(
                    f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(va, va)),
                    f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(vb, vb)),
                );
                let f = f64::from(*at.add(4)) - f64::from(*from.add(4));
                let (rg2, ce2) = (f64x2_mul(rg, rg), f64x2_mul(ce, ce));
                rg1 = f64x2_add(rg1, f64x2_mul(f64x2_splat(weight), rg));
                b1 += weight * f64x2_extract_lane::<0>(ce);
                all += weight * (f64x2_extract_lane::<0>(rg2) + f64x2_extract_lane::<1>(rg2)
                    + f64x2_extract_lane::<0>(ce2) + f64x2_extract_lane::<1>(ce2) + f * f);
            }
            a = a.add(stride);
            b = b.add(stride);
            w = w.add(PATCH);
        }
        *sum = all;
        (rg1, b1)
    }

    /// The reference's `distance`, step for step.
    fn distance(&mut self, s: i32, cutoff: f64) -> f64 {
        let total = self.total;
        if total <= 0.0 { return f64::INFINITY; }
        let most = cutoff * total * HAIR;
        if self.in_picture && most.is_finite() && unsafe { self.hopeless(s, cutoff, most) } { return f64::INFINITY; }
        let (mut known, mut r1, mut g1, mut b1, mut sum) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64);
        let p = self.place;
        let mut k = 0;
        if self.in_picture {
            let (rg, b) = unsafe { self.sums(s, &mut sum) };
            r1 = f64x2_extract_lane::<0>(rg);
            g1 = f64x2_extract_lane::<1>(rg);
            b1 = b;
            known = total;
        } else { for j in -HALF..=HALF {
            for i in -HALF..=HALF {
                let w = f64::from(self.around[k]);
                k += 1;
                if w == 0.0 { continue; }
                let at = (p + j * self.width + i) as usize * CHANNELS;
                let from = (s + j * self.width + i) as usize * CHANNELS;
                let (a, b) = (&self.px[at..at + CHANNELS], &self.px[from..from + CHANNELS]);
                let r = f64::from(a[0]) - f64::from(b[0]);
                let g = f64::from(a[1]) - f64::from(b[1]);
                let c = f64::from(a[2]) - f64::from(b[2]);
                let e = f64::from(a[3]) - f64::from(b[3]);
                let f = f64::from(a[4]) - f64::from(b[4]);
                known += w;
                r1 += w * r;
                g1 += w * g;
                b1 += w * c;
                sum += w * (r * r + g * g + c * c + e * e + f * f);
            }
            if sum > most && sum - (r1 * r1 + g1 * g1 + b1 * b1) / known > most { return f64::INFINITY; }
        } }
        if sum > most && sum - (r1 * r1 + g1 * g1 + b1 * b1) / known > most { return f64::INFINITY; }
        let (d, r, g, b) = self.price(p, s, sum, r1, g1, b1);
        self.last = [r as f32, g as f32, b as f32];
        d
    }

    #[inline]
    fn keep_shift(&mut self) {
        let k = self.place as usize * 3;
        self.shift[k..k + 3].copy_from_slice(&self.last);
    }
    #[inline]
    fn cell(&self, s: i32) -> usize {
        (((s / self.width) >> 2) * self.uses_width + ((s % self.width) >> 2)) as usize
    }
    #[inline]
    fn repeats(&self, s: i32) -> f64 {
        let over = f64::from(self.uses[self.cell(s)]) / 16.0 - 1.0;
        if over > 0.0 { self.repeat_price * if over < 4.0 { over } else { 4.0 } } else { 0.0 }
    }
    /// A random centre within `reach` of `centre`, the row drawn first when `row_first`.
    #[inline]
    fn nearby(&self, rand: &mut Rand, centre: i32, reach: i32, row_first: bool) -> i32 {
        let (cx, cy) = (centre % self.width, centre / self.width);
        let first = rand.around(reach);
        let second = rand.around(reach);
        let (dx, dy) = if row_first { (second, first) } else { (first, second) };
        within(cy + dy, HALF, self.height - 1 - HALF) * self.width + within(cx + dx, HALF, self.width - 1 - HALF)
    }
}

/// `LevelSearch.search`.
fn search(level: &mut Level, cost: &mut [f32], is_target: &[u8], radius: i32, rand: &mut Rand) {
    let n = level.source.len() as i32;
    let targets = level.targets;
    let mut sum = 0.0f64;
    for &p in targets {
        level.look(p, None);
        cost[p as usize] = level.distance(level.source[p as usize], f64::INFINITY) as f32;
        level.keep_shift();
        sum += f64::from(cost[p as usize]);
    }
    level.repeat_price = 0.5 * (sum / targets.len().max(1) as f64) + 1.0;
    for pass in 0..2 {
        let step = if pass == 0 { 1 } else { -1 };
        for at in 0..targets.len() {
            let p = targets[if pass == 0 { at } else { targets.len() - 1 - at }];
            level.look(p, None);
            let own = level.source[p as usize];
            let mut best = own;
            let mut best_cost = f64::from(cost[p as usize]) + level.repeats(best);
            for side in 0..2 {
                let off = if side == 0 { step } else { level.width * step };
                let q = p - off;
                if q < 0 || q >= n || is_target[q as usize] == 0 { continue; }
                let s = level.source[q as usize] + off;
                if s == best || s < 0 || s >= n || level.allowed[s as usize] == 0 { continue; }
                let extra = level.repeats(s);
                let d = level.distance(s, best_cost - extra);
                if d + extra < best_cost {
                    best = s;
                    best_cost = d + extra;
                    cost[p as usize] = d as f32;
                    level.keep_shift();
                }
            }
            let mut reach = radius;
            while reach >= 1 {
                let s = level.nearby(rand, best, reach, false);
                reach >>= 1;
                if s == best || level.allowed[s as usize] == 0 { continue; }
                let extra = level.repeats(s);
                let d = level.distance(s, best_cost - extra);
                if d + extra < best_cost {
                    best = s;
                    best_cost = d + extra;
                    cost[p as usize] = d as f32;
                    level.keep_shift();
                }
            }
            if best != own {
                let (was, now) = (level.cell(own), level.cell(best));
                level.source[p as usize] = best;
                if was != now {
                    level.uses[was] = level.uses[was].wrapping_sub(1);
                    level.uses[now] = level.uses[now].wrapping_add(1);
                }
            }
        }
    }
}

/// `LevelSearch.vote`.
fn vote(level: &mut Level, cost: &[f32], state: &[u8], sharpness: f64, sums: &mut [f32], weights: &mut [f32]) {
    let targets = level.targets;
    let mut sum = 0.0f64;
    for &p in targets { sum += f64::from(cost[p as usize]).min(1e6); }
    let scale = 1.0 / (sum / targets.len().max(1) as f64 + 1.0);
    let mut falloff = [0.0f32; AREA];
    for j in -HALF..=HALF {
        for i in -HALF..=HALF {
            falloff[((j + HALF) * 7 + i + HALF) as usize] = unsafe { exp(-f64::from(i * i + j * j) * sharpness) } as f32;
        }
    }
    sums.fill(0.0);
    weights.fill(0.0);
    let (w, h) = (level.width, level.height);
    for &p in targets {
        let s = level.source[p as usize];
        let (x, y) = (p % w, p / w);
        let trust = unsafe { exp(-f64::from(cost[p as usize]) * scale) } + 1e-4;
        let k = p as usize * 3;
        let shift = [f64::from(level.shift[k]), f64::from(level.shift[k + 1]), f64::from(level.shift[k + 2]), 0.0, 0.0];
        for j in -HALF..=HALF {
            if y + j < 0 || y + j >= h { continue; }
            for i in -HALF..=HALF {
                if x + i < 0 || x + i >= w { continue; }
                let t = (p + j * w + i) as usize;
                if state[t] != HOLE { continue; }
                let weight = trust * f64::from(falloff[((j + HALF) * 7 + i + HALF) as usize]);
                let from = (s + j * w + i) as usize * CHANNELS;
                let source = &level.px[from..from + CHANNELS];
                let into = &mut sums[t * CHANNELS..t * CHANNELS + CHANNELS];
                for c in 0..CHANNELS {
                    into[c] = (f64::from(into[c]) + weight * (f64::from(source[c]) + shift[c])) as f32;
                }
                weights[t] = (f64::from(weights[t]) + weight) as f32;
            }
        }
    }
    for &p in targets {
        let p = p as usize;
        if state[p] != HOLE || weights[p] <= 0.0 { continue; }
        for c in 0..CHANNELS {
            level.px[p * CHANNELS + c] = (f64::from(sums[p * CHANNELS + c]) / f64::from(weights[p])) as f32;
        }
    }
}

/// `LevelSearch.refine`: search and vote, round after round.
///
/// # Safety
/// `args` points at a filled argument block whose arrays have the sizes the block's width and height imply.
#[no_mangle]
pub unsafe extern "C" fn refine(args: *mut LevelArgs) {
    let a = &mut *args;
    let mut level = Level::new(a);
    let n = level.source.len();
    let cost = from_raw_parts_mut(a.cost as *mut f32, n);
    let state = from_raw_parts(a.state as *const u8, n);
    let radii = from_raw_parts(a.radii as *const i32, a.round_count as usize);
    let mut rand = Rand(a.rand);
    let mut is_target = vec![0u8; n];
    for &p in level.targets { is_target[p as usize] = 1; }
    let mut sums = vec![0.0f32; n * CHANNELS];
    let mut weights = vec![0.0f32; n];
    for (round, &radius) in radii.iter().enumerate() {
        self::round(round as u32);
        search(&mut level, cost, &is_target, radius, &mut rand);
        vote(&mut level, cost, state, if round + 1 == radii.len() { 0.8 } else { 0.25 }, &mut sums, &mut weights);
    }
    a.rand = rand.0;
}

/// `LevelSearch.peel`.
///
/// # Safety
/// As `search`; `state`, `depth` and `sources` must be set too.
#[no_mangle]
pub unsafe extern "C" fn peel(args: *mut LevelArgs) {
    let a = &mut *args;
    let mut level = Level::new(a);
    let n = level.source.len();
    let state = from_raw_parts(a.state as *const u8, n);
    let depth = from_raw_parts(a.depth as *const u16, n);
    let sources = from_raw_parts(a.sources as *const i32, a.source_count as usize);
    let mut rand = Rand(a.rand);
    let targets = level.targets;
    let thorough = a.thorough != 0;
    let stride = a.stride as usize;
    let mut filled: Vec<u8> = state.iter().map(|&s| u8::from(s == KNOWN)).collect();
    let mut given = vec![0u8; if thorough { 0 } else { n }];
    let deepest = depth.iter().copied().max().unwrap_or(0);
    let mut done: Vec<i32> = Vec::new();
    for ring in 0..=deepest {
        done.clear();
        for &p in targets {
            if depth[p as usize] != ring { continue; }
            level.look(p, Some(&filled));
            let mut best = f64::INFINITY;
            let mut from = sources[(rand.next() * sources.len() as f64) as usize];
            let mut k = (rand.next() * stride as f64) as usize;
            while k < sources.len() {
                let s = sources[k];
                let d = level.distance(s, best);
                if d < best {
                    best = d;
                    from = s;
                    level.keep_shift();
                }
                k += stride;
            }
            if !thorough {
                let consider = |level: &mut Level, s: i32, from: &mut i32, best: &mut f64| {
                    if s == *from || s < 0 || s as usize >= n || level.allowed[s as usize] == 0 { return; }
                    let d = level.distance(s, *best);
                    if d < *best {
                        *best = d;
                        *from = s;
                        level.keep_shift();
                    }
                };
                for j in -1..=1 {
                    for i in -1..=1 {
                        let q = p + j * level.width + i;
                        if q >= 0 && (q as usize) < n && given[q as usize] != 0 {
                            let s = level.source[q as usize] + p - q;
                            consider(&mut level, s, &mut from, &mut best);
                        }
                    }
                }
                for own in [true, false] {
                    let mut reach = if own { 64 } else { 16 };
                    while reach >= 1 {
                        let s = level.nearby(&mut rand, if own { p } else { from }, reach, true);
                        consider(&mut level, s, &mut from, &mut best);
                        reach >>= 1;
                    }
                }
                given[p as usize] = 1;
            }
            level.source[p as usize] = from;
            if ring > 0 {
                for c in 0..CHANNELS {
                    let shift = if c < 3 { f64::from(level.shift[p as usize * 3 + c]) } else { 0.0 };
                    level.px[p as usize * CHANNELS + c] = (f64::from(level.px[from as usize * CHANNELS + c]) + shift) as f32;
                }
                done.push(p);
            }
        }
        for &p in &done { filled[p as usize] = 1; }
    }
    a.rand = rand.0;
}

/// Argument block of `finish`.
#[repr(C)]
pub struct JoinArgs {
    width: u32,
    height: u32,
    /// The photo's RGBA bytes; the hole is painted in place as the search goes. Sources are read from here too: they are
    /// known pixels, which nothing writes.
    out: u32,
    /// Written: what to add to a pixel's place to get the place it copies.
    offset: u32,
    /// Role per pixel, plus `TARGET` and `CLEAN`.
    state: u32,
    coarse_width: u32,
    coarse_height: u32,
    coarse_allowed: u32,
    coarse_source: u32,
    shift: u32,
    light: u32,
    /// Read and written back.
    rand: u32,
}

struct Joins<'a> {
    width: i32,
    height: i32,
    out: &'a mut [u8],
    offset: &'a mut [i32],
    state: &'a [u8],
    coarse_width: i32,
    coarse_height: i32,
    shift: &'a [f32],
    light: Option<&'a [f32]>,
    ignored: bool,
    whole: bool,
    in_patch: f64,
    present: [bool; AREA],
    /// The patch being decided: two registers a row (pixels 0-3, then 4-6), alpha cleared.
    seen: [v128; 2 * PATCH],
}

impl Joins<'_> {
    #[inline]
    fn coarse_of(&self, p: i32) -> usize {
        let (x, y) = (p % self.width, p / self.width);
        ((y >> 1).min(self.coarse_height - 1) * self.coarse_width + (x >> 1).min(self.coarse_width - 1)) as usize
    }

    #[inline]
    unsafe fn row(&self, at: usize) -> (v128, v128) {
        let ptr = self.out.as_ptr().add(at * 4);
        // The second load starts at pixel 3, which the first already holds, so that it stays inside the patch.
        (
            v128_and(v128_load(ptr as *const v128), u32x4(0xff_ffff, 0xff_ffff, 0xff_ffff, 0xff_ffff)),
            v128_and(v128_load(ptr.add(12) as *const v128), u32x4(0, 0xff_ffff, 0xff_ffff, 0xff_ffff)),
        )
    }

    fn look(&mut self, p: i32) {
        let (w, h) = (self.width, self.height);
        let (x, y) = (p % w, p / w);
        self.whole = !self.ignored && x >= HALF && y >= HALF && x < w - HALF && y < h - HALF;
        if self.whole {
            self.in_patch = AREA as f64;
            for j in 0..PATCH as i32 {
                let (a, b) = unsafe { self.row((p + (j - HALF) * w - HALF) as usize) };
                self.seen[j as usize * 2] = a;
                self.seen[j as usize * 2 + 1] = b;
            }
            return;
        }
        let mut count = 0;
        let mut k = 0;
        for j in -HALF..=HALF {
            for i in -HALF..=HALF {
                let (u, v) = (x + i, y + j);
                self.present[k] = u >= 0 && v >= 0 && u < w && v < h && self.state[(v * w + u) as usize] & 3 != IGNORED;
                count += i32::from(self.present[k]);
                k += 1;
            }
        }
        self.in_patch = f64::from(count);
    }

    fn distance(&self, p: i32, s: i32, cutoff: f64) -> f64 {
        let most = cutoff * self.in_patch * HAIR;
        let (mut n, mut r1, mut g1, mut b1, mut sum) = (0i32, 0i32, 0i32, 0i32, 0i32);
        let misses = |n: i32, r1: i32, g1: i32, b1: i32, sum: i32| -> bool {
            let (r, g, b, sum) = (f64::from(r1), f64::from(g1), f64::from(b1), f64::from(sum));
            // The reference divides by `n` instead. Where rounding tells the two apart the full price decides.
            sum > most && (sum - most) * f64::from(n) > r * r + g * g + b * b
        };
        if self.whole {
            let mut squares = i32x4_splat(0);
            // Sixteen-bit lanes hold 28 differences of at most 255 each.
            let mut sums = i16x8_splat(0);
            for j in 0..PATCH {
                let (a, b) = unsafe { self.row((s + (j as i32 - HALF) * self.width - HALF) as usize) };
                for (seen, from) in [(self.seen[j * 2], a), (self.seen[j * 2 + 1], b)] {
                    let low = i16x8_sub(i16x8_extend_low_u8x16(seen), i16x8_extend_low_u8x16(from));
                    let high = i16x8_sub(i16x8_extend_high_u8x16(seen), i16x8_extend_high_u8x16(from));
                    squares = i32x4_add(squares, i32x4_add(i32x4_dot_i16x8(low, low), i32x4_dot_i16x8(high, high)));
                    sums = i16x8_add(sums, i16x8_add(low, high));
                }
                n += PATCH as i32;
                let pairs = i32x4_add(squares, i32x4_shuffle::<2, 3, 0, 1>(squares, squares));
                sum = i32x4_extract_lane::<0>(pairs) + i32x4_extract_lane::<1>(pairs);
                if f64::from(sum) > most || j == PATCH - 1 {
                    let both = i32x4_add(i32x4_extend_low_i16x8(sums), i32x4_extend_high_i16x8(sums));
                    r1 = i32x4_extract_lane::<0>(both);
                    g1 = i32x4_extract_lane::<1>(both);
                    b1 = i32x4_extract_lane::<2>(both);
                    if misses(n, r1, g1, b1, sum) { return f64::INFINITY; }
                }
            }
        } else {
            let mut k = 0;
            for j in -HALF..=HALF {
                for i in -HALF..=HALF {
                    k += 1;
                    if !self.present[k - 1] { continue; }
                    let a = (p + j * self.width + i) as usize * 4;
                    let b = (s + j * self.width + i) as usize * 4;
                    let r = i32::from(self.out[a]) - i32::from(self.out[b]);
                    let g = i32::from(self.out[a + 1]) - i32::from(self.out[b + 1]);
                    let c = i32::from(self.out[a + 2]) - i32::from(self.out[b + 2]);
                    n += 1;
                    r1 += r;
                    g1 += g;
                    b1 += c;
                    sum += r * r + g * g + c * c;
                }
                if misses(n, r1, g1, b1, sum) { return f64::INFINITY; }
            }
        }
        let (count, mut r1, mut g1, mut b1, mut sum) = (f64::from(n), f64::from(r1), f64::from(g1), f64::from(b1), f64::from(sum));
        if let Some(light) = self.light {
            let (here, there) = (self.coarse_of(p) * 3, self.coarse_of(s) * 3);
            let lr = f64::from(light[here]) - f64::from(light[there]);
            let lg = f64::from(light[here + 1]) - f64::from(light[there + 1]);
            let lb = f64::from(light[here + 2]) - f64::from(light[there + 2]);
            sum = sum - 2.0 * (lr * r1 + lg * g1 + lb * b1) + count * (lr * lr + lg * lg + lb * lb);
            r1 -= count * lr;
            g1 -= count * lg;
            b1 -= count * lb;
        }
        let keep = 1.0 / (count * (1.0 + SHIFT_PRICE));
        let (r, g, b) = (limit(r1 * keep), limit(g1 * keep), limit(b1 * keep));
        (sum - 2.0 * (r * r1 + g * g1 + b * b1)) / count + (1.0 + SHIFT_PRICE) * (r * r + g * g + b * b)
    }

    fn copy(&mut self, p: i32) {
        if self.state[p as usize] & 3 != HOLE { return; }
        let s = p + self.offset[p as usize];
        let (here, there) = (self.coarse_of(p) * 3, if self.light.is_some() { self.coarse_of(s) * 3 } else { 0 });
        for c in 0..3 {
            let relit = self.light.map_or(0.0, |l| f64::from(l[here + c]) - f64::from(l[there + c]));
            let value = f64::from(self.out[s as usize * 4 + c]) + f64::from(self.shift[here + c]) + relit;
            // As a clamped byte array stores it: ties to even.
            let value = if value < 0.0 { 0.0 } else if value > 255.0 { 255.0 } else { f64x2_extract_lane::<0>(f64x2_nearest(f64x2_splat(value))) };
            self.out[p as usize * 4 + c] = value as u8;
        }
    }
}

/// The first half of `finishOffsets`: the coarser level's offsets, doubled, and the pixels copied through them.
fn inherit(j: &mut Joins, coarse_source: &[i32], rand: &mut Rand) {
    let (w, h, cw) = (j.width, j.height, j.coarse_width);
    let allowed = |j: &Joins, s: i32| j.state[s as usize] & USABLE != 0;
    let mut last_good = j.state.iter().position(|&s| s & CLEAN != 0).map_or(-1, |p| p as i32);
    for y in 0..h { for x in 0..w {
        let p = y * w + x;
        if j.state[p as usize] & TARGET == 0 { continue; }
        let (cx, cy) = ((x >> 1).min(cw - 1), (y >> 1).min(j.coarse_height - 1));
        let from = coarse_source[(cy * cw + cx) as usize];
        let sx = within(x + 2 * (from % cw - cx), HALF, w - 1 - HALF);
        let sy = within(y + 2 * (from / cw - cy), HALF, h - 1 - HALF);
        let mut s = sy * w + sx;
        let mut reach = 2;
        while reach <= 64 && !allowed(j, s) {
            for _ in 0..6 {
                if allowed(j, s) { break; }
                let dy = rand.around(reach);
                let dx = rand.around(reach);
                s = within(sy + dy, HALF, h - 1 - HALF) * w + within(sx + dx, HALF, w - 1 - HALF);
            }
            reach *= 2;
        }
        if j.state[s as usize] & CLEAN == 0 { s = last_good; }
        last_good = s;
        j.offset[p as usize] = s - p;
        j.copy(p);
    } }
}

/// Whether the four pixels from `at` are targets that agree with all of their neighbours, which are targets too.
#[inline]
unsafe fn unsplit(state: &[u8], offset: &[i32], at: usize, width: usize) -> bool {
    let four = |p: usize| v128_load(offset.as_ptr().add(p) as *const v128);
    let marks = |p: usize| (state.as_ptr().add(p) as *const u32).read_unaligned() & 0x0404_0404 == 0x0404_0404;
    if !marks(at) || !marks(at - 1) || !marks(at + 1) || !marks(at - width) || !marks(at + width) { return false; }
    let own = four(at);
    let same = v128_and(
        v128_and(i32x4_eq(own, four(at - 1)), i32x4_eq(own, four(at + 1))),
        v128_and(i32x4_eq(own, four(at - width)), i32x4_eq(own, four(at + width))),
    );
    i32x4_all_true(same)
}

/// `finishOffsets`.
///
/// # Safety
/// `args` points at a filled argument block whose arrays have the sizes the block's widths and heights imply.
#[no_mangle]
pub unsafe extern "C" fn finish(args: *mut JoinArgs) {
    let a = &mut *args;
    let n = (a.width * a.height) as usize;
    let coarse = (a.coarse_width * a.coarse_height) as usize;
    let marks = from_raw_parts_mut(a.state as *mut u8, n);
    let coarse_allowed = from_raw_parts(a.coarse_allowed as *const u8, coarse);
    for y in 0..a.height as usize {
        let row = &coarse_allowed[(y >> 1).min(a.coarse_height as usize - 1) * a.coarse_width as usize..];
        for x in 0..a.width as usize {
            let mark = &mut marks[y * a.width as usize + x];
            if *mark & CLEAN != 0 && row[(x >> 1).min(a.coarse_width as usize - 1)] == 1 { *mark |= USABLE; }
        }
    }
    let state: &[u8] = marks;
    let mut j = Joins {
        width: a.width as i32,
        height: a.height as i32,
        out: from_raw_parts_mut(a.out as *mut u8, n * 4),
        offset: from_raw_parts_mut(a.offset as *mut i32, n),
        state,
        coarse_width: a.coarse_width as i32,
        coarse_height: a.coarse_height as i32,
        shift: from_raw_parts(a.shift as *const f32, coarse * 3),
        light: if a.light == 0 { None } else { Some(from_raw_parts(a.light as *const f32, coarse * 3)) },
        ignored: state.iter().any(|&s| s & 3 == IGNORED),
        whole: true,
        in_patch: 0.0,
        present: [false; AREA],
        seen: [i32x4_splat(0); 2 * PATCH],
    };
    let width = j.width;
    let mut rand = Rand(a.rand);
    inherit(&mut j, from_raw_parts(a.coarse_source as *const i32, coarse), &mut rand);
    a.rand = rand.0;
    let around = [-1, 1, -width, width];
    let blocks = (width >> 3) + 1;
    let mut changed_at = vec![0i32; (blocks * ((j.height >> 3) + 1)) as usize];
    let mut tick = 0i32;
    let mut seams: Vec<i32> = Vec::new();
    let mut visited: Vec<i32> = Vec::new();
    for pass in 0..6 {
        // The first pass goes over every target in raster order, which needs no list of them.
        let length = if pass == 0 { n } else { seams.len() };
        let mut kept: Vec<i32> = Vec::new();
        let mut kept_at: Vec<i32> = Vec::new();
        let mut k = 0;
        while k < length {
            // Most pixels of the first pass lie inside one piece: skip four at a time while nothing splits them.
            if pass == 0 && k >= width as usize && k + 4 + width as usize <= n && unsplit(state, j.offset, k, width as usize) { k += 4; continue; }
            let at = if pass % 2 == 1 { length - 1 - k } else { k };
            k += 1;
            let p = if pass == 0 {
                if state[at] & TARGET == 0 { continue; }
                at as i32
            } else { seams[at] };
            let own = j.offset[p as usize];
            let mut beside = [NONE; 4];
            for side in 0..4 {
                let q = p + around[side];
                if q >= 0 && (q as usize) < n && state[q as usize] & TARGET != 0 { beside[side] = j.offset[q as usize]; }
            }
            let splits = |off: i32| -> i32 { beside.iter().map(|&b| i32::from(b != NONE && b != off)).sum() };
            let apart = splits(own);
            if apart == 0 { continue; }
            tick += 1;
            kept.push(p);
            kept_at.push(tick);
            let (x, y) = (p % width, p / width);
            if pass > 0 {
                let since = visited[at];
                let (left, right) = ((x - HALF).max(0) >> 3, (x + HALF).min(width - 1) >> 3);
                let (top, low) = ((y - HALF).max(0) >> 3, (y + HALF).min(j.height - 1) >> 3);
                let touched = (top..=low).any(|v| (left..=right).any(|u| changed_at[(v * blocks + u) as usize] >= since));
                if !touched { continue; }
            }
            j.look(p);
            let plain = j.distance(p, p + own, f64::INFINITY);
            let keep_together = 0.15 * plain + 2.0;
            let mut best = own;
            let mut best_cost = plain + f64::from(apart) * keep_together;
            for option in 0..if pass < 2 { 8 } else { 4 } {
                let off = if option < 4 { beside[option] } else { own + around[option - 4] };
                if off == NONE || off == best { continue; }
                // Neighbours often agree, and a second look at an offset that lost would lose again.
                if beside[..option.min(4)].contains(&off) { continue; }
                let s = p + off;
                if s < 0 || s as usize >= n || state[s as usize] & USABLE == 0 { continue; }
                let extra = f64::from(splits(off)) * keep_together;
                if extra >= best_cost { continue; }
                let d = j.distance(p, s, best_cost - extra) + extra;
                if d < best_cost {
                    best = off;
                    best_cost = d;
                }
            }
            if best != own {
                j.offset[p as usize] = best;
                j.copy(p);
                changed_at[((y >> 3) * blocks + (x >> 3)) as usize] = tick;
            }
        }
        let settled = pass > 0 && kept.len() as f64 > 0.9 * length as f64;
        if pass % 2 == 1 {
            kept.reverse();
            kept_at.reverse();
        }
        seams = kept;
        visited = kept_at;
        if settled { break; }
    }
}

/// One grid of `solveByteHealMembrane`.
struct Grid {
    width: usize,
    height: usize,
    u: Vec<f64>,
    b: Vec<f64>,
    free: Vec<u8>,
    inner: Vec<u32>,
    edge: Vec<u32>,
}

impl Grid {
    fn new(free: Vec<u8>, width: usize, height: usize) -> Grid {
        let (mut inner, mut edge) = (Vec::new(), Vec::new());
        for parity in 0..2 {
            for y in 0..height {
                let mut x = (y + parity) & 1;
                while x < width {
                    let p = y * width + x;
                    if free[p] != 0 {
                        if x > 0 && x < width - 1 && y > 0 && y < height - 1 { inner.push(p as u32) } else { edge.push(p as u32) }
                    }
                    x += 2;
                }
            }
        }
        Grid { width, height, u: vec![0.0; width * height * 3], b: vec![0.0; width * height * 3], free, inner, edge }
    }

    /// `b` plus the neighbours a pixel has, and how many those are.
    #[inline]
    fn gather(&self, p: usize, c: usize) -> (f64, f64) {
        let (row, x, y, at) = (self.width * 3, p % self.width, p / self.width, p * 3 + c);
        let (mut sum, mut n) = (self.b[at], 0.0);
        if x > 0 { sum += self.u[at - 3]; n += 1.0; }
        if x < self.width - 1 { sum += self.u[at + 3]; n += 1.0; }
        if y > 0 { sum += self.u[at - row]; n += 1.0; }
        if y < self.height - 1 { sum += self.u[at + row]; n += 1.0; }
        (sum, n)
    }

    fn sweep(&mut self, sweeps: usize) -> f64 {
        let row = self.width * 3;
        let mut change = 0.0f64;
        for _ in 0..sweeps {
            let mut pair = f64x2_splat(0.0);
            change = 0.0;
            let (u, b) = (self.u.as_mut_ptr(), self.b.as_ptr());
            for &p in &self.inner {
                // An inner pixel has all four neighbours, so every read and write below is inside the grid.
                unsafe {
                    let at = p as usize * 3;
                    let two = |o: usize| v128_load64_two(u.add(o));
                    let sum = f64x2_add(f64x2_add(f64x2_add(f64x2_add(two(at - 3), two(at + 3)), two(at - row)), two(at + row)), v128_load64_two(b.add(at)));
                    let next = f64x2_mul(sum, f64x2_splat(0.25));
                    pair = f64x2_max(pair, f64x2_abs(f64x2_sub(next, two(at))));
                    v128_store(u.add(at) as *mut v128, next);
                    let k = at + 2;
                    let next = (*u.add(k - 3) + *u.add(k + 3) + *u.add(k - row) + *u.add(k + row) + *b.add(k)) * 0.25;
                    let delta = (next - *u.add(k)).abs();
                    *u.add(k) = next;
                    if delta > change { change = delta; }
                }
            }
            change = change.max(f64x2_extract_lane::<0>(pair)).max(f64x2_extract_lane::<1>(pair));
            for i in 0..self.edge.len() {
                let p = self.edge[i] as usize;
                for c in 0..3 {
                    let (sum, n) = self.gather(p, c);
                    if n == 0.0 { continue; }
                    let next = sum / n;
                    let delta = (next - self.u[p * 3 + c]).abs();
                    self.u[p * 3 + c] = next;
                    if delta > change { change = delta; }
                }
            }
        }
        change
    }
}

#[inline]
unsafe fn v128_load64_two(at: *const f64) -> v128 { v128_load(at as *const v128) }

fn cycle(grids: &mut [Grid]) -> f64 {
    let (first, rest) = grids.split_at_mut(1);
    let grid = &mut first[0];
    if rest.is_empty() {
        let mut change = 1.0;
        let mut pass = 0;
        while pass < 96 && change > 1e-9 { change = grid.sweep(1); pass += 1; }
        return change;
    }
    grid.sweep(2);
    let next = &mut rest[0];
    next.u.fill(0.0);
    next.b.fill(0.0);
    for y in 0..grid.height {
        for x in 0..grid.width {
            let p = y * grid.width + x;
            let coarse = (y >> 1) * next.width + (x >> 1);
            if grid.free[p] == 0 || next.free[coarse] == 0 { continue; }
            if x > 0 && y > 0 && x < grid.width - 1 && y < grid.height - 1 {
                let (row, at) = (grid.width * 3, p * 3);
                let (u, b) = (&grid.u[at - row..at + row + 3], &grid.b[at..at + 3]);
                for c in 0..3 {
                    let sum = b[c] + u[row + c - 3] + u[row + c + 3] + u[c] + u[2 * row + c];
                    next.b[coarse * 3 + c] += sum - 4.0 * u[row + c];
                }
                continue;
            }
            for c in 0..3 {
                let (sum, n) = grid.gather(p, c);
                next.b[coarse * 3 + c] += sum - n * grid.u[p * 3 + c];
            }
        }
    }
    cycle(rest);
    let next = &rest[0];
    let (row, max_x, max_y) = (next.width * 3, next.width as i32 - 1, next.height as i32 - 1);
    for y in 0..grid.height as i32 {
        let yy = (y - 1) >> 1;
        let (y0, y1) = (within(yy, 0, max_y) as usize, (yy + 1).min(max_y) as usize);
        let ty = if y & 1 == 1 { 0.25 } else { 0.75 };
        for x in 0..grid.width as i32 {
            let p = y as usize * grid.width + x as usize;
            if grid.free[p] == 0 { continue; }
            let xx = (x - 1) >> 1;
            let (x0, x1) = (within(xx, 0, max_x) as usize, (xx + 1).min(max_x) as usize);
            let tx = if x & 1 == 1 { 0.25 } else { 0.75 };
            let (a, b, d, e) = (y0 * row + x0 * 3, y0 * row + x1 * 3, y1 * row + x0 * 3, y1 * row + x1 * 3);
            for c in 0..3 {
                let top = next.u[a + c] + (next.u[b + c] - next.u[a + c]) * tx;
                let bottom = next.u[d + c] + (next.u[e + c] - next.u[d + c]) * tx;
                grid.u[p * 3 + c] = grid.u[p * 3 + c] + top + (bottom - top) * ty;
            }
        }
    }
    grid.sweep(2)
}

/// `solveByteHealMembrane` of `src/tools/paint/healMembraneMultigrid.ts`.
///
/// # Safety
/// `membrane` (f64) and `source` (f32, or null) hold `width * height * 3` values, `mask` `width * height` bytes.
#[no_mangle]
pub unsafe extern "C" fn solve_membrane(membrane: *mut f64, mask: *const u8, width: usize, height: usize, source: *const f32) {
    let n = width * height;
    let free: Vec<u8> = from_raw_parts(mask, n).iter().map(|&m| u8::from(m != 0)).collect();
    if !free.contains(&1) { return; }
    let mut top = Grid::new(free, width, height);
    let membrane = from_raw_parts_mut(membrane, n * 3);
    top.u.copy_from_slice(membrane);
    if !source.is_null() {
        for (b, &v) in top.b.iter_mut().zip(from_raw_parts(source, n * 3)) { *b = f64::from(v); }
    }
    let mut grids = vec![top];
    loop {
        let last = &grids[grids.len() - 1];
        let (w, h) = (last.width, last.height);
        if w.min(h) <= 6 { break; }
        let (cw, ch) = ((w + 1) >> 1, (h + 1) >> 1);
        let mut coarse = vec![0u8; cw * ch];
        for cy in 0..ch {
            for cx in 0..cw {
                let all = (0..4).all(|i| {
                    let (x, y) = (cx * 2 + (i & 1), cy * 2 + (i >> 1));
                    x >= w || y >= h || last.free[y * w + x] != 0
                });
                coarse[cy * cw + cx] = u8::from(all);
            }
        }
        if !coarse.contains(&1) { break; }
        grids.push(Grid::new(coarse, cw, ch));
    }
    if grids.len() == 1 {
        let mut change = 1.0;
        let mut pass = 0;
        while pass < 4 * width.max(height) + 64 && change > 0.0005 * 0.1 { change = grids[0].sweep(1); pass += 1; }
    } else {
        for _ in 0..60 { if cycle(&mut grids) < 0.0005 { break; } }
    }
    membrane.copy_from_slice(&grids[0].u);
}

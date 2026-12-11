//! Whole-image pixel filters for the editor, exported as plain `extern "C"` functions (no wasm-bindgen).
//!
//! Each op is a port of a JS function that stays the reference and the fallback:
//! - `median_rgba`   = `medianFilter` (src/lib/pixelOps/median.ts), bit-identical.
//! - `retinex_rgba`  = `multiScaleRetinex` (src/lib/pixelOps/retinex.ts), within 2/255.
//! - `resize_rgba`   = `resizeExportPixels` (src/lib/export/resize.ts), within 1/255.
//!
//! Protocol: the host calls `alloc(len)` for every buffer it passes, copies the input in, calls the op, reads the
//! output buffer, then drops the instance (a fresh instance per call, so linear memory never outlives one image).
//! Ops return 0 on success and a non-zero code when an allocation fails; retinex returns 2 when a channel's
//! stretch is too narrow to stay within 2/255 of JS (a near-flat channel), and the host runs JS instead.

use core::arch::wasm32::*;
use std::alloc::{alloc as raw_alloc, dealloc, Layout};

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return core::ptr::null_mut();
    }
    match Layout::from_size_align(len, 16) {
        Ok(layout) => unsafe { raw_alloc(layout) },
        Err(_) => core::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, 16) {
        unsafe { dealloc(ptr, layout) }
    }
}

fn try_vec<T: Copy>(len: usize, value: T) -> Option<Vec<T>> {
    let mut v = Vec::new();
    v.try_reserve_exact(len).ok()?;
    v.resize(len, value);
    Some(v)
}

/// JS `Math.round` for the non-negative values used here.
#[inline]
fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

// ---------------------------------------------------------------------------------------------------------------
// Median

#[inline]
fn rank_median(coarse: &[i32; 16], fine: &[i32; 256], target: i32) -> u8 {
    let mut acc = 0;
    let mut bucket = 0usize;
    while bucket < 15 && acc + coarse[bucket] <= target {
        acc += coarse[bucket];
        bucket += 1;
    }
    let mut idx = bucket << 4;
    let end = idx + 15;
    while idx < end && acc + fine[idx] <= target {
        acc += fine[idx];
        idx += 1;
    }
    idx as u8
}

struct Hist {
    fine: [[i32; 256]; 3],
    coarse: [[i32; 16]; 3],
}

impl Hist {
    #[inline]
    fn add(&mut self, px: &[u8], delta: i32) {
        for c in 0..3 {
            let v = px[c] as usize;
            self.fine[c][v] += delta;
            self.coarse[c][v >> 4] += delta;
        }
    }
}

#[inline]
fn sort2(a: &mut v128, b: &mut v128) {
    let lo = u8x16_min(*a, *b);
    *b = u8x16_max(*a, *b);
    *a = lo;
}

/// Median of nine u8x16 vectors per byte lane (Devillard's 19-exchange network).
#[inline]
fn median9(mut p: [v128; 9]) -> v128 {
    macro_rules! s {
        ($i:expr, $j:expr) => {{
            let (mut a, mut b) = (p[$i], p[$j]);
            sort2(&mut a, &mut b);
            p[$i] = a;
            p[$j] = b;
        }};
    }
    s!(1, 2); s!(4, 5); s!(7, 8); s!(0, 1); s!(3, 4); s!(6, 7);
    s!(1, 2); s!(4, 5); s!(7, 8); s!(0, 3); s!(5, 8); s!(4, 7);
    s!(3, 6); s!(1, 4); s!(2, 5); s!(4, 7); s!(4, 2); s!(6, 4);
    s!(4, 2);
    p[4]
}

/// Radius 1: the same multiset rank as the histogram path (clamp-to-edge window, alpha-0 neighbours skipped,
/// value at rank count >> 1), computed with a SIMD sorting network on fully opaque interior windows of four
/// pixels and by sorting the gathered window elsewhere.
fn median3(data: &[u8], out: &mut [u8], w: usize, h: usize) {
    let alpha_mask = u32x4_splat(0xff00_0000);
    for y in 0..h {
        let mut x = 0usize;
        while x < w {
            if y >= 1 && y + 1 < h && x >= 1 && x + 4 < w {
                // Window columns x-1 ..= x+4 across rows y-1 ..= y+1 must all be visible.
                let mut opaque = true;
                for row in [y - 1, y, y + 1] {
                    let base = (row * w + x - 1) * 4;
                    for k in 0..6 {
                        if data[base + k * 4 + 3] == 0 {
                            opaque = false;
                        }
                    }
                }
                if opaque {
                    unsafe {
                        let dp = data.as_ptr();
                        let ld = |row: usize, dx: isize| -> v128 {
                            v128_load(dp.offset(((row * w + x) * 4) as isize + dx * 4) as *const v128)
                        };
                        let m = median9([
                            ld(y - 1, -1), ld(y - 1, 0), ld(y - 1, 1),
                            ld(y, -1), ld(y, 0), ld(y, 1),
                            ld(y + 1, -1), ld(y + 1, 0), ld(y + 1, 1),
                        ]);
                        let o = (y * w + x) * 4;
                        let orig = v128_load(dp.add(o) as *const v128);
                        v128_store(out.as_mut_ptr().add(o) as *mut v128, v128_bitselect(orig, m, alpha_mask));
                    }
                    x += 4;
                    continue;
                }
            }
            let o = (y * w + x) * 4;
            if data[o + 3] != 0 {
                let mut vals = [[0u8; 9]; 3];
                let mut count = 0usize;
                for dx in -1isize..=1 {
                    let sx = (x as isize + dx).clamp(0, w as isize - 1) as usize;
                    for dy in -1isize..=1 {
                        let sy = (y as isize + dy).clamp(0, h as isize - 1) as usize;
                        let i = (sy * w + sx) * 4;
                        if data[i + 3] == 0 {
                            continue;
                        }
                        for c in 0..3 {
                            vals[c][count] = data[i + c];
                        }
                        count += 1;
                    }
                }
                for c in 0..3 {
                    let v = &mut vals[c][..count];
                    v.sort_unstable();
                    out[o + c] = v[count >> 1];
                }
            }
            x += 1;
        }
    }
}

/// `src` and `dst` are `w * h * 4` bytes; `dst` must already hold a copy of `src` (alpha and transparent pixels
/// pass through untouched, as in the JS).
#[no_mangle]
pub extern "C" fn median_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, radius: u32) -> u32 {
    let (w, h) = (w as usize, h as usize);
    if w < 2 || h < 2 {
        return 0;
    }
    let data = unsafe { core::slice::from_raw_parts(src, w * h * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, w * h * 4) };
    if radius <= 1 {
        median3(data, out, w, h);
        return 0;
    }
    let r = radius as isize;
    let span = (2 * r + 1) as usize;
    let mut row_offsets = vec![0usize; span];
    let mut hist = Hist { fine: [[0; 256]; 3], coarse: [[0; 16]; 3] };
    for y in 0..h {
        hist.fine = [[0; 256]; 3];
        hist.coarse = [[0; 16]; 3];
        let mut count: i32 = 0;
        for dy in -r..=r {
            let sy = (y as isize + dy).clamp(0, h as isize - 1) as usize;
            row_offsets[(dy + r) as usize] = sy * w;
        }
        for dx in -r..=r {
            let sx = dx.clamp(0, w as isize - 1) as usize;
            for &row in row_offsets.iter() {
                let i = (row + sx) * 4;
                if data[i + 3] == 0 {
                    continue;
                }
                hist.add(&data[i..i + 3], 1);
                count += 1;
            }
        }
        for x in 0..w {
            if x > 0 {
                let sx_out = (x as isize - 1 - r).max(0) as usize;
                let sx_in = (x + r as usize).min(w - 1);
                if sx_out != sx_in {
                    for &row in row_offsets.iter() {
                        let io = (row + sx_out) * 4;
                        if data[io + 3] != 0 {
                            hist.add(&data[io..io + 3], -1);
                            count -= 1;
                        }
                        let ii = (row + sx_in) * 4;
                        if data[ii + 3] != 0 {
                            hist.add(&data[ii..ii + 3], 1);
                            count += 1;
                        }
                    }
                }
            }
            let o = (y * w + x) * 4;
            if data[o + 3] == 0 {
                continue;
            }
            let target = count >> 1;
            out[o] = rank_median(&hist.coarse[0], &hist.fine[0], target);
            out[o + 1] = rank_median(&hist.coarse[1], &hist.fine[1], target);
            out[o + 2] = rank_median(&hist.coarse[2], &hist.fine[2], target);
        }
    }
    0
}

// ---------------------------------------------------------------------------------------------------------------
// Retinex
//
// Same arithmetic as retinex.ts (3-box Gaussian per scale, clamp-to-edge per box pass, alpha-weighted surround,
// MSRCR, simplest colour balance), laid out for speed:
// - one interleaved plane, 4 floats per pixel [R, G, B, weight] (3 when the layer is fully opaque, where the
//   weight is 1 everywhere), so each box pass blurs every channel and the weight at once;
// - all horizontal passes of a scale run per row in cache, straight from the source bytes (clamp-to-edge H and V
//   passes act on different axes and commute, so this is the same cascade as H, V, H, V, H, V);
// - vertical passes run in place, keeping r + 2 original rows in a ring; the last one multiplies
//   (surround + 1) into a product plane, so ln runs once per pixel (every 4 scales) instead of once per scale.

fn boxes_for_gauss(sigma: f64, n: usize) -> Vec<usize> {
    let nf = n as f64;
    let w_ideal = ((12.0 * sigma * sigma) / nf + 1.0).sqrt();
    let mut wl = w_ideal.floor() as i64;
    if wl % 2 == 0 {
        wl -= 1;
    }
    let wu = wl + 2;
    let wlf = wl as f64;
    let m_ideal = (12.0 * sigma * sigma - nf * wlf * wlf - 4.0 * nf * wlf - 3.0 * nf) / (-4.0 * wlf - 4.0);
    let m = js_round_signed(m_ideal);
    (0..n).map(|i| if (i as i64) < m { wl.max(0) as usize } else { wu.max(0) as usize }).collect()
}

/// JS `Math.round` (ties toward +infinity) for any sign.
fn js_round_signed(v: f64) -> i64 {
    (v + 0.5).floor() as i64
}

/// Box radii of a scale; boxes narrower than 3 are skipped, as in retinex.ts.
fn box_radii(sigma: f64) -> Vec<usize> {
    boxes_for_gauss(sigma, 3).into_iter().filter(|&s| s >= 3).map(|s| (s - 1) / 2).collect()
}

/// One clamp-to-edge horizontal box pass over a row of `w` 4-float pixels, `src` -> `dst`.
fn box_row4(src: &[f32], dst: &mut [f32], w: usize, r: usize) {
    assert!(src.len() >= w * 4 && dst.len() >= w * 4);
    let norm = f32x4_splat(1.0 / (2 * r + 1) as f32);
    unsafe {
        let sp = src.as_ptr();
        let dp = dst.as_mut_ptr();
        let ld = |x: usize| v128_load(sp.add(x * 4) as *const v128);
        let mut sum = f32x4_splat(0.0);
        for t in -(r as isize)..=(r as isize) {
            sum = f32x4_add(sum, ld(t.clamp(0, w as isize - 1) as usize));
        }
        v128_store(dp as *mut v128, f32x4_mul(sum, norm));
        // Left edge (the leaving pixel clamps to 0), interior (no clamps), right edge (the entering pixel clamps).
        let mut x = 1;
        while x < w && x <= r {
            sum = f32x4_add(sum, f32x4_sub(ld((x + r).min(w - 1)), ld(0)));
            v128_store(dp.add(x * 4) as *mut v128, f32x4_mul(sum, norm));
            x += 1;
        }
        while x + r < w {
            sum = f32x4_add(sum, f32x4_sub(ld(x + r), ld(x - r - 1)));
            v128_store(dp.add(x * 4) as *mut v128, f32x4_mul(sum, norm));
            x += 1;
        }
        while x < w {
            sum = f32x4_add(sum, f32x4_sub(ld(w - 1), ld(x - r - 1)));
            v128_store(dp.add(x * 4) as *mut v128, f32x4_mul(sum, norm));
            x += 1;
        }
    }
}

/// In-place clamp-to-edge vertical box pass over `h` rows of `len` floats (every float is its own column).
/// `ring` holds r + 2 rows: each row's original values, kept for the later pass step that subtracts it. With
/// `into`, the result is not stored in `buf` but multiplied into `into` as (v + 1), after dividing each pixel by
/// max(its weight lane, 1e-4) when `weighted` (4 floats per pixel).
fn box_v_inplace(buf: &mut [f32], len: usize, h: usize, r: usize, col: &mut [f32], ring: &mut [f32], into: Option<(&mut [f32], bool)>) {
    let slots = r + 2;
    assert!(buf.len() >= len * h && col.len() >= len && ring.len() >= len * slots.min(h).max(1));
    let slots = slots.min(h).max(1);
    let nf = 1.0 / (2 * r + 1) as f32;
    let norm = f32x4_splat(nf);
    let vec_end = len & !3;
    col[..len].fill(0.0);
    for t in -(r as isize)..=(r as isize) {
        let row = t.clamp(0, h as isize - 1) as usize * len;
        for i in 0..len {
            col[i] += buf[row + i];
        }
    }
    let one = f32x4_splat(1.0);
    let min_weight = f32x4_splat(1e-4);
    let (mut target, weighted) = match into {
        Some((t, weighted)) => {
            assert!(t.len() >= len * h);
            (Some(t), weighted)
        }
        None => (None, false),
    };
    for y in 0..h {
        let dr = y * len;
        unsafe {
            let bp = buf.as_mut_ptr();
            let cp = col.as_mut_ptr();
            let rp = ring.as_mut_ptr();
            if y > 0 {
                let add = (y + r).min(h - 1);
                let sub = (y as isize - r as isize - 1).max(0) as usize;
                if add != sub {
                    // `add` >= y is still original in `buf`; `sub` < y was overwritten and lives in the ring.
                    let ap = bp.add(add * len) as *const f32;
                    let sp = rp.add((sub % slots) * len) as *const f32;
                    let mut i = 0;
                    while i < vec_end {
                        let s = f32x4_add(v128_load(cp.add(i) as *const v128), f32x4_sub(v128_load(ap.add(i) as *const v128), v128_load(sp.add(i) as *const v128)));
                        v128_store(cp.add(i) as *mut v128, s);
                        i += 4;
                    }
                    while i < len {
                        *cp.add(i) += *ap.add(i) - *sp.add(i);
                        i += 1;
                    }
                }
            }
            core::ptr::copy_nonoverlapping(bp.add(dr), rp.add((y % slots) * len), len);
            match target.as_deref_mut() {
                None => {
                    let mut i = 0;
                    while i < vec_end {
                        v128_store(bp.add(dr + i) as *mut v128, f32x4_mul(v128_load(cp.add(i) as *const v128), norm));
                        i += 4;
                    }
                    while i < len {
                        *bp.add(dr + i) = *cp.add(i) * nf;
                        i += 1;
                    }
                }
                Some(t) => {
                    let tp = t.as_mut_ptr();
                    let mut i = 0;
                    while i < vec_end {
                        let mut v = f32x4_mul(v128_load(cp.add(i) as *const v128), norm);
                        if weighted {
                            v = f32x4_div(v, f32x4_max(i32x4_shuffle::<3, 3, 3, 3>(v, v), min_weight));
                        }
                        let q = v128_load(tp.add(dr + i) as *const v128);
                        v128_store(tp.add(dr + i) as *mut v128, f32x4_mul(q, f32x4_add(v, one)));
                        i += 4;
                    }
                    while i < len {
                        *tp.add(dr + i) *= *cp.add(i) * nf + 1.0;
                        i += 1;
                    }
                }
            }
        }
    }
}

/// Natural log of four positive normal floats (Cephes `logf`, about 1 ulp).
#[inline]
fn ln_f32x4(x: v128) -> v128 {
    let bits = x;
    let e = i32x4_sub(u32x4_shr(bits, 23), i32x4_splat(126));
    let m = v128_or(v128_and(bits, i32x4_splat(0x807f_ffffu32 as i32)), i32x4_splat(0x3f00_0000));
    let mut ef = f32x4_convert_i32x4(e);
    let small = f32x4_lt(m, f32x4_splat(core::f32::consts::FRAC_1_SQRT_2));
    // x < sqrt(1/2): e -= 1, x = x + x - 1; else x = x - 1.
    let xm = f32x4_sub(f32x4_add(m, v128_and(m, small)), f32x4_splat(1.0));
    ef = f32x4_sub(ef, v128_and(f32x4_splat(1.0), small));
    let z = f32x4_mul(xm, xm);
    let mut y = f32x4_splat(7.037_683_6e-2);
    for c in [-1.151_461e-1f32, 1.167_699_9e-1, -1.242_014_1e-1, 1.424_932_3e-1, -1.666_805_8e-1, 2.000_071_4e-1, -2.499_999_4e-1, 3.333_333_1e-1] {
        y = f32x4_add(f32x4_mul(y, xm), f32x4_splat(c));
    }
    y = f32x4_mul(f32x4_mul(y, xm), z);
    y = f32x4_add(y, f32x4_mul(ef, f32x4_splat(-2.121_944_4e-4)));
    y = f32x4_sub(y, f32x4_mul(z, f32x4_splat(0.5)));
    let r = f32x4_add(xm, y);
    f32x4_add(r, f32x4_mul(ef, f32x4_splat(0.693_359_4)))
}

/// Below this many of the 4096 histogram bins between the clip quantiles, the stretch is set by bin
/// quantisation and f32 rounding (a near-flat channel), where WASM and JS can differ far beyond 2/255.
const MIN_STRETCH_BINS: usize = 512;
/// Scales whose (surround + 1) values are multiplied before one ln: 256^4 stays far inside f32 range.
const SCALES_PER_LN: usize = 4;

/// `scales` points at `n_scales` f64 sigmas, already filtered to positive values by the host.
#[no_mangle]
pub extern "C" fn retinex_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, scales: *const f64, n_scales: u32, alpha: f64, beta: f64, clip: f64) -> u32 {
    match retinex(src, dst, w as usize, h as usize, scales, n_scales as usize, alpha, beta, clip) {
        Some(true) => 0,
        Some(false) => 2,
        None => 1,
    }
}

#[allow(clippy::too_many_arguments)]
fn retinex(src: *const u8, dst: *mut u8, w: usize, h: usize, scales: *const f64, n_scales: usize, alpha: f64, beta: f64, clip: f64) -> Option<bool> {
    if w < 2 || h < 2 || n_scales == 0 {
        return Some(true);
    }
    let n = w * h;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    // `out` arrives holding the source bytes: passed-through channels and transparent pixels are left as they are.
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    let scales = unsafe { core::slice::from_raw_parts(scales, n_scales) };

    // As in retinex.ts: a channel with one value over every visible pixel passes through (its MSR is zero only up
    // to rounding, which the stretch would blow up). Hidden RGB under alpha 0 does not count.
    let mut fully_opaque = true;
    let mut flat = [true; 3];
    let mut first = [-1i32; 3];
    for p in 0..n {
        let a = data[p * 4 + 3];
        if a != 255 {
            fully_opaque = false;
        }
        if a == 0 {
            continue;
        }
        for c in 0..3 {
            let v = data[p * 4 + c] as i32;
            if first[c] < 0 {
                first[c] = v;
            } else if v != first[c] {
                flat[c] = false;
            }
        }
    }
    if flat == [true; 3] {
        return Some(true);
    }

    // Floats per pixel in the full-size planes: R, G, B, plus the weight unless every pixel is opaque.
    let fpp = if fully_opaque { 3 } else { 4 };
    let len = w * fpp;
    let mut weight_of = [0f32; 256];
    for v in 0..256 {
        weight_of[v] = (v as f64 / 255.0) as f32;
    }
    let max_r = scales.iter().flat_map(|&s| box_radii(s)).max().unwrap_or(0);
    // +4 floats so a 4-lane load or store at the last pixel of a 3-float layout stays inside.
    let mut plane = try_vec(n * fpp + 4, 0f32)?;
    let mut prod = try_vec(n * fpp + 4, 1f32)?;
    let mut ln_sum: Vec<f32> = Vec::new();
    let mut row_a = try_vec(w * 4, 0f32)?;
    let mut row_b = try_vec(w * 4, 0f32)?;
    let mut ring = try_vec((max_r + 2).min(h) * len, 0f32)?;
    let mut col = try_vec(len, 0f32)?;
    let mut pending = 0;
    for &sigma in scales {
        let radii = box_radii(sigma);
        for y in 0..h {
            unsafe {
                let dp = data.as_ptr().add(y * w * 4);
                let rp = row_a.as_mut_ptr();
                for x in 0..w {
                    let px = u32x4_extend_low_u16x8(u16x8_extend_low_u8x16(v128_load32_zero(dp.add(x * 4) as *const u32)));
                    let mut v = f32x4_convert_u32x4(px);
                    if !fully_opaque {
                        // Premultiplied channels and the weight, as retinex.ts' premultiplied and weight planes.
                        let wt = weight_of[*dp.add(x * 4 + 3) as usize];
                        v = f32x4_replace_lane::<3>(f32x4_mul(v, f32x4_splat(wt)), wt);
                    }
                    v128_store(rp.add(x * 4) as *mut v128, v);
                }
            }
            let (mut s, mut d) = (&mut row_a, &mut row_b);
            for &r in &radii {
                box_row4(s, d, w, r);
                core::mem::swap(&mut s, &mut d);
            }
            unsafe {
                let sp = s.as_ptr();
                let pp = plane.as_mut_ptr().add(y * len);
                if fpp == 4 {
                    core::ptr::copy_nonoverlapping(sp, pp, len);
                } else {
                    // Overlapping 4-lane stores: each pixel's 4th lane is overwritten by the next pixel's R (the
                    // last row's spills into the padding).
                    for x in 0..w {
                        v128_store(pp.add(x * 3) as *mut v128, v128_load(sp.add(x * 4) as *const v128));
                    }
                }
            }
        }
        let k = radii.len();
        for (i, &r) in radii.iter().enumerate() {
            let into = if i + 1 == k { Some((&mut prod[..], !fully_opaque)) } else { None };
            box_v_inplace(&mut plane, len, h, r, &mut col, &mut ring, into);
        }
        if k == 0 {
            // No box wide enough: the surround is the pixel itself (divided by its weight, as JS).
            unsafe {
                let one = f32x4_splat(1.0);
                let min_weight = f32x4_splat(1e-4);
                let (sp, pp) = (plane.as_ptr(), prod.as_mut_ptr());
                let mut i = 0;
                while i < n * fpp {
                    let mut v = v128_load(sp.add(i) as *const v128);
                    if !fully_opaque {
                        v = f32x4_div(v, f32x4_max(i32x4_shuffle::<3, 3, 3, 3>(v, v), min_weight));
                    }
                    let q = v128_load(pp.add(i) as *const v128);
                    v128_store(pp.add(i) as *mut v128, f32x4_mul(q, f32x4_add(v, one)));
                    i += 4;
                }
            }
        }
        pending += 1;
        if pending == SCALES_PER_LN {
            if ln_sum.is_empty() {
                ln_sum = try_vec(n * fpp + 4, 0f32)?;
            }
            unsafe {
                let (pp, lp) = (prod.as_ptr(), ln_sum.as_mut_ptr());
                let mut i = 0;
                while i < n * fpp {
                    v128_store(lp.add(i) as *mut v128, f32x4_add(v128_load(lp.add(i) as *const v128), ln_f32x4(v128_load(pp.add(i) as *const v128))));
                    i += 4;
                }
            }
            prod.fill(1.0);
            pending = 0;
        }
    }
    drop(ring);
    drop(col);
    drop(row_a);
    drop(row_b);

    // MSRCR_c = (ln(I_c + 1) - mean_s ln(surround_s + 1)) * beta * (ln(alpha (I_c + 1)) - ln(R + G + B + 3)), in
    // f32 from byte LUTs, written over `plane`, with each channel's min/max over visible pixels.
    let mut log1 = [0f32; 256];
    let mut beta_log_alpha = [0f32; 256];
    for v in 0..256 {
        log1[v] = ((v as f64) + 1.0).ln() as f32;
        beta_log_alpha[v] = (beta * (alpha * (v as f64 + 1.0)).ln()) as f32;
    }
    let mut beta_log_sum = [0f32; 769];
    for s in 3..769 {
        beta_log_sum[s] = (beta * (s as f64).ln()) as f32;
    }
    let inv_n = f32x4_splat(1.0 / n_scales as f32);
    let mut lo4 = f32x4_splat(f32::INFINITY);
    let mut hi4 = f32x4_splat(f32::NEG_INFINITY);
    let mut visible = 0usize;
    unsafe {
        let pp = prod.as_ptr();
        let vp = plane.as_mut_ptr();
        for p in 0..n {
            let mut s = if pending > 0 { ln_f32x4(f32x4_replace_lane::<3>(v128_load(pp.add(p * fpp) as *const v128), 1.0)) } else { f32x4_splat(0.0) };
            if !ln_sum.is_empty() {
                s = f32x4_add(s, v128_load(ln_sum.as_ptr().add(p * fpp) as *const v128));
            }
            let (r, g, b) = (data[p * 4] as usize, data[p * 4 + 1] as usize, data[p * 4 + 2] as usize);
            let msr = f32x4_sub(f32x4(log1[r], log1[g], log1[b], 0.0), f32x4_mul(s, inv_n));
            let crf = f32x4_sub(f32x4(beta_log_alpha[r], beta_log_alpha[g], beta_log_alpha[b], 0.0), f32x4_splat(beta_log_sum[r + g + b + 3]));
            let v = f32x4_mul(msr, crf);
            v128_store(vp.add(p * fpp) as *mut v128, v);
            if data[p * 4 + 3] != 0 {
                lo4 = f32x4_pmin(lo4, v);
                hi4 = f32x4_pmax(hi4, v);
                visible += 1;
            }
        }
    }
    drop(ln_sum);
    drop(prod);
    if visible == 0 {
        return Some(true);
    }

    // Simplest colour balance per channel (as retinex.ts): clip `clip`% of each tail over visible pixels from a
    // 4096-bin histogram and stretch to [0, 255].
    let mins = [f32x4_extract_lane::<0>(lo4) as f64, f32x4_extract_lane::<1>(lo4) as f64, f32x4_extract_lane::<2>(lo4) as f64];
    let maxs = [f32x4_extract_lane::<0>(hi4) as f64, f32x4_extract_lane::<1>(hi4) as f64, f32x4_extract_lane::<2>(hi4) as f64];
    const BINS: usize = 4096;
    let mut hist = vec![0u32; BINS * 3];
    let mut binning = [None::<(f64, f64)>; 3];
    for c in 0..3 {
        if !flat[c] && maxs[c] > mins[c] {
            binning[c] = Some((mins[c], (BINS - 1) as f64 / (maxs[c] - mins[c])));
        }
    }
    let to_bin = |v: f32, (min, scale): (f64, f64)| {
        let bin = ((v as f64 - min) * scale).floor();
        if bin < 0.0 { 0 } else if bin >= BINS as f64 { BINS - 1 } else { bin as usize }
    };
    // One pass over the plane for all three histograms.
    for p in 0..n {
        if data[p * 4 + 3] == 0 {
            continue;
        }
        let v = &plane[p * fpp..p * fpp + 3];
        for c in 0..3 {
            if let Some(b) = binning[c] {
                hist[c * BINS + to_bin(v[c], b)] += 1;
            }
        }
    }
    let mut stretch = [None::<(f64, f64)>; 3];
    for c in 0..3 {
        let Some((min, scale)) = binning[c] else { continue };
        let hc = &hist[c * BINS..(c + 1) * BINS];
        let lo_target = (clip / 100.0) * visible as f64;
        let hi_target = (1.0 - clip / 100.0) * visible as f64;
        let (mut cum, mut lo_bin, mut hi_bin, mut lo_set) = (0f64, 0usize, BINS - 1, false);
        for b in 0..BINS {
            cum += hc[b] as f64;
            if !lo_set && cum > lo_target {
                lo_bin = b;
                lo_set = true;
            }
            if cum >= hi_target {
                hi_bin = b;
                break;
            }
        }
        if hi_bin < lo_bin + MIN_STRETCH_BINS {
            return Some(false);
        }
        let lo_val = min + lo_bin as f64 / scale;
        let hi_val = min + hi_bin as f64 / scale;
        if hi_val > lo_val {
            stretch[c] = Some((lo_val, 255.0 / (hi_val - lo_val)));
        }
    }
    // One pass for the stretched bytes of every stretched channel.
    for p in 0..n {
        if data[p * 4 + 3] == 0 {
            continue;
        }
        for c in 0..3 {
            if let Some((lo, span)) = stretch[c] {
                let v = ((plane[p * fpp + c] as f64 - lo) * span).clamp(0.0, 255.0);
                out[p * 4 + c] = js_round(v) as u8;
            }
        }
    }
    Some(true)
}

// ---------------------------------------------------------------------------------------------------------------
// Export resize (premultiplied linear light, Lanczos-3 when reducing, tent when enlarging)

struct Weights {
    start: usize,
    values: Vec<f32>,
    core_start: usize,
    core_end: usize,
}

fn sinc(v: f64) -> f64 {
    if v == 0.0 {
        return 1.0;
    }
    let rad = core::f64::consts::PI * v;
    rad.sin() / rad
}

fn weights(source: usize, target: usize) -> Vec<Weights> {
    let ratio = source as f64 / target as f64;
    let reducing = ratio > 1.0;
    let radius = if reducing { 3.0 * ratio } else { 1.0 };
    (0..target)
        .map(|i| {
            let center = (i as f64 + 0.5) * ratio - 0.5;
            let start = (center - radius).ceil().max(0.0) as usize;
            let end = ((center + radius).floor() as i64).min(source as i64 - 1).max(0) as usize;
            let mut values = vec![0f64; end + 1 - start];
            let mut sum = 0.0;
            for (j, v) in values.iter_mut().enumerate() {
                let distance = ((start + j) as f64 - center).abs();
                let position = distance / ratio;
                *v = if reducing { if position < 3.0 { sinc(position) * sinc(position / 3.0) } else { 0.0 } } else { 1.0 - distance };
                sum += *v;
            }
            let core_start = ((center - ratio).floor() + 1.0).max(start as f64) as usize;
            let core_end = ((center + ratio).ceil()).min((end + 1) as f64).max(0.0) as usize;
            Weights { start, values: values.iter().map(|v| (v / sum) as f32).collect(), core_start, core_end }
        })
        .collect()
}

#[inline]
fn bound4(v: v128, lo: v128, hi: v128) -> v128 {
    f32x4_pmin(hi, f32x4_pmax(lo, v))
}

/// `tables` holds 256 f32 sRGB-byte-to-linear values followed by 255 f32 encode thresholds (byte k is chosen
/// once linear >= threshold[k - 1]).
#[no_mangle]
pub extern "C" fn resize_rgba(src: *const u8, sw: u32, sh: u32, dst: *mut u8, tw: u32, th: u32, tables: *const f32) -> u32 {
    match resize(src, sw as usize, sh as usize, dst, tw as usize, th as usize, tables) {
        Some(()) => 0,
        None => 1,
    }
}

fn resize(src: *const u8, sw: usize, sh: usize, dst: *mut u8, tw: usize, th: usize, tables: *const f32) -> Option<()> {
    let data = unsafe { core::slice::from_raw_parts(src, sw * sh * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, tw * th * 4) };
    let to_linear = unsafe { core::slice::from_raw_parts(tables, 256) };
    let thresholds = unsafe { core::slice::from_raw_parts(tables.add(256), 255) };
    let xw = weights(sw, tw);
    let yw = weights(sh, th);
    let kernel_rows = yw.iter().map(|w| w.values.len()).max().unwrap_or(1);
    // Ring of premultiplied linear rows, one f32x4 per pixel; rows needed by one output row never collide.
    let mut ring = try_vec(kernel_rows * sw, f32x4_splat(0.0))?;
    let mut tags = vec![usize::MAX; kernel_rows];
    let mut row = try_vec(sw, f32x4_splat(0.0))?;
    let vbounds = th < sh;
    let hbounds = tw < sw;
    let mut low = try_vec(if vbounds { sw } else { 0 }, f32x4_splat(1.0))?;
    let mut high = try_vec(if vbounds { sw } else { 0 }, f32x4_splat(0.0))?;
    let encode = |v: f32| -> u8 {
        // Count thresholds <= v by binary search.
        let (mut lo, mut hi) = (0usize, 255usize);
        while lo < hi {
            let mid = (lo + hi) / 2;
            if v >= thresholds[mid] { lo = mid + 1 } else { hi = mid }
        }
        lo as u8
    };
    for y in 0..th {
        let wy = &yw[y];
        for v in row.iter_mut() {
            *v = f32x4_splat(0.0);
        }
        if vbounds {
            low.fill(f32x4_splat(1.0));
            high.fill(f32x4_splat(0.0));
        }
        for (k, &weight) in wy.values.iter().enumerate() {
            let sy = wy.start + k;
            let slot = sy % kernel_rows;
            let lin = &mut ring[slot * sw..(slot + 1) * sw];
            if tags[slot] != sy {
                tags[slot] = sy;
                let base = sy * sw * 4;
                for x in 0..sw {
                    let i = base + x * 4;
                    let a = data[i + 3] as f32 / 255.0;
                    lin[x] = f32x4(to_linear[data[i] as usize] * a, to_linear[data[i + 1] as usize] * a, to_linear[data[i + 2] as usize] * a, a);
                }
            }
            let wv = f32x4_splat(weight);
            let core = vbounds && sy >= wy.core_start && sy < wy.core_end;
            if core {
                for x in 0..sw {
                    let pm = lin[x];
                    row[x] = f32x4_add(row[x], f32x4_mul(pm, wv));
                    low[x] = f32x4_pmin(low[x], pm);
                    high[x] = f32x4_pmax(high[x], pm);
                }
            } else {
                for x in 0..sw {
                    row[x] = f32x4_add(row[x], f32x4_mul(lin[x], wv));
                }
            }
        }
        if vbounds {
            for x in 0..sw {
                let v = bound4(row[x], low[x], high[x]);
                let a = f32x4_extract_lane::<3>(v);
                let c = f32x4_pmin(f32x4_splat(a), v);
                row[x] = f32x4_replace_lane::<3>(c, a);
            }
        }
        let orow = &mut out[y * tw * 4..(y + 1) * tw * 4];
        for x in 0..tw {
            let wx = &xw[x];
            let mut acc = f32x4_splat(0.0);
            for (k, &weight) in wx.values.iter().enumerate() {
                acc = f32x4_add(acc, f32x4_mul(row[wx.start + k], f32x4_splat(weight)));
            }
            if hbounds {
                let mut lo = f32x4_splat(1.0);
                let mut hi = f32x4_splat(0.0);
                for k in wx.core_start..wx.core_end {
                    lo = f32x4_pmin(lo, row[k]);
                    hi = f32x4_pmax(hi, row[k]);
                }
                acc = bound4(acc, lo, hi);
            }
            let a = f32x4_extract_lane::<3>(acc);
            let p = x * 4;
            if a > 0.0 {
                let q = f32x4_div(acc, f32x4_splat(a));
                orow[p] = encode(f32x4_extract_lane::<0>(q));
                orow[p + 1] = encode(f32x4_extract_lane::<1>(q));
                orow[p + 2] = encode(f32x4_extract_lane::<2>(q));
            } else {
                orow[p] = 0;
                orow[p + 1] = 0;
                orow[p + 2] = 0;
            }
            orow[p + 3] = js_round(a as f64 * 255.0).clamp(0.0, 255.0) as u8;
        }
    }
    Some(())
}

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

fn box_blur_h(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize) {
    let norm = 1.0 / (2 * r + 1) as f64;
    for y in 0..h {
        let s = &src[y * w..(y + 1) * w];
        let d = &mut dst[y * w..(y + 1) * w];
        let mut sum = 0.0f64;
        for t in -(r as isize)..=(r as isize) {
            sum += s[t.clamp(0, w as isize - 1) as usize] as f64;
        }
        d[0] = (sum * norm) as f32;
        for x in 1..w {
            let add = (x + r).min(w - 1);
            let sub = (x as isize - r as isize - 1).max(0) as usize;
            sum += s[add] as f64 - s[sub] as f64;
            d[x] = (sum * norm) as f32;
        }
    }
}

#[inline]
unsafe fn load_f32x2_as_f64x2(p: *const f32) -> v128 {
    f64x2_promote_low_f32x4(v128_load64_zero(p as *const u64))
}

fn box_blur_v(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize, col: &mut [f64]) {
    let norm = 1.0 / (2 * r + 1) as f64;
    let normv = f64x2_splat(norm);
    col.fill(0.0);
    for t in -(r as isize)..=(r as isize) {
        let row = t.clamp(0, h as isize - 1) as usize * w;
        for x in 0..w {
            col[x] += src[row + x] as f64;
        }
    }
    for x in 0..w {
        dst[x] = (col[x] * norm) as f32;
    }
    let pairs = w & !1;
    for y in 1..h {
        let add = (y + r).min(h - 1) * w;
        let sub = (y as isize - r as isize - 1).max(0) as usize * w;
        let dr = y * w;
        if add == sub {
            for x in 0..w {
                dst[dr + x] = (col[x] * norm) as f32;
            }
            continue;
        }
        unsafe {
            let sp = src.as_ptr();
            let dp = dst.as_mut_ptr();
            let cp = col.as_mut_ptr();
            let mut x = 0;
            while x < pairs {
                let c = v128_load(cp.add(x) as *const v128);
                let a = load_f32x2_as_f64x2(sp.add(add + x));
                let b = load_f32x2_as_f64x2(sp.add(sub + x));
                let s = f64x2_sub(f64x2_add(c, a), b);
                v128_store(cp.add(x) as *mut v128, s);
                let o = f32x4_demote_f64x2_zero(f64x2_mul(s, normv));
                v128_store64_lane::<0>(o, dp.add(dr + x) as *mut u64);
                x += 2;
            }
        }
        for x in pairs..w {
            let s = col[x] + src[add + x] as f64 - src[sub + x] as f64;
            col[x] = s;
            dst[dr + x] = (s * norm) as f32;
        }
    }
}

/// Three box blurs of `src` into `a`, using `b` as scratch.
fn approx_gaussian_into(src: &[f32], a: &mut [f32], b: &mut [f32], col: &mut [f64], w: usize, h: usize, sigma: f64) {
    a.copy_from_slice(src);
    for size in boxes_for_gauss(sigma, 3) {
        if size < 3 {
            continue;
        }
        let r = (size - 1) / 2;
        box_blur_h(a, b, w, h, r);
        box_blur_v(b, a, w, h, r, col);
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

/// Returns false when the stretch is too narrow to match the JS path (see MIN_STRETCH_BINS); the host
/// then runs the JS retinex.
fn simplest_color_balance(values: &[f32], data: &[u8], channel: usize, out: &mut [u8], clip_pct: f64) -> bool {
    let n = values.len();
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    let mut opaque = 0usize;
    for p in 0..n {
        if data[p * 4 + 3] == 0 {
            continue;
        }
        let v = values[p] as f64;
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
        opaque += 1;
    }
    let passthrough = |out: &mut [u8]| {
        for p in 0..n {
            out[p * 4 + channel] = data[p * 4 + channel];
        }
    };
    if opaque == 0 || !(max > min) {
        passthrough(out);
        return true;
    }
    const BINS: usize = 4096;
    let mut hist = vec![0i32; BINS];
    let scale = (BINS - 1) as f64 / (max - min);
    for p in 0..n {
        if data[p * 4 + 3] == 0 {
            continue;
        }
        let bin = ((values[p] as f64 - min) * scale).floor();
        let bin = if bin < 0.0 { 0 } else if bin >= BINS as f64 { BINS - 1 } else { bin as usize };
        hist[bin] += 1;
    }
    let lo_target = (clip_pct / 100.0) * opaque as f64;
    let hi_target = (1.0 - clip_pct / 100.0) * opaque as f64;
    let mut cum = 0f64;
    let mut lo_bin = 0usize;
    let mut hi_bin = BINS - 1;
    let mut lo_set = false;
    for b in 0..BINS {
        cum += hist[b] as f64;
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
        return false;
    }
    let lo_val = min + lo_bin as f64 / scale;
    let hi_val = min + hi_bin as f64 / scale;
    if !(hi_val > lo_val) {
        passthrough(out);
        return true;
    }
    let span = 255.0 / (hi_val - lo_val);
    for p in 0..n {
        if data[p * 4 + 3] == 0 {
            out[p * 4 + channel] = data[p * 4 + channel];
            continue;
        }
        let v = ((values[p] as f64 - lo_val) * span).clamp(0.0, 255.0);
        out[p * 4 + channel] = js_round(v) as u8;
    }
    true
}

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
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    let scales = unsafe { core::slice::from_raw_parts(scales, n_scales) };

    let mut log1 = [0f32; 256];
    let mut log_alpha = [0f64; 256];
    for v in 0..256 {
        log1[v] = ((v as f64) + 1.0).ln() as f32;
        log_alpha[v] = (alpha * (v as f64 + 1.0)).ln();
    }
    let fully_opaque = (0..n).all(|p| data[p * 4 + 3] == 255);

    let mut weight: Option<Vec<f32>> = None;
    let mut blurred_weights: Vec<Vec<f32>> = Vec::new();
    let mut a = try_vec(n, 0f32)?;
    let mut b = try_vec(n, 0f32)?;
    let mut col = try_vec(w, 0f64)?;
    if !fully_opaque {
        let mut wt = try_vec(n, 0f32)?;
        for p in 0..n {
            wt[p] = (data[p * 4 + 3] as f64 / 255.0) as f32;
        }
        for &sigma in scales {
            approx_gaussian_into(&wt, &mut a, &mut b, &mut col, w, h, sigma);
            blurred_weights.push(a.clone());
        }
        weight = Some(wt);
    }

    // As in retinex.ts: a channel with one value over every visible pixel passes through (its MSR is
    // zero only up to rounding, which the stretch would blow up). Hidden RGB under alpha 0 does not count.
    let mut flat = [true; 3];
    let mut first = [-1i32; 3];
    for p in 0..n {
        if data[p * 4 + 3] == 0 {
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

    let mut msr = [try_vec(n, 0f32)?, try_vec(n, 0f32)?, try_vec(n, 0f32)?];
    let mut channel = try_vec(n, 0f32)?;
    let inv_n = 1.0 / n_scales as f32;
    for c in 0..3 {
        match &weight {
            Some(wt) => {
                for p in 0..n {
                    channel[p] = data[p * 4 + c] as f32 * wt[p];
                }
            }
            None => {
                for p in 0..n {
                    channel[p] = data[p * 4 + c] as f32;
                }
            }
        }
        for (s, &sigma) in scales.iter().enumerate() {
            approx_gaussian_into(&channel, &mut a, &mut b, &mut col, w, h, sigma);
            if let Some(bw) = blurred_weights.get(s) {
                for p in 0..n {
                    a[p] /= bw[p].max(1e-4);
                }
            }
            let m = &mut msr[c];
            let quads = n & !3;
            unsafe {
                let ap = a.as_ptr();
                let mp = m.as_mut_ptr();
                let one = f32x4_splat(1.0);
                let invv = f32x4_splat(inv_n);
                let mut p = 0;
                while p < quads {
                    let blur = v128_load(ap.add(p) as *const v128);
                    let li = f32x4(
                        log1[data[p * 4 + c] as usize],
                        log1[data[(p + 1) * 4 + c] as usize],
                        log1[data[(p + 2) * 4 + c] as usize],
                        log1[data[(p + 3) * 4 + c] as usize],
                    );
                    let d = f32x4_mul(f32x4_sub(li, ln_f32x4(f32x4_add(blur, one))), invv);
                    let acc = v128_load(mp.add(p) as *const v128);
                    v128_store(mp.add(p) as *mut v128, f32x4_add(acc, d));
                    p += 4;
                }
            }
            for p in quads..n {
                m[p] += (log1[data[p * 4 + c] as usize] - ((a[p] + 1.0) as f64).ln() as f32) * inv_n;
            }
        }
    }
    drop(a);
    drop(b);
    drop(channel);
    drop(blurred_weights);
    drop(weight);

    for p in 0..n {
        let (r, g, bb) = (data[p * 4] as usize, data[p * 4 + 1] as usize, data[p * 4 + 2] as usize);
        let log_sum = ((r + g + bb + 3) as f64).ln();
        for (c, v) in [r, g, bb].into_iter().enumerate() {
            let crf = beta * (log_alpha[v] - log_sum);
            msr[c][p] = (msr[c][p] as f64 * crf) as f32;
        }
    }
    for c in 0..3 {
        // `out` already holds the original bytes for a flat channel.
        if !flat[c] && !simplest_color_balance(&msr[c], data, c, out, clip) {
            return Some(false);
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

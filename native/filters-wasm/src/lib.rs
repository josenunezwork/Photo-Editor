//! Whole-image pixel filters for the editor, exported as plain `extern "C"` functions (no wasm-bindgen).
//!
//! Each op is a port of a JS function that stays the reference and the fallback:
//! - `median_rgba`   = `medianFilter` (src/lib/pixelOps/median.ts), bit-identical.
//! - `retinex_rgba`  = `multiScaleRetinex` (src/lib/pixelOps/retinex.ts), within 2/255.
//! - `resize_rgba` / `resize_rgba_band` = `resizeExportPixels` (src/lib/export/resize.ts), within 1/255.
//! - `nlm_rgba`      = `nonLocalMeans` (src/lib/pixelOps/nlm.ts), within 1/255.
//! - `kuwahara_rgba` = `anisotropicKuwahara` (src/lib/pixelOps/kuwahara.ts), within 1/255 (same bytes on every test cell).
//! - `tv_rgba`       = `totalVariationDenoise` (src/lib/pixelOps/totalVariation.ts), within 1/255.
//! - `anisotropic_rgba` = `anisotropicDiffusion` (src/lib/pixelOps/anisotropic.ts), same bytes.
//! - `xdog_rgba`     = `xdog` (src/lib/pixelOps/xdog.ts), within 1/255 (tanh is libm, not fdlibm).
//! - `bilateral_rgba` = `bilateral` (src/lib/pixelOps/bilateral.ts), same bytes.
//! - `slic_rgba`     = `slicMosaic` (src/lib/pixelOps/slic.ts), same labels and bytes.
//! - `match_color_rgba` = `matchColor` (src/lib/matchColor.ts), within 1/255 (log10 and pow are libm, not fdlibm).
//! - `clahe_rgba`    = `clahe` (src/lib/pixelOps/clahe.ts), within 1/255 (exact f64 lumaBin + f32x4 ratio scale).
//! - `resample_catmull_rom_rgba` = `resampleRgbaCatmullRom` (src/lib/automation/generalImage/detailTransfer.ts), within 1/255.
//! - `detail_transfer_composite_rgba` = `compositeDetailTransferPatch` (src/lib/automation/generalImage/detailTransfer.ts), within 1/255.
//! - `harmonic_sor_solve` = Gauss-Seidel SOR over a 1-px zero-padded RGB grid (`inpaintSource.ts`), bit-identical.
//! - `exemplar_pack_patches` / `exemplar_best_patch` = SIMD 9x9 patch SSD search (`inpaintSource.ts`), bit-identical.
//!
//! Protocol: the host calls `alloc(len)` for every buffer it passes, copies the input in, calls the op, reads the
//! output buffer, then drops the instance (a fresh instance per call, so linear memory never outlives one image).
//! Ops return 0 on success and a non-zero code when an allocation fails; retinex returns 2 when a channel's
//! stretch is too narrow to stay within 2/255 of JS (a near-flat channel), and nlm returns 3 for a patch radius
//! past the exact f32 range or a non-finite strength; the host runs JS instead.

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

/// Optimal 9-comparator sorting network for 5 u8x16 vectors (sorted ascending per byte lane).
#[inline]
fn sort5(mut p: [v128; 5]) -> [v128; 5] {
    macro_rules! s {
        ($i:expr, $j:expr) => {{
            let (mut a, mut b) = (p[$i], p[$j]);
            sort2(&mut a, &mut b);
            p[$i] = a;
            p[$j] = b;
        }};
    }
    s!(0, 1); s!(3, 4);
    s!(2, 4); s!(2, 3);
    s!(0, 3); s!(0, 2);
    s!(1, 4); s!(1, 3);
    s!(1, 2);
    p
}

/// Exact order statistics (rank 3, rank 4) — the two largest values — of 5 u8x16 vectors.
#[inline]
fn top2_of5(mut p: [v128; 5]) -> (v128, v128) {
    macro_rules! s {
        ($i:expr, $j:expr) => {{
            let (mut a, mut b) = (p[$i], p[$j]);
            sort2(&mut a, &mut b);
            p[$i] = a;
            p[$j] = b;
        }};
    }
    s!(0, 1); s!(2, 3);
    s!(1, 3); s!(3, 4);
    let r3 = u8x16_max(u8x16_max(p[0], p[1]), u8x16_max(p[2], p[3]));
    (r3, p[4])
}

/// Exact order statistics (rank 0, rank 1) — the two smallest values — of 5 u8x16 vectors.
#[inline]
fn bot2_of5(mut p: [v128; 5]) -> (v128, v128) {
    macro_rules! s {
        ($i:expr, $j:expr) => {{
            let (mut a, mut b) = (p[$i], p[$j]);
            sort2(&mut a, &mut b);
            p[$i] = a;
            p[$j] = b;
        }};
    }
    s!(3, 4); s!(1, 2);
    s!(1, 3); s!(0, 1);
    let r1 = u8x16_min(u8x16_min(p[1], p[2]), u8x16_min(p[3], p[4]));
    (p[0], r1)
}

/// Exact order statistics (rank 2, rank 3, rank 4) of 5 u8x16 vectors.
#[inline]
fn top3_of5(mut p: [v128; 5]) -> (v128, v128, v128) {
    macro_rules! s {
        ($i:expr, $j:expr) => {{
            let (mut a, mut b) = (p[$i], p[$j]);
            sort2(&mut a, &mut b);
            p[$i] = a;
            p[$j] = b;
        }};
    }
    s!(0, 1); s!(3, 4);
    s!(2, 4); s!(2, 3);
    s!(0, 3); s!(1, 4);
    s!(1, 3); s!(1, 2);
    (p[2], p[3], p[4])
}

/// Exact order statistics (rank 0, rank 1, rank 2) of 5 u8x16 vectors.
#[inline]
fn bot3_of5(mut p: [v128; 5]) -> (v128, v128, v128) {
    macro_rules! s {
        ($i:expr, $j:expr) => {{
            let (mut a, mut b) = (p[$i], p[$j]);
            sort2(&mut a, &mut b);
            p[$i] = a;
            p[$j] = b;
        }};
    }
    s!(0, 1); s!(2, 4);
    s!(2, 3); s!(0, 3);
    s!(0, 2); s!(1, 4);
    s!(1, 3); s!(1, 2);
    (p[0], p[1], p[2])
}

/// Exact median (rank 3) of 7 u8x16 vectors per byte lane (Devillard's 13-exchange network).
#[inline]
fn median7(mut p: [v128; 7]) -> v128 {
    macro_rules! s {
        ($i:expr, $j:expr) => {{
            let (mut a, mut b) = (p[$i], p[$j]);
            sort2(&mut a, &mut b);
            p[$i] = a;
            p[$j] = b;
        }};
    }
    s!(0, 5); s!(0, 3); s!(1, 6);
    s!(2, 4); s!(0, 1); s!(3, 5);
    s!(2, 6); s!(2, 3); s!(3, 6);
    s!(4, 5); s!(1, 4); s!(1, 3);
    s!(3, 4);
    p[3]
}

/// Exact median (rank 12) of five already-sorted 5-element columns per byte lane.
///
/// Sorting the 5 rows of a column-sorted 5×5 matrix preserves column sortedness; only the 13 cells on
/// anti-diagonals `i+j in {3, 4, 5}` can hold rank 12, and taking `max(d3)` and `min(d5)` reduces the
/// median to `median7([max(d3), d4[0..5], min(d5)])` (verified by the 0-1 principle over all 6^5 = 7,776
/// column-sorted binary inputs).
#[inline]
fn median5_from_sorted_cols(c0: [v128; 5], c1: [v128; 5], c2: [v128; 5], c3: [v128; 5], c4: [v128; 5]) -> v128 {
    let (a03, a04) = top2_of5([c0[0], c1[0], c2[0], c3[0], c4[0]]);
    let (a12, a13, a14) = top3_of5([c0[1], c1[1], c2[1], c3[1], c4[1]]);
    let r2 = sort5([c0[2], c1[2], c2[2], c3[2], c4[2]]);
    let (a21, a22, a23) = (r2[1], r2[2], r2[3]);
    let (a30, a31, a32) = bot3_of5([c0[3], c1[3], c2[3], c3[3], c4[3]]);
    let (a40, a41) = bot2_of5([c0[4], c1[4], c2[4], c3[4], c4[4]]);

    let max_d3 = u8x16_max(u8x16_max(a03, a12), u8x16_max(a21, a30));
    let min_d5 = u8x16_min(u8x16_min(a14, a23), u8x16_min(a32, a41));
    median7([max_d3, a04, a13, a22, a31, a40, min_d5])
}

#[inline]
fn has_zero_alpha5(r: &[v128; 5], zero: v128, alpha_mask: v128) -> bool {
    let lo = u8x16_min(u8x16_min(u8x16_min(r[0], r[1]), u8x16_min(r[2], r[3])), r[4]);
    v128_any_true(v128_and(u8x16_eq(lo, zero), alpha_mask))
}

fn median5_scalar_px(data: &[u8], out: &mut [u8], w: usize, h: usize, x: usize, y: usize) {
    let o = (y * w + x) * 4;
    if data[o + 3] == 0 {
        return;
    }
    let mut vals = [[0u8; 25]; 3];
    let mut count = 0usize;
    let wi = w as isize - 1;
    let hi = h as isize - 1;
    for dy in -2isize..=2 {
        let sy = (y as isize + dy).clamp(0, hi) as usize;
        let row = sy * w;
        for dx in -2isize..=2 {
            let sx = (x as isize + dx).clamp(0, wi) as usize;
            let i = (row + sx) * 4;
            if data[i + 3] == 0 {
                continue;
            }
            vals[0][count] = data[i];
            vals[1][count] = data[i + 1];
            vals[2][count] = data[i + 2];
            count += 1;
        }
    }
    let mid = count >> 1;
    for c in 0..3 {
        let v = &mut vals[c][..count];
        v.sort_unstable();
        out[o + c] = v[mid];
    }
}

/// Radius 2 (5×5): bit-identical to the histogram path (clamp-to-edge window, alpha-0 neighbours skipped,
/// value at rank `count >> 1`). Interior opaque windows of 4 pixels reuse each 4-pixel sorted column group
/// across adjacent steps via `u32x4_shuffle`, falling back to `median5_scalar_px` on borders and any window
/// touching an alpha-0 pixel.
fn median5(data: &[u8], out: &mut [u8], w: usize, h: usize) {
    if w < 8 || h < 5 {
        for y in 0..h {
            for x in 0..w {
                median5_scalar_px(data, out, w, h, x, y);
            }
        }
        return;
    }
    let zero = u8x16_splat(0);
    let alpha_mask = u32x4_splat(0xff00_0000);
    let dp = data.as_ptr();
    let op = out.as_mut_ptr();

    for y in 0..h {
        if y < 2 || y + 2 >= h {
            for x in 0..w {
                median5_scalar_px(data, out, w, h, x, y);
            }
            continue;
        }

        median5_scalar_px(data, out, w, h, 0, y);
        median5_scalar_px(data, out, w, h, 1, y);

        let r0_base = (y - 2) * w * 4;
        let r1_base = (y - 1) * w * 4;
        let r2_base = y * w * 4;
        let r3_base = (y + 1) * w * 4;
        let r4_base = (y + 2) * w * 4;

        let load_col4 = |col: usize| -> [v128; 5] {
            let off = col * 4;
            unsafe {
                [
                    v128_load(dp.add(r0_base + off) as *const v128),
                    v128_load(dp.add(r1_base + off) as *const v128),
                    v128_load(dp.add(r2_base + off) as *const v128),
                    v128_load(dp.add(r3_base + off) as *const v128),
                    v128_load(dp.add(r4_base + off) as *const v128),
                ]
            }
        };

        let init_raw = load_col4(0);
        let mut prev_has_zero = has_zero_alpha5(&init_raw, zero, alpha_mask);
        let mut c_prev = if prev_has_zero { [zero; 5] } else { sort5(init_raw) };

        let mut x = 2usize;
        while x + 5 < w {
            let curr_raw = load_col4(x + 2);
            let curr_has_zero = has_zero_alpha5(&curr_raw, zero, alpha_mask);
            if !curr_has_zero {
                let c_curr = sort5(curr_raw);
                if !prev_has_zero {
                    let c_m1 = [
                        u32x4_shuffle::<1, 2, 3, 4>(c_prev[0], c_curr[0]),
                        u32x4_shuffle::<1, 2, 3, 4>(c_prev[1], c_curr[1]),
                        u32x4_shuffle::<1, 2, 3, 4>(c_prev[2], c_curr[2]),
                        u32x4_shuffle::<1, 2, 3, 4>(c_prev[3], c_curr[3]),
                        u32x4_shuffle::<1, 2, 3, 4>(c_prev[4], c_curr[4]),
                    ];
                    let c_0 = [
                        u32x4_shuffle::<2, 3, 4, 5>(c_prev[0], c_curr[0]),
                        u32x4_shuffle::<2, 3, 4, 5>(c_prev[1], c_curr[1]),
                        u32x4_shuffle::<2, 3, 4, 5>(c_prev[2], c_curr[2]),
                        u32x4_shuffle::<2, 3, 4, 5>(c_prev[3], c_curr[3]),
                        u32x4_shuffle::<2, 3, 4, 5>(c_prev[4], c_curr[4]),
                    ];
                    let c_p1 = [
                        u32x4_shuffle::<3, 4, 5, 6>(c_prev[0], c_curr[0]),
                        u32x4_shuffle::<3, 4, 5, 6>(c_prev[1], c_curr[1]),
                        u32x4_shuffle::<3, 4, 5, 6>(c_prev[2], c_curr[2]),
                        u32x4_shuffle::<3, 4, 5, 6>(c_prev[3], c_curr[3]),
                        u32x4_shuffle::<3, 4, 5, 6>(c_prev[4], c_curr[4]),
                    ];
                    let m = median5_from_sorted_cols(c_prev, c_m1, c_0, c_p1, c_curr);
                    let o = r2_base + x * 4;
                    unsafe {
                        let orig = v128_load(dp.add(o) as *const v128);
                        v128_store(op.add(o) as *mut v128, v128_bitselect(orig, m, alpha_mask));
                    }
                } else {
                    for k in 0..4 {
                        median5_scalar_px(data, out, w, h, x + k, y);
                    }
                }
                c_prev = c_curr;
                prev_has_zero = false;
            } else {
                for k in 0..4 {
                    median5_scalar_px(data, out, w, h, x + k, y);
                }
                prev_has_zero = true;
            }
            x += 4;
        }

        while x < w {
            median5_scalar_px(data, out, w, h, x, y);
            x += 1;
        }
    }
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
    if radius == 2 {
        median5(data, out, w, h);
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

fn weight_for(source: usize, i: usize, ratio: f64, reducing: bool, radius: f64) -> Option<Weights> {
    let center = (i as f64 + 0.5) * ratio - 0.5;
    let start = ((center - radius).ceil().max(0.0) as usize).min(source - 1);
    let end = ((center + radius).floor() as i64).min(source as i64 - 1).max(0) as usize;
    if end < start {
        return None;
    }
    let len = end + 1 - start;
    let mut values = try_vec(len, 0f64)?;
    let mut sum = 0.0;
    for (j, v) in values.iter_mut().enumerate() {
        let distance = ((start + j) as f64 - center).abs();
        let position = distance / ratio;
        *v = if reducing { if position < 3.0 { sinc(position) * sinc(position / 3.0) } else { 0.0 } } else { 1.0 - distance };
        sum += *v;
    }
    let core_start = ((center - ratio).floor() + 1.0).max(start as f64) as usize;
    let core_end = ((center + ratio).ceil()).min((end + 1) as f64).max(0.0) as usize;
    let mut out = Vec::new();
    out.try_reserve_exact(len).ok()?;
    for v in values {
        out.push((v / sum) as f32);
    }
    Some(Weights { start, values: out, core_start, core_end })
}

fn weights_range(source: usize, target: usize, from: usize, to: usize) -> Option<Vec<Weights>> {
    let ratio = source as f64 / target as f64;
    let reducing = ratio > 1.0;
    let radius = if reducing { 3.0 * ratio } else { 1.0 };
    let mut out = Vec::new();
    out.try_reserve_exact(to.checked_sub(from)?).ok()?;
    for i in from..to {
        out.push(weight_for(source, i, ratio, reducing, radius)?);
    }
    Some(out)
}

#[inline]
fn bound4(v: v128, lo: v128, hi: v128) -> v128 {
    f32x4_pmin(hi, f32x4_pmax(lo, v))
}

/// Cap for the premultiplied-linear source-row ring (4M pixels = 64 MB of f32x4). Past this (extreme
/// vertical shrink ratios on very wide rasters), fall back to a 1-row scratch slot so memory stays bounded.
const RESIZE_RING_MAX_PIXELS: usize = 4_000_000;

/// `tables` holds 256 f32 sRGB-byte-to-linear values followed by 255 f32 encode thresholds (byte k is chosen
/// once linear >= threshold[k - 1]).
#[no_mangle]
pub extern "C" fn resize_rgba(src: *const u8, sw: u32, sh: u32, dst: *mut u8, tw: u32, th: u32, tables: *const f32) -> u32 {
    match resize_band(src, sw as usize, sh as usize, 0, sh as usize, dst, tw as usize, th as usize, 0, th as usize, tables) {
        Some(()) => 0,
        None => 1,
    }
}

/// Resizes target rows `[dst_y_start, dst_y_end)` of a `sw x sh -> tw x th` export resize, reading from
/// `src` which holds global source rows `[src_y_start, src_y_start + src_band_h)` and writing into `dst`
/// (`tw * (dst_y_end - dst_y_start) * 4` bytes). Weights and clamping use the full `(sh, th)`, so output
/// rows are bit-identical to full-frame `resize_rgba`.
#[no_mangle]
pub extern "C" fn resize_rgba_band(
    src: *const u8,
    sw: u32,
    sh: u32,
    src_y_start: u32,
    src_band_h: u32,
    dst: *mut u8,
    tw: u32,
    th: u32,
    dst_y_start: u32,
    dst_y_end: u32,
    tables: *const f32,
) -> u32 {
    match resize_band(
        src,
        sw as usize,
        sh as usize,
        src_y_start as usize,
        src_band_h as usize,
        dst,
        tw as usize,
        th as usize,
        dst_y_start as usize,
        dst_y_end as usize,
        tables,
    ) {
        Some(()) => 0,
        None => 1,
    }
}

fn resize_band(
    src: *const u8,
    sw: usize,
    sh: usize,
    src_y_start: usize,
    src_band_h: usize,
    dst: *mut u8,
    tw: usize,
    th: usize,
    dst_y_start: usize,
    dst_y_end: usize,
    tables: *const f32,
) -> Option<()> {
    if src.is_null() || dst.is_null() || tables.is_null() {
        return None;
    }
    if sw == 0 || sh == 0 || tw == 0 || th == 0 || src_band_h == 0 || dst_y_start >= dst_y_end || dst_y_end > th {
        return None;
    }
    let src_y_end = src_y_start.checked_add(src_band_h)?;
    if src_y_end > sh {
        return None;
    }
    let dst_band_h = dst_y_end - dst_y_start;
    let src_row_bytes = sw.checked_mul(4)?;
    let src_bytes = src_row_bytes.checked_mul(src_band_h)?;
    let dst_row_bytes = tw.checked_mul(4)?;
    let dst_bytes = dst_row_bytes.checked_mul(dst_band_h)?;

    let xw = weights_range(sw, tw, 0, tw)?;
    let yw = weights_range(sh, th, dst_y_start, dst_y_end)?;
    for wy in &yw {
        let wy_end = wy.start.checked_add(wy.values.len())?;
        if wy.start < src_y_start || wy_end > src_y_end {
            return None;
        }
    }

    let data = unsafe { core::slice::from_raw_parts(src, src_bytes) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, dst_bytes) };
    let to_linear = unsafe { core::slice::from_raw_parts(tables, 256) };
    let thresholds = unsafe { core::slice::from_raw_parts(tables.add(256), 255) };
    let kernel_rows = yw.iter().map(|w| w.values.len()).max().unwrap_or(1);
    let ring_rows = if kernel_rows.checked_mul(sw).is_some_and(|n| n <= RESIZE_RING_MAX_PIXELS) {
        kernel_rows
    } else {
        1
    };
    // Ring of premultiplied linear rows, one f32x4 per pixel; rows needed by one output row never collide.
    let mut ring = try_vec(ring_rows.checked_mul(sw)?, f32x4_splat(0.0))?;
    let mut tags = try_vec(ring_rows, usize::MAX)?;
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
    for (local_y, wy) in yw.iter().enumerate() {
        for v in row.iter_mut() {
            *v = f32x4_splat(0.0);
        }
        if vbounds {
            low.fill(f32x4_splat(1.0));
            high.fill(f32x4_splat(0.0));
        }
        for (k, &weight) in wy.values.iter().enumerate() {
            let sy = wy.start + k;
            let slot = sy % ring_rows;
            let lin = &mut ring[slot * sw..(slot + 1) * sw];
            if tags[slot] != sy {
                tags[slot] = sy;
                let base = (sy - src_y_start) * src_row_bytes;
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
        let orow = &mut out[local_y * dst_row_bytes..(local_y + 1) * dst_row_bytes];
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

// ---------------------------------------------------------------------------------------------------------------
// Non-Local Means

/// Largest patch radius whose patch sums of squared differences stay exact in f32: 9^2 * 3 * 255^2 < 2^24.
const NLM_MAX_PATCH_RADIUS: u32 = 4;
/// e^-30 in f32: exponents below -80 are evaluated 30 higher and scaled down, so the product rounds into the
/// f32 subnormal range (or to 0) the way JS rounds its f64 weight into its f32 sums.
const EXP_M30: f32 = 9.357_623e-14;
/// A pixel whose total weight is below this has weights in or near the f32 subnormal range, where JS's own
/// rounding (f64 products into f32 sums) sets the result; such a pixel is recomputed the JS way (`nlm_pixel_js`).
const NLM_MIN_TOTAL_WEIGHT: f64 = 1e-36;

/// exp(x) for x <= 0 in the normal f32 range (x >= -87): Cephes range reduction and a degree-5 polynomial.
#[inline(always)]
fn exp_core(x: v128) -> v128 {
    let fx = f32x4_nearest(f32x4_mul(x, f32x4_splat(core::f32::consts::LOG2_E)));
    let r = f32x4_sub(f32x4_sub(x, f32x4_mul(fx, f32x4_splat(0.693_359_4))), f32x4_mul(fx, f32x4_splat(-2.121_944_4e-4)));
    let mut p = f32x4_splat(1.987_569_1e-4);
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(1.398_199_9e-3));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(8.333_452e-3));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(4.166_579_6e-2));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(1.666_666_5e-1));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(0.5));
    let y = f32x4_add(f32x4_add(f32x4_mul(p, f32x4_mul(r, r)), r), f32x4_splat(1.0));
    let e = i32x4_shl(i32x4_add(i32x4_trunc_sat_f32x4(fx), i32x4_splat(127)), 23);
    f32x4_mul(y, e)
}

/// exp(x) for x <= 0 down to the f32 subnormal floor; 0 below -110 (the f32 result is 0 below about -104).
#[inline(always)]
fn exp_neg_f32x4(x: v128) -> v128 {
    let deep = f32x4_lt(x, f32x4_splat(-80.0));
    let gone = f32x4_lt(x, f32x4_splat(-110.0));
    let xs = f32x4_add(f32x4_max(x, f32x4_splat(-110.0)), v128_and(deep, f32x4_splat(30.0)));
    let scale = v128_bitselect(f32x4_splat(EXP_M30), f32x4_splat(1.0), deep);
    v128_andnot(f32x4_mul(exp_core(xs), scale), gone)
}

/// `dst[x] = sum_c (a_c[x] - b_c[x])^2` over three planar rows (exact: integers <= 195075).
#[inline(always)]
unsafe fn nlm_diff_row(dst: *mut f32, a: [*const f32; 3], b: [*const f32; 3], w: usize) {
    let mut x = 0;
    while x + 4 <= w {
        let e0 = f32x4_sub(v128_load(a[0].add(x) as *const v128), v128_load(b[0].add(x) as *const v128));
        let e1 = f32x4_sub(v128_load(a[1].add(x) as *const v128), v128_load(b[1].add(x) as *const v128));
        let e2 = f32x4_sub(v128_load(a[2].add(x) as *const v128), v128_load(b[2].add(x) as *const v128));
        let s = f32x4_add(f32x4_add(f32x4_mul(e0, e0), f32x4_mul(e1, e1)), f32x4_mul(e2, e2));
        v128_store(dst.add(x) as *mut v128, s);
        x += 4;
    }
    while x < w {
        let e0 = *a[0].add(x) - *b[0].add(x);
        let e1 = *a[1].add(x) - *b[1].add(x);
        let e2 = *a[2].add(x) - *b[2].add(x);
        *dst.add(x) = e0 * e0 + e1 * e1 + e2 * e2;
        x += 1;
    }
}

/// `col[x] += sign * row[x]` (exact: the column sums stay integers below 2^24).
#[inline(always)]
unsafe fn nlm_add_row(col: *mut f32, row: *const f32, sign: f32, w: usize) {
    let s = f32x4_splat(sign);
    let mut x = 0;
    while x + 4 <= w {
        let c = v128_load(col.add(x) as *const v128);
        v128_store(col.add(x) as *mut v128, f32x4_add(c, f32x4_mul(s, v128_load(row.add(x) as *const v128))));
        x += 4;
    }
    while x < w {
        *col.add(x) += sign * *row.add(x);
        x += 1;
    }
}

/// Non-Local Means with the same weights, borders, alpha rule and centre weight as `nonLocalMeans`
/// (src/lib/pixelOps/nlm.ts). Returns 3 for a patch radius past the exact f32 range or a non-finite strength.
#[no_mangle]
pub extern "C" fn nlm_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, patch_radius: u32, search_radius: u32, strength: f64) -> u32 {
    if patch_radius > NLM_MAX_PATCH_RADIUS || !strength.is_finite() {
        return 3;
    }
    match nlm(src, dst, w as usize, h as usize, patch_radius.max(1) as usize, search_radius.max(1) as usize, strength.max(1e-4)) {
        Some(()) => 0,
        None => 1,
    }
}

/// One pixel exactly as nlm.ts computes it (f64 weights, f32 accumulators, the same displacement order), for
/// pixels whose total weight is too small for the f32 SIMD path to round the way JS does.
fn nlm_pixel_js(data: &[u8], w: usize, h: usize, x: usize, y: usize, r: usize, rr: usize, h2: f64) -> Option<[u8; 3]> {
    let (wi, hi) = (w as isize, h as isize);
    let px = |x: isize, y: isize| (y.clamp(0, hi - 1) as usize * w + x.clamp(0, wi - 1) as usize) * 4;
    let (y0, y1) = (y.saturating_sub(r), (y + r + 1).min(h));
    let (x0, x1) = (x.saturating_sub(r), (x + r + 1).min(w));
    let area = ((x1 - x0) * (y1 - y0)) as f64;
    let (mut acc, mut wsum, mut wmax) = ([0f32; 3], 0f32, 0f32);
    let rr = rr as isize;
    for dy in -rr..=rr {
        for dx in -rr..=rr {
            if dx == 0 && dy == 0 {
                continue;
            }
            let mut sum = 0f64;
            for py in y0..y1 {
                for qx in x0..x1 {
                    let i = (py * w + qx) * 4;
                    let j = px(qx as isize + dx, py as isize + dy);
                    for c in 0..3 {
                        let e = data[i + c] as f64 - data[j + c] as f64;
                        sum += e * e;
                    }
                }
            }
            let weight = (-(sum / (area * 3.0)) / h2).exp();
            let j = px(x as isize + dx, y as isize + dy);
            if data[j + 3] == 0 {
                continue;
            }
            for c in 0..3 {
                acc[c] = (acc[c] as f64 + weight * data[j + c] as f64) as f32;
            }
            wsum = (wsum as f64 + weight) as f32;
            if weight > wmax as f64 {
                wmax = weight as f32;
            }
        }
    }
    let cw = wmax as f64;
    let total = wsum as f64 + cw;
    if total <= 0.0 {
        return None;
    }
    let i = (y * w + x) * 4;
    Some([0, 1, 2].map(|c| js_round((acc[c] as f64 + cw * data[i + c] as f64) / total).clamp(0.0, 255.0) as u8))
}

/// Row-streaming form of the JS integral-image algorithm: for every displacement it keeps the column sums of
/// the squared-difference image over rows [y-r, y+r] (clipped to the image), and a sliding horizontal box over
/// them gives each patch sum, divided by the clipped patch area as in JS. Scratch is planar f32 copies padded
/// by the search radius (clamp-to-edge shifted loads) plus O(width x displacements), not whole-image planes.
fn nlm(src: *const u8, dst: *mut u8, w: usize, h: usize, r: usize, rr: usize, strength: f64) -> Option<()> {
    let n = w * h;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    out.copy_from_slice(data);
    if w < 2 || h < 2 {
        return Some(());
    }
    let pw = w + 2 * rr;
    let mut planes = try_vec(4 * pw * h, 0f32)?;
    for y in 0..h {
        for xp in 0..pw {
            let i = (y * w + xp.saturating_sub(rr).min(w - 1)) * 4;
            for c in 0..4 {
                planes[(c * h + y) * pw + xp] = data[i + c] as f32;
            }
        }
    }
    let side = 2 * rr + 1;
    let nd = side * side - 1;
    let mut disp = try_vec(nd, (0isize, 0isize))?;
    let mut k = 0;
    for dy in -(rr as isize)..=rr as isize {
        for dx in -(rr as isize)..=rr as isize {
            if dx != 0 || dy != 0 {
                disp[k] = (dx, dy);
                k += 1;
            }
        }
    }
    let w4 = (w + 3) & !3;
    let mut col = try_vec(nd * w4, 0f32)?;
    let mut drow = try_vec(w4, 0f32)?;
    let mut boxs = try_vec(w4, 0f32)?;
    let mut wt = try_vec(w4, 0f32)?;
    // Per-row accumulators: weighted R, G, B, weight sum, max weight.
    let mut acc = try_vec(5 * w4, 0f32)?;

    let base = planes.as_ptr();
    let plane_row = |c: usize, y: usize| unsafe { base.add((c * h + y) * pw) };
    let shifted = |y: usize, dy: isize| (y as isize + dy).clamp(0, h as isize - 1) as usize;
    let diff_into = |drow: &mut [f32], y: usize, dx: isize, dy: isize| {
        let sy = shifted(y, dy);
        let off = (rr as isize + dx) as usize;
        unsafe {
            nlm_diff_row(
                drow.as_mut_ptr(),
                [plane_row(0, y).add(rr), plane_row(1, y).add(rr), plane_row(2, y).add(rr)],
                [plane_row(0, sy).add(off), plane_row(1, sy).add(off), plane_row(2, sy).add(off)],
                w,
            );
        }
    };

    for (k, &(dx, dy)) in disp.iter().enumerate() {
        for yy in 0..r.min(h) {
            diff_into(&mut drow, yy, dx, dy);
            unsafe { nlm_add_row(col.as_mut_ptr().add(k * w4), drow.as_ptr(), 1.0, w) };
        }
    }

    let inv_h2 = (1.0 / (strength * strength)) as f32;
    for y in 0..h {
        let rows = ((y + r + 1).min(h) - y.saturating_sub(r)) as f32;
        acc.fill(0.0);
        for (k, &(dx, dy)) in disp.iter().enumerate() {
            let c = &mut col[k * w4..k * w4 + w];
            if y + r < h {
                diff_into(&mut drow, y + r, dx, dy);
                unsafe { nlm_add_row(c.as_mut_ptr(), drow.as_ptr(), 1.0, w) };
            }
            if y > r {
                diff_into(&mut drow, y - r - 1, dx, dy);
                unsafe { nlm_add_row(c.as_mut_ptr(), drow.as_ptr(), -1.0, w) };
            }
            // Sliding box over [x-r, x+r] clipped to the image; the sums are exact integers in f32.
            let mut s = 0f32;
            for v in c.iter().take(r.min(w - 1) + 1) {
                s += *v;
            }
            for x in 0..w {
                if x > 0 {
                    if x + r < w {
                        s += c[x + r];
                    }
                    if x > r {
                        s -= c[x - r - 1];
                    }
                }
                let cols = ((x + r + 1).min(w) - x.saturating_sub(r)) as f32;
                boxs[x] = -(s / (cols * rows * 3.0)) * inv_h2;
            }
            let mut x = 0;
            while x < w4 {
                unsafe { v128_store(wt.as_mut_ptr().add(x) as *mut v128, exp_neg_f32x4(v128_load(boxs.as_ptr().add(x) as *const v128))) };
                x += 4;
            }
            let sy = shifted(y, dy);
            let off = (rr as isize + dx) as usize;
            let q = [plane_row(0, sy), plane_row(1, sy), plane_row(2, sy), plane_row(3, sy)].map(|p| unsafe { p.add(off) });
            let a = acc.as_mut_ptr();
            let (ar, ag, ab, ws, wm) = unsafe { (a, a.add(w4), a.add(2 * w4), a.add(3 * w4), a.add(4 * w4)) };
            let mut x = 0;
            unsafe {
                while x + 4 <= w {
                    let ld = |p: *const f32| v128_load(p.add(x) as *const v128);
                    // A fully transparent neighbour carries arbitrary straight RGB: it gets no weight (as in JS).
                    let wv = v128_and(ld(wt.as_ptr()), f32x4_ne(ld(q[3]), f32x4_splat(0.0)));
                    v128_store(ar.add(x) as *mut v128, f32x4_add(ld(ar), f32x4_mul(wv, ld(q[0]))));
                    v128_store(ag.add(x) as *mut v128, f32x4_add(ld(ag), f32x4_mul(wv, ld(q[1]))));
                    v128_store(ab.add(x) as *mut v128, f32x4_add(ld(ab), f32x4_mul(wv, ld(q[2]))));
                    v128_store(ws.add(x) as *mut v128, f32x4_add(ld(ws), wv));
                    v128_store(wm.add(x) as *mut v128, f32x4_max(ld(wm), wv));
                    x += 4;
                }
                while x < w {
                    if *q[3].add(x) != 0.0 {
                        let wv = wt[x];
                        *ar.add(x) += wv * *q[0].add(x);
                        *ag.add(x) += wv * *q[1].add(x);
                        *ab.add(x) += wv * *q[2].add(x);
                        *ws.add(x) += wv;
                        if wv > *wm.add(x) {
                            *wm.add(x) = wv;
                        }
                    }
                    x += 1;
                }
            }
        }
        // Centre pixel takes the max neighbour weight; a pixel with no weighted neighbour keeps its RGB.
        let orow = &mut out[y * w * 4..(y + 1) * w * 4];
        let irow = &data[y * w * 4..(y + 1) * w * 4];
        for x in 0..w {
            let cw = acc[4 * w4 + x] as f64;
            let total = acc[3 * w4 + x] as f64 + cw;
            if total <= 0.0 {
                // Every weight is below about e^-104, which JS's f32 sums also round to 0: keep the RGB.
                continue;
            }
            if total < NLM_MIN_TOTAL_WEIGHT {
                if let Some(rgb) = nlm_pixel_js(data, w, h, x, y, r, rr, strength * strength) {
                    orow[x * 4..x * 4 + 3].copy_from_slice(&rgb);
                }
                continue;
            }
            for c in 0..3 {
                let v = (acc[c * w4 + x] as f64 + cw * irow[x * 4 + c] as f64) / total;
                orow[x * 4 + c] = js_round(v).clamp(0.0, 255.0) as u8;
            }
        }
    }
    Some(())
}

// ---------------------------------------------------------------------------------------------------------------
// Anisotropic Kuwahara (Filters > Oil Paint)

/// Largest sampling radius the WASM path takes (the dialog caps it at 8); larger radii run in JS.
const KUWAHARA_MAX_RADIUS: u32 = 8;
const REC709: [f64; 3] = [0.2126, 0.7152, 0.0722];

/// `boxBlur` from kuwahara.ts: f64 running sum of f32 values, clamp-to-edge per pass, f32 output.
fn kuwahara_box_blur(src: &[f32], w: usize, h: usize, r: usize) -> Option<Vec<f32>> {
    let norm = 1.0 / (2 * r + 1) as f64;
    let (wi, hi, ri) = (w as isize, h as isize, r as isize);
    let mut tmp = try_vec(w * h, 0f32)?;
    let mut out = try_vec(w * h, 0f32)?;
    for y in 0..h {
        let off = y * w;
        let mut sum = 0f64;
        for t in -ri..=ri {
            sum += src[off + t.clamp(0, wi - 1) as usize] as f64;
        }
        tmp[off] = (sum * norm) as f32;
        for x in 1..wi {
            let add = (x + ri).min(wi - 1) as usize;
            let sub = (x - ri - 1).max(0) as usize;
            sum += src[off + add] as f64 - src[off + sub] as f64;
            tmp[off + x as usize] = (sum * norm) as f32;
        }
    }
    // Vertical pass row by row: one running sum per column, each updated in the same order as JS's column loop.
    let mut sums = try_vec(w, 0f64)?;
    for t in -ri..=ri {
        let row = &tmp[t.clamp(0, hi - 1) as usize * w..][..w];
        for x in 0..w {
            sums[x] += row[x] as f64;
        }
    }
    for x in 0..w {
        out[x] = (sums[x] * norm) as f32;
    }
    for y in 1..hi {
        let add = &tmp[(y + ri).min(hi - 1) as usize * w..][..w];
        let sub = &tmp[(y - ri - 1).max(0) as usize * w..][..w];
        let orow = &mut out[y as usize * w..][..w];
        for x in 0..w {
            sums[x] += add[x] as f64 - sub[x] as f64;
            orow[x] = (sums[x] * norm) as f32;
        }
    }
    Some(out)
}

/// `anisotropicKuwahara` (src/lib/pixelOps/kuwahara.ts) with the same f32 fields and f64 arithmetic in the same
/// order, so every ellipse, sector and variance decision matches JS. Radii arrive already clamped by the host
/// (radius >= 2, tensor radius >= 1, anisotropy finite and >= 0). Returns 3 for a radius past
/// KUWAHARA_MAX_RADIUS or a non-finite anisotropy.
#[no_mangle]
pub extern "C" fn kuwahara_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, radius: u32, tensor_radius: u32, anisotropy: f64) -> u32 {
    if radius < 2 || radius > KUWAHARA_MAX_RADIUS || tensor_radius < 1 || !anisotropy.is_finite() || anisotropy < 0.0 {
        return 3;
    }
    match kuwahara(src, dst, w as usize, h as usize, radius as usize, tensor_radius as usize, anisotropy) {
        Some(()) => 0,
        None => 1,
    }
}

fn kuwahara(src: *const u8, dst: *mut u8, w: usize, h: usize, radius: usize, tr: usize, elong: f64) -> Option<()> {
    let n = w * h;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    out.copy_from_slice(data);
    if w < 2 || h < 2 {
        return Some(());
    }
    // Per-pixel luminance: f32 for the tensor's field, and the inner loop's f64 `lv` (same expression) in a cell
    // with `lv * lv` and R | G << 17 | B << 34 | 1 << 51 (a count of one). Up to radius 8 a sector holds at most
    // 17² = 289 samples, so each channel sum stays under 289 · 255 < 2¹⁷ and the count under 2¹¹. A fully
    // transparent pixel (skipped in JS) is all zeros: adding +0.0 to a non-negative f64 sum and 0 to the packed sums
    // leaves them unchanged.
    let mut lum = try_vec(n, -1f32)?;
    let mut cells = try_vec(n, KuwaharaCell { ll: [0.0; 2], rgb: 0 })?;
    for p in 0..n {
        let i = p * 4;
        if data[i + 3] != 0 {
            let v = data[i] as f64 * REC709[0] + data[i + 1] as f64 * REC709[1] + data[i + 2] as f64 * REC709[2];
            lum[p] = v as f32;
            let rgb = data[i] as u64 | (data[i + 1] as u64) << 17 | (data[i + 2] as u64) << 34 | 1 << 51;
            cells[p] = KuwaharaCell { ll: [v, v * v], rgb };
        }
    }
    let mut exx = try_vec(n, 0f32)?;
    let mut eyy = try_vec(n, 0f32)?;
    let mut exy = try_vec(n, 0f32)?;
    for y in 0..h {
        let ym = y.saturating_sub(1);
        let yp = (y + 1).min(h - 1);
        for x in 0..w {
            let p = y * w + x;
            let lp = unsafe { *lum.get_unchecked(p) };
            if lp < 0.0 {
                continue;
            }
            let xm = x.saturating_sub(1);
            let xp = (x + 1).min(w - 1);
            let at = |q: usize| {
                let v = unsafe { *lum.get_unchecked(q) };
                (if v < 0.0 { lp } else { v }) as f64
            };
            let gx = (at(y * w + xp) - at(y * w + xm)) * 0.5;
            let gy = (at(yp * w + x) - at(ym * w + x)) * 0.5;
            unsafe {
                *exx.get_unchecked_mut(p) = (gx * gx) as f32;
                *eyy.get_unchecked_mut(p) = (gy * gy) as f32;
                *exy.get_unchecked_mut(p) = (gx * gy) as f32;
            }
        }
    }
    drop(lum);
    let sxx = kuwahara_box_blur(&exx, w, h, tr)?;
    drop(exx);
    let syy = kuwahara_box_blur(&eyy, w, h, tr)?;
    drop(eyy);
    let sxy = kuwahara_box_blur(&exy, w, h, tr)?;
    drop(exy);

    // Orientation and anisotropy, kept as f32 like the JS Float32Arrays, then widened once for the inner loop.
    let mut frame = try_vec(n, (0f32, 0f32, 0f64))?;
    for p in 0..n {
        let a = sxx[p] as f64;
        let b = sxy[p] as f64;
        let c = syy[p] as f64;
        let diff = a - c;
        let disc = (diff * diff + 4.0 * b * b).sqrt();
        let l1 = (a + c + disc) * 0.5;
        let l2 = (a + c - disc) * 0.5;
        let sum = l1 + l2;
        let aniso = if sum > 1e-6 { ((l1 - l2) / sum) as f32 } else { 0.0 };
        let phi = 0.5 * (2.0 * b).atan2(diff);
        frame[p] = (phi.cos() as f32, phi.sin() as f32, 1.0 + elong * aniso as f64);
    }
    drop((sxx, syy, sxy));

    // Offsets inside the radius disk, row-major as JS visits them. A rotation keeps |(g, t)| = |(dx, dy)| and the
    // ellipse only compresses g, so an integer offset with dx² + dy² > r² (at least r² + 1) is always outside.
    let r2 = (radius * radius) as f64;
    let ri = radius as isize;
    let mut offs: Vec<(f64, f64, isize, isize)> = Vec::new();
    for dy in -ri..=ri {
        for dx in -ri..=ri {
            if dx * dx + dy * dy <= ri * ri {
                offs.push((dx as f64, dy as f64, dx, dy));
            }
        }
    }
    let wi = w as isize;
    let lin: Vec<isize> = offs.iter().map(|o| o.3 * wi + o.2).collect();
    let ctx = KuwaharaCtx { cells: &cells, frame: &frame, offs: &offs, lin: &lin, w, h, radius, r2 };
    let mut slots = try_vec(offs.len() * 4, 0u8)?;
    for y in 0..h {
        let mut x = 0;
        while x + 4 <= w {
            kuwahara_block::<4>(&ctx, out, &mut slots, x, y);
            x += 4;
        }
        while x < w {
            kuwahara_block::<1>(&ctx, out, &mut slots, x, y);
            x += 1;
        }
    }
    Some(())
}

#[derive(Clone, Copy)]
/// 24 bytes (no v128 field, so no 16-byte padding): peak scratch at 4 MP stays under the loader's 256 MB retain line.
struct KuwaharaCell {
    ll: [f64; 2],
    rgb: u64,
}

struct KuwaharaCtx<'a> {
    cells: &'a [KuwaharaCell],
    frame: &'a [(f32, f32, f64)],
    offs: &'a [(f64, f64, isize, isize)],
    lin: &'a [isize],
    w: usize,
    h: usize,
    radius: usize,
    r2: f64,
}

/// Sector from (g, t) as in JS, by the signs of g and t and whether |g| >= |t|: index (g>=0)<<2 | (t>=0)<<1 | cmp.
const KUWAHARA_SECTOR: [usize; 8] = [5, 4, 2, 3, 6, 7, 1, 0];

/// Sector slot of one sample: 0..7 as in JS, 8 when it falls outside the ellipse.
#[inline(always)]
fn kuwahara_slot(dxf: f64, dyf: f64, cphi: f64, sphi: f64, gscale: f64, r2: f64) -> u8 {
    let g = dxf * cphi + dyf * sphi;
    let t = -dxf * sphi + dyf * cphi;
    let gg = g * gscale;
    if gg * gg + t * t > r2 {
        return 8;
    }
    KUWAHARA_SECTOR[((g >= 0.0) as usize) << 2 | ((t >= 0.0) as usize) << 1 | ((g.abs() >= t.abs()) as usize)] as u8
}

/// B neighbouring pixels of one row at once. Pass 1 finds every sample's sector slot (for B = 4 two pixels per
/// f64x2, the same IEEE products and sums as the scalar form); pass 2 adds the samples in JS's order, each pixel
/// into its own sums, so the pixels' add chains overlap. Slot 8 takes the samples outside the ellipse, and a fully
/// transparent cell adds nothing, so pass 2 has no data-dependent branch.
fn kuwahara_block<const B: usize>(c: &KuwaharaCtx, out: &mut [u8], slots: &mut [u8], x0: usize, y: usize) {
    let (w, h, radius) = (c.w, c.h, c.radius);
    let interior = y >= radius && y + radius < h && x0 >= radius && x0 + B - 1 + radius < w;
    let mut cphi = [0f64; B];
    let mut sphi = [0f64; B];
    let mut gscale = [0f64; B];
    for j in 0..B {
        let p = y * w + x0 + j;
        let (cp, sp, gs) = c.frame[p];
        (cphi[j], sphi[j], gscale[j]) = (cp as f64, sp as f64, gs);
    }
    let n_offs = c.offs.len();
    if B == 4 {
        let lanes = |a: &[f64; B], i: usize| f64x2(a[i], a[i + 1]);
        let (c01, c23) = (lanes(&cphi, 0), lanes(&cphi, 2));
        let (s01, s23) = (lanes(&sphi, 0), lanes(&sphi, 2));
        let (k01, k23) = (lanes(&gscale, 0), lanes(&gscale, 2));
        let r2 = f64x2_splat(c.r2);
        let zero = f64x2_splat(0.0);
        let (b4, b2, b1, eight) = (i64x2_splat(4), i64x2_splat(2), i64x2_splat(1), i64x2_splat(8));
        let slot2 = |dx: v128, ndx: v128, dy: v128, cv: v128, sv: v128, kv: v128| -> v128 {
            let g = f64x2_add(f64x2_mul(dx, cv), f64x2_mul(dy, sv));
            let t = f64x2_add(f64x2_mul(ndx, sv), f64x2_mul(dy, cv));
            let gg = f64x2_mul(g, kv);
            let outside = f64x2_gt(f64x2_add(f64x2_mul(gg, gg), f64x2_mul(t, t)), r2);
            let idx = v128_or(
                v128_or(v128_and(f64x2_ge(g, zero), b4), v128_and(f64x2_ge(t, zero), b2)),
                v128_and(f64x2_ge(f64x2_abs(g), f64x2_abs(t)), b1),
            );
            v128_bitselect(eight, idx, outside)
        };
        const SLOT9: [u8; 9] = [5, 4, 2, 3, 6, 7, 1, 0, 8];
        for k in 0..n_offs {
            let (dxf, dyf, _, _) = unsafe { *c.offs.get_unchecked(k) };
            let (dx, ndx, dy) = (f64x2_splat(dxf), f64x2_splat(-dxf), f64x2_splat(dyf));
            let a = slot2(dx, ndx, dy, c01, s01, k01);
            let b = slot2(dx, ndx, dy, c23, s23, k23);
            let o = k * 4;
            slots[o] = SLOT9[i64x2_extract_lane::<0>(a) as usize];
            slots[o + 1] = SLOT9[i64x2_extract_lane::<1>(a) as usize];
            slots[o + 2] = SLOT9[i64x2_extract_lane::<0>(b) as usize];
            slots[o + 3] = SLOT9[i64x2_extract_lane::<1>(b) as usize];
        }
    } else {
        for k in 0..n_offs {
            let (dxf, dyf, _, _) = c.offs[k];
            for j in 0..B {
                slots[k * B + j] = kuwahara_slot(dxf, dyf, cphi[j], sphi[j], gscale[j], c.r2);
            }
        }
    }
    let mut sum_rgb = [[0u64; 9]; B];
    let mut sum_ll = [[f64x2_splat(0.0); 9]; B];
    let p0 = y * w + x0;
    let (wi, hi) = (w as isize, h as isize);
    for k in 0..n_offs {
        let (_, _, dx, dy) = unsafe { *c.offs.get_unchecked(k) };
        let off = unsafe { *c.lin.get_unchecked(k) };
        for j in 0..B {
            let q = if interior {
                (p0 as isize + j as isize + off) as usize
            } else {
                let sy = (y as isize + dy).clamp(0, hi - 1);
                let sx = ((x0 + j) as isize + dx).clamp(0, wi - 1);
                (sy * wi + sx) as usize
            };
            let cell = unsafe { *c.cells.get_unchecked(q) };
            let s = unsafe { *slots.get_unchecked(k * B + j) } as usize;
            unsafe {
                *sum_rgb[j].get_unchecked_mut(s) += cell.rgb;
                let acc = sum_ll[j].get_unchecked_mut(s);
                *acc = f64x2_add(*acc, v128_load(cell.ll.as_ptr() as *const v128));
            }
        }
    }
    for j in 0..B {
        const MIN_SECTOR: u32 = 4;
        let mut best_var = f64::INFINITY;
        let mut best = usize::MAX;
        let mut fallback = usize::MAX;
        let mut fallback_cnt = 0;
        for s in 0..8 {
            let n = (sum_rgb[j][s] >> 51) as u32;
            if n == 0 {
                continue;
            }
            if n > fallback_cnt {
                fallback_cnt = n;
                fallback = s;
            }
            if n < MIN_SECTOR {
                continue;
            }
            let cf = n as f64;
            let mean = f64x2_extract_lane::<0>(sum_ll[j][s]) / cf;
            let variance = f64x2_extract_lane::<1>(sum_ll[j][s]) / cf - mean * mean;
            if variance < best_var {
                best_var = variance;
                best = s;
            }
        }
        if best == usize::MAX {
            best = fallback;
        }
        if best == usize::MAX {
            continue;
        }
        let packed = sum_rgb[j][best];
        let cf = (packed >> 51) as f64;
        if unsafe { c.cells.get_unchecked(p0 + j).rgb } == 0 {
            continue;
        }
        let o = (p0 + j) * 4;
        for ch in 0..3 {
            unsafe { *out.get_unchecked_mut(o + ch) = js_round(((packed >> (17 * ch)) & 0x1_ffff) as f64 / cf) as u8; }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Total variation denoise (Chambolle) and Perona-Malik anisotropic diffusion
//
// Both JS kernels keep their planes in Float32Array and do the arithmetic between two stores in f64. The TV port
// does that arithmetic in f32 (f32x4 SIMD), so a stored value can differ from JS by an f32 rounding; its bytes stay
// within 1/255 of JS (diffusion.wasm.test.ts). The diffusion port keeps JS's f64 arithmetic and the host's own
// conductance table, so it gives JS's bytes.

/// Largest iteration count the WASM paths take (the dialogs cap TV at 80 and diffusion at 30); larger runs JS.
const DIFFUSION_MAX_ITERATIONS: u32 = 1000;
/// Chambolle step, 1/8 (exact in f32).
const TV_TAU: f32 = 0.125;

/// `nearestVisible` (totalVariation.ts): for each pixel the index of the nearest visible pixel (4-neighbour flood
/// from every visible pixel in scan order, neighbours left, right, up, down), or None when nothing is hidden or
/// nothing is visible.
fn nearest_visible(data: &[u8], n: usize, w: usize, h: usize) -> Option<Option<Vec<i32>>> {
    let mut src = try_vec(n, -1i32)?;
    let mut queue = try_vec(n, 0i32)?;
    let (mut head, mut tail) = (0usize, 0usize);
    for p in 0..n {
        if data[p * 4 + 3] != 0 {
            src[p] = p as i32;
            queue[tail] = p as i32;
            tail += 1;
        }
    }
    if tail == 0 || tail == n {
        return Some(None);
    }
    while head < tail {
        let p = queue[head] as usize;
        head += 1;
        let x = p % w;
        let y = p / w;
        let next = [
            if x > 0 { p as isize - 1 } else { -1 },
            if x < w - 1 { p as isize + 1 } else { -1 },
            if y > 0 { (p - w) as isize } else { -1 },
            if y < h - 1 { (p + w) as isize } else { -1 },
        ];
        for q in next {
            if q >= 0 && src[q as usize] < 0 {
                src[q as usize] = src[p];
                queue[tail] = q as i32;
                tail += 1;
            }
        }
    }
    Some(Some(src))
}

/// `g = div(p) - f / lambda` for row y (div: backward differences, the adjoint of the forward gradient).
#[inline(always)]
unsafe fn tv_g_row(g: *mut f32, px: *const f32, py: *const f32, f: *const f32, w: usize, y: usize, inv_lambda: f32) {
    let o = y * w;
    let il = f32x4_splat(inv_lambda);
    let div0 = *px.add(o) + if y > 0 { *py.add(o) - *py.add(o - w) } else { *py.add(o) };
    *g = div0 - *f.add(o) * inv_lambda;
    let mut x = 1;
    if y > 0 {
        while x + 4 <= w {
            let p = o + x;
            let dx = f32x4_sub(v128_load(px.add(p) as *const v128), v128_load(px.add(p - 1) as *const v128));
            let dy = f32x4_sub(v128_load(py.add(p) as *const v128), v128_load(py.add(p - w) as *const v128));
            let f4 = v128_load(f.add(p) as *const v128);
            v128_store(g.add(x) as *mut v128, f32x4_sub(f32x4_add(dx, dy), f32x4_mul(f4, il)));
            x += 4;
        }
    } else {
        while x + 4 <= w {
            let p = o + x;
            let dx = f32x4_sub(v128_load(px.add(p) as *const v128), v128_load(px.add(p - 1) as *const v128));
            let dy = v128_load(py.add(p) as *const v128);
            let f4 = v128_load(f.add(p) as *const v128);
            v128_store(g.add(x) as *mut v128, f32x4_sub(f32x4_add(dx, dy), f32x4_mul(f4, il)));
            x += 4;
        }
    }
    while x < w {
        let p = o + x;
        let dx = *px.add(p) - *px.add(p - 1);
        let dy = if y > 0 { *py.add(p) - *py.add(p - w) } else { *py.add(p) };
        *g.add(x) = (dx + dy) - *f.add(p) * inv_lambda;
        x += 1;
    }
}

/// Projection step for row y: `p = (p + tau * grad g) / (1 + tau * |grad g|)`, forward differences, 0 past the
/// last column (`ga[w-1]`) and past the last row (`gb` None).
#[inline(always)]
unsafe fn tv_p_row(px: *mut f32, py: *mut f32, ga: *const f32, gb: Option<*const f32>, w: usize, y: usize) {
    let o = y * w;
    let tau = f32x4_splat(TV_TAU);
    let one = f32x4_splat(1.0);
    let mut x = 0;
    while x + 4 < w {
        let g0 = v128_load(ga.add(x) as *const v128);
        let gx = f32x4_sub(v128_load(ga.add(x + 1) as *const v128), g0);
        let gy = match gb {
            Some(b) => f32x4_sub(v128_load(b.add(x) as *const v128), g0),
            None => f32x4_splat(0.0),
        };
        let denom = f32x4_add(one, f32x4_mul(tau, f32x4_sqrt(f32x4_add(f32x4_mul(gx, gx), f32x4_mul(gy, gy)))));
        let p = o + x;
        let nx = f32x4_div(f32x4_add(v128_load(px.add(p) as *const v128), f32x4_mul(tau, gx)), denom);
        let ny = f32x4_div(f32x4_add(v128_load(py.add(p) as *const v128), f32x4_mul(tau, gy)), denom);
        v128_store(px.add(p) as *mut v128, nx);
        v128_store(py.add(p) as *mut v128, ny);
        x += 4;
    }
    while x < w {
        let g0 = *ga.add(x);
        let gx = if x < w - 1 { *ga.add(x + 1) - g0 } else { 0.0 };
        let gy = match gb {
            Some(b) => *b.add(x) - g0,
            None => 0.0,
        };
        let denom = 1.0 + TV_TAU * (gx * gx + gy * gy).sqrt();
        let p = o + x;
        *px.add(p) = (*px.add(p) + TV_TAU * gx) / denom;
        *py.add(p) = (*py.add(p) + TV_TAU * gy) / denom;
        x += 1;
    }
}

/// `totalVariationDenoise` (src/lib/pixelOps/totalVariation.ts): ROF by Chambolle's projection, tau = 1/8,
/// Neumann borders, per channel, alpha-0 pixels filled from the nearest visible pixel before the solve and
/// left as found after it. Lambda arrives clamped by the host (finite, > 0); returns 3 otherwise or for an
/// iteration count outside 1..=DIFFUSION_MAX_ITERATIONS.
#[no_mangle]
pub extern "C" fn tv_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, lambda: f64, iterations: u32) -> u32 {
    if !(lambda > 0.0) || !lambda.is_finite() || iterations < 1 || iterations > DIFFUSION_MAX_ITERATIONS {
        return 3;
    }
    match tv(src, dst, w as usize, h as usize, lambda, iterations as usize) {
        Some(()) => 0,
        None => 1,
    }
}

fn tv(src: *const u8, dst: *mut u8, w: usize, h: usize, lambda: f64, iterations: usize) -> Option<()> {
    let n = w * h;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    out.copy_from_slice(data);
    if w < 2 || h < 2 {
        return Some(());
    }
    let fill = nearest_visible(data, n, w, h)?;
    let mut f = try_vec(n, 0f32)?;
    let mut px = try_vec(n, 0f32)?;
    let mut py = try_vec(n, 0f32)?;
    let mut ga = try_vec(w, 0f32)?;
    let mut gb = try_vec(w, 0f32)?;
    // JS multiplies by the f64 1/lambda; f32 here.
    let inv_lambda = (1.0 / lambda) as f32;
    for c in 0..3 {
        match &fill {
            Some(fill) => {
                for p in 0..n {
                    f[p] = data[fill[p] as usize * 4 + c] as f32;
                }
            }
            None => {
                for p in 0..n {
                    f[p] = data[p * 4 + c] as f32;
                }
            }
        }
        px.fill(0.0);
        py.fill(0.0);
        let (fp, pxp, pyp) = (f.as_ptr(), px.as_mut_ptr(), py.as_mut_ptr());
        for _ in 0..iterations {
            // Row y's projection needs g on rows y and y + 1 from the old p; g on row y + 1 reads p on rows y and
            // y + 1 only, so computing it just before row y is projected sees exactly the old field.
            unsafe { tv_g_row(ga.as_mut_ptr(), pxp, pyp, fp, w, 0, inv_lambda) };
            for y in 0..h {
                if y + 1 < h {
                    unsafe {
                        tv_g_row(gb.as_mut_ptr(), pxp, pyp, fp, w, y + 1, inv_lambda);
                        tv_p_row(pxp, pyp, ga.as_ptr(), Some(gb.as_ptr()), w, y);
                    }
                    core::mem::swap(&mut ga, &mut gb);
                } else {
                    unsafe { tv_p_row(pxp, pyp, ga.as_ptr(), None, w, y) };
                }
            }
        }
        // u = f - lambda * div p (div stored as f32 like JS, the rest in f64).
        for y in 0..h {
            for x in 0..w {
                let p = y * w + x;
                let dx = if x > 0 { px[p] - px[p - 1] } else { px[p] };
                let dy = if y > 0 { py[p] - py[p - w] } else { py[p] };
                let div = (dx as f64 + dy as f64) as f32;
                if data[p * 4 + 3] == 0 {
                    continue;
                }
                let u = (f[p] as f64 - lambda * div as f64) as f32;
                out[p * 4 + c] = js_round((u as f64).clamp(-1.0, 256.0)).clamp(0.0, 255.0) as u8;
            }
        }
    }
    Some(())
}

/// Flux across one edge, `g(e) * e` with `e = b - a` in f64 (exact for two f32) and g = lut[(e * e) | 0], times
/// `m` (1 when both ends are visible, else 0: JS's zero difference).
#[inline(always)]
unsafe fn pm_flux(a: f32, b: f32, m: f32, lut: *const f32) -> f64 {
    let e = b as f64 - a as f64;
    let i = ((e * e) as u32).min(65025);
    *lut.add(i as usize) as f64 * e * m as f64
}

/// Lanes 2 and 3 of `v` moved to lanes 0 and 1.
#[inline(always)]
fn pm_hi(v: v128) -> v128 {
    i32x4_shuffle::<2, 3, 0, 1>(v, v)
}

/// `pm_flux` for four edges from `a` to `b`, both given as f64 halves (`a_lo`, `a_hi`: lanes 0-1 and 2-3), with
/// visibility factors `va`, `vb` (not used without MASKED: every pixel visible, factor 1). Returns the four fluxes
/// as two f64x2.
#[inline(always)]
unsafe fn pm_flux4<const MASKED: bool>(a_lo: v128, a_hi: v128, b_lo: v128, b_hi: v128, va: v128, vb: v128, lut: *const f32) -> (v128, v128) {
    let e_lo = f64x2_sub(b_lo, a_lo);
    let e_hi = f64x2_sub(b_hi, a_hi);
    let i_lo = i32x4_trunc_sat_f64x2_zero(f64x2_mul(e_lo, e_lo));
    let i_hi = i32x4_trunc_sat_f64x2_zero(f64x2_mul(e_hi, e_hi));
    let idx = u32x4_min(i32x4_shuffle::<0, 1, 4, 5>(i_lo, i_hi), u32x4_splat(65025));
    let mut g = idx;
    g = v128_load32_lane::<0>(g, lut.add(u32x4_extract_lane::<0>(idx) as usize) as *const u32);
    g = v128_load32_lane::<1>(g, lut.add(u32x4_extract_lane::<1>(idx) as usize) as *const u32);
    g = v128_load32_lane::<2>(g, lut.add(u32x4_extract_lane::<2>(idx) as usize) as *const u32);
    g = v128_load32_lane::<3>(g, lut.add(u32x4_extract_lane::<3>(idx) as usize) as *const u32);
    let mut f_lo = f64x2_mul(f64x2_promote_low_f32x4(g), e_lo);
    let mut f_hi = f64x2_mul(f64x2_promote_low_f32x4(pm_hi(g)), e_hi);
    if MASKED {
        let m = f32x4_mul(va, vb);
        f_lo = f64x2_mul(f_lo, f64x2_promote_low_f32x4(m));
        f_hi = f64x2_mul(f_hi, f64x2_promote_low_f32x4(pm_hi(m)));
    }
    (f_lo, f_hi)
}

/// Vector (4-pixel block) and scalar pixel updates done by the last `anisotropic_rgba` call, for the host's tests.
static mut PM_LANES: [f64; 2] = [0.0; 2];

/// Writes `[vector pixel updates, scalar pixel updates]` of the last `anisotropic_rgba` call to `out[0..2]`.
#[no_mangle]
pub extern "C" fn anisotropic_lane_counts(out: *mut f64) {
    unsafe {
        *out = PM_LANES[0];
        *out.add(1) = PM_LANES[1];
    }
}

/// One explicit Perona-Malik step of a channel, `cur` to `nxt` (see `anisotropic`), in one pass per row: each
/// 4-pixel block computes its east and south fluxes, keeps the east ones in registers for the block's west terms
/// (the previous block's last east flux for its first pixel), stores the south ones as the next row's north and
/// writes the four new values. Each row is promoted to f64 once (into `rows`, while the row above takes its south
/// fluxes) and read from there as both ends of its east edges, so f64 values are exactly JS's. Returns the number
/// of pixels done by the vector blocks (the rest of each row is scalar, same arithmetic).
#[allow(clippy::too_many_arguments)]
#[inline(never)]
fn pm_iteration<const MASKED: bool>(
    cur: &[f32], nxt: &mut [f32], vis: &[f32], north: &mut [f64], south: &mut [f64], rows: &mut [f64],
    w: usize, h: usize, lut: *const f32, lambda: f64,
) -> usize {
    let (cp, np, vp) = (cur.as_ptr(), nxt.as_mut_ptr(), vis.as_ptr());
    // Row y of `cur` as f64 (`row`) and row y + 1 (`below`, filled while row y takes its south fluxes).
    let (row_buf, below_buf) = rows.split_at_mut(w);
    let (mut row, mut below) = (row_buf, below_buf);
    for x in 0..w {
        row[x] = cur[x] as f64;
    }
    let lam = f64x2_splat(lambda);
    let zero = f64x2_splat(0.0);
    let (mut north, mut south) = (north, south);
    north.fill(0.0);
    let mut blocks = 0;
    for y in 0..h {
        let o = y * w;
        let has_south = y + 1 < h;
        let (nn, sp) = (north.as_ptr(), south.as_mut_ptr());
        let (rp, bp) = (row.as_ptr(), below.as_mut_ptr());
        unsafe {
            // Lane 1: the flux from x - 1 to x (0 at the left border).
            let mut west_hi = zero;
            let mut x = 0;
            while x + 4 < w {
                let p = o + x;
                let a_lo = v128_load(rp.add(x) as *const v128);
                let a_hi = v128_load(rp.add(x + 2) as *const v128);
                let va = if MASKED { v128_load(vp.add(p) as *const v128) } else { zero };
                let ve = if MASKED { v128_load(vp.add(p + 1) as *const v128) } else { zero };
                let b_lo = v128_load(rp.add(x + 1) as *const v128);
                let b_hi = v128_load(rp.add(x + 3) as *const v128);
                let (e_lo, e_hi) = pm_flux4::<MASKED>(a_lo, a_hi, b_lo, b_hi, va, ve, lut);
                let (s_lo, s_hi) = if has_south {
                    let vs = if MASKED { v128_load(vp.add(p + w) as *const v128) } else { zero };
                    let d = v128_load(cp.add(p + w) as *const v128);
                    let d_lo = f64x2_promote_low_f32x4(d);
                    let d_hi = f64x2_promote_low_f32x4(pm_hi(d));
                    v128_store(bp.add(x) as *mut v128, d_lo);
                    v128_store(bp.add(x + 2) as *mut v128, d_hi);
                    let s = pm_flux4::<MASKED>(a_lo, a_hi, d_lo, d_hi, va, vs, lut);
                    v128_store(sp.add(x) as *mut v128, s.0);
                    v128_store(sp.add(x + 2) as *mut v128, s.1);
                    s
                } else {
                    (zero, zero)
                };
                let w_lo = i64x2_shuffle::<1, 2>(west_hi, e_lo);
                let w_hi = i64x2_shuffle::<1, 2>(e_lo, e_hi);
                // JS's sum order: north (-north), south, east, west (-east of x - 1).
                let sum_lo = f64x2_sub(f64x2_add(f64x2_sub(s_lo, v128_load(nn.add(x) as *const v128)), e_lo), w_lo);
                let sum_hi = f64x2_sub(f64x2_add(f64x2_sub(s_hi, v128_load(nn.add(x + 2) as *const v128)), e_hi), w_hi);
                let r_lo = f32x4_demote_f64x2_zero(f64x2_add(a_lo, f64x2_mul(lam, sum_lo)));
                let r_hi = f32x4_demote_f64x2_zero(f64x2_add(a_hi, f64x2_mul(lam, sum_hi)));
                let mut r = i32x4_shuffle::<0, 1, 4, 5>(r_lo, r_hi);
                if MASKED {
                    r = v128_bitselect(r, v128_load(cp.add(p) as *const v128), f32x4_ne(va, f32x4_splat(0.0)));
                }
                v128_store(np.add(p) as *mut v128, r);
                west_hi = e_hi;
                x += 4;
            }
            blocks += x;
            let mut west = f64x2_extract_lane::<1>(west_hi);
            while x < w {
                let p = o + x;
                let cv = *cp.add(p);
                let east = if x + 1 < w { pm_flux(cv, *cp.add(p + 1), *vp.add(p) * *vp.add(p + 1), lut) } else { 0.0 };
                let s = if has_south {
                    *bp.add(x) = *cp.add(p + w) as f64;
                    let f = pm_flux(cv, *cp.add(p + w), *vp.add(p) * *vp.add(p + w), lut);
                    *sp.add(x) = f;
                    f
                } else {
                    0.0
                };
                *np.add(p) = if *vp.add(p) == 0.0 { cv } else {
                    let sum = -*nn.add(x) + s + east - west;
                    (cv as f64 + lambda * sum) as f32
                };
                west = east;
                x += 1;
            }
        }
        core::mem::swap(&mut north, &mut south);
        core::mem::swap(&mut row, &mut below);
    }
    blocks
}

/// `anisotropicDiffusion` (src/lib/pixelOps/anisotropic.ts): explicit Perona-Malik on the 4-neighbourhood,
/// clamp-to-edge borders, alpha-0 pixels neither diffuse nor receive. `lut` is the host's 65,026-entry f32
/// conductance table (`conductanceLut`), lambda arrives clamped (0 < lambda <= 0.25); returns 3 otherwise or for
/// iterations outside 1..=DIFFUSION_MAX_ITERATIONS.
///
/// Each edge's flux is computed once and used by both ends: JS's `g * d` for the neighbour across an edge is the
/// exact negation of the other end's (a - b = -(b - a) in f64, same squared index), and the four terms are added in
/// JS's order (north, south, east, west), so every stored value is JS's.
#[no_mangle]
pub extern "C" fn anisotropic_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, iterations: u32, lut: *const f32, lambda: f64) -> u32 {
    if iterations < 1 || iterations > DIFFUSION_MAX_ITERATIONS || !(lambda > 0.0) || lambda > 0.25 {
        return 3;
    }
    match anisotropic(src, dst, w as usize, h as usize, iterations as usize, lut, lambda) {
        Some(()) => 0,
        None => 1,
    }
}

fn anisotropic(src: *const u8, dst: *mut u8, w: usize, h: usize, iterations: usize, lut: *const f32, lambda: f64) -> Option<()> {
    let n = w * h;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    out.copy_from_slice(data);
    unsafe { PM_LANES = [0.0; 2] };
    if w < 2 || h < 2 {
        return Some(());
    }
    // 1.0 for a visible pixel, 0.0 for alpha 0: an edge's flux is multiplied by both ends' factors.
    let mut vis = try_vec(n, 0f32)?;
    for p in 0..n {
        vis[p] = if data[p * 4 + 3] == 0 { 0.0 } else { 1.0 };
    }
    let mut cur = try_vec(n, 0f32)?;
    let mut nxt = try_vec(n, 0f32)?;
    // South flux of row y - 1 (north of row y) and of row y.
    let mut north = try_vec(w, 0f64)?;
    let mut south = try_vec(w, 0f64)?;
    let mut rows = try_vec(2 * w, 0f64)?;
    for c in 0..3 {
        for p in 0..n {
            cur[p] = data[p * 4 + c] as f32;
        }
        let masked = vis.iter().any(|&v| v == 0.0);
        for _ in 0..iterations {
            let blocks = if masked {
                pm_iteration::<true>(&cur, &mut nxt, &vis, &mut north, &mut south, &mut rows, w, h, lut, lambda)
            } else {
                pm_iteration::<false>(&cur, &mut nxt, &vis, &mut north, &mut south, &mut rows, w, h, lut, lambda)
            };
            unsafe {
                PM_LANES[0] += blocks as f64;
                PM_LANES[1] += (n - blocks) as f64;
            }
            core::mem::swap(&mut cur, &mut nxt);
        }
        for p in 0..n {
            if vis[p] == 0.0 {
                continue;
            }
            out[p * 4 + c] = js_round((cur[p] as f64).clamp(-1.0, 256.0)).clamp(0.0, 255.0) as u8;
        }
    }
    Some(())
}

// ---------------------------------------------------------------------------------------------------------------
// XDoG (Ink Sketch)
//
// `xdog` (src/lib/pixelOps/xdog.ts): luminance in f32, two separable clamp-to-edge Gaussian blurs (f64 sums of
// f32 samples times f64 taps, stored as f32), visible-weight normalisation when the layer has alpha-0 pixels,
// then the sharpened difference and the tanh ink ramp. The kernels arrive from the host (JS's own Math.exp
// values), and every sum adds its taps in JS's order with no fused multiply-add, so the blurred planes are JS's
// bits; only `tanh` (libm here, fdlibm in V8) can differ by an ulp, within 1/255 after rounding.

/// Largest Gaussian radius the host passes (sigma * k far above the dialog's 15 px).
const XDOG_MAX_RADIUS: usize = 4096;

/// One clamp-to-edge horizontal pass over a row: `dst[x] = f32(sum_t src[clamp(x + t - r)] * k[t])`.
fn gauss_h_row(src: &[f32], dst: &mut [f32], k: &[f64]) {
    let w = src.len();
    let r = (k.len() - 1) / 2;
    let scalar = |x: usize| -> f32 {
        let mut acc = 0f64;
        for (t, &kt) in k.iter().enumerate() {
            let sx = (x + t).saturating_sub(r).min(w - 1);
            acc += src[sx] as f64 * kt;
        }
        acc as f32
    };
    // Interior: x - r >= 0 and x + r <= w - 1.
    let lo = r.min(w);
    let hi = if w > 2 * r { w - r } else { lo };
    for x in 0..lo {
        dst[x] = scalar(x);
    }
    let mut x = lo;
    while x + 4 <= hi {
        let mut a0 = f64x2_splat(0.0);
        let mut a1 = f64x2_splat(0.0);
        for (t, &kt) in k.iter().enumerate() {
            let v = unsafe { v128_load(src.as_ptr().add(x + t - r) as *const v128) };
            let kv = f64x2_splat(kt);
            a0 = f64x2_add(a0, f64x2_mul(f64x2_promote_low_f32x4(v), kv));
            a1 = f64x2_add(a1, f64x2_mul(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(v, v)), kv));
        }
        let o = i64x2_shuffle::<0, 2>(f32x4_demote_f64x2_zero(a0), f32x4_demote_f64x2_zero(a1));
        unsafe { v128_store(dst.as_mut_ptr().add(x) as *mut v128, o) };
        x += 4;
    }
    for x in x..w {
        dst[x] = scalar(x);
    }
}

/// Separable Gaussian, `src` -> `out` through `tmp`, clamp-to-edge borders, as xdog.ts `blurSeparable`.
fn gauss_separable(src: &[f32], tmp: &mut [f32], out: &mut [f32], w: usize, h: usize, k: &[f64], rows: &mut [usize]) {
    let r = (k.len() - 1) / 2;
    for y in 0..h {
        gauss_h_row(&src[y * w..(y + 1) * w], &mut tmp[y * w..(y + 1) * w], k);
    }
    for y in 0..h {
        for (t, row) in rows.iter_mut().enumerate() {
            *row = (y + t).saturating_sub(r).min(h - 1) * w;
        }
        let o = &mut out[y * w..(y + 1) * w];
        let mut x = 0;
        while x + 4 <= w {
            let mut a0 = f64x2_splat(0.0);
            let mut a1 = f64x2_splat(0.0);
            for (t, &kt) in k.iter().enumerate() {
                let v = unsafe { v128_load(tmp.as_ptr().add(rows[t] + x) as *const v128) };
                let kv = f64x2_splat(kt);
                a0 = f64x2_add(a0, f64x2_mul(f64x2_promote_low_f32x4(v), kv));
                a1 = f64x2_add(a1, f64x2_mul(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(v, v)), kv));
            }
            let v = i64x2_shuffle::<0, 2>(f32x4_demote_f64x2_zero(a0), f32x4_demote_f64x2_zero(a1));
            unsafe { v128_store(o.as_mut_ptr().add(x) as *mut v128, v) };
            x += 4;
        }
        for x in x..w {
            let mut acc = 0f64;
            for (t, &kt) in k.iter().enumerate() {
                acc += tmp[rows[t] + x] as f64 * kt;
            }
            o[x] = acc as f32;
        }
    }
}

/// `xdog` (src/lib/pixelOps/xdog.ts). `k1`/`k2` are the normalised kernels of sigma and k*sigma (odd lengths
/// `2r + 1`, r <= XDOG_MAX_RADIUS), `luma` the three REC709 weights. Returns 3 for a bad kernel or a non-finite
/// parameter.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn xdog_rgba(
    src: *const u8, dst: *mut u8, w: u32, h: u32, k1: *const f64, n1: u32, k2: *const f64, n2: u32,
    sharpen: f64, epsilon: f64, phi: f64, luma: *const f64,
) -> u32 {
    let ok = |n: u32| n % 2 == 1 && (n as usize) <= 2 * XDOG_MAX_RADIUS + 1;
    if !ok(n1) || !ok(n2) || !sharpen.is_finite() || !epsilon.is_finite() || !phi.is_finite() {
        return 3;
    }
    let k1 = unsafe { core::slice::from_raw_parts(k1, n1 as usize) };
    let k2 = unsafe { core::slice::from_raw_parts(k2, n2 as usize) };
    let luma = unsafe { core::slice::from_raw_parts(luma, 3) };
    match xdog(src, dst, w as usize, h as usize, k1, k2, sharpen, epsilon, phi, [luma[0], luma[1], luma[2]]) {
        Some(()) => 0,
        None => 1,
    }
}

#[allow(clippy::too_many_arguments)]
fn xdog(src: *const u8, dst: *mut u8, w: usize, h: usize, k1: &[f64], k2: &[f64], p: f64, epsilon: f64, phi: f64, luma: [f64; 3]) -> Option<()> {
    let n = w * h;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    out.copy_from_slice(data);
    if w < 2 || h < 2 {
        return Some(());
    }
    let mut lum = try_vec(n, 0f32)?;
    let mut weight = try_vec(n, 0f32)?;
    let mut hidden = false;
    for i in 0..n {
        let j = i * 4;
        if data[j + 3] == 0 {
            hidden = true;
            continue;
        }
        weight[i] = 1.0;
        lum[i] = ((data[j] as f64 * luma[0] + data[j + 1] as f64 * luma[1] + data[j + 2] as f64 * luma[2]) / 255.0) as f32;
    }
    let mut tmp = try_vec(n, 0f32)?;
    let mut g1 = try_vec(n, 0f32)?;
    let mut g2 = try_vec(n, 0f32)?;
    let mut rows = try_vec(k1.len().max(k2.len()), 0usize)?;
    gauss_separable(&lum, &mut tmp, &mut g1, w, h, k1, &mut rows[..k1.len()]);
    gauss_separable(&lum, &mut tmp, &mut g2, w, h, k2, &mut rows[..k2.len()]);
    if hidden {
        // Normalised convolution, as JS: `g[i] /= wb[i]` in f64 stored as f32, visible pixels only.
        drop(lum);
        let mut wb = try_vec(n, 0f32)?;
        for (g, k) in [(&mut g1, k1), (&mut g2, k2)] {
            gauss_separable(&weight, &mut tmp, &mut wb, w, h, k, &mut rows[..k.len()]);
            for i in 0..n {
                if weight[i] != 0.0 {
                    g[i] = (g[i] as f64 / wb[i] as f64) as f32;
                }
            }
        }
    }
    let p1 = 1.0 + p;
    for i in 0..n {
        if weight[i] == 0.0 {
            continue;
        }
        let s = p1 * g1[i] as f64 - p * g2[i] as f64;
        let mut t = if s >= epsilon { 1.0 } else { 1.0 + (phi * (s - epsilon)).tanh() };
        if t < 0.0 {
            t = 0.0;
        } else if t > 1.0 {
            t = 1.0;
        }
        let v = js_round(t * 255.0) as u8;
        let j = i * 4;
        out[j] = v;
        out[j + 1] = v;
        out[j + 2] = v;
    }
    Some(())
}

// ---------------------------------------------------------------------------------------------------------------
// Bilateral (Surface Blur)
//
// `bilateral` (src/lib/pixelOps/bilateral.ts): cross-channel range weight from JS's own range table (indexed by the
// integer squared RGB distance) times JS's own spatial table, window clipped at the borders, alpha-0 neighbours
// skipped, alpha-0 centres left as found, `sr / sumW` stored with Uint8ClampedArray rounding (ties to even). Every
// sum is f64 in JS's window order; interior pixels run four at a time, one pixel per f64 lane, and a skipped
// neighbour becomes an exact +0 weight (x + 0 = x, n * +0 = +0), so the bytes are JS's.

/// Largest window radius the host passes.
const BILATERAL_MAX_RADIUS: usize = 64;
const BILATERAL_RANGE_LEN: usize = 3 * 255 * 255 + 1;

/// Uint8ClampedArray conversion of a finite or NaN value: NaN and <= 0 to 0, >= 255 to 255, else ties to even.
#[inline]
fn u8_clamped(v: f64) -> u8 {
    if !(v > 0.0) {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

#[no_mangle]
pub extern "C" fn bilateral_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, radius: u32, spatial: *const f64, range: *const f64) -> u32 {
    let r = radius as usize;
    if r < 1 || r > BILATERAL_MAX_RADIUS {
        return 3;
    }
    let size = 2 * r + 1;
    let spatial = unsafe { core::slice::from_raw_parts(spatial, size * size) };
    let range = unsafe { core::slice::from_raw_parts(range, BILATERAL_RANGE_LEN) };
    let (w, h) = (w as usize, h as usize);
    let n = w * h;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    out.copy_from_slice(data);
    let masked = data.chunks_exact(4).any(|p| p[3] == 0);
    for y in 0..h {
        let interior_y = y >= r && y + r < h;
        let mut x = 0;
        while x < w {
            if interior_y && x >= r && x + 3 + r < w {
                if masked {
                    bilateral_block::<true>(data, out, w, x, y, r, spatial, range);
                } else {
                    bilateral_block::<false>(data, out, w, x, y, r, spatial, range);
                }
                x += 4;
            } else {
                bilateral_pixel(data, out, w, h, x, y, r, spatial, range);
                x += 1;
            }
        }
    }
    0
}

/// One pixel exactly as bilateral.ts (clipped window).
#[allow(clippy::too_many_arguments)]
fn bilateral_pixel(data: &[u8], out: &mut [u8], w: usize, h: usize, x: usize, y: usize, r: usize, spatial: &[f64], range: &[f64]) {
    let ci = (y * w + x) * 4;
    if data[ci + 3] == 0 {
        return;
    }
    let size = 2 * r + 1;
    let (cr, cg, cb) = (data[ci] as i32, data[ci + 1] as i32, data[ci + 2] as i32);
    let (mut sum_w, mut sr, mut sg, mut sb) = (0f64, 0f64, 0f64, 0f64);
    let (y0, y1) = (y.saturating_sub(r), (y + r).min(h - 1));
    let (x0, x1) = (x.saturating_sub(r), (x + r).min(w - 1));
    for yy in y0..=y1 {
        for xx in x0..=x1 {
            let ni = (yy * w + xx) * 4;
            if data[ni + 3] == 0 {
                continue;
            }
            let (nr, ng, nb) = (data[ni] as i32, data[ni + 1] as i32, data[ni + 2] as i32);
            let (dr, dg, db) = (nr - cr, ng - cg, nb - cb);
            let range_w = range[(dr * dr + dg * dg + db * db) as usize];
            let wgt = spatial[(yy + r - y) * size + (xx + r - x)] * range_w;
            sum_w += wgt;
            sr += nr as f64 * wgt;
            sg += ng as f64 * wgt;
            sb += nb as f64 * wgt;
        }
    }
    if sum_w > 0.0 {
        out[ci] = u8_clamped(sr / sum_w);
        out[ci + 1] = u8_clamped(sg / sum_w);
        out[ci + 2] = u8_clamped(sb / sum_w);
    }
}

/// Four interior pixels (x..x+3, full window in bounds), one per f64 lane, same order and arithmetic as JS.
#[inline(always)]
#[allow(clippy::too_many_arguments)]
fn bilateral_block<const MASKED: bool>(data: &[u8], out: &mut [u8], w: usize, x: usize, y: usize, r: usize, spatial: &[f64], range: &[f64]) {
    let ci = (y * w + x) * 4;
    let base = data.as_ptr();
    let c = unsafe { v128_load(base.add(ci) as *const v128) };
    let c_lo = u16x8_extend_low_u8x16(c);
    let c_hi = u16x8_extend_high_u8x16(c);
    let rgb_only = i16x8(-1, -1, -1, 0, -1, -1, -1, 0);
    const Z: u8 = 0x80;
    let sel_r = u8x16(0, Z, Z, Z, 4, Z, Z, Z, 8, Z, Z, Z, 12, Z, Z, Z);
    let sel_g = u8x16(1, Z, Z, Z, 5, Z, Z, Z, 9, Z, Z, Z, 13, Z, Z, Z);
    let sel_b = u8x16(2, Z, Z, Z, 6, Z, Z, Z, 10, Z, Z, Z, 14, Z, Z, Z);
    let zero = f64x2_splat(0.0);
    let (mut w0, mut w1) = (zero, zero);
    let (mut r0, mut r1, mut g0, mut g1, mut b0, mut b1) = (zero, zero, zero, zero, zero, zero);
    let size = 2 * r + 1;
    let rp = range.as_ptr();
    for dy in 0..size {
        let row = ((y + dy - r) * w + x - r) * 4;
        let srow = &spatial[dy * size..(dy + 1) * size];
        for (dx, &sp) in srow.iter().enumerate() {
            let nb = unsafe { v128_load(base.add(row + dx * 4) as *const v128) };
            let d_lo = v128_and(i16x8_sub(u16x8_extend_low_u8x16(nb), c_lo), rgb_only);
            let d_hi = v128_and(i16x8_sub(u16x8_extend_high_u8x16(nb), c_hi), rgb_only);
            let s_lo = i32x4_dot_i16x8(d_lo, d_lo);
            let s_hi = i32x4_dot_i16x8(d_hi, d_hi);
            let d2 = i32x4_add(i32x4_shuffle::<0, 2, 4, 6>(s_lo, s_hi), i32x4_shuffle::<1, 3, 5, 7>(s_lo, s_hi));
            let (q0, q1, q2, q3) = unsafe {
                (
                    *rp.add(i32x4_extract_lane::<0>(d2) as usize),
                    *rp.add(i32x4_extract_lane::<1>(d2) as usize),
                    *rp.add(i32x4_extract_lane::<2>(d2) as usize),
                    *rp.add(i32x4_extract_lane::<3>(d2) as usize),
                )
            };
            let spv = f64x2_splat(sp);
            let mut wa = f64x2_mul(spv, f64x2(q0, q1));
            let mut wb = f64x2_mul(spv, f64x2(q2, q3));
            if MASKED {
                let vis = i32x4_ne(u32x4_shr(nb, 24), i32x4_splat(0));
                wa = v128_and(wa, i64x2_extend_low_i32x4(vis));
                wb = v128_and(wb, i64x2_extend_high_i32x4(vis));
            }
            w0 = f64x2_add(w0, wa);
            w1 = f64x2_add(w1, wb);
            let cr = i8x16_swizzle(nb, sel_r);
            let cg = i8x16_swizzle(nb, sel_g);
            let cb = i8x16_swizzle(nb, sel_b);
            r0 = f64x2_add(r0, f64x2_mul(f64x2_convert_low_i32x4(cr), wa));
            r1 = f64x2_add(r1, f64x2_mul(f64x2_convert_low_i32x4(i64x2_shuffle::<1, 1>(cr, cr)), wb));
            g0 = f64x2_add(g0, f64x2_mul(f64x2_convert_low_i32x4(cg), wa));
            g1 = f64x2_add(g1, f64x2_mul(f64x2_convert_low_i32x4(i64x2_shuffle::<1, 1>(cg, cg)), wb));
            b0 = f64x2_add(b0, f64x2_mul(f64x2_convert_low_i32x4(cb), wa));
            b1 = f64x2_add(b1, f64x2_mul(f64x2_convert_low_i32x4(i64x2_shuffle::<1, 1>(cb, cb)), wb));
        }
    }
    let sums: [[f64; 2]; 8] = unsafe { core::mem::transmute([w0, w1, r0, r1, g0, g1, b0, b1]) };
    for lane in 0..4 {
        let o = ci + lane * 4;
        if data[o + 3] == 0 {
            continue;
        }
        let (half, l) = (lane / 2, lane % 2);
        let sum_w = sums[half][l];
        if sum_w > 0.0 {
            out[o] = u8_clamped(sums[2 + half][l] / sum_w);
            out[o + 1] = u8_clamped(sums[4 + half][l] / sum_w);
            out[o + 2] = u8_clamped(sums[6 + half][l] / sum_w);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// SLIC superpixel mosaic (slicMosaic, src/lib/pixelOps/slic.ts): same labels and same bytes. The distance is JS's
// f64 expression in JS's order, `(dr*dr + dg*dg + db*db) + ((dx*dx + dy*dy) * ratio) * ratio`, compared with a strict
// `<` over centres in index order, so ties go to the lower centre as in JS. Per-centre sums are integer-valued f64,
// exact in any order. Two pixels per f64x2 lane pair; an alpha-0 pixel starts every iteration at -inf, so it is never
// claimed (JS `continue`s on it).

const SLIC_MAX_ITERATIONS: u32 = 1000;

/// JS `Math.round` for non-negative finite values, exact also just below .5 (where floor(v + 0.5) rounds up).
#[inline]
fn js_round_exact(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 { f + 1.0 } else { f }
}

#[no_mangle]
pub extern "C" fn slic_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, step: u32, compactness: f64, iterations: u32) -> u32 {
    if step < 4 || iterations < 1 || iterations > SLIC_MAX_ITERATIONS || !compactness.is_finite() {
        return 3;
    }
    match slic(src, dst, w as usize, h as usize, step as usize, compactness, iterations as usize) {
        Some(()) => 0,
        None => 1,
    }
}

/// Byte offset of the first alpha>0 pixel in the S x S cell centred on (cx, cy), own pixel first (slic.ts firstVisible).
fn slic_first_visible(data: &[u8], w: usize, h: usize, cx: usize, cy: usize, s: usize) -> Option<usize> {
    let own = (cy * w + cx) * 4;
    if data[own + 3] != 0 {
        return Some(own);
    }
    let x0 = cx.saturating_sub(s >> 1);
    let y0 = cy.saturating_sub(s >> 1);
    let x1 = w.min(x0 + s);
    let y1 = h.min(y0 + s);
    for y in y0..y1 {
        for x in x0..x1 {
            let i = (y * w + x) * 4;
            if data[i + 3] != 0 {
                return Some(i);
            }
        }
    }
    None
}

fn slic(src: *const u8, dst: *mut u8, w: usize, h: usize, s: usize, m: f64, iterations: usize) -> Option<()> {
    let n = w.checked_mul(h)?;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    out.copy_from_slice(data);
    if w < 2 || h < 2 {
        return Some(());
    }
    let ratio = m / s as f64;
    let (mut cr, mut cg, mut cb, mut cx, mut cy) = (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let half_s = s / 2;
    let start_y = if half_s < h { half_s } else { (h - 1) / 2 };
    let start_x = if half_s < w { half_s } else { (w - 1) / 2 };
    let mut gy = start_y;
    while gy < h {
        let mut gx = start_x;
        while gx < w {
            if let Some(seed) = slic_first_visible(data, w, h, gx, gy, s) {
                cr.push(data[seed] as f64);
                cg.push(data[seed + 1] as f64);
                cb.push(data[seed + 2] as f64);
                cx.push(gx as f64);
                cy.push(gy as f64);
            }
            gx += s;
        }
        gy += s;
    }
    let k = cr.len();
    if k == 0 {
        return Some(());
    }
    // Planar channels as f32 (bytes are exact in f32, and promote to f64 exactly), one spare slot for the pair loads.
    let mut pr = try_vec(n + 2, 0f32)?;
    let mut pg = try_vec(n + 2, 0f32)?;
    let mut pb = try_vec(n + 2, 0f32)?;
    let mut init = try_vec(n + 2, f64::NEG_INFINITY)?;
    for i in 0..n {
        pr[i] = data[i * 4] as f32;
        pg[i] = data[i * 4 + 1] as f32;
        pb[i] = data[i * 4 + 2] as f32;
        if data[i * 4 + 3] != 0 {
            init[i] = f64::INFINITY;
        }
    }
    let mut dist = try_vec(n + 2, 0f64)?;
    let mut labels = try_vec(n + 2, -1f64)?;
    let mut dxx = try_vec(4 * s + 4, 0f64)?;
    let (mut sr, mut sg, mut sb, mut sx, mut sy, mut cnt) =
        (try_vec(k, 0f64)?, try_vec(k, 0f64)?, try_vec(k, 0f64)?, try_vec(k, 0f64)?, try_vec(k, 0f64)?, try_vec(k, 0f64)?);
    let sf = s as f64;
    let ratio2 = f64x2_splat(ratio);
    for _ in 0..iterations {
        dist.copy_from_slice(&init);
        for c in 0..k {
            let (ctx, cty) = (cx[c], cy[c]);
            let x0 = (ctx - sf).floor().max(0.0) as usize;
            let x1 = ((ctx + sf).ceil() as usize).min(w - 1);
            let y0 = (cty - sf).floor().max(0.0) as usize;
            let y1 = ((cty + sf).ceil() as usize).min(h - 1);
            if x0 > x1 || y0 > y1 {
                continue;
            }
            for x in x0..=x1 {
                let dx = x as f64 - ctx;
                dxx[x - x0] = dx * dx;
            }
            let (vr, vg, vb) = (f64x2_splat(cr[c]), f64x2_splat(cg[c]), f64x2_splat(cb[c]));
            let label = f64x2_splat(c as f64);
            let span = x1 - x0 + 1;
            for y in y0..=y1 {
                let dy = y as f64 - cty;
                let dyy = dy * dy;
                let vdyy = f64x2_splat(dyy);
                let row = y * w + x0;
                let mut j = 0;
                unsafe {
                    while j + 2 <= span {
                        let idx = row + j;
                        let r = f64x2_promote_low_f32x4(v128_load64_zero(pr.as_ptr().add(idx) as *const u64));
                        let g = f64x2_promote_low_f32x4(v128_load64_zero(pg.as_ptr().add(idx) as *const u64));
                        let b = f64x2_promote_low_f32x4(v128_load64_zero(pb.as_ptr().add(idx) as *const u64));
                        let dr = f64x2_sub(r, vr);
                        let dg = f64x2_sub(g, vg);
                        let db = f64x2_sub(b, vb);
                        let dc2 = f64x2_add(f64x2_add(f64x2_mul(dr, dr), f64x2_mul(dg, dg)), f64x2_mul(db, db));
                        let xx = v128_load(dxx.as_ptr().add(j) as *const v128);
                        let ds2 = f64x2_mul(f64x2_mul(f64x2_add(xx, vdyy), ratio2), ratio2);
                        let d = f64x2_add(dc2, ds2);
                        let dp = dist.as_mut_ptr().add(idx) as *mut v128;
                        let lp = labels.as_mut_ptr().add(idx) as *mut v128;
                        let cur = v128_load(dp);
                        let take = f64x2_lt(d, cur);
                        v128_store(dp, v128_bitselect(d, cur, take));
                        v128_store(lp, v128_bitselect(label, v128_load(lp), take));
                        j += 2;
                    }
                }
                while j < span {
                    let idx = row + j;
                    let dr = pr[idx] as f64 - cr[c];
                    let dg = pg[idx] as f64 - cg[c];
                    let db = pb[idx] as f64 - cb[c];
                    let d = (dr * dr + dg * dg + db * db) + (dxx[j] + dyy) * ratio * ratio;
                    if d < dist[idx] {
                        dist[idx] = d;
                        labels[idx] = c as f64;
                    }
                    j += 1;
                }
            }
        }
        for v in [&mut sr, &mut sg, &mut sb, &mut sx, &mut sy, &mut cnt] {
            v.fill(0.0);
        }
        for y in 0..h {
            for x in 0..w {
                let idx = y * w + x;
                let l = labels[idx];
                if l < 0.0 {
                    continue;
                }
                let c = l as usize;
                sr[c] += pr[idx] as f64;
                sg[c] += pg[idx] as f64;
                sb[c] += pb[idx] as f64;
                sx[c] += x as f64;
                sy[c] += y as f64;
                cnt[c] += 1.0;
            }
        }
        for c in 0..k {
            if cnt[c] > 0.0 {
                cr[c] = sr[c] / cnt[c];
                cg[c] = sg[c] / cnt[c];
                cb[c] = sb[c] / cnt[c];
                cx[c] = sx[c] / cnt[c];
                cy[c] = sy[c] / cnt[c];
            }
        }
    }
    for idx in 0..n {
        let l = labels[idx];
        if l < 0.0 {
            continue;
        }
        let c = l as usize;
        out[idx * 4] = js_round_exact(cr[c]) as u8;
        out[idx * 4 + 1] = js_round_exact(cg[c]) as u8;
        out[idx * 4 + 2] = js_round_exact(cb[c]) as u8;
    }
    Some(())
}

// ---------------------------------------------------------------------------------------------------------------
// Match Color (matchColor, src/lib/matchColor.ts): Reinhard l-alpha-beta statistics transfer.
//
// Single-pass shifted variance (block-accumulated in f32x4, folded to f64 every 256 pixels, eliminating both the
// second reference pass and the 576 MB f64 target cache) fed by f32x4 SIMD RGB->LMS->log2->l-alpha-beta, then
// streaming f32x4 transfer + exp2 -> RGBA8. Peak linear memory stays at the 3 I/O buffers (0 bytes of internal
// cache). High-gain (> 32x), near-MC_EPS (within 2e-5 of 1e-4) and extreme-exponent pixels fall back to streaming
// f64 so every case stays within 1/255 (mean < 1e-3, alpha exact) of JS.

const MC_EPS: f64 = 1e-4;
const MC_EPS_F32: f32 = 1e-4;
const MC_SQRT3: f64 = 1.7320508075688772;
const MC_SQRT6: f64 = 2.449489742783178;
const MC_SQRT2: f64 = core::f64::consts::SQRT_2;
const MC_L_SCALE: f32 = (core::f64::consts::LOG10_2 / MC_SQRT3) as f32;
const MC_A_SCALE: f32 = (core::f64::consts::LOG10_2 / MC_SQRT6) as f32;
const MC_B_SCALE: f32 = (core::f64::consts::LOG10_2 / MC_SQRT2) as f32;
// RGB (0..255) -> LMS matrix coefficients pre-divided by 255.
const MC_LR: f32 = (0.3811 / 255.0) as f32;
const MC_LG: f32 = (0.5783 / 255.0) as f32;
const MC_LB: f32 = (0.0402 / 255.0) as f32;
const MC_MR: f32 = (0.1967 / 255.0) as f32;
const MC_MG: f32 = (0.7244 / 255.0) as f32;
const MC_MB: f32 = (0.0782 / 255.0) as f32;
const MC_SR: f32 = (0.0241 / 255.0) as f32;
const MC_SG: f32 = (0.1288 / 255.0) as f32;
const MC_SB: f32 = (0.8444 / 255.0) as f32;
// LMS -> RGB (0..255) matrix coefficients pre-multiplied by 255.
const MC_RL: f32 = (4.4679 * 255.0) as f32;
const MC_RM: f32 = (-3.5873 * 255.0) as f32;
const MC_RS: f32 = (0.1193 * 255.0) as f32;
const MC_GL: f32 = (-1.2186 * 255.0) as f32;
const MC_GM: f32 = (2.3809 * 255.0) as f32;
const MC_GS: f32 = (-0.1624 * 255.0) as f32;
const MC_BL: f32 = (0.0497 * 255.0) as f32;
const MC_BM: f32 = (-0.2439 * 255.0) as f32;
const MC_BS: f32 = (1.2045 * 255.0) as f32;

/// Base-2 log of four positive normal floats (`[1e-4, 1.0001]`): `x = m * 2^e` with `m in [sqrt(1/2), sqrt(2)]`,
/// `log2(m) = (2/ln2) * atanh(s)`, `s = (m - 1)/(m + 1)` (|s| <= 0.1716, odd degree-7 series < 0.5 ulp).
#[inline(always)]
fn mc_log2_f32x4(x: v128) -> v128 {
    let mut e = i32x4_sub(u32x4_shr(x, 23), i32x4_splat(127));
    let m0 = v128_or(v128_and(x, i32x4_splat(0x007f_ffff)), i32x4_splat(0x3f80_0000));
    let big = f32x4_gt(m0, f32x4_splat(core::f32::consts::SQRT_2));
    let m = v128_bitselect(f32x4_mul(m0, f32x4_splat(0.5)), m0, big);
    e = i32x4_sub(e, big);
    let ef = f32x4_convert_i32x4(e);
    let one = f32x4_splat(1.0);
    let s = f32x4_div(f32x4_sub(m, one), f32x4_add(m, one));
    let z = f32x4_mul(s, s);
    let mut p = f32x4_splat(0.412_198_58f32); // 2 / (7 * ln2)
    p = f32x4_add(f32x4_mul(p, z), f32x4_splat(0.577_078_02f32)); // 2 / (5 * ln2)
    p = f32x4_add(f32x4_mul(p, z), f32x4_splat(0.961_796_70f32)); // 2 / (3 * ln2)
    p = f32x4_add(f32x4_mul(p, z), f32x4_splat(2.885_390_08f32)); // 2 / ln2
    f32x4_add(ef, f32x4_mul(s, p))
}

/// `2^y` for four normal f32 values with `y in [-116, 10]`: `y = n + r`, `|r| <= 0.5`, degree-6 Taylor (~1 ulp).
#[inline(always)]
fn mc_exp2_f32x4(y: v128) -> v128 {
    let n = f32x4_nearest(y);
    let r = f32x4_sub(y, n);
    let mut p = f32x4_splat(1.540_353e-4f32);
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(1.333_355_8e-3f32));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(9.618_129e-3f32));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(5.550_411e-2f32));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(2.402_265_0e-1f32));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(6.931_471_8e-1f32));
    p = f32x4_add(f32x4_mul(p, r), f32x4_splat(1.0));
    let scale = i32x4_shl(i32x4_add(i32x4_trunc_sat_f32x4(n), i32x4_splat(127)), 23);
    f32x4_mul(p, scale)
}

/// Four RGBA8 pixels -> `(l, alpha, beta)` in `f32x4`.
#[inline(always)]
fn mc_lab4_f32(px: v128) -> (v128, v128, v128) {
    const Z: u8 = 0x80;
    let r = f32x4_convert_i32x4(i8x16_swizzle(px, u8x16(0, Z, Z, Z, 4, Z, Z, Z, 8, Z, Z, Z, 12, Z, Z, Z)));
    let g = f32x4_convert_i32x4(i8x16_swizzle(px, u8x16(1, Z, Z, Z, 5, Z, Z, Z, 9, Z, Z, Z, 13, Z, Z, Z)));
    let b = f32x4_convert_i32x4(i8x16_swizzle(px, u8x16(2, Z, Z, Z, 6, Z, Z, Z, 10, Z, Z, Z, 14, Z, Z, Z)));
    let eps = f32x4_splat(MC_EPS_F32);
    let lm_l = f32x4_add(
        f32x4_add(f32x4_mul(r, f32x4_splat(MC_LR)), f32x4_mul(g, f32x4_splat(MC_LG))),
        f32x4_add(f32x4_mul(b, f32x4_splat(MC_LB)), eps),
    );
    let lm_m = f32x4_add(
        f32x4_add(f32x4_mul(r, f32x4_splat(MC_MR)), f32x4_mul(g, f32x4_splat(MC_MG))),
        f32x4_add(f32x4_mul(b, f32x4_splat(MC_MB)), eps),
    );
    let lm_s = f32x4_add(
        f32x4_add(f32x4_mul(r, f32x4_splat(MC_SR)), f32x4_mul(g, f32x4_splat(MC_SG))),
        f32x4_add(f32x4_mul(b, f32x4_splat(MC_SB)), eps),
    );
    let ll = mc_log2_f32x4(lm_l);
    let lm = mc_log2_f32x4(lm_m);
    let ls = mc_log2_f32x4(lm_s);
    let ll_lm = f32x4_add(ll, lm);
    let l = f32x4_mul(f32x4_add(ll_lm, ls), f32x4_splat(MC_L_SCALE));
    let a = f32x4_mul(f32x4_sub(ll_lm, f32x4_add(ls, ls)), f32x4_splat(MC_A_SCALE));
    let bb = f32x4_mul(f32x4_sub(ll, lm), f32x4_splat(MC_B_SCALE));
    (l, a, bb)
}

/// Single pixel l-alpha-beta via the same f32x4 pipeline as `mc_lab4_f32`, as f32.
#[inline(always)]
fn mc_lab1_f32(data: &[u8], o: usize) -> (f32, f32, f32) {
    let buf: [u8; 16] = [data[o], data[o + 1], data[o + 2], data[o + 3], 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    let px = unsafe { v128_load(buf.as_ptr() as *const v128) };
    let (l, a, b) = mc_lab4_f32(px);
    (f32x4_extract_lane::<0>(l), f32x4_extract_lane::<0>(a), f32x4_extract_lane::<0>(b))
}

#[inline(always)]
fn hsum_f64x2(v: v128) -> f64 {
    let s: [f64; 2] = unsafe { core::mem::transmute(v) };
    s[0] + s[1]
}

/// Single-pass shifted mean and std of each l-alpha-beta channel, alpha-weighted (equal-weight when every pixel has
/// alpha 0). Shift anchor is the first visible pixel (or pixel 0 when fully transparent), keeping variance exact on
/// flat images; moments accumulate in f64x2 so an outlier anchor pixel cannot cancel variance precision. Zero heap
/// allocation.
fn mc_stats_f32(data: &[u8], n: usize) -> ([f64; 3], [f64; 3]) {
    let first_vis = (0..n).find(|&p| data[p * 4 + 3] != 0);
    let unweighted = first_vis.is_none();
    let k_idx = first_vis.unwrap_or(0);
    let (kl_f, ka_f, kb_f) = mc_lab1_f32(data, k_idx * 4);
    let (kl, ka, kb) = (kl_f as f64, ka_f as f64, kb_f as f64);
    let (kl2, ka2, kb2) = (f64x2_splat(kl), f64x2_splat(ka), f64x2_splat(kb));
    const Z: u8 = 0x80;
    let sel_a = u8x16(3, Z, Z, Z, 7, Z, Z, Z, 11, Z, Z, Z, 15, Z, Z, Z);
    let all_opaque_mask = i32x4_splat(0xFF00_0000u32 as i32);

    let zero = f64x2_splat(0.0);
    let (mut vw, mut vsl, mut vsa, mut vsb, mut vql, mut vqa, mut vqb) = (zero, zero, zero, zero, zero, zero, zero);
    // Separate accumulators for fully-opaque 4-pixel chunks (weight 255 factored out once at the end).
    let (mut op_cnt, mut osl, mut osa, mut osb, mut oql, mut oqa, mut oqb) = (0u64, zero, zero, zero, zero, zero, zero);
    let ptr = data.as_ptr();
    let mut i = 0usize;

    if unweighted {
        while i + 4 <= n {
            let px = unsafe { v128_load(ptr.add(i * 4) as *const v128) };
            let (l, a, b) = mc_lab4_f32(px);
            let dl0 = f64x2_sub(f64x2_promote_low_f32x4(l), kl2);
            let dl1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(l, l)), kl2);
            let da0 = f64x2_sub(f64x2_promote_low_f32x4(a), ka2);
            let da1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(a, a)), ka2);
            let db0 = f64x2_sub(f64x2_promote_low_f32x4(b), kb2);
            let db1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(b, b)), kb2);
            vsl = f64x2_add(vsl, f64x2_add(dl0, dl1));
            vsa = f64x2_add(vsa, f64x2_add(da0, da1));
            vsb = f64x2_add(vsb, f64x2_add(db0, db1));
            vql = f64x2_add(vql, f64x2_add(f64x2_mul(dl0, dl0), f64x2_mul(dl1, dl1)));
            vqa = f64x2_add(vqa, f64x2_add(f64x2_mul(da0, da0), f64x2_mul(da1, da1)));
            vqb = f64x2_add(vqb, f64x2_add(f64x2_mul(db0, db0), f64x2_mul(db1, db1)));
            i += 4;
        }
    } else {
        while i + 4 <= n {
            let px = unsafe { v128_load(ptr.add(i * 4) as *const v128) };
            let alpha_bits = v128_and(px, all_opaque_mask);
            if i32x4_all_true(i32x4_eq(alpha_bits, all_opaque_mask)) {
                let (l, a, b) = mc_lab4_f32(px);
                let dl0 = f64x2_sub(f64x2_promote_low_f32x4(l), kl2);
                let dl1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(l, l)), kl2);
                let da0 = f64x2_sub(f64x2_promote_low_f32x4(a), ka2);
                let da1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(a, a)), ka2);
                let db0 = f64x2_sub(f64x2_promote_low_f32x4(b), kb2);
                let db1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(b, b)), kb2);
                osl = f64x2_add(osl, f64x2_add(dl0, dl1));
                osa = f64x2_add(osa, f64x2_add(da0, da1));
                osb = f64x2_add(osb, f64x2_add(db0, db1));
                oql = f64x2_add(oql, f64x2_add(f64x2_mul(dl0, dl0), f64x2_mul(dl1, dl1)));
                oqa = f64x2_add(oqa, f64x2_add(f64x2_mul(da0, da0), f64x2_mul(da1, da1)));
                oqb = f64x2_add(oqb, f64x2_add(f64x2_mul(db0, db0), f64x2_mul(db1, db1)));
                op_cnt += 4;
                i += 4;
                continue;
            }
            if !v128_any_true(alpha_bits) {
                i += 4;
                continue;
            }
            let a_i32 = i8x16_swizzle(px, sel_a);
            let (l, a, b) = mc_lab4_f32(px);
            // Weight by integer alpha (0..255); the common 1/255 factor cancels in mean and variance.
            let w0 = f64x2_convert_low_i32x4(a_i32);
            let w1 = f64x2_convert_low_i32x4(i64x2_shuffle::<1, 1>(a_i32, a_i32));
            vw = f64x2_add(vw, f64x2_add(w0, w1));
            let dl0 = f64x2_sub(f64x2_promote_low_f32x4(l), kl2);
            let dl1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(l, l)), kl2);
            let da0 = f64x2_sub(f64x2_promote_low_f32x4(a), ka2);
            let da1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(a, a)), ka2);
            let db0 = f64x2_sub(f64x2_promote_low_f32x4(b), kb2);
            let db1 = f64x2_sub(f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(b, b)), kb2);
            let wdl0 = f64x2_mul(w0, dl0);
            let wdl1 = f64x2_mul(w1, dl1);
            let wda0 = f64x2_mul(w0, da0);
            let wda1 = f64x2_mul(w1, da1);
            let wdb0 = f64x2_mul(w0, db0);
            let wdb1 = f64x2_mul(w1, db1);
            vsl = f64x2_add(vsl, f64x2_add(wdl0, wdl1));
            vsa = f64x2_add(vsa, f64x2_add(wda0, wda1));
            vsb = f64x2_add(vsb, f64x2_add(wdb0, wdb1));
            vql = f64x2_add(vql, f64x2_add(f64x2_mul(wdl0, dl0), f64x2_mul(wdl1, dl1)));
            vqa = f64x2_add(vqa, f64x2_add(f64x2_mul(wda0, da0), f64x2_mul(wda1, da1)));
            vqb = f64x2_add(vqb, f64x2_add(f64x2_mul(wdb0, db0), f64x2_mul(wdb1, db1)));
            i += 4;
        }
    }

    let mut wsum = if unweighted { n as f64 } else { hsum_f64x2(vw) + (op_cnt as f64) * 255.0 };
    let mut sl = hsum_f64x2(vsl) + hsum_f64x2(osl) * 255.0;
    let mut sa = hsum_f64x2(vsa) + hsum_f64x2(osa) * 255.0;
    let mut sb = hsum_f64x2(vsb) + hsum_f64x2(osb) * 255.0;
    let mut ql = hsum_f64x2(vql) + hsum_f64x2(oql) * 255.0;
    let mut qa = hsum_f64x2(vqa) + hsum_f64x2(oqa) * 255.0;
    let mut qb = hsum_f64x2(vqb) + hsum_f64x2(oqb) * 255.0;
    while i < n {
        let o = i * 4;
        let wt = if unweighted { 1.0 } else { data[o + 3] as f64 };
        if wt != 0.0 {
            let (l, a, b) = mc_lab1_f32(data, o);
            let (dl, da, db) = (l as f64 - kl, a as f64 - ka, b as f64 - kb);
            if !unweighted {
                wsum += wt;
            }
            sl += wt * dl;
            sa += wt * da;
            sb += wt * db;
            ql += wt * (dl * dl);
            qa += wt * (da * da);
            qb += wt * (db * db);
        }
        i += 1;
    }

    let (mdl, mda, mdb) = (sl / wsum, sa / wsum, sb / wsum);
    (
        [kl + mdl, ka + mda, kb + mdb],
        [
            (ql / wsum - mdl * mdl).max(0.0).sqrt(),
            (qa / wsum - mda * mda).max(0.0).sqrt(),
            (qb / wsum - mdb * mdb).max(0.0).sqrt(),
        ],
    )
}

/// Exact scalar f64 l-alpha-beta for fallback pixels (extreme exponents, high gain, or near-MC_EPS std).
/// Uses `ln() * LOG10_E` rather than `log10()` to avoid linking libm's log10 into filters.wasm.
#[inline]
fn mc_lab1_f64(data: &[u8], o: usize) -> (f64, f64, f64) {
    let r = data[o] as f64 / 255.0;
    let g = data[o + 1] as f64 / 255.0;
    let b = data[o + 2] as f64 / 255.0;
    let ll = (0.3811 * r + 0.5783 * g + 0.0402 * b + MC_EPS).ln() * core::f64::consts::LOG10_E;
    let lm = (0.1967 * r + 0.7244 * g + 0.0782 * b + MC_EPS).ln() * core::f64::consts::LOG10_E;
    let ls = (0.0241 * r + 0.1288 * g + 0.8444 * b + MC_EPS).ln() * core::f64::consts::LOG10_E;
    ((ll + lm + ls) / MC_SQRT3, (ll + lm - 2.0 * ls) / MC_SQRT6, (ll - lm) / MC_SQRT2)
}

/// Single-pass shifted f64 stats with zero heap allocation, used only when high gain or near-MC_EPS std needs f64.
fn mc_stats_f64(data: &[u8], n: usize) -> ([f64; 3], [f64; 3]) {
    let first_vis = (0..n).find(|&p| data[p * 4 + 3] != 0);
    let unweighted = first_vis.is_none();
    let k_idx = first_vis.unwrap_or(0);
    let (kl, ka, kb) = mc_lab1_f64(data, k_idx * 4);
    let (mut wsum, mut sl, mut sa, mut sb, mut ql, mut qa, mut qb) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f64);
    for i in 0..n {
        let o = i * 4;
        let wt = if unweighted { 1.0 } else { data[o + 3] as f64 };
        if wt == 0.0 {
            continue;
        }
        let (l, a, b) = mc_lab1_f64(data, o);
        let (dl, da, db) = (l - kl, a - ka, b - kb);
        wsum += wt;
        sl += wt * dl;
        sa += wt * da;
        sb += wt * db;
        ql += wt * (dl * dl);
        qa += wt * (da * da);
        qb += wt * (db * db);
    }
    let (mdl, mda, mdb) = (sl / wsum, sa / wsum, sb / wsum);
    (
        [kl + mdl, ka + mda, kb + mdb],
        [
            (ql / wsum - mdl * mdl).max(0.0).sqrt(),
            (qa / wsum - mda * mda).max(0.0).sqrt(),
            (qb / wsum - mdb * mdb).max(0.0).sqrt(),
        ],
    )
}

/// matchColor's clampByte: Math.round(v * 255) clamped to 0..255 (NaN to 0, as Uint8ClampedArray stores it).
#[inline(always)]
fn mc_byte(v: f64) -> u8 {
    let x = v * 255.0;
    if !(x > 0.0) {
        return 0;
    }
    let r = js_round_exact(x);
    if r > 255.0 { 255 } else { r as u8 }
}

/// Clamp `[0, 255]` (NaN -> 0) and round half-up into `0..=255` integer lanes.
#[inline(always)]
fn mc_pack_u8(v: v128) -> v128 {
    let c = f32x4_pmin(f32x4_splat(255.0), f32x4_pmax(f32x4_splat(0.0), v));
    i32x4_trunc_sat_f32x4(f32x4_add(c, f32x4_splat(0.5)))
}

#[inline]
fn mc_transfer_pixel_f64(data: &[u8], out: &mut [u8], o: usize, src_mean: [f64; 3], ref_mean: [f64; 3], k: [f64; 3]) {
    let (l, a, b) = mc_lab1_f64(data, o);
    let nl = (l - src_mean[0]) * k[0] + ref_mean[0];
    let na = (a - src_mean[1]) * k[1] + ref_mean[1];
    let nb = (b - src_mean[2]) * k[2] + ref_mean[2];
    let (l3, a6, b2) = (nl / MC_SQRT3, na / MC_SQRT6, nb / MC_SQRT2);
    let lv = 10f64.powf(l3 + a6 + b2) - MC_EPS;
    let mv = 10f64.powf(l3 + a6 - b2) - MC_EPS;
    let sv = 10f64.powf(l3 - 2.0 * a6) - MC_EPS;
    out[o] = mc_byte(4.4679 * lv - 3.5873 * mv + 0.1193 * sv);
    out[o + 1] = mc_byte(-1.2186 * lv + 2.3809 * mv - 0.1624 * sv);
    out[o + 2] = mc_byte(0.0497 * lv - 0.2439 * mv + 1.2045 * sv);
    out[o + 3] = data[o + 3];
}

#[no_mangle]
pub extern "C" fn match_color_rgba(src: *const u8, dst: *mut u8, w: u32, h: u32, reference: *const u8, rw: u32, rh: u32) -> u32 {
    match match_color(src, dst, w as usize, h as usize, reference, rw as usize, rh as usize) {
        Some(()) => 0,
        None => 1,
    }
}

fn match_color(src: *const u8, dst: *mut u8, w: usize, h: usize, reference: *const u8, rw: usize, rh: usize) -> Option<()> {
    let n = w.checked_mul(h)?;
    let rn = rw.checked_mul(rh)?;
    let data = unsafe { core::slice::from_raw_parts(src, n * 4) };
    let refd = unsafe { core::slice::from_raw_parts(reference, rn * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, n * 4) };
    if n == 0 || rn == 0 {
        out.copy_from_slice(data);
        return Some(());
    }

    let (src_mean, src_std) = mc_stats_f32(data, n);
    let (ref_mean, ref_std) = mc_stats_f32(refd, rn);
    let k = [
        if src_std[0] > MC_EPS { ref_std[0] / src_std[0] } else { 1.0 },
        if src_std[1] > MC_EPS { ref_std[1] / src_std[1] } else { 1.0 },
        if src_std[2] > MC_EPS { ref_std[2] / src_std[2] } else { 1.0 },
    ];

    // High gain amplifies f32 log error past 1/255, and a channel right at MC_EPS could flip the `> EPS` branch:
    // fall back to streaming f64 (still zero internal cache).
    let near_eps = src_std.iter().any(|&s| s > 0.0 && (s - MC_EPS).abs() < 2e-5);
    let high_gain = k[0] > 32.0 || k[1] > 32.0 || k[2] > 32.0;
    if near_eps || high_gain {
        let (sm, ss) = mc_stats_f64(data, n);
        let (rm, rs) = mc_stats_f64(refd, rn);
        let kf = [
            if ss[0] > MC_EPS { rs[0] / ss[0] } else { 1.0 },
            if ss[1] > MC_EPS { rs[1] / ss[1] } else { 1.0 },
            if ss[2] > MC_EPS { rs[2] / ss[2] } else { 1.0 },
        ];
        for i in 0..n {
            mc_transfer_pixel_f64(data, out, i * 4, sm, rm, kf);
        }
        return Some(());
    }

    // Fold log2(10) into the inverse-l-alpha-beta scales so `ll, lm, ls` feed `mc_exp2_f32x4` directly.
    let log2_10 = core::f64::consts::LOG2_10;
    let (sm0, sm1, sm2) = (f32x4_splat(src_mean[0] as f32), f32x4_splat(src_mean[1] as f32), f32x4_splat(src_mean[2] as f32));
    let (k0_s3, k1_s6, k2_s2) = (
        f32x4_splat((k[0] * log2_10 / MC_SQRT3) as f32),
        f32x4_splat((k[1] * log2_10 / MC_SQRT6) as f32),
        f32x4_splat((k[2] * log2_10 / MC_SQRT2) as f32),
    );
    let (rm0_s3, rm1_s6, rm2_s2) = (
        f32x4_splat((ref_mean[0] * log2_10 / MC_SQRT3) as f32),
        f32x4_splat((ref_mean[1] * log2_10 / MC_SQRT6) as f32),
        f32x4_splat((ref_mean[2] * log2_10 / MC_SQRT2) as f32),
    );
    let eps = f32x4_splat(MC_EPS_F32);
    let hi = f32x4_splat(10.0);
    let lo = f32x4_splat(-116.0);
    let alpha_mask = i32x4_splat(0xFF00_0000u32 as i32);

    let (rl, rm_c, rs) = (f32x4_splat(MC_RL), f32x4_splat(MC_RM), f32x4_splat(MC_RS));
    let (gl, gm, gs) = (f32x4_splat(MC_GL), f32x4_splat(MC_GM), f32x4_splat(MC_GS));
    let (bl, bm, bs) = (f32x4_splat(MC_BL), f32x4_splat(MC_BM), f32x4_splat(MC_BS));

    let src_ptr = data.as_ptr();
    let dst_ptr = out.as_mut_ptr();
    let mut i = 0usize;
    while i + 4 <= n {
        let o = i * 4;
        let px = unsafe { v128_load(src_ptr.add(o) as *const v128) };
        let (l, a, b) = mc_lab4_f32(px);
        let l3 = f32x4_add(f32x4_mul(f32x4_sub(l, sm0), k0_s3), rm0_s3);
        let a6 = f32x4_add(f32x4_mul(f32x4_sub(a, sm1), k1_s6), rm1_s6);
        let b2 = f32x4_add(f32x4_mul(f32x4_sub(b, sm2), k2_s2), rm2_s2);
        let l3a6 = f32x4_add(l3, a6);
        let ll = f32x4_add(l3a6, b2);
        let lm = f32x4_sub(l3a6, b2);
        let ls = f32x4_sub(l3, f32x4_add(a6, a6));

        let ok_l = v128_and(f32x4_le(ll, hi), f32x4_ge(ll, lo));
        let ok_m = v128_and(f32x4_le(lm, hi), f32x4_ge(lm, lo));
        let ok_s = v128_and(f32x4_le(ls, hi), f32x4_ge(ls, lo));
        if i32x4_all_true(v128_and(v128_and(ok_l, ok_m), ok_s)) {
            let lv = f32x4_sub(mc_exp2_f32x4(ll), eps);
            let mv = f32x4_sub(mc_exp2_f32x4(lm), eps);
            let sv = f32x4_sub(mc_exp2_f32x4(ls), eps);
            let ro = f32x4_add(f32x4_add(f32x4_mul(rl, lv), f32x4_mul(rm_c, mv)), f32x4_mul(rs, sv));
            let go = f32x4_add(f32x4_add(f32x4_mul(gl, lv), f32x4_mul(gm, mv)), f32x4_mul(gs, sv));
            let bo = f32x4_add(f32x4_add(f32x4_mul(bl, lv), f32x4_mul(bm, mv)), f32x4_mul(bs, sv));
            let rgb = v128_or(v128_or(mc_pack_u8(ro), i32x4_shl(mc_pack_u8(go), 8)), i32x4_shl(mc_pack_u8(bo), 16));
            let rgba = v128_or(rgb, v128_and(px, alpha_mask));
            unsafe { v128_store(dst_ptr.add(o) as *mut v128, rgba) };
        } else {
            for lane in 0..4 {
                mc_transfer_pixel_f64(data, out, o + lane * 4, src_mean, ref_mean, k);
            }
        }
        i += 4;
    }
    while i < n {
        mc_transfer_pixel_f64(data, out, i * 4, src_mean, ref_mean, k);
        i += 1;
    }
    Some(())
}

// ---------------------------------------------------------------------------------------------------------------
// CLAHE (Adaptive Equalize)
//
// `clahe` (src/lib/pixelOps/clahe.ts): per-tile Rec. 709 luma histograms (alpha-0 pixels skipped), uniform
// clipping + redistribution, normalized CDF mappings (all in exact f64), precomputed x-spans with per-row
// vertically blended 256-entry f32 LUTs (hoisted when tile width >= 32), and an f32x4 SIMD inner span.
//
// `lumaBin` parity: across all 16,777,216 RGB triples, `|y_f32 - y_f64| <= 2.54e-5`, so `floor(y_f32 + 0.5)`
// matches JS `Math.round(0.2126*r + 0.7152*g + 0.0722*b)` with 0 misses whenever `|frac(y_f32) - 0.5| >= 1e-4`
// (99.98% of RGB triples). The rare ~0.02% near-half triples refine their bin in exact f64, preventing any
// 1-bin CDF jump while keeping the hot loops pure f32x4. Works both out-of-place and in-place (`src == dst`).

const CLAHE_BINS: usize = 256;
const CLAHE_WR: f64 = 0.2126;
const CLAHE_WG: f64 = 0.7152;
const CLAHE_WB: f64 = 0.0722;
const CLAHE_WR_F32: f32 = 0.2126;
const CLAHE_WG_F32: f32 = 0.7152;
const CLAHE_WB_F32: f32 = 0.0722;
const CLAHE_BIN_GUARD_EPS: f32 = 1e-4;

#[inline(always)]
fn clahe_luma_bin(r: u8, g: u8, b: u8) -> usize {
    let y = CLAHE_WR * r as f64 + CLAHE_WG * g as f64 + CLAHE_WB * b as f64;
    ((y + 0.5).floor() as usize).min(255)
}

#[inline(always)]
unsafe fn clahe_bins4_exact(src_ptr: *const u8, o: usize, y_f32: v128) -> [usize; 4] {
    let half = f32x4_splat(0.5);
    let frac = f32x4_sub(y_f32, f32x4_floor(y_f32));
    let dist = f32x4_abs(f32x4_sub(frac, half));
    if i32x4_all_true(f32x4_ge(dist, f32x4_splat(CLAHE_BIN_GUARD_EPS))) {
        let bins = i32x4_trunc_sat_f32x4(f32x4_add(y_f32, half));
        [
            i32x4_extract_lane::<0>(bins) as usize,
            i32x4_extract_lane::<1>(bins) as usize,
            i32x4_extract_lane::<2>(bins) as usize,
            i32x4_extract_lane::<3>(bins) as usize,
        ]
    } else {
        [
            clahe_luma_bin(*src_ptr.add(o), *src_ptr.add(o + 1), *src_ptr.add(o + 2)),
            clahe_luma_bin(*src_ptr.add(o + 4), *src_ptr.add(o + 5), *src_ptr.add(o + 6)),
            clahe_luma_bin(*src_ptr.add(o + 8), *src_ptr.add(o + 9), *src_ptr.add(o + 10)),
            clahe_luma_bin(*src_ptr.add(o + 12), *src_ptr.add(o + 13), *src_ptr.add(o + 14)),
        ]
    }
}

fn clahe_clip_histogram(hist: &mut [f64; CLAHE_BINS], clip_value: f64) {
    if clip_value <= 0.0 {
        return;
    }
    let mut excess = 0.0f64;
    for h in hist.iter_mut() {
        if *h > clip_value {
            excess += *h - clip_value;
            *h = clip_value;
        }
    }
    let redistribute = excess / (CLAHE_BINS as f64);
    for h in hist.iter_mut() {
        *h += redistribute;
    }
}

fn clahe_mapping_from_histogram(hist: &[f64; CLAHE_BINS], mapping: &mut [u8]) {
    let mut total = 0.0f64;
    for &h in hist {
        total += h;
    }
    if total <= 0.0 {
        for i in 0..CLAHE_BINS {
            mapping[i] = i as u8;
        }
        return;
    }
    let mut cdf = 0.0f64;
    let mut cdf_min = -1.0f64;
    let mut cdfs = [0.0f64; CLAHE_BINS];
    for i in 0..CLAHE_BINS {
        cdf += hist[i];
        cdfs[i] = cdf;
        if cdf_min < 0.0 && hist[i] > 0.0 {
            cdf_min = cdf;
        }
    }
    let denom = total - if cdf_min < 0.0 { 0.0 } else { cdf_min };
    if denom <= 0.0 {
        for i in 0..CLAHE_BINS {
            mapping[i] = i as u8;
        }
        return;
    }
    for i in 0..CLAHE_BINS {
        let v = js_round_exact(((cdfs[i] - cdf_min) / denom) * 255.0);
        mapping[i] = if v < 0.0 { 0 } else if v > 255.0 { 255 } else { v as u8 };
    }
}

#[inline(always)]
unsafe fn clahe_scale_pixel_scalar(src_ptr: *const u8, dst_ptr: *mut u8, o: usize, new_luma: f64) {
    let r = *src_ptr.add(o) as f64;
    let g = *src_ptr.add(o + 1) as f64;
    let b = *src_ptr.add(o + 2) as f64;
    let a = *src_ptr.add(o + 3);
    let old_luma = CLAHE_WR * r + CLAHE_WG * g + CLAHE_WB * b;
    if old_luma == 0.0 {
        let v = u8_clamped(new_luma);
        *dst_ptr.add(o) = v;
        *dst_ptr.add(o + 1) = v;
        *dst_ptr.add(o + 2) = v;
    } else {
        let max_ch = r.max(g).max(b);
        let ratio = new_luma / old_luma;
        let cap = 255.0 / max_ch;
        let scale = if ratio < cap { ratio } else { cap };
        *dst_ptr.add(o) = u8_clamped(r * scale);
        *dst_ptr.add(o + 1) = u8_clamped(g * scale);
        *dst_ptr.add(o + 2) = u8_clamped(b * scale);
    }
    *dst_ptr.add(o + 3) = a;
}

#[inline(always)]
#[allow(clippy::too_many_arguments)]
unsafe fn clahe_span_f32x4<const SAME_TILE: bool>(
    src_ptr: *const u8,
    dst_ptr: *mut u8,
    row_off: usize,
    x_start: usize,
    x_end: usize,
    left_lut: &[f32],
    right_lut: &[f32],
    x_fx: &[f32],
) {
    let left_ptr = left_lut.as_ptr();
    let right_ptr = right_lut.as_ptr();
    let fx_ptr = x_fx.as_ptr();

    let mask255 = i32x4_splat(0xFF);
    let zero_i = i32x4_splat(0);
    let alpha_mask = i32x4_splat(0xFF00_0000u32 as i32);
    let wr = f32x4_splat(CLAHE_WR_F32);
    let wg = f32x4_splat(CLAHE_WG_F32);
    let wb = f32x4_splat(CLAHE_WB_F32);
    let zero_f = f32x4_splat(0.0);
    let one_f = f32x4_splat(1.0);
    let v255_f = f32x4_splat(255.0);

    let mut x = x_start;
    while x + 4 <= x_end {
        let o = row_off + x * 4;
        let px = v128_load(src_ptr.add(o) as *const v128);
        let a_i = u32x4_shr(px, 24);
        if !v128_any_true(a_i) {
            if src_ptr != dst_ptr as *const u8 {
                v128_store(dst_ptr.add(o) as *mut v128, px);
            }
            x += 4;
            continue;
        }
        let r_f = f32x4_convert_i32x4(v128_and(px, mask255));
        let g_f = f32x4_convert_i32x4(v128_and(u32x4_shr(px, 8), mask255));
        let b_f = f32x4_convert_i32x4(v128_and(u32x4_shr(px, 16), mask255));
        let old_luma = f32x4_add(f32x4_add(f32x4_mul(wr, r_f), f32x4_mul(wg, g_f)), f32x4_mul(wb, b_f));

        let [b0, b1, b2, b3] = clahe_bins4_exact(src_ptr, o, old_luma);

        let new_luma = if SAME_TILE {
            f32x4(*left_ptr.add(b0), *left_ptr.add(b1), *left_ptr.add(b2), *left_ptr.add(b3))
        } else {
            let lv = f32x4(*left_ptr.add(b0), *left_ptr.add(b1), *left_ptr.add(b2), *left_ptr.add(b3));
            let rv = f32x4(*right_ptr.add(b0), *right_ptr.add(b1), *right_ptr.add(b2), *right_ptr.add(b3));
            let fx = v128_load(fx_ptr.add(x) as *const v128);
            f32x4_add(lv, f32x4_mul(f32x4_sub(rv, lv), fx))
        };

        let is_black = f32x4_eq(old_luma, zero_f);
        let max_ch = f32x4_pmax(r_f, f32x4_pmax(g_f, b_f));
        let safe_old = v128_bitselect(one_f, old_luma, is_black);
        let safe_max = v128_bitselect(one_f, max_ch, is_black);
        let ratio = f32x4_div(new_luma, safe_old);
        let cap = f32x4_div(v255_f, safe_max);
        let scale = f32x4_pmin(ratio, cap);

        let ro = v128_bitselect(new_luma, f32x4_mul(r_f, scale), is_black);
        let go = v128_bitselect(new_luma, f32x4_mul(g_f, scale), is_black);
        let bo = v128_bitselect(new_luma, f32x4_mul(b_f, scale), is_black);

        let r_u = i32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_pmin(v255_f, f32x4_pmax(zero_f, ro))));
        let g_u = i32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_pmin(v255_f, f32x4_pmax(zero_f, go))));
        let b_u = i32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_pmin(v255_f, f32x4_pmax(zero_f, bo))));
        let rgb = v128_or(v128_or(r_u, i32x4_shl(g_u, 8)), i32x4_shl(b_u, 16));
        let computed = v128_or(rgb, v128_and(px, alpha_mask));
        let visible = i32x4_ne(a_i, zero_i);
        v128_store(dst_ptr.add(o) as *mut v128, v128_bitselect(computed, px, visible));
        x += 4;
    }

    while x < x_end {
        let o = row_off + x * 4;
        if *src_ptr.add(o + 3) == 0 {
            if src_ptr != dst_ptr as *const u8 {
                *dst_ptr.add(o) = *src_ptr.add(o);
                *dst_ptr.add(o + 1) = *src_ptr.add(o + 1);
                *dst_ptr.add(o + 2) = *src_ptr.add(o + 2);
                *dst_ptr.add(o + 3) = 0;
            }
        } else {
            let bin = clahe_luma_bin(*src_ptr.add(o), *src_ptr.add(o + 1), *src_ptr.add(o + 2));
            let new_luma = if SAME_TILE {
                left_lut[bin] as f64
            } else {
                let l = left_lut[bin] as f64;
                l + (right_lut[bin] as f64 - l) * (x_fx[x] as f64)
            };
            clahe_scale_pixel_scalar(src_ptr, dst_ptr, o, new_luma);
        }
        x += 1;
    }
}

#[no_mangle]
pub extern "C" fn clahe_rgba(
    src: *const u8, dst: *mut u8, w: u32, h: u32, tiles_x: u32, tiles_y: u32, clip_limit: f64,
) -> u32 {
    if w == 0 || h == 0 {
        return 0;
    }
    if tiles_x < 1 || tiles_x > w || tiles_y < 1 || tiles_y > h || !clip_limit.is_finite() {
        return 3;
    }
    match clahe_impl(src, dst, w as usize, h as usize, tiles_x as usize, tiles_y as usize, clip_limit) {
        Some(()) => 0,
        None => 1,
    }
}

fn clahe_impl(
    src: *const u8, dst: *mut u8, w: usize, h: usize, tiles_x: usize, tiles_y: usize, clip_limit: f64,
) -> Option<()> {
    let _n = w.checked_mul(h)?;
    let num_tiles = tiles_x.checked_mul(tiles_y)?;
    let mappings_len = num_tiles.checked_mul(CLAHE_BINS)?;

    let tile_w = w as f64 / tiles_x as f64;
    let tile_h = h as f64 / tiles_y as f64;

    // Precompute per-tile column x ranges so the histogram pass scans each image row sequentially.
    let mut tx_x0 = try_vec(tiles_x, 0usize)?;
    let mut tx_x1 = try_vec(tiles_x, 0usize)?;
    for tx in 0..tiles_x {
        tx_x0[tx] = (tx as f64 * tile_w).floor() as usize;
        tx_x1[tx] = if tx == tiles_x - 1 { w } else { ((tx + 1) as f64 * tile_w).floor() as usize };
    }

    let mut mappings = try_vec(mappings_len, 0u8)?;
    let mut tile_hists = try_vec(tiles_x.checked_mul(CLAHE_BINS)?, 0u32)?;
    let mut tile_counts = try_vec(tiles_x, 0u32)?;
    let mut hist_f64 = [0.0f64; CLAHE_BINS];

    let mask255 = i32x4_splat(0xFF);
    let wr = f32x4_splat(CLAHE_WR_F32);
    let wg = f32x4_splat(CLAHE_WG_F32);
    let wb = f32x4_splat(CLAHE_WB_F32);

    for ty in 0..tiles_y {
        let y0 = (ty as f64 * tile_h).floor() as usize;
        let y1 = if ty == tiles_y - 1 { h } else { ((ty + 1) as f64 * tile_h).floor() as usize };
        tile_hists.fill(0);
        tile_counts.fill(0);

        for y in y0..y1 {
            let row_off = y * w * 4;
            for tx in 0..tiles_x {
                let hist = &mut tile_hists[tx * CLAHE_BINS..(tx + 1) * CLAHE_BINS];
                let mut cnt = tile_counts[tx];
                let mut x = tx_x0[tx];
                let end = tx_x1[tx];
                while x + 4 <= end {
                    let o = row_off + x * 4;
                    unsafe {
                        let px = v128_load(src.add(o) as *const v128);
                        let a_i = u32x4_shr(px, 24);
                        if !v128_any_true(a_i) {
                            x += 4;
                            continue;
                        }
                        let r_f = f32x4_convert_i32x4(v128_and(px, mask255));
                        let g_f = f32x4_convert_i32x4(v128_and(u32x4_shr(px, 8), mask255));
                        let b_f = f32x4_convert_i32x4(v128_and(u32x4_shr(px, 16), mask255));
                        let y_f = f32x4_add(f32x4_add(f32x4_mul(wr, r_f), f32x4_mul(wg, g_f)), f32x4_mul(wb, b_f));
                        let [b0, b1, b2, b3] = clahe_bins4_exact(src, o, y_f);

                        if i32x4_all_true(a_i) {
                            *hist.get_unchecked_mut(b0) += 1;
                            *hist.get_unchecked_mut(b1) += 1;
                            *hist.get_unchecked_mut(b2) += 1;
                            *hist.get_unchecked_mut(b3) += 1;
                            cnt += 4;
                        } else {
                            if *src.add(o + 3) != 0 { *hist.get_unchecked_mut(b0) += 1; cnt += 1; }
                            if *src.add(o + 7) != 0 { *hist.get_unchecked_mut(b1) += 1; cnt += 1; }
                            if *src.add(o + 11) != 0 { *hist.get_unchecked_mut(b2) += 1; cnt += 1; }
                            if *src.add(o + 15) != 0 { *hist.get_unchecked_mut(b3) += 1; cnt += 1; }
                        }
                    }
                    x += 4;
                }
                while x < end {
                    let o = row_off + x * 4;
                    unsafe {
                        if *src.add(o + 3) != 0 {
                            let bin = clahe_luma_bin(*src.add(o), *src.add(o + 1), *src.add(o + 2));
                            *hist.get_unchecked_mut(bin) += 1;
                            cnt += 1;
                        }
                    }
                    x += 1;
                }
                tile_counts[tx] = cnt;
            }
        }

        for tx in 0..tiles_x {
            let hist = &tile_hists[tx * CLAHE_BINS..(tx + 1) * CLAHE_BINS];
            for b in 0..CLAHE_BINS {
                hist_f64[b] = hist[b] as f64;
            }
            let n_vis = tile_counts[tx] as f64;
            let clip_value = if clip_limit > 0.0 && n_vis > 0.0 {
                (clip_limit * n_vis) / (CLAHE_BINS as f64)
            } else {
                0.0
            };
            clahe_clip_histogram(&mut hist_f64, clip_value);
            let map_off = (ty * tiles_x + tx) * CLAHE_BINS;
            clahe_mapping_from_histogram(&hist_f64, &mut mappings[map_off..map_off + CLAHE_BINS]);
        }
    }
    drop(tile_hists);
    drop(tile_counts);

    // Precompute xFx and coalesced (x_start, x_end, cx0, cx1) spans.
    let mut x_fx = try_vec(w, 0.0f32)?;
    let mut x_fx64 = try_vec(w, 0.0f64)?;
    let mut spans: Vec<(usize, usize, usize, usize)> = Vec::new();
    let max_tx = (tiles_x - 1) as isize;
    for x in 0..w {
        let gx = x as f64 / tile_w - 0.5;
        let tx0 = gx.floor() as isize;
        let fx = gx - tx0 as f64;
        x_fx64[x] = fx;
        x_fx[x] = fx as f32;
        let cx0 = tx0.clamp(0, max_tx) as usize;
        let cx1 = (tx0 + 1).clamp(0, max_tx) as usize;
        if let Some(last) = spans.last_mut() {
            if last.2 == cx0 && last.3 == cx1 {
                last.1 = x + 1;
                continue;
            }
        }
        spans.try_reserve(1).ok()?;
        spans.push((x, x + 1, cx0, cx1));
    }

    let max_ty = (tiles_y - 1) as isize;
    let use_row_luts = w >= tiles_x.saturating_mul(32);

    if use_row_luts {
        let mut row_luts = try_vec(tiles_x.checked_mul(CLAHE_BINS)?, 0.0f32)?;
        let mut cached_same_cy: usize = usize::MAX;

        for y in 0..h {
            let gy = y as f64 / tile_h - 0.5;
            let ty0 = gy.floor() as isize;
            let fy = gy - ty0 as f64;
            let cy0 = ty0.clamp(0, max_ty) as usize;
            let cy1 = (ty0 + 1).clamp(0, max_ty) as usize;

            if cy0 == cy1 {
                if cached_same_cy != cy0 {
                    for tx in 0..tiles_x {
                        let m0 = &mappings[(cy0 * tiles_x + tx) * CLAHE_BINS..][..CLAHE_BINS];
                        let dst_lut = &mut row_luts[tx * CLAHE_BINS..][..CLAHE_BINS];
                        for b in 0..CLAHE_BINS {
                            dst_lut[b] = m0[b] as f32;
                        }
                    }
                    cached_same_cy = cy0;
                }
            } else {
                cached_same_cy = usize::MAX;
                let fy_v = f32x4_splat(fy as f32);
                for tx in 0..tiles_x {
                    let m0 = &mappings[(cy0 * tiles_x + tx) * CLAHE_BINS..][..CLAHE_BINS];
                    let m1 = &mappings[(cy1 * tiles_x + tx) * CLAHE_BINS..][..CLAHE_BINS];
                    let dst_lut = &mut row_luts[tx * CLAHE_BINS..][..CLAHE_BINS];
                    let dst_ptr = dst_lut.as_mut_ptr();
                    let mut b = 0;
                    while b < CLAHE_BINS {
                        let a = f32x4(m0[b] as f32, m0[b + 1] as f32, m0[b + 2] as f32, m0[b + 3] as f32);
                        let c = f32x4(m1[b] as f32, m1[b + 1] as f32, m1[b + 2] as f32, m1[b + 3] as f32);
                        let v = f32x4_add(a, f32x4_mul(f32x4_sub(c, a), fy_v));
                        unsafe { v128_store(dst_ptr.add(b) as *mut v128, v) };
                        b += 4;
                    }
                }
            }

            let row_off = y * w * 4;
            for &(x_start, x_end, cx0, cx1) in &spans {
                let left_lut = &row_luts[cx0 * CLAHE_BINS..(cx0 + 1) * CLAHE_BINS];
                let right_lut = &row_luts[cx1 * CLAHE_BINS..(cx1 + 1) * CLAHE_BINS];
                unsafe {
                    if cx0 == cx1 {
                        clahe_span_f32x4::<true>(src, dst, row_off, x_start, x_end, left_lut, right_lut, &x_fx);
                    } else {
                        clahe_span_f32x4::<false>(src, dst, row_off, x_start, x_end, left_lut, right_lut, &x_fx);
                    }
                }
            }
        }
    } else {
        // Degenerate narrow tiles (tile width < 32): direct 4-tile lookup avoids O(256*W*H) LUT fills.
        for y in 0..h {
            let gy = y as f64 / tile_h - 0.5;
            let ty0 = gy.floor() as isize;
            let fy = gy - ty0 as f64;
            let cy0 = ty0.clamp(0, max_ty) as usize;
            let cy1 = (ty0 + 1).clamp(0, max_ty) as usize;
            let row_off = y * w * 4;
            for &(x_start, x_end, cx0, cx1) in &spans {
                let m00 = &mappings[(cy0 * tiles_x + cx0) * CLAHE_BINS..][..CLAHE_BINS];
                let m01 = &mappings[(cy1 * tiles_x + cx0) * CLAHE_BINS..][..CLAHE_BINS];
                let m10 = &mappings[(cy0 * tiles_x + cx1) * CLAHE_BINS..][..CLAHE_BINS];
                let m11 = &mappings[(cy1 * tiles_x + cx1) * CLAHE_BINS..][..CLAHE_BINS];
                for x in x_start..x_end {
                    let o = row_off + x * 4;
                    unsafe {
                        if *src.add(o + 3) == 0 {
                            if src != dst as *const u8 {
                                *dst.add(o) = *src.add(o);
                                *dst.add(o + 1) = *src.add(o + 1);
                                *dst.add(o + 2) = *src.add(o + 2);
                                *dst.add(o + 3) = 0;
                            }
                            continue;
                        }
                        let bin = clahe_luma_bin(*src.add(o), *src.add(o + 1), *src.add(o + 2));
                        let l0 = m00[bin] as f64;
                        let left = if cy0 == cy1 { l0 } else { l0 + (m01[bin] as f64 - l0) * fy };
                        let new_luma = if cx0 == cx1 {
                            left
                        } else {
                            let r0 = m10[bin] as f64;
                            let right = if cy0 == cy1 { r0 } else { r0 + (m11[bin] as f64 - r0) * fy };
                            left + (right - left) * x_fx64[x]
                        };
                        clahe_scale_pixel_scalar(src, dst, o, new_luma);
                    }
                }
            }
        }
    }

    Some(())
}

// ---------------------------------------------------------------------------------------------------------------
// Clamped Catmull-Rom resampler & detail-transfer patch compositor (src/lib/automation/generalImage/detailTransfer.ts)

const DT_LUMA_EPS: f32 = 0.005;

#[derive(Clone, Copy)]
struct CatmullTap {
    c0: u32,
    c1: u32,
    c2: u32,
    c3: u32,
    w0: f32,
    w1: f32,
    w2: f32,
    w3: f32,
}

#[derive(Clone, Copy)]
struct BilinearTap {
    bx0: u32,
    bx1: u32,
    btx: f32,
}

#[inline]
fn dt_catmull_weights(t: f64) -> [f32; 4] {
    let t2 = t * t;
    let t3 = t2 * t;
    [
        (-0.5 * t + t2 - 0.5 * t3) as f32,
        (1.0 - 2.5 * t2 + 1.5 * t3) as f32,
        (0.5 * t + 2.0 * t2 - 1.5 * t3) as f32,
        (-0.5 * t2 + 0.5 * t3) as f32,
    ]
}

#[inline]
fn dt_clamp_idx(i: isize, max_idx: usize) -> usize {
    if i <= 0 {
        0
    } else if (i as usize) >= max_idx {
        max_idx
    } else {
        i as usize
    }
}

#[inline]
fn dt_clamp_cubic_v128(
    v0: v128,
    v1: v128,
    v2: v128,
    v3: v128,
    w0: v128,
    w1: v128,
    w2: v128,
    w3: v128,
) -> v128 {
    let raw = f32x4_add(
        f32x4_add(f32x4_mul(v0, w0), f32x4_mul(v1, w1)),
        f32x4_add(f32x4_mul(v2, w2), f32x4_mul(v3, w3)),
    );
    let lo = f32x4_pmin(f32x4_pmin(v0, v1), f32x4_pmin(v2, v3));
    let hi = f32x4_pmax(f32x4_pmax(v0, v1), f32x4_pmax(v2, v3));
    f32x4_pmin(hi, f32x4_pmax(lo, raw))
}

#[inline]
fn dt_clamp_f32(x: f32, lo: f32, hi: f32) -> f32 {
    if x < lo { lo } else if x > hi { hi } else { x }
}

#[inline]
fn dt_clamp_f64(x: f64, lo: f64, hi: f64) -> f64 {
    if x < lo { lo } else if x > hi { hi } else { x }
}

#[inline]
fn dt_smoothstep_f32(edge0: f32, edge1: f32, x: f32) -> f32 {
    if edge1 <= edge0 {
        return if x >= edge1 { 1.0 } else { 0.0 };
    }
    let t = dt_clamp_f32((x - edge0) / (edge1 - edge0), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn dt_gain_with_headroom(peak: f64, gain: f64, white_headroom: f64) -> f64 {
    if gain <= 1.0 || peak <= 0.0 {
        return gain;
    }
    let room = (white_headroom / peak - 1.0).max(0.0);
    let knee = 0.75 * room;
    let excess = gain - 1.0 - knee;
    if excess <= 0.0 {
        return gain;
    }
    let shoulder = room - knee;
    1.0 + knee + shoulder * (excess / (excess + shoulder))
}

#[inline]
unsafe fn dt_pack_linear_rgb_to_rgba_u32(
    rgb: v128,
    out_a: u32,
    linear_lut: &[u8],
    zero_v: v128,
    one_v: v128,
    scale4096_v: v128,
    half_v: v128,
) -> u32 {
    let clamped = f32x4_pmin(one_v, f32x4_pmax(zero_v, rgb));
    let idx_v = i32x4_trunc_sat_f32x4(f32x4_add(f32x4_mul(clamped, scale4096_v), half_v));
    let r = *linear_lut.get_unchecked(i32x4_extract_lane::<0>(idx_v) as usize) as u32;
    let g = *linear_lut.get_unchecked(i32x4_extract_lane::<1>(idx_v) as usize) as u32;
    let b = *linear_lut.get_unchecked(i32x4_extract_lane::<2>(idx_v) as usize) as u32;
    r | (g << 8) | (b << 16) | (out_a << 24)
}

#[inline(never)]
unsafe fn dt_decode_premul_row(src_row: *const u8, w: usize, srgb_lin: &[f32], out: &mut [v128]) {
    let mut x = 0usize;
    while x < w {
        let o = x * 4;
        let a_u8 = *src_row.add(o + 3);
        let px = if a_u8 == 255 {
            f32x4(
                *srgb_lin.get_unchecked(*src_row.add(o) as usize),
                *srgb_lin.get_unchecked(*src_row.add(o + 1) as usize),
                *srgb_lin.get_unchecked(*src_row.add(o + 2) as usize),
                1.0,
            )
        } else if a_u8 == 0 {
            f32x4_splat(0.0)
        } else {
            let a = (a_u8 as f64 / 255.0) as f32;
            f32x4(
                *srgb_lin.get_unchecked(*src_row.add(o) as usize) * a,
                *srgb_lin.get_unchecked(*src_row.add(o + 1) as usize) * a,
                *srgb_lin.get_unchecked(*src_row.add(o + 2) as usize) * a,
                a,
            )
        };
        *out.get_unchecked_mut(x) = px;
        x += 1;
    }
}

#[inline(never)]
unsafe fn dt_decode_src_low_row(
    src_row: *const u8,
    low_row: *const f32,
    w: usize,
    srgb_lin: &[f32],
    out: &mut [v128],
) {
    let mut x = 0usize;
    while x < w {
        let o = x * 4;
        *out.get_unchecked_mut(x) = f32x4(
            *srgb_lin.get_unchecked(*src_row.add(o) as usize),
            *srgb_lin.get_unchecked(*src_row.add(o + 1) as usize),
            *srgb_lin.get_unchecked(*src_row.add(o + 2) as usize),
            *low_row.add(x),
        );
        x += 1;
    }
}

#[inline(never)]
fn dt_vert_pass_v128(
    ring: &[v128],
    sw: usize,
    r0: usize,
    r1: usize,
    r2: usize,
    r3: usize,
    wy: [f32; 4],
    vert: &mut [v128],
) {
    let s0 = (r0 & 3) * sw;
    let s1 = (r1 & 3) * sw;
    let s2 = (r2 & 3) * sw;
    let s3 = (r3 & 3) * sw;
    let wy0 = f32x4_splat(wy[0]);
    let wy1 = f32x4_splat(wy[1]);
    let wy2 = f32x4_splat(wy[2]);
    let wy3 = f32x4_splat(wy[3]);
    unsafe {
        let mut sx = 0usize;
        while sx < sw {
            *vert.get_unchecked_mut(sx) = dt_clamp_cubic_v128(
                *ring.get_unchecked(s0 + sx),
                *ring.get_unchecked(s1 + sx),
                *ring.get_unchecked(s2 + sx),
                *ring.get_unchecked(s3 + sx),
                wy0,
                wy1,
                wy2,
                wy3,
            );
            sx += 1;
        }
    }
}

#[inline(never)]
fn dt_build_catmull_taps(
    sw: usize,
    roi_w: usize,
    min_rx: usize,
    active_w: usize,
) -> Option<Vec<CatmullTap>> {
    let mut taps = Vec::new();
    taps.try_reserve_exact(active_w).ok()?;
    let inv_scale = sw as f64 / roi_w as f64;
    let max_x = sw - 1;
    for col in 0..active_w {
        let rx = min_rx + col;
        let u = (rx as f64 + 0.5) * inv_scale - 0.5;
        let ix = u.floor() as isize;
        let w = dt_catmull_weights(u - ix as f64);
        taps.push(CatmullTap {
            c0: dt_clamp_idx(ix - 1, max_x) as u32,
            c1: dt_clamp_idx(ix, max_x) as u32,
            c2: dt_clamp_idx(ix + 1, max_x) as u32,
            c3: dt_clamp_idx(ix + 2, max_x) as u32,
            w0: w[0],
            w1: w[1],
            w2: w[2],
            w3: w[3],
        });
    }
    Some(taps)
}

#[no_mangle]
pub extern "C" fn resample_catmull_rom_rgba(
    src: *const u8,
    sw: u32,
    sh: u32,
    dst: *mut u8,
    tw: u32,
    th: u32,
    srgb_to_linear: *const f32,
    linear_to_srgb8: *const u8,
) -> u32 {
    match resample_catmull_rom_inner(
        src,
        sw as usize,
        sh as usize,
        dst,
        tw as usize,
        th as usize,
        srgb_to_linear,
        linear_to_srgb8,
    ) {
        Some(()) => 0,
        None => 1,
    }
}

fn resample_catmull_rom_inner(
    src: *const u8,
    sw: usize,
    sh: usize,
    dst: *mut u8,
    tw: usize,
    th: usize,
    srgb_to_linear: *const f32,
    linear_to_srgb8: *const u8,
) -> Option<()> {
    if src.is_null() || dst.is_null() || srgb_to_linear.is_null() || linear_to_srgb8.is_null() {
        return None;
    }
    if sw == 0 || sh == 0 || tw == 0 || th == 0 {
        return None;
    }
    let src_row_bytes = sw.checked_mul(4)?;
    src_row_bytes.checked_mul(sh)?;
    let dst_row_bytes = tw.checked_mul(4)?;
    dst_row_bytes.checked_mul(th)?;

    let srgb_lin = unsafe { core::slice::from_raw_parts(srgb_to_linear, 256) };
    let linear_lut = unsafe { core::slice::from_raw_parts(linear_to_srgb8, 4097) };

    let cx = dt_build_catmull_taps(sw, tw, 0, tw)?;
    let mut ring = try_vec(sw.checked_mul(4)?, f32x4_splat(0.0))?;
    let mut ring_row = [usize::MAX; 4];
    let mut vert = try_vec(sw, f32x4_splat(0.0))?;

    let inv_scale_y = sh as f64 / th as f64;
    let max_y = sh - 1;
    let zero_v = f32x4_splat(0.0);
    let one_v = f32x4_splat(1.0);
    let scale4096_v = f32x4_splat(4096.0);
    let half_v = f32x4_splat(0.5);

    for y in 0..th {
        let v = (y as f64 + 0.5) * inv_scale_y - 0.5;
        let iy = v.floor() as isize;
        let wy = dt_catmull_weights(v - iy as f64);
        let r0 = dt_clamp_idx(iy - 1, max_y);
        let r1 = dt_clamp_idx(iy, max_y);
        let r2 = dt_clamp_idx(iy + 1, max_y);
        let r3 = dt_clamp_idx(iy + 2, max_y);

        for rk in [r0, r1, r2, r3] {
            let slot = rk & 3;
            if ring_row[slot] != rk {
                unsafe {
                    dt_decode_premul_row(
                        src.add(rk * src_row_bytes),
                        sw,
                        srgb_lin,
                        &mut ring[slot * sw..(slot + 1) * sw],
                    );
                }
                ring_row[slot] = rk;
            }
        }

        dt_vert_pass_v128(&ring, sw, r0, r1, r2, r3, wy, &mut vert);

        let dst_row = unsafe { dst.add(y * dst_row_bytes) };
        unsafe {
            let mut x = 0usize;
            while x < tw {
                let t = *cx.get_unchecked(x);
                let p = dt_clamp_cubic_v128(
                    *vert.get_unchecked(t.c0 as usize),
                    *vert.get_unchecked(t.c1 as usize),
                    *vert.get_unchecked(t.c2 as usize),
                    *vert.get_unchecked(t.c3 as usize),
                    f32x4_splat(t.w0),
                    f32x4_splat(t.w1),
                    f32x4_splat(t.w2),
                    f32x4_splat(t.w3),
                );
                let a = dt_clamp_f32(f32x4_extract_lane::<3>(p), 0.0, 1.0);
                let a8 = (a * 255.0 + 0.5) as u32;
                let px_u32 = if a8 == 0 || a <= 1e-6 {
                    0u32
                } else {
                    let rgb = if a == 1.0 { p } else { f32x4_mul(p, f32x4_splat(1.0 / a)) };
                    dt_pack_linear_rgb_to_rgba_u32(rgb, a8, linear_lut, zero_v, one_v, scale4096_v, half_v)
                };
                (dst_row.add(x * 4) as *mut u32).write_unaligned(px_u32);
                x += 1;
            }
        }
    }

    Some(())
}

/// Compact separable 3-tap filter `(v_prev + center_w * v_cur + v_next) * scale` with clamp-to-edge.
/// Handles binomial Gaussian (`center_w = 2, scale = 0.25`), 3x3 box mean (`1, 1/3`), and 3x3 box sum (`1, 1`).
#[inline(never)]
fn dt_sep3_f32(src: &[f32], w: usize, h: usize, center_w: f32, scale: f32, horiz: &mut [f32], out: &mut [f32]) {
    unsafe {
        let mut y = 0usize;
        while y < h {
            let row = y * w;
            let mut x = 0usize;
            while x < w {
                let x0 = if x > 0 { x - 1 } else { 0 };
                let x2 = if x + 1 < w { x + 1 } else { w - 1 };
                *horiz.get_unchecked_mut(row + x) = (*src.get_unchecked(row + x0)
                    + center_w * *src.get_unchecked(row + x)
                    + *src.get_unchecked(row + x2))
                    * scale;
                x += 1;
            }
            y += 1;
        }
        let mut y = 0usize;
        while y < h {
            let y0 = (if y > 0 { y - 1 } else { 0 }) * w;
            let y1 = y * w;
            let y2 = (if y + 1 < h { y + 1 } else { h - 1 }) * w;
            let mut x = 0usize;
            while x < w {
                *out.get_unchecked_mut(y1 + x) = (*horiz.get_unchecked(y0 + x)
                    + center_w * *horiz.get_unchecked(y1 + x)
                    + *horiz.get_unchecked(y2 + x))
                    * scale;
                x += 1;
            }
            y += 1;
        }
    }
}

/// Computes `sourceLow` (separable [1,2,1]/4 working luma) and `detailWeights` (structure-gated 0..1 map).
#[inline(never)]
fn dt_compute_working_maps(
    working_src: *const u8,
    patch: *const u8,
    w: usize,
    h: usize,
    srgb_lin: &[f32],
) -> Option<(Vec<f32>, Vec<f32>)> {
    const INV3: f32 = 1.0 / 3.0;
    let count = w.checked_mul(h)?;
    // Single scratch arena of 5 planes (`horiz`, `a`, `b`, `c`, `d`) avoids repeated Vec alloc/drop glue.
    let mut arena = try_vec(count.checked_mul(5)?, 0.0f32)?;
    let mut source_low = try_vec(count, 0.0f32)?;
    let mut detail_weights = try_vec(count, 0.0f32)?;

    let (horiz, rest) = arena.split_at_mut(count);
    let (p0, rest) = rest.split_at_mut(count);
    let (p1, rest) = rest.split_at_mut(count);
    let (p2, p3) = rest.split_at_mut(count);

    // 1. Source linear luma -> source_low ([1,2,1]/4); also fill `p1` = srcPercepY, `p2` = patchPercepY.
    unsafe {
        for i in 0..count {
            let o = i * 4;
            let s_lum = 0.2126 * *srgb_lin.get_unchecked(*working_src.add(o) as usize)
                + 0.7152 * *srgb_lin.get_unchecked(*working_src.add(o + 1) as usize)
                + 0.0722 * *srgb_lin.get_unchecked(*working_src.add(o + 2) as usize);
            let p_lum = 0.2126 * *srgb_lin.get_unchecked(*patch.add(o) as usize)
                + 0.7152 * *srgb_lin.get_unchecked(*patch.add(o + 1) as usize)
                + 0.0722 * *srgb_lin.get_unchecked(*patch.add(o + 2) as usize);
            *p0.get_unchecked_mut(i) = s_lum;
            *p1.get_unchecked_mut(i) = s_lum.max(0.0).sqrt();
            *p2.get_unchecked_mut(i) = p_lum.max(0.0).sqrt();
        }
    }
    dt_sep3_f32(p0, w, h, 2.0, 0.25, horiz, &mut source_low);

    // 2. Accumulate max-channel shiftSpread across R, G, B into `detail_weights` (temporary holder).
    for c in 0..3usize {
        unsafe {
            for i in 0..count {
                let o = i * 4 + c;
                *p0.get_unchecked_mut(i) = ((*patch.add(o) as i32 - *working_src.add(o) as i32) as f64 / 255.0) as f32;
            }
        }
        dt_sep3_f32(p0, w, h, 1.0, INV3, horiz, p3);
        unsafe {
            for i in 0..count {
                let d = (*p0.get_unchecked(i) - *p3.get_unchecked(i)).abs();
                if d > *detail_weights.get_unchecked(i) {
                    *detail_weights.get_unchecked_mut(i) = d;
                }
            }
        }
    }

    // 3. High-pass perceptual luminance in-place on `p1` (srcHigh) and `p2` (patchHigh).
    dt_sep3_f32(p1, w, h, 1.0, INV3, horiz, p0);
    unsafe {
        for i in 0..count {
            *p1.get_unchecked_mut(i) -= *p0.get_unchecked(i);
        }
    }
    dt_sep3_f32(p2, w, h, 1.0, INV3, horiz, p0);
    unsafe {
        for i in 0..count {
            *p2.get_unchecked_mut(i) -= *p0.get_unchecked(i);
        }
    }

    // 4. 3x3 sums of hs*hs -> p0 (vS), hp*hp -> p3 (vP), and hs*hp -> p1 (cov) using p1/p2 carefully.
    unsafe {
        for i in 0..count {
            let hs = *p1.get_unchecked(i);
            let hp = *p2.get_unchecked(i);
            *p0.get_unchecked_mut(i) = hs * hs;
            *p3.get_unchecked_mut(i) = hp * hp;
            *p1.get_unchecked_mut(i) = hs * hp;
        }
    }
    // Now: p0 = hs^2, p3 = hp^2, p1 = hs*hp, p2 is free.
    // Put vS into p2, vP into p0 (reading p3), cov into p3 (reading p1).
    dt_sep3_f32(p0, w, h, 1.0, 1.0, horiz, p2);
    dt_sep3_f32(p3, w, h, 1.0, 1.0, horiz, p0);
    dt_sep3_f32(p1, w, h, 1.0, 1.0, horiz, p3);
    // Now: p2 = vS, p0 = vP, p3 = cov, detail_weights = shiftSpread, p1 = raw_detail.

    const T_1_5: f32 = 1.5 / 255.0;
    const T_4: f32 = 4.0 / 255.0;
    const T_6: f32 = 6.0 / 255.0;
    const T_24: f32 = 24.0 / 255.0;
    unsafe {
        for i in 0..count {
            let spread = *detail_weights.get_unchecked(i);
            let sa_eq = *working_src.add(i * 4 + 3) == *patch.add(i * 4 + 3);
            let d = if sa_eq && spread < T_4 {
                1.0 - dt_smoothstep_f32(T_1_5, T_4, spread) * 0.15
            } else {
                let vs = *p2.get_unchecked(i);
                let vp = *p0.get_unchecked(i);
                if vs < 1e-4 && vp < 1e-4 {
                    1.0 - dt_smoothstep_f32(T_6, T_24, spread)
                } else {
                    let cov = *p3.get_unchecked(i);
                    let corr = if cov > 0.0 { cov / ((vs * vp).sqrt() + 1e-5) } else { 0.0 };
                    let amp_ratio = ((vp + 1e-6) / (vs + 1e-6)).sqrt().min(1.0);
                    dt_smoothstep_f32(0.4, 0.82, corr) * dt_smoothstep_f32(0.25, 0.75, amp_ratio)
                }
            };
            *p1.get_unchecked_mut(i) = d;
        }
    }

    dt_sep3_f32(p1, w, h, 1.0, INV3, horiz, &mut detail_weights);
    Some((source_low, detail_weights))
}

#[no_mangle]
pub extern "C" fn detail_transfer_composite_rgba(
    dst_rgba: *mut u8,
    active_w: u32,
    active_h: u32,
    roi_w: u32,
    roi_h: u32,
    min_rx: u32,
    min_ry: u32,
    alpha: *const u8,
    exclude_mask: *const u8,
    patch_rgba: *const u8,
    pw: u32,
    ph: u32,
    working_src_rgba: *const u8,
    preserve_hf: u32,
    srgb_to_linear: *const f32,
    linear_to_srgb8: *const u8,
    out_changed: *mut u32,
) -> u32 {
    match detail_transfer_composite_inner(
        dst_rgba,
        active_w as usize,
        active_h as usize,
        roi_w as usize,
        roi_h as usize,
        min_rx as usize,
        min_ry as usize,
        alpha,
        exclude_mask,
        patch_rgba,
        pw as usize,
        ph as usize,
        working_src_rgba,
        preserve_hf != 0,
        srgb_to_linear,
        linear_to_srgb8,
        out_changed,
    ) {
        Some(()) => 0,
        None => 1,
    }
}

#[inline]
unsafe fn dt_alpha_row_has_nonzero(alpha_row: *const u8, len: usize) -> bool {
    let mut x = 0usize;
    while x + 16 <= len {
        if v128_any_true(v128_load(alpha_row.add(x) as *const v128)) {
            return true;
        }
        x += 16;
    }
    while x < len {
        if *alpha_row.add(x) != 0 {
            return true;
        }
        x += 1;
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn detail_transfer_composite_inner(
    dst_rgba: *mut u8,
    active_w: usize,
    active_h: usize,
    roi_w: usize,
    roi_h: usize,
    min_rx: usize,
    min_ry: usize,
    alpha: *const u8,
    exclude_mask: *const u8,
    patch_rgba: *const u8,
    pw: usize,
    ph: usize,
    working_src_rgba: *const u8,
    preserve_hf: bool,
    srgb_to_linear: *const f32,
    linear_to_srgb8: *const u8,
    out_changed: *mut u32,
) -> Option<()> {
    if dst_rgba.is_null()
        || patch_rgba.is_null()
        || srgb_to_linear.is_null()
        || linear_to_srgb8.is_null()
        || out_changed.is_null()
    {
        return None;
    }
    if preserve_hf && working_src_rgba.is_null() {
        return None;
    }
    if active_w == 0 || active_h == 0 || roi_w == 0 || roi_h == 0 || pw == 0 || ph == 0 {
        return None;
    }
    if min_rx.checked_add(active_w)? > roi_w || min_ry.checked_add(active_h)? > roi_h {
        return None;
    }
    let active_row_bytes = active_w.checked_mul(4)?;
    active_row_bytes.checked_mul(active_h)?;
    let patch_row_bytes = pw.checked_mul(4)?;
    patch_row_bytes.checked_mul(ph)?;

    let srgb_lin = unsafe { core::slice::from_raw_parts(srgb_to_linear, 256) };
    let linear_lut = unsafe { core::slice::from_raw_parts(linear_to_srgb8, 4097) };
    let white_headroom = srgb_lin[254] as f64;

    let cx = dt_build_catmull_taps(pw, roi_w, min_rx, active_w)?;
    let mut patch_ring = try_vec(pw.checked_mul(4)?, f32x4_splat(0.0))?;
    let mut patch_ring_row = [usize::MAX; 4];
    let mut vert_patch = try_vec(pw, f32x4_splat(0.0))?;

    let mut bx_taps: Vec<BilinearTap> = Vec::new();
    let mut source_low: Vec<f32> = Vec::new();
    let mut detail_weights: Vec<f32> = Vec::new();
    let mut src_ring: Vec<v128> = Vec::new();
    let mut src_ring_row = [usize::MAX; 4];
    let mut vert_src: Vec<v128> = Vec::new();
    let mut vert_detail: Vec<f32> = Vec::new();

    if preserve_hf {
        let (sl, dw) = dt_compute_working_maps(working_src_rgba, patch_rgba, pw, ph, srgb_lin)?;
        source_low = sl;
        detail_weights = dw;
        src_ring = try_vec(pw.checked_mul(4)?, f32x4_splat(0.0))?;
        vert_src = try_vec(pw, f32x4_splat(0.0))?;
        vert_detail = try_vec(pw, 0.0f32)?;

        bx_taps.try_reserve_exact(active_w).ok()?;
        let inv_scale_x = pw as f64 / roi_w as f64;
        let max_x = (pw - 1) as f64;
        for col in 0..active_w {
            let rx = min_rx + col;
            let u = (rx as f64 + 0.5) * inv_scale_x - 0.5;
            let clamped_u = dt_clamp_f64(u, 0.0, max_x);
            let bx0 = clamped_u.floor() as usize;
            let bx1 = (bx0 + 1).min(pw - 1);
            bx_taps.push(BilinearTap {
                bx0: bx0 as u32,
                bx1: bx1 as u32,
                btx: (clamped_u - bx0 as f64) as f32,
            });
        }
    }

    let inv_scale_y = ph as f64 / roi_h as f64;
    let max_y = ph - 1;
    let has_alpha = !alpha.is_null();
    let has_exclude = preserve_hf && !exclude_mask.is_null();

    let zero_v = f32x4_splat(0.0);
    let one_v = f32x4_splat(1.0);
    let scale4096_v = f32x4_splat(4096.0);
    let half_v = f32x4_splat(0.5);
    let mut changed_pixels: u32 = 0;

    for row in 0..active_h {
        let row_px_off = row * active_w;
        if has_alpha && unsafe { !dt_alpha_row_has_nonzero(alpha.add(row_px_off), active_w) } {
            continue;
        }

        let ry = min_ry + row;
        let v = (ry as f64 + 0.5) * inv_scale_y - 0.5;
        let iy = v.floor() as isize;
        let wy = dt_catmull_weights(v - iy as f64);
        let r0 = dt_clamp_idx(iy - 1, max_y);
        let r1 = dt_clamp_idx(iy, max_y);
        let r2 = dt_clamp_idx(iy + 1, max_y);
        let r3 = dt_clamp_idx(iy + 2, max_y);

        for rk in [r0, r1, r2, r3] {
            let slot = rk & 3;
            if patch_ring_row[slot] != rk {
                unsafe {
                    dt_decode_premul_row(
                        patch_rgba.add(rk * patch_row_bytes),
                        pw,
                        srgb_lin,
                        &mut patch_ring[slot * pw..(slot + 1) * pw],
                    );
                }
                patch_ring_row[slot] = rk;
            }
        }
        dt_vert_pass_v128(&patch_ring, pw, r0, r1, r2, r3, wy, &mut vert_patch);

        if preserve_hf {
            for rk in [r0, r1, r2, r3] {
                let slot = rk & 3;
                if src_ring_row[slot] != rk {
                    unsafe {
                        dt_decode_src_low_row(
                            working_src_rgba.add(rk * patch_row_bytes),
                            source_low.as_ptr().add(rk * pw),
                            pw,
                            srgb_lin,
                            &mut src_ring[slot * pw..(slot + 1) * pw],
                        );
                    }
                    src_ring_row[slot] = rk;
                }
            }
            dt_vert_pass_v128(&src_ring, pw, r0, r1, r2, r3, wy, &mut vert_src);

            let clamped_v = dt_clamp_f64(v, 0.0, max_y as f64);
            let by0 = clamped_v.floor() as usize;
            let by1 = (by0 + 1).min(max_y);
            let bty = (clamped_v - by0 as f64) as f32;
            let inv_bty = 1.0 - bty;
            let b_row0 = by0 * pw;
            let b_row1 = by1 * pw;
            unsafe {
                let mut wx = 0usize;
                while wx < pw {
                    *vert_detail.get_unchecked_mut(wx) =
                        *detail_weights.get_unchecked(b_row0 + wx) * inv_bty
                            + *detail_weights.get_unchecked(b_row1 + wx) * bty;
                    wx += 1;
                }
            }
        }

        let dst_row = unsafe { dst_rgba.add(row * active_row_bytes) };
        let alpha_row = if has_alpha { unsafe { alpha.add(row_px_off) } } else { core::ptr::null() };
        let excl_row = if has_exclude { unsafe { exclude_mask.add(row_px_off) } } else { core::ptr::null() };

        unsafe {
            let mut col = 0usize;
            while col < active_w {
                let m_byte = if has_alpha {
                    while col + 16 <= active_w
                        && !v128_any_true(v128_load(alpha_row.add(col) as *const v128))
                    {
                        col += 16;
                    }
                    if col >= active_w {
                        break;
                    }
                    let mb = *alpha_row.add(col);
                    if mb == 0 {
                        col += 1;
                        continue;
                    }
                    mb
                } else {
                    255u8
                };

                let t = *cx.get_unchecked(col);
                let mut patch_px = dt_clamp_cubic_v128(
                    *vert_patch.get_unchecked(t.c0 as usize),
                    *vert_patch.get_unchecked(t.c1 as usize),
                    *vert_patch.get_unchecked(t.c2 as usize),
                    *vert_patch.get_unchecked(t.c3 as usize),
                    f32x4_splat(t.w0),
                    f32x4_splat(t.w1),
                    f32x4_splat(t.w2),
                    f32x4_splat(t.w3),
                );
                let c_alpha = dt_clamp_f32(f32x4_extract_lane::<3>(patch_px), 0.0, 1.0);

                let dst_ptr = dst_row.add(col * 4);
                let old_px = (dst_ptr as *const u32).read_unaligned();
                let orig_r = (old_px & 0xFF) as usize;
                let orig_g = ((old_px >> 8) & 0xFF) as usize;
                let orig_b = ((old_px >> 16) & 0xFF) as usize;
                let orig_a = (old_px >> 24) as u32;

                if preserve_hf && (!has_exclude || *excl_row.add(col) == 0) && c_alpha > 1e-5 && orig_a > 0 {
                    let b = *bx_taps.get_unchecked(col);
                    let tau = *vert_detail.get_unchecked(b.bx0 as usize) * (1.0 - b.btx)
                        + *vert_detail.get_unchecked(b.bx1 as usize) * b.btx;
                    if tau > 0.01 {
                        let src_px = dt_clamp_cubic_v128(
                            *vert_src.get_unchecked(t.c0 as usize),
                            *vert_src.get_unchecked(t.c1 as usize),
                            *vert_src.get_unchecked(t.c2 as usize),
                            *vert_src.get_unchecked(t.c3 as usize),
                            f32x4_splat(t.w0),
                            f32x4_splat(t.w1),
                            f32x4_splat(t.w2),
                            f32x4_splat(t.w3),
                        );
                        let inv_ca = 1.0 / c_alpha;
                        let p_v = f32x4_mul(patch_px, f32x4_splat(inv_ca));
                        let o_r = *srgb_lin.get_unchecked(orig_r);
                        let o_g = *srgb_lin.get_unchecked(orig_g);
                        let o_b = *srgb_lin.get_unchecked(orig_b);
                        let o_v = f32x4(o_r, o_g, o_b, 0.0);

                        let s_r = f32x4_extract_lane::<0>(src_px);
                        let s_g = f32x4_extract_lane::<1>(src_px);
                        let s_b = f32x4_extract_lane::<2>(src_px);
                        let p_r = f32x4_extract_lane::<0>(p_v);
                        let p_g = f32x4_extract_lane::<1>(p_v);
                        let p_b = f32x4_extract_lane::<2>(p_v);

                        let y_native = 0.2126 * o_r + 0.7152 * o_g + 0.0722 * o_b;
                        let y_source = 0.2126 * s_r + 0.7152 * s_g + 0.0722 * s_b;
                        let y_patch = 0.2126 * p_r + 0.7152 * p_g + 0.0722 * p_b;

                        let denom_s = y_source + DT_LUMA_EPS;
                        let rel_luma = dt_clamp_f32((y_native - y_source) / denom_s, -1.5, 1.5);
                        let luma_gain = dt_clamp_f32((y_patch + DT_LUMA_EPS) / denom_s, 0.2, 2.5);
                        let norm_s = (s_r * s_r + s_g * s_g + s_b * s_b).sqrt() + 1e-6;
                        let norm_p = (p_r * p_r + p_g * p_g + p_b * p_b).sqrt() + 1e-6;
                        let cos_sim = (s_r * p_r + s_g * p_g + s_b * p_b) / (norm_s * norm_p);
                        let chroma_keep = dt_smoothstep_f32(0.85, 0.99, cos_sim) * luma_gain;

                        let h_chroma = f32x4_sub(
                            f32x4_sub(o_v, src_px),
                            f32x4_mul(src_px, f32x4_splat(rel_luma)),
                        );

                        let p_max = p_r.max(p_g).max(p_b);
                        let mut used_relief = false;
                        if tau >= 0.85
                            && y_source > DT_LUMA_EPS
                            && y_patch > y_source * 1.15
                            && p_max * (1.0 + tau * rel_luma) >= 1.0
                        {
                            let hc_abs = f32x4_abs(h_chroma);
                            let hc_max = f32x4_extract_lane::<0>(hc_abs)
                                .max(f32x4_extract_lane::<1>(hc_abs))
                                .max(f32x4_extract_lane::<2>(hc_abs));
                            let residual = (y_native - y_source).abs();
                            let gaussian = f32x4_extract_lane::<3>(src_px);
                            if hc_max < residual * 0.5
                                && residual > (0.15 * y_source).max(0.02)
                                && (gaussian - y_source).abs() < 0.25 * residual
                            {
                                let ratio = (y_native as f64) / (gaussian as f64).max(DT_LUMA_EPS as f64);
                                let raw_gain = if ratio > 0.0 { (tau as f64 * ratio.ln()).exp() } else { 0.0 };
                                let gain = dt_gain_with_headroom(p_max as f64, raw_gain, white_headroom) as f32;
                                patch_px = f32x4_mul(p_v, f32x4_splat(gain * c_alpha));
                                used_relief = true;
                            }
                        }
                        if !used_relief {
                            let transferred = f32x4_add(
                                p_v,
                                f32x4_mul(
                                    f32x4_splat(tau),
                                    f32x4_add(
                                        f32x4_mul(p_v, f32x4_splat(rel_luma)),
                                        f32x4_mul(f32x4_splat(chroma_keep), h_chroma),
                                    ),
                                ),
                            );
                            let clamped = f32x4_pmin(one_v, f32x4_pmax(zero_v, transferred));
                            patch_px = f32x4_mul(clamped, f32x4_splat(c_alpha));
                        }
                    }
                }

                let (rgb_out, out_a) = if m_byte == 255 {
                    let a8 = (c_alpha * 255.0 + 0.5) as u32;
                    if a8 > 0 && c_alpha > 1e-6 {
                        let rgb = if c_alpha == 1.0 {
                            patch_px
                        } else {
                            f32x4_mul(patch_px, f32x4_splat(1.0 / c_alpha))
                        };
                        (rgb, a8)
                    } else {
                        (zero_v, 0u32)
                    }
                } else {
                    let weight = (m_byte as f64 / 255.0) as f32;
                    let inv_w = 1.0 - weight;
                    let o_alpha = (orig_a as f64 / 255.0) as f32;
                    let blend_a = inv_w * o_alpha + weight * c_alpha;
                    let a8 = (dt_clamp_f32(blend_a, 0.0, 1.0) * 255.0 + 0.5) as u32;
                    if a8 > 0 && blend_a > 1e-6 {
                        let o_v = f32x4(
                            *srgb_lin.get_unchecked(orig_r),
                            *srgb_lin.get_unchecked(orig_g),
                            *srgb_lin.get_unchecked(orig_b),
                            0.0,
                        );
                        let blended = f32x4_mul(
                            f32x4_add(
                                f32x4_mul(o_v, f32x4_splat(inv_w * o_alpha)),
                                f32x4_mul(patch_px, f32x4_splat(weight)),
                            ),
                            f32x4_splat(1.0 / blend_a),
                        );
                        (blended, a8)
                    } else {
                        (zero_v, 0u32)
                    }
                };
                let new_px = if out_a == 0 {
                    0u32
                } else {
                    dt_pack_linear_rgb_to_rgba_u32(
                        rgb_out,
                        out_a,
                        linear_lut,
                        zero_v,
                        one_v,
                        scale4096_v,
                        half_v,
                    )
                };

                if new_px != old_px {
                    (dst_ptr as *mut u32).write_unaligned(new_px);
                    changed_pixels += 1;
                }
                col += 1;
            }
        }
    }

    unsafe { *out_changed = changed_pixels };
    Some(())
}

// ---------------------------------------------------------------------------------------------------------------
// On-device inpainting kernels (`harmonic_sor_solve`, `exemplar_pack_patches`, `exemplar_best_patch`)

/// Exact V8 `Math.hypot(dx, dy)` formula for bounded coordinates (0 ULP vs V8, no libm link).
#[inline]
fn js_hypot(dx: f64, dy: f64) -> f64 {
    let a = dx.abs();
    let b = dy.abs();
    let (hi, lo) = if a >= b { (a, b) } else { (b, a) };
    if hi == 0.0 {
        return 0.0;
    }
    let r = lo / hi;
    hi * (1.0 + r * r).sqrt()
}

/// In-place Gauss-Seidel SOR on a 1-px zero-padded interleaved `[r, g, b, 0]` `f32` grid (`stride = width + 2`).
/// Uses exact `f64` updates (`f64x2` for R/G, scalar `f64` for B) so every iteration matches the JS `Float32Array`
/// reference bit-for-bit without bounds checks or division by `width`.
#[no_mangle]
pub extern "C" fn harmonic_sor_solve(
    grid_rgba: *mut f32,
    stride: u32,
    padded_h: u32,
    pts_pad: *const u32,
    degs: *const u8,
    count: u32,
    iters: u32,
    omega: f64,
) -> i32 {
    if grid_rgba.is_null() || pts_pad.is_null() || degs.is_null() || !omega.is_finite() {
        return 1;
    }
    let stride_u = stride as usize;
    let ph_u = padded_h as usize;
    let count_u = count as usize;
    let iters_u = iters as usize;
    if stride_u < 3 || ph_u < 3 {
        return 1;
    }
    if count_u == 0 || iters_u == 0 {
        return 0;
    }
    let total_px = match stride_u.checked_mul(ph_u) {
        Some(v) => v,
        None => return 1,
    };
    if total_px.checked_mul(4).is_none() {
        return 1;
    }

    unsafe {
        for k in 0..count_u {
            let p = *pts_pad.add(k) as usize;
            let d = *degs.add(k);
            if p < stride_u || p + stride_u >= total_px || d == 0 || d > 4 {
                return 1;
            }
        }
        let stride4 = stride_u * 4;
        let omega_v = f64x2_splat(omega);
        let qtr_v = f64x2_splat(0.25);
        for _ in 0..iters_u {
            let mut prev_next = usize::MAX;
            let mut prev_v = f32x4_splat(0.0);
            for k in 0..count_u {
                let p = *pts_pad.add(k) as usize;
                let d = *degs.add(k);
                let ptr = grid_rgba.add(p * 4);
                let c = v128_load(ptr as *const v128);
                let n0 = if p == prev_next { prev_v } else { v128_load(ptr.sub(4) as *const v128) };
                let n1 = v128_load(ptr.add(4) as *const v128);
                let n2 = v128_load(ptr.sub(stride4) as *const v128);
                let n3 = v128_load(ptr.add(stride4) as *const v128);

                let c_rg = f64x2_promote_low_f32x4(c);
                let sum_rg = f64x2_add(
                    f64x2_add(
                        f64x2_add(f64x2_promote_low_f32x4(n0), f64x2_promote_low_f32x4(n1)),
                        f64x2_promote_low_f32x4(n2),
                    ),
                    f64x2_promote_low_f32x4(n3),
                );
                let c_b = f32x4_extract_lane::<2>(c) as f64;
                let sum_b = ((f32x4_extract_lane::<2>(n0) as f64 + f32x4_extract_lane::<2>(n1) as f64)
                    + f32x4_extract_lane::<2>(n2) as f64)
                    + f32x4_extract_lane::<2>(n3) as f64;

                let (avg_rg, avg_b) = if d == 4 {
                    // Exact IEEE-754 power-of-two multiply avoids 15-cycle f64 division on >99% of pixels.
                    (f64x2_mul(sum_rg, qtr_v), sum_b * 0.25)
                } else {
                    let df = d as f64;
                    (f64x2_div(sum_rg, f64x2_splat(df)), sum_b / df)
                };

                let next_rg = f64x2_add(c_rg, f64x2_mul(omega_v, f64x2_sub(avg_rg, c_rg)));
                let next_b = (c_b + omega * (avg_b - c_b)) as f32;

                let out_v = f32x4_replace_lane::<2>(f32x4_demote_f64x2_zero(next_rg), next_b);
                v128_store(ptr as *mut v128, out_v);
                prev_next = p + 1;
                prev_v = out_v;
            }
        }
    }
    0
}

const EXEMPLAR_PATCH_STRIDE: usize = 288; // 6 chunks * 3 channels * 16 bytes (covers 81 pixels + zero pad)

/// Packs `count` valid `(2*radius+1)^2` RGB patches (`radius == 4`, i.e. 9x9) into 16-byte-aligned
/// chunked planar layout (`[c0_R(16), c0_G(16), c0_B(16), ..., c5_R(16), c5_G(16), c5_B(16)]` per candidate).
#[no_mangle]
pub extern "C" fn exemplar_pack_patches(
    rgba: *const u8,
    width: u32,
    height: u32,
    vx: *const i32,
    vy: *const i32,
    count: u32,
    radius: u32,
    out_packed: *mut u8,
) -> i32 {
    if rgba.is_null() || vx.is_null() || vy.is_null() || out_packed.is_null() {
        return 1;
    }
    let r = radius as usize;
    let side = r * 2 + 1;
    let w = width as usize;
    let h = height as usize;
    let count_u = count as usize;
    if r == 0 || r > 4 || w < side || h < side || count_u == 0 {
        return 1;
    }
    if w.checked_mul(h).and_then(|n| n.checked_mul(4)).is_none()
        || count_u.checked_mul(EXEMPLAR_PATCH_STRIDE).is_none()
    {
        return 1;
    }
    let min_c = r as i32;
    let max_x = (w - 1 - r) as i32;
    let max_y = (h - 1 - r) as i32;
    let row_step = w * 4;
    unsafe {
        for k in 0..count_u {
            let sx = *vx.add(k);
            let sy = *vy.add(k);
            if sx < min_c || sx > max_x || sy < min_c || sy > max_y {
                return 1;
            }
            let dst = out_packed.add(k * EXEMPLAR_PATCH_STRIDE);
            // Zero tail chunk 5 (slots 80..95) so padding lanes stay deterministic.
            core::ptr::write_bytes(dst.add(5 * 48), 0, 48);

            let mut slot = 0usize;
            let mut row_ptr = rgba.add(((sy as usize - r) * w + (sx as usize - r)) * 4);
            let mut dy = 0usize;
            while dy < side {
                let mut p = row_ptr;
                let mut dx = 0usize;
                while dx < side {
                    let chunk_off = (slot >> 4) * 48 + (slot & 15);
                    *dst.add(chunk_off) = *p;
                    *dst.add(chunk_off + 16) = *p.add(1);
                    *dst.add(chunk_off + 32) = *p.add(2);
                    p = p.add(4);
                    slot += 1;
                    dx += 1;
                }
                row_ptr = row_ptr.add(row_step);
                dy += 1;
            }
        }
    }
    0
}

#[inline]
fn ssd_u8x16_masked(src: v128, tgt: v128, mask: v128) -> v128 {
    let diff = v128_and(u8x16_sub(u8x16_max(src, tgt), u8x16_min(src, tgt)), mask);
    let lo = i16x8_extend_low_u8x16(diff);
    let hi = i16x8_extend_high_u8x16(diff);
    i32x4_add(i32x4_dot_i16x8(lo, lo), i32x4_dot_i16x8(hi, hi))
}

#[inline]
fn hsum_i32x4(v: v128) -> i32 {
    let s1 = i32x4_add(v, i32x4_shuffle::<2, 3, 0, 1>(v, v));
    let s2 = i32x4_add(s1, i32x4_shuffle::<1, 0, 3, 2>(s1, s1));
    i32x4_extract_lane::<0>(s2)
}

/// Finds the lowest-cost candidate index in `0..count` matching the JS exemplar objective
/// `0.05 * Math.hypot(sx - tx, sy - ty) * kn + sum_{known} (dr^2 + dg^2 + db^2)` with strict `<`
/// tie-breaking and exact chunk-level early exit.
/// `active_offs` holds `num_active` byte offsets (`c * 48`, `c in 0..6`), and `active_chunks` holds
/// `num_active` 64-byte records `[mask(16), tgtR(16), tgtG(16), tgtB(16)]`. Returns `-1` on invalid args.
#[no_mangle]
pub extern "C" fn exemplar_best_patch(
    packed: *const u8,
    vx: *const i32,
    vy: *const i32,
    count: u32,
    tx: i32,
    ty: i32,
    active_offs: *const u32,
    active_chunks: *const u8,
    num_active: u32,
    kn: u32,
) -> i32 {
    if packed.is_null()
        || vx.is_null()
        || vy.is_null()
        || active_offs.is_null()
        || active_chunks.is_null()
        || count == 0
        || kn == 0
        || kn > 81
        || num_active == 0
        || num_active > 6
    {
        return -1;
    }
    let count_u = count as usize;
    let na = num_active as usize;
    if count_u > (i32::MAX as usize) || count_u.checked_mul(EXEMPLAR_PATCH_STRIDE).is_none() {
        return -1;
    }

    unsafe {
        for a in 0..na {
            let off = *active_offs.add(a) as usize;
            if off > 5 * 48 || off % 48 != 0 {
                return -1;
            }
        }
        let kn_f64 = kn as f64;
        let mut best_k: i32 = 0;
        let mut best_cost: f64 = f64::INFINITY;
        for k in 0..count_u {
            let dx = (*vx.add(k) - tx) as f64;
            let dy = (*vy.add(k) - ty) as f64;
            let dist_cost = (0.05 * js_hypot(dx, dy)) * kn_f64;
            if dist_cost >= best_cost {
                continue;
            }
            let rem = best_cost - dist_cost;
            let ssd_cap: i32 = if rem >= (i32::MAX as f64) {
                i32::MAX
            } else {
                (rem.ceil() as i32).saturating_add(1)
            };
            let base = packed.add(k * EXEMPLAR_PATCH_STRIDE);
            let mut ssd: i32 = 0;
            let mut a = 0usize;
            while a < na {
                let p = base.add(*active_offs.add(a) as usize);
                let cptr = active_chunks.add(a * 64);
                let m = v128_load(cptr as *const v128);
                let acc = i32x4_add(
                    i32x4_add(
                        ssd_u8x16_masked(v128_load(p as *const v128), v128_load(cptr.add(16) as *const v128), m),
                        ssd_u8x16_masked(v128_load(p.add(16) as *const v128), v128_load(cptr.add(32) as *const v128), m),
                    ),
                    ssd_u8x16_masked(v128_load(p.add(32) as *const v128), v128_load(cptr.add(48) as *const v128), m),
                );
                ssd += hsum_i32x4(acc);
                if ssd >= ssd_cap {
                    break;
                }
                a += 1;
            }
            if a == na {
                let cost = dist_cost + (ssd as f64);
                if cost < best_cost {
                    best_cost = cost;
                    best_k = k as i32;
                }
            }
        }
        best_k
    }
}

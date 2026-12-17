//! Clean-room tiled Ratio-Corrected Demosaicing (RCD) for 2x2 Bayer mosaics.
//!
//! Operates on cache-resident 128x128 tiles with a 10-pixel parity-preserving halo (~415 KB total
//! working set regardless of image megapixels), so peak WASM memory stays identical to bilinear
//! even at 24 MP+ and output is tile-seam invariant.
//!
//! Pipeline per tile (all inputs scaled by `1 / max_wb` into `[0.0, 1.0]`, with `max_wb` folded
//! into the camera-to-sRGB colour matrix):
//! 1. Directional vertical/horizontal variance discriminant (`vh_dir`), combining same-channel
//!    higher-order differences with bias-cancelled cross-channel differences at R/B sites, then
//!    3x3 Gaussian smoothing to suppress isolated zipper flips.
//! 2. Ratio-corrected Green interpolation at R/B sites using 4 one-sided (N/S/W/E) gradients and
//!    bounded local colour ratios (`G_local / C_local`), eliminating false-green overshoot on
//!    saturated colour edges while preserving full Nyquist detail on neutral zone plates.
//! 3. Diagonal P/Q (45° / 135°) colour-difference interpolation for the opposite primary channel
//!    (`R` at `B` sites and `B` at `R` sites) with 4 one-sided diagonal (NW/NE/SW/SE) weights.
//! 4. Orthogonal directional colour-difference interpolation for `R` and `B` at `G` sites guided
//!    by `vh_dir` and 4 one-sided cardinal gradients, fused with camera-to-sRGB matrix and sRGB LUT.

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
use core::arch::wasm32::*;
use crate::{f32_to_f16_nonneg, normalize_bayer_row, write_linear_f16_pixel, write_rgb_pixel, PhaseNorm, F16_ONE, SRGB_STEPS};
use rawloader::RawImage;

const TILE: usize = 128;
const HALO: usize = 10;
const MAX_DIM: usize = TILE + 2 * HALO;
const MAX_PIXELS: usize = MAX_DIM * MAX_DIM;

#[inline(always)]
fn mirror_index(mut i: isize, n: usize) -> usize {
    let last = (n - 1) as isize;
    while i < 0 || i > last {
        if i < 0 {
            i = -i;
        }
        if i > last {
            i = 2 * last - i;
        }
    }
    i as usize
}

/// Loads 4 f32 values spaced by stride 2 starting at `ptr`: `[ptr[0], ptr[2], ptr[4], ptr[6]]`.
#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline(always)]
unsafe fn load_even4(ptr: *const f32) -> v128 {
    let lo = v128_load(ptr as *const v128);
    let hi = v128_load(ptr.add(4) as *const v128);
    i32x4_shuffle::<0, 2, 4, 6>(lo, hi)
}

/// Fills a `(tile_h + 2*HALO) x (tile_w + 2*HALO)` Bayer tile into `cfa` (row stride `tw`),
/// using SIMD row normalization for interior spans and parity-preserving mirror reflection at
/// true image borders.
#[allow(clippy::too_many_arguments)]
fn fill_tile_cfa(
    data: &[u16],
    w: usize,
    h: usize,
    top: usize,
    left: usize,
    full_w: usize,
    y0: usize,
    x0: usize,
    tw: usize,
    th: usize,
    phases: &[[PhaseNorm; 2]; 2],
    cfa: &mut [f32],
) {
    let x_start = x0 as isize - HALO as isize;
    let x_end = x_start + tw as isize;
    let fast_x = x_start >= 0 && (x_end as usize) <= w;

    for ty in 0..th {
        let sy_raw = y0 as isize + ty as isize - HALO as isize;
        let sy = if sy_raw >= 0 && (sy_raw as usize) < h {
            sy_raw as usize
        } else {
            mirror_index(sy_raw, h)
        };
        let py = sy & 1;
        let p0 = phases[py][0];
        let p1 = phases[py][1];
        let row_base = (top + sy) * full_w + left;
        let dst_row = &mut cfa[ty * tw..(ty + 1) * tw];

        if fast_x {
            // x_start is even because x0 and HALO are both even, so phase 0 aligns with tx = 0.
            let sx0 = x_start as usize;
            normalize_bayer_row(&data[row_base + sx0..row_base + sx0 + tw], dst_row, p0, p1);
        } else {
            let src_row = &data[row_base..row_base + w];
            for (tx, out_px) in dst_row.iter_mut().enumerate() {
                let sx_raw = x_start + tx as isize;
                let sx = if sx_raw >= 0 && (sx_raw as usize) < w {
                    sx_raw as usize
                } else {
                    mirror_index(sx_raw, w)
                };
                let p = if (sx & 1) == 0 { p0 } else { p1 };
                *out_px = ((src_row[sx] as f32 - p.black) / p.range).clamp(0.0, 1.0) * p.wb;
            }
        }
    }
}

/// Pass 1a + 1b: compute vertical vs horizontal directional weight `vh_dir` in `[0.0, 1.0]`.
/// High `vh_dir` (near 1.0) indicates strong vertical variation -> prefer horizontal interpolation.
/// Low `vh_dir` (near 0.0) indicates strong horizontal variation -> prefer vertical interpolation.
fn compute_vh_dir(
    cfa: &[f32],
    vh_raw: &mut [f32],
    vh_dir: &mut [f32],
    tw: usize,
    th: usize,
    rgb_c: &[[usize; 2]; 2],
) {
    let s = tw;
    let s2 = 2 * s;
    let s3 = 3 * s;
    let eps = 1e-10f32;
    assert!(cfa.len() >= tw * th && vh_raw.len() >= tw * th && vh_dir.len() >= tw * th);

    unsafe {
        let cp = cfa.as_ptr();
        let rp = vh_raw.as_mut_ptr();
        for ty in 3..(th - 3) {
            let g_even = rgb_c[ty & 1][0] == 1;
            let row = ty * s;
            let mut tx = 3usize;

            #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
            {
                let v_two = f32x4_splat(2.0);
                let v_three = f32x4_splat(3.0);
                let v_four = f32x4_splat(4.0);
                let v_quarter = f32x4_splat(0.25);
                let v_eps = f32x4_splat(eps);
                let v_eps2 = f32x4_splat(2.0 * eps);
                // tx starts at 3 (odd), so lanes (0, 2) are odd and lanes (1, 3) are even.
                let cross_w = if g_even {
                    f32x4(4.0, 0.0, 4.0, 0.0)
                } else {
                    f32x4(0.0, 4.0, 0.0, 4.0)
                };

                while tx + 4 <= tw - 3 {
                    let idx = row + tx;
                    let c = v128_load(cp.add(idx) as *const v128);

                    let c_n1 = v128_load(cp.add(idx - s) as *const v128);
                    let c_s1 = v128_load(cp.add(idx + s) as *const v128);
                    let c_n2 = v128_load(cp.add(idx - s2) as *const v128);
                    let c_s2 = v128_load(cp.add(idx + s2) as *const v128);
                    let c_n3 = v128_load(cp.add(idx - s3) as *const v128);
                    let c_s3 = v128_load(cp.add(idx + s3) as *const v128);

                    let c_w1 = v128_load(cp.add(idx - 1) as *const v128);
                    let c_e1 = v128_load(cp.add(idx + 1) as *const v128);
                    let c_w2 = v128_load(cp.add(idx - 2) as *const v128);
                    let c_e2 = v128_load(cp.add(idx + 2) as *const v128);
                    let c_w3 = v128_load(cp.add(idx - 3) as *const v128);
                    let c_e3 = v128_load(cp.add(idx + 3) as *const v128);

                    let v_d1 = f32x4_sub(c_n1, c_s1);
                    let h_d1 = f32x4_sub(c_w1, c_e1);
                    let two_c = f32x4_mul(v_two, c);
                    let v_d2 = f32x4_add(f32x4_sub(c_n2, two_c), c_s2);
                    let h_d2 = f32x4_add(f32x4_sub(c_w2, two_c), c_e2);
                    let v_hp = f32x4_add(f32x4_mul(v_three, v_d1), f32x4_sub(c_s3, c_n3));
                    let h_hp = f32x4_add(f32x4_mul(v_three, h_d1), f32x4_sub(c_e3, c_w3));

                    let tl = v128_load(cp.add(idx - s - 1) as *const v128);
                    let tr = v128_load(cp.add(idx - s + 1) as *const v128);
                    let bl = v128_load(cp.add(idx + s - 1) as *const v128);
                    let br = v128_load(cp.add(idx + s + 1) as *const v128);

                    let v_fl_l = f32x4_sub(tl, bl);
                    let v_fl_r = f32x4_sub(tr, br);
                    let h_fl_t = f32x4_sub(tl, tr);
                    let h_fl_b = f32x4_sub(bl, br);

                    let mut v_stat = f32x4_add(
                        f32x4_add(
                            f32x4_mul(v_four, f32x4_mul(v_d1, v_d1)),
                            f32x4_mul(v_two, f32x4_mul(v_d2, v_d2)),
                        ),
                        f32x4_add(
                            f32x4_mul(v_quarter, f32x4_mul(v_hp, v_hp)),
                            f32x4_mul(v_two, f32x4_add(f32x4_mul(v_fl_l, v_fl_l), f32x4_mul(v_fl_r, v_fl_r))),
                        ),
                    );
                    let mut h_stat = f32x4_add(
                        f32x4_add(
                            f32x4_mul(v_four, f32x4_mul(h_d1, h_d1)),
                            f32x4_mul(v_two, f32x4_mul(h_d2, h_d2)),
                        ),
                        f32x4_add(
                            f32x4_mul(v_quarter, f32x4_mul(h_hp, h_hp)),
                            f32x4_mul(v_two, f32x4_add(f32x4_mul(h_fl_t, h_fl_t), f32x4_mul(h_fl_b, h_fl_b))),
                        ),
                    );

                    // Bias-cancelled cross-channel term masked to non-green lanes only.
                    let vc = f32x4_abs(f32x4_sub(f32x4_add(c_n1, c_s1), two_c));
                    let hc = f32x4_abs(f32x4_sub(f32x4_add(c_w1, c_e1), two_c));
                    let iso = f32x4_pmin(vc, hc);
                    let dv = f32x4_sub(vc, iso);
                    let dh = f32x4_sub(hc, iso);
                    v_stat = f32x4_add(v_stat, f32x4_mul(cross_w, f32x4_mul(dv, dv)));
                    h_stat = f32x4_add(h_stat, f32x4_mul(cross_w, f32x4_mul(dh, dh)));

                    let vs2 = f32x4_mul(v_stat, v_stat);
                    let hs2 = f32x4_mul(h_stat, h_stat);
                    let vh = f32x4_div(f32x4_add(vs2, v_eps), f32x4_add(f32x4_add(vs2, hs2), v_eps2));
                    v128_store(rp.add(idx) as *mut v128, vh);
                    tx += 4;
                }
            }

            while tx < tw - 3 {
                let idx = row + tx;
                let c = *cp.add(idx);

                let c_n1 = *cp.add(idx - s);
                let c_s1 = *cp.add(idx + s);
                let c_n2 = *cp.add(idx - s2);
                let c_s2 = *cp.add(idx + s2);
                let c_n3 = *cp.add(idx - s3);
                let c_s3 = *cp.add(idx + s3);

                let c_w1 = *cp.add(idx - 1);
                let c_e1 = *cp.add(idx + 1);
                let c_w2 = *cp.add(idx - 2);
                let c_e2 = *cp.add(idx + 2);
                let c_w3 = *cp.add(idx - 3);
                let c_e3 = *cp.add(idx + 3);

                let v_d1 = c_n1 - c_s1;
                let h_d1 = c_w1 - c_e1;
                let v_d2 = c_n2 - 2.0 * c + c_s2;
                let h_d2 = c_w2 - 2.0 * c + c_e2;
                let v_hp = 3.0 * v_d1 + (c_s3 - c_n3);
                let h_hp = 3.0 * h_d1 + (c_e3 - c_w3);

                let v_fl_l = *cp.add(idx - s - 1) - *cp.add(idx + s - 1);
                let v_fl_r = *cp.add(idx - s + 1) - *cp.add(idx + s + 1);
                let h_fl_t = *cp.add(idx - s - 1) - *cp.add(idx - s + 1);
                let h_fl_b = *cp.add(idx + s - 1) - *cp.add(idx + s + 1);

                let mut v_stat = 4.0 * v_d1 * v_d1
                    + 2.0 * v_d2 * v_d2
                    + 0.25 * v_hp * v_hp
                    + 2.0 * (v_fl_l * v_fl_l + v_fl_r * v_fl_r);
                let mut h_stat = 4.0 * h_d1 * h_d1
                    + 2.0 * h_d2 * h_d2
                    + 0.25 * h_hp * h_hp
                    + 2.0 * (h_fl_t * h_fl_t + h_fl_b * h_fl_b);

                let is_green = ((tx & 1) == 0) == g_even;
                if !is_green {
                    let vc = (c_n1 + c_s1 - 2.0 * c).abs();
                    let hc = (c_w1 + c_e1 - 2.0 * c).abs();
                    let iso = vc.min(hc);
                    let dv = vc - iso;
                    let dh = hc - iso;
                    v_stat += 4.0 * dv * dv;
                    h_stat += 4.0 * dh * dh;
                }

                let vs2 = v_stat * v_stat;
                let hs2 = h_stat * h_stat;
                *rp.add(idx) = (vs2 + eps) / (vs2 + hs2 + 2.0 * eps);
                tx += 1;
            }
        }

        // Pass 1b: 3x3 Gaussian smoothing of vh_raw into vh_dir to suppress isolated zipper flips.
        let dp = vh_dir.as_mut_ptr();
        for ty in 4..(th - 4) {
            let row = ty * s;
            let mut tx = 4usize;

            #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
            {
                let v_two = f32x4_splat(2.0);
                let v_four = f32x4_splat(4.0);
                let v_norm = f32x4_splat(0.0625);
                while tx + 4 <= tw - 4 {
                    let idx = row + tx;
                    let top = f32x4_add(
                        f32x4_add(
                            v128_load(rp.add(idx - s - 1) as *const v128),
                            v128_load(rp.add(idx - s + 1) as *const v128),
                        ),
                        f32x4_mul(v_two, v128_load(rp.add(idx - s) as *const v128)),
                    );
                    let mid = f32x4_add(
                        f32x4_mul(
                            v_two,
                            f32x4_add(
                                v128_load(rp.add(idx - 1) as *const v128),
                                v128_load(rp.add(idx + 1) as *const v128),
                            ),
                        ),
                        f32x4_mul(v_four, v128_load(rp.add(idx) as *const v128)),
                    );
                    let bot = f32x4_add(
                        f32x4_add(
                            v128_load(rp.add(idx + s - 1) as *const v128),
                            v128_load(rp.add(idx + s + 1) as *const v128),
                        ),
                        f32x4_mul(v_two, v128_load(rp.add(idx + s) as *const v128)),
                    );
                    v128_store(
                        dp.add(idx) as *mut v128,
                        f32x4_mul(f32x4_add(f32x4_add(top, mid), bot), v_norm),
                    );
                    tx += 4;
                }
            }

            while tx < tw - 4 {
                let idx = row + tx;
                let sum = *rp.add(idx - s - 1)
                    + 2.0 * *rp.add(idx - s)
                    + *rp.add(idx - s + 1)
                    + 2.0 * *rp.add(idx - 1)
                    + 4.0 * *rp.add(idx)
                    + 2.0 * *rp.add(idx + 1)
                    + *rp.add(idx + s - 1)
                    + 2.0 * *rp.add(idx + s)
                    + *rp.add(idx + s + 1);
                *dp.add(idx) = sum * 0.0625;
                tx += 1;
            }
        }
    }
}

/// Pass 2: ratio-corrected Green interpolation at all R and B sites in `4..(th-4) x 4..(tw-4)`.
fn interpolate_green(
    cfa: &[f32],
    vh_dir: &[f32],
    g: &mut [f32],
    tw: usize,
    th: usize,
    rgb_c: &[[usize; 2]; 2],
    max_g: f32,
) {
    // Copy native Green sites in one bulk pass; loop below writes only non-Green sites.
    g[..tw * th].copy_from_slice(&cfa[..tw * th]);

    let s = tw;
    let s2 = 2 * s;
    let s3 = 3 * s;
    let eps = 1e-6f32;
    let ratio_eps = 1e-4f32;
    assert!(cfa.len() >= tw * th && vh_dir.len() >= tw * th && g.len() >= tw * th);

    unsafe {
        let cp = cfa.as_ptr();
        let vp = vh_dir.as_ptr();
        let gp = g.as_mut_ptr();

        for ty in 4..(th - 4) {
            let g_even = rgb_c[ty & 1][0] == 1;
            let tx0 = if g_even { 5 } else { 4 };
            let row = ty * s;
            let mut tx = tx0;

            #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
            {
                let v_eps = f32x4_splat(eps);
                let v_reps = f32x4_splat(ratio_eps);
                let v_half = f32x4_splat(0.5);
                let v_lin = f32x4_splat(0.2);
                let v_zero = f32x4_splat(0.0);
                let v_one = f32x4_splat(1.0);
                let v_rmax = f32x4_splat(1.25);
                let v_max_g = f32x4_splat(max_g);

                // Each SIMD iteration updates 4 non-green pixels at tx, tx+2, tx+4, tx+6
                // (needs reads up to tx + 6 + 3 = tx + 9, and load_even4 reads up to +7 from ptr).
                while tx + 8 <= tw - 4 {
                    let idx = row + tx;
                    let c = load_even4(cp.add(idx));
                    let g_n_nb = load_even4(cp.add(idx - s));
                    let g_s_nb = load_even4(cp.add(idx + s));
                    let g_w_nb = load_even4(cp.add(idx - 1));
                    let g_e_nb = load_even4(cp.add(idx + 1));

                    let c_n2 = load_even4(cp.add(idx - s2));
                    let c_s2 = load_even4(cp.add(idx + s2));
                    let c_w2 = load_even4(cp.add(idx - 2));
                    let c_e2 = load_even4(cp.add(idx + 2));

                    let g_n3 = load_even4(cp.add(idx - s3));
                    let g_s3 = load_even4(cp.add(idx + s3));
                    let g_w3 = load_even4(cp.add(idx - 3));
                    let g_e3 = load_even4(cp.add(idx + 3));

                    let n_raw = f32x4_add(f32x4_abs(f32x4_sub(c, c_n2)), f32x4_abs(f32x4_sub(g_n_nb, g_n3)));
                    let s_raw = f32x4_add(f32x4_abs(f32x4_sub(c, c_s2)), f32x4_abs(f32x4_sub(g_s_nb, g_s3)));
                    let w_raw = f32x4_add(f32x4_abs(f32x4_sub(c, c_w2)), f32x4_abs(f32x4_sub(g_w_nb, g_w3)));
                    let e_raw = f32x4_add(f32x4_abs(f32x4_sub(c, c_e2)), f32x4_abs(f32x4_sub(g_e_nb, g_e3)));

                    let n_grad = f32x4_add(v_eps, f32x4_mul(n_raw, f32x4_add(n_raw, v_lin)));
                    let s_grad = f32x4_add(v_eps, f32x4_mul(s_raw, f32x4_add(s_raw, v_lin)));
                    let w_grad = f32x4_add(v_eps, f32x4_mul(w_raw, f32x4_add(w_raw, v_lin)));
                    let e_grad = f32x4_add(v_eps, f32x4_mul(e_raw, f32x4_add(e_raw, v_lin)));

                    let rn = f32x4_pmin(
                        v_rmax,
                        f32x4_pmax(v_zero, f32x4_div(g_n_nb, f32x4_add(f32x4_mul(v_half, f32x4_add(c, c_n2)), v_reps))),
                    );
                    let rs = f32x4_pmin(
                        v_rmax,
                        f32x4_pmax(v_zero, f32x4_div(g_s_nb, f32x4_add(f32x4_mul(v_half, f32x4_add(c, c_s2)), v_reps))),
                    );
                    let rw = f32x4_pmin(
                        v_rmax,
                        f32x4_pmax(v_zero, f32x4_div(g_w_nb, f32x4_add(f32x4_mul(v_half, f32x4_add(c, c_w2)), v_reps))),
                    );
                    let re = f32x4_pmin(
                        v_rmax,
                        f32x4_pmax(v_zero, f32x4_div(g_e_nb, f32x4_add(f32x4_mul(v_half, f32x4_add(c, c_e2)), v_reps))),
                    );

                    let g_n = f32x4_add(g_n_nb, f32x4_mul(f32x4_mul(v_half, f32x4_sub(c, c_n2)), rn));
                    let g_s = f32x4_add(g_s_nb, f32x4_mul(f32x4_mul(v_half, f32x4_sub(c, c_s2)), rs));
                    let g_w = f32x4_add(g_w_nb, f32x4_mul(f32x4_mul(v_half, f32x4_sub(c, c_w2)), rw));
                    let g_e = f32x4_add(g_e_nb, f32x4_mul(f32x4_mul(v_half, f32x4_sub(c, c_e2)), re));

                    let g_v = f32x4_div(f32x4_add(f32x4_mul(s_grad, g_n), f32x4_mul(n_grad, g_s)), f32x4_add(n_grad, s_grad));
                    let g_h = f32x4_div(f32x4_add(f32x4_mul(e_grad, g_w), f32x4_mul(w_grad, g_e)), f32x4_add(w_grad, e_grad));

                    let vh = load_even4(vp.add(idx));
                    let est = f32x4_add(f32x4_mul(vh, g_h), f32x4_mul(f32x4_sub(v_one, vh), g_v));
                    let clamped = f32x4_pmin(v_max_g, f32x4_pmax(v_zero, est));

                    *gp.add(idx) = f32x4_extract_lane::<0>(clamped);
                    *gp.add(idx + 2) = f32x4_extract_lane::<1>(clamped);
                    *gp.add(idx + 4) = f32x4_extract_lane::<2>(clamped);
                    *gp.add(idx + 6) = f32x4_extract_lane::<3>(clamped);

                    tx += 8;
                }
            }

            while tx < tw - 4 {
                let idx = row + tx;
                let c = *cp.add(idx);

                let g_n_nb = *cp.add(idx - s);
                let g_s_nb = *cp.add(idx + s);
                let g_w_nb = *cp.add(idx - 1);
                let g_e_nb = *cp.add(idx + 1);

                let c_n2 = *cp.add(idx - s2);
                let c_s2 = *cp.add(idx + s2);
                let c_w2 = *cp.add(idx - 2);
                let c_e2 = *cp.add(idx + 2);

                let n_raw = (c - c_n2).abs() + (g_n_nb - *cp.add(idx - s3)).abs();
                let s_raw = (c - c_s2).abs() + (g_s_nb - *cp.add(idx + s3)).abs();
                let w_raw = (c - c_w2).abs() + (g_w_nb - *cp.add(idx - 3)).abs();
                let e_raw = (c - c_e2).abs() + (g_e_nb - *cp.add(idx + 3)).abs();

                let n_grad = eps + n_raw * (n_raw + 0.2);
                let s_grad = eps + s_raw * (s_raw + 0.2);
                let w_grad = eps + w_raw * (w_raw + 0.2);
                let e_grad = eps + e_raw * (e_raw + 0.2);

                let ratio_n = (g_n_nb / (0.5 * (c + c_n2) + ratio_eps)).clamp(0.0, 1.25);
                let ratio_s = (g_s_nb / (0.5 * (c + c_s2) + ratio_eps)).clamp(0.0, 1.25);
                let ratio_w = (g_w_nb / (0.5 * (c + c_w2) + ratio_eps)).clamp(0.0, 1.25);
                let ratio_e = (g_e_nb / (0.5 * (c + c_e2) + ratio_eps)).clamp(0.0, 1.25);

                let g_n = g_n_nb + 0.5 * (c - c_n2) * ratio_n;
                let g_s = g_s_nb + 0.5 * (c - c_s2) * ratio_s;
                let g_w = g_w_nb + 0.5 * (c - c_w2) * ratio_w;
                let g_e = g_e_nb + 0.5 * (c - c_e2) * ratio_e;

                let g_v = (s_grad * g_n + n_grad * g_s) / (n_grad + s_grad);
                let g_h = (e_grad * g_w + w_grad * g_e) / (w_grad + e_grad);

                let vh = *vp.add(idx);
                let est = vh * g_h + (1.0 - vh) * g_v;
                *gp.add(idx) = est.clamp(0.0, max_g);

                tx += 2;
            }
        }
    }
}

/// Pass 3: diagonal P/Q colour-difference interpolation for `R` at `B` sites and `B` at `R` sites
/// in `6..(th-6) x 6..(tw-6)`. Stores the reconstructed opposite channel into `opp[idx]`.
fn interpolate_diagonal_chroma(
    cfa: &[f32],
    g: &[f32],
    opp: &mut [f32],
    tw: usize,
    th: usize,
    rgb_c: &[[usize; 2]; 2],
    max_ch: [f32; 3],
) {
    let s = tw;
    let s2 = 2 * s;
    let eps = 1e-6f32;
    let pq_eps = 1e-10f32;
    assert!(cfa.len() >= tw * th && g.len() >= tw * th && opp.len() >= tw * th);

    unsafe {
        let cp = cfa.as_ptr();
        let gp = g.as_ptr();
        let op = opp.as_mut_ptr();

        for ty in 6..(th - 6) {
            let g_even = rgb_c[ty & 1][0] == 1;
            let row_is_r = rgb_c[ty & 1][0] == 0 || rgb_c[ty & 1][1] == 0;
            let max_opp = if row_is_r { max_ch[2] } else { max_ch[0] };
            let tx0 = if g_even { 7 } else { 6 };
            let row = ty * s;
            let mut tx = tx0;

            #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
            {
                let v_two = f32x4_splat(2.0);
                let v_four = f32x4_splat(4.0);
                let v_one = f32x4_splat(1.0);
                let v_zero = f32x4_splat(0.0);
                let v_eps = f32x4_splat(eps);
                let v_pq_eps = f32x4_splat(pq_eps);
                let v_pq_eps2 = f32x4_splat(2.0 * pq_eps);
                let v_max_opp = f32x4_splat(max_opp);

                while tx + 8 <= tw - 6 {
                    let idx = row + tx;
                    let c = load_even4(cp.add(idx));
                    let gc = load_even4(gp.add(idx));
                    let two_c = f32x4_mul(v_two, c);
                    let two_gc = f32x4_mul(v_two, gc);

                    let g_nw = load_even4(gp.add(idx - s - 1));
                    let g_ne = load_even4(gp.add(idx - s + 1));
                    let g_sw = load_even4(gp.add(idx + s - 1));
                    let g_se = load_even4(gp.add(idx + s + 1));

                    let cd_nw = f32x4_sub(load_even4(cp.add(idx - s - 1)), g_nw);
                    let cd_ne = f32x4_sub(load_even4(cp.add(idx - s + 1)), g_ne);
                    let cd_sw = f32x4_sub(load_even4(cp.add(idx + s - 1)), g_sw);
                    let cd_se = f32x4_sub(load_even4(cp.add(idx + s + 1)), g_se);

                    let c_nw2 = load_even4(cp.add(idx - s2 - 2));
                    let c_ne2 = load_even4(cp.add(idx - s2 + 2));
                    let c_sw2 = load_even4(cp.add(idx + s2 - 2));
                    let c_se2 = load_even4(cp.add(idx + s2 + 2));

                    let g_nw2 = load_even4(gp.add(idx - s2 - 2));
                    let g_ne2 = load_even4(gp.add(idx - s2 + 2));
                    let g_sw2 = load_even4(gp.add(idx + s2 - 2));
                    let g_se2 = load_even4(gp.add(idx + s2 + 2));

                    let p_cd = f32x4_sub(cd_ne, cd_sw);
                    let q_cd = f32x4_sub(cd_nw, cd_se);
                    let p_g1 = f32x4_sub(g_ne, g_sw);
                    let q_g1 = f32x4_sub(g_nw, g_se);
                    let p_g2 = f32x4_add(f32x4_sub(g_ne, two_gc), g_sw);
                    let q_g2 = f32x4_add(f32x4_sub(g_nw, two_gc), g_se);
                    let p_c2 = f32x4_add(f32x4_sub(c_ne2, two_c), c_sw2);
                    let q_c2 = f32x4_add(f32x4_sub(c_nw2, two_c), c_se2);

                    let p_stat = f32x4_add(
                        f32x4_add(
                            f32x4_mul(v_four, f32x4_mul(p_cd, p_cd)),
                            f32x4_mul(v_two, f32x4_mul(p_g1, p_g1)),
                        ),
                        f32x4_add(f32x4_mul(v_two, f32x4_mul(p_g2, p_g2)), f32x4_mul(p_c2, p_c2)),
                    );
                    let q_stat = f32x4_add(
                        f32x4_add(
                            f32x4_mul(v_four, f32x4_mul(q_cd, q_cd)),
                            f32x4_mul(v_two, f32x4_mul(q_g1, q_g1)),
                        ),
                        f32x4_add(f32x4_mul(v_two, f32x4_mul(q_g2, q_g2)), f32x4_mul(q_c2, q_c2)),
                    );
                    let ps2 = f32x4_mul(p_stat, p_stat);
                    let qs2 = f32x4_mul(q_stat, q_stat);
                    let pq_dir = f32x4_div(f32x4_add(ps2, v_pq_eps), f32x4_add(f32x4_add(ps2, qs2), v_pq_eps2));

                    let ne_raw = f32x4_add(
                        f32x4_add(f32x4_abs(f32x4_sub(gc, g_ne)), f32x4_abs(f32x4_sub(g_ne, g_ne2))),
                        f32x4_abs(f32x4_sub(c, c_ne2)),
                    );
                    let sw_raw = f32x4_add(
                        f32x4_add(f32x4_abs(f32x4_sub(gc, g_sw)), f32x4_abs(f32x4_sub(g_sw, g_sw2))),
                        f32x4_abs(f32x4_sub(c, c_sw2)),
                    );
                    let nw_raw = f32x4_add(
                        f32x4_add(f32x4_abs(f32x4_sub(gc, g_nw)), f32x4_abs(f32x4_sub(g_nw, g_nw2))),
                        f32x4_abs(f32x4_sub(c, c_nw2)),
                    );
                    let se_raw = f32x4_add(
                        f32x4_add(f32x4_abs(f32x4_sub(gc, g_se)), f32x4_abs(f32x4_sub(g_se, g_se2))),
                        f32x4_abs(f32x4_sub(c, c_se2)),
                    );

                    let ne_g = f32x4_add(v_eps, f32x4_mul(ne_raw, ne_raw));
                    let sw_g = f32x4_add(v_eps, f32x4_mul(sw_raw, sw_raw));
                    let nw_g = f32x4_add(v_eps, f32x4_mul(nw_raw, nw_raw));
                    let se_g = f32x4_add(v_eps, f32x4_mul(se_raw, se_raw));

                    let cd_p = f32x4_div(f32x4_add(f32x4_mul(sw_g, cd_ne), f32x4_mul(ne_g, cd_sw)), f32x4_add(ne_g, sw_g));
                    let cd_q = f32x4_div(f32x4_add(f32x4_mul(se_g, cd_nw), f32x4_mul(nw_g, cd_se)), f32x4_add(nw_g, se_g));

                    let cd = f32x4_add(f32x4_mul(pq_dir, cd_q), f32x4_mul(f32x4_sub(v_one, pq_dir), cd_p));
                    let val = f32x4_pmin(v_max_opp, f32x4_pmax(v_zero, f32x4_add(gc, cd)));

                    *op.add(idx) = f32x4_extract_lane::<0>(val);
                    *op.add(idx + 2) = f32x4_extract_lane::<1>(val);
                    *op.add(idx + 4) = f32x4_extract_lane::<2>(val);
                    *op.add(idx + 6) = f32x4_extract_lane::<3>(val);

                    tx += 8;
                }
            }

            while tx < tw - 6 {
                let idx = row + tx;
                let c = *cp.add(idx);
                let gc = *gp.add(idx);

                let idx_nw = idx - s - 1;
                let idx_ne = idx - s + 1;
                let idx_sw = idx + s - 1;
                let idx_se = idx + s + 1;

                let g_nw = *gp.add(idx_nw);
                let g_ne = *gp.add(idx_ne);
                let g_sw = *gp.add(idx_sw);
                let g_se = *gp.add(idx_se);

                let cd_nw = *cp.add(idx_nw) - g_nw;
                let cd_ne = *cp.add(idx_ne) - g_ne;
                let cd_sw = *cp.add(idx_sw) - g_sw;
                let cd_se = *cp.add(idx_se) - g_se;

                let c_nw2 = *cp.add(idx - s2 - 2);
                let c_ne2 = *cp.add(idx - s2 + 2);
                let c_sw2 = *cp.add(idx + s2 - 2);
                let c_se2 = *cp.add(idx + s2 + 2);

                let g_nw2 = *gp.add(idx - s2 - 2);
                let g_ne2 = *gp.add(idx - s2 + 2);
                let g_sw2 = *gp.add(idx + s2 - 2);
                let g_se2 = *gp.add(idx + s2 + 2);

                let p_cd = cd_ne - cd_sw;
                let q_cd = cd_nw - cd_se;
                let p_g1 = g_ne - g_sw;
                let q_g1 = g_nw - g_se;
                let p_g2 = g_ne - 2.0 * gc + g_sw;
                let q_g2 = g_nw - 2.0 * gc + g_se;
                let p_c2 = c_ne2 - 2.0 * c + c_sw2;
                let q_c2 = c_nw2 - 2.0 * c + c_se2;

                let p_stat = 4.0 * p_cd * p_cd + 2.0 * p_g1 * p_g1 + 2.0 * p_g2 * p_g2 + p_c2 * p_c2;
                let q_stat = 4.0 * q_cd * q_cd + 2.0 * q_g1 * q_g1 + 2.0 * q_g2 * q_g2 + q_c2 * q_c2;
                let ps2 = p_stat * p_stat;
                let qs2 = q_stat * q_stat;
                let pq_dir = (ps2 + pq_eps) / (ps2 + qs2 + 2.0 * pq_eps);

                let ne_raw = (gc - g_ne).abs() + (g_ne - g_ne2).abs() + (c - c_ne2).abs();
                let sw_raw = (gc - g_sw).abs() + (g_sw - g_sw2).abs() + (c - c_sw2).abs();
                let nw_raw = (gc - g_nw).abs() + (g_nw - g_nw2).abs() + (c - c_nw2).abs();
                let se_raw = (gc - g_se).abs() + (g_se - g_se2).abs() + (c - c_se2).abs();

                let ne_g = eps + ne_raw * ne_raw;
                let sw_g = eps + sw_raw * sw_raw;
                let nw_g = eps + nw_raw * nw_raw;
                let se_g = eps + se_raw * se_raw;

                let cd_p = (sw_g * cd_ne + ne_g * cd_sw) / (ne_g + sw_g);
                let cd_q = (se_g * cd_nw + nw_g * cd_se) / (nw_g + se_g);

                let cd = pq_dir * cd_q + (1.0 - pq_dir) * cd_p;
                *op.add(idx) = (gc + cd).clamp(0.0, max_opp);

                tx += 2;
            }
        }
    }
}

/// Pass 4 + colour matrix + sRGB LUT: resolves the tile interior `HALO..HALO+tile_h x HALO..HALO+tile_w`
/// into an RGBA8 buffer (`tile_rgba`, stride `tile_w * 4`).
#[allow(clippy::too_many_arguments)]
fn resolve_tile_rgba<const LINEAR_F16: bool>(
    cfa: &[f32],
    g: &[f32],
    opp: &[f32],
    vh_dir: &[f32],
    tw: usize,
    tile_w: usize,
    tile_h: usize,
    rgb_c: &[[usize; 2]; 2],
    max_ch: [f32; 3],
    scaled_matrix: &[[f32; 3]; 3],
    table: &[u8; SRGB_STEPS + 1],
    tile_rgba: &mut [u8],
) {
    let s = tw;
    let s2 = 2 * s;
    let s3 = 3 * s;
    let eps = 1e-6f32;
    let max_r = max_ch[0];
    let max_b = max_ch[2];
    assert!(tile_rgba.len() >= tile_w * tile_h * 4);

    unsafe {
        let cp = cfa.as_ptr();
        let gp = g.as_ptr();
        let op = opp.as_ptr();
        let vp = vh_dir.as_ptr();

        #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
        let tp = table.as_ptr();
        #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
        let (m00, m01, m02, m10, m11, m12, m20, m21, m22) = (
            f32x4_splat(scaled_matrix[0][0]),
            f32x4_splat(scaled_matrix[0][1]),
            f32x4_splat(scaled_matrix[0][2]),
            f32x4_splat(scaled_matrix[1][0]),
            f32x4_splat(scaled_matrix[1][1]),
            f32x4_splat(scaled_matrix[1][2]),
            f32x4_splat(scaled_matrix[2][0]),
            f32x4_splat(scaled_matrix[2][1]),
            f32x4_splat(scaled_matrix[2][2]),
        );

        for dy in 0..tile_h {
            let ty = HALO + dy;
            let g_even = rgb_c[ty & 1][0] == 1;
            let row_is_r = rgb_c[ty & 1][0] == 0 || rgb_c[ty & 1][1] == 0;
            let row = ty * s;
            let bpp = if LINEAR_F16 { 8 } else { 4 };
            let out_row = &mut tile_rgba[dy * tile_w * bpp..(dy + 1) * tile_w * bpp];
            let mut dx = 0usize;

            #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
            {
                // Process 8 consecutive pixels (4 G + 4 non-G) per SIMD iteration.
                let v_eps = f32x4_splat(eps);
                let v_half = f32x4_splat(0.5);
                let v_zero = f32x4_splat(0.0);
                let v_one = f32x4_splat(1.0);
                let v_max_r = f32x4_splat(max_r);
                let v_max_b = f32x4_splat(max_b);
                let v_steps = f32x4_splat(SRGB_STEPS as f32);
                let out_ptr = out_row.as_mut_ptr();

                let emit4 = |r: v128, gv: v128, b: v128, dst_px: *mut u8| {
                    let lr = f32x4_add(f32x4_add(f32x4_mul(m00, r), f32x4_mul(m01, gv)), f32x4_mul(m02, b));
                    let lg = f32x4_add(f32x4_add(f32x4_mul(m10, r), f32x4_mul(m11, gv)), f32x4_mul(m12, b));
                    let lb = f32x4_add(f32x4_add(f32x4_mul(m20, r), f32x4_mul(m21, gv)), f32x4_mul(m22, b));

                    if LINEAR_F16 {
                        let pack_px = |rr: f32, gg: f32, bb: f32| -> u64 {
                            (f32_to_f16_nonneg(rr) as u64)
                                | ((f32_to_f16_nonneg(gg) as u64) << 16)
                                | ((f32_to_f16_nonneg(bb) as u64) << 32)
                                | ((F16_ONE as u64) << 48)
                        };
                        let p0w = pack_px(f32x4_extract_lane::<0>(lr), f32x4_extract_lane::<0>(lg), f32x4_extract_lane::<0>(lb));
                        let p1w = pack_px(f32x4_extract_lane::<1>(lr), f32x4_extract_lane::<1>(lg), f32x4_extract_lane::<1>(lb));
                        let p2w = pack_px(f32x4_extract_lane::<2>(lr), f32x4_extract_lane::<2>(lg), f32x4_extract_lane::<2>(lb));
                        let p3w = pack_px(f32x4_extract_lane::<3>(lr), f32x4_extract_lane::<3>(lg), f32x4_extract_lane::<3>(lb));
                        v128_store(dst_px as *mut v128, u64x2(p0w, p1w));
                        v128_store(dst_px.add(16) as *mut v128, u64x2(p2w, p3w));
                    } else {
                        let ir = u32x4_trunc_sat_f32x4(f32x4_add(f32x4_mul(f32x4_pmin(v_one, f32x4_pmax(v_zero, lr)), v_steps), v_half));
                        let ig = u32x4_trunc_sat_f32x4(f32x4_add(f32x4_mul(f32x4_pmin(v_one, f32x4_pmax(v_zero, lg)), v_steps), v_half));
                        let ib = u32x4_trunc_sat_f32x4(f32x4_add(f32x4_mul(f32x4_pmin(v_one, f32x4_pmax(v_zero, lb)), v_steps), v_half));

                        let px0 = (*tp.add(u32x4_extract_lane::<0>(ir) as usize) as u32)
                            | ((*tp.add(u32x4_extract_lane::<0>(ig) as usize) as u32) << 8)
                            | ((*tp.add(u32x4_extract_lane::<0>(ib) as usize) as u32) << 16)
                            | 0xff00_0000;
                        let px1 = (*tp.add(u32x4_extract_lane::<1>(ir) as usize) as u32)
                            | ((*tp.add(u32x4_extract_lane::<1>(ig) as usize) as u32) << 8)
                            | ((*tp.add(u32x4_extract_lane::<1>(ib) as usize) as u32) << 16)
                            | 0xff00_0000;
                        let px2 = (*tp.add(u32x4_extract_lane::<2>(ir) as usize) as u32)
                            | ((*tp.add(u32x4_extract_lane::<2>(ig) as usize) as u32) << 8)
                            | ((*tp.add(u32x4_extract_lane::<2>(ib) as usize) as u32) << 16)
                            | 0xff00_0000;
                        let px3 = (*tp.add(u32x4_extract_lane::<3>(ir) as usize) as u32)
                            | ((*tp.add(u32x4_extract_lane::<3>(ig) as usize) as u32) << 8)
                            | ((*tp.add(u32x4_extract_lane::<3>(ib) as usize) as u32) << 16)
                            | 0xff00_0000;
                        v128_store(dst_px as *mut v128, u32x4(px0, px1, px2, px3));
                    }
                };

                while dx + 8 <= tile_w {
                    let tx = HALO + dx;
                    // HALO and dx are both even, so even offsets are G iff g_even.
                    let g_off = if g_even { 0 } else { 1 };
                    let c_off = 1 - g_off;
                    let idx_g = row + tx + g_off;
                    let idx_c = row + tx + c_off;

                    // 4 non-green pixels (already have R, G, B ready).
                    let nc_g = load_even4(gp.add(idx_c));
                    let (nc_r, nc_b) = if row_is_r {
                        (load_even4(cp.add(idx_c)), load_even4(op.add(idx_c)))
                    } else {
                        (load_even4(op.add(idx_c)), load_even4(cp.add(idx_c)))
                    };

                    // 4 green pixels: directional orthogonal chroma interpolation.
                    let gc = load_even4(gp.add(idx_g));
                    let vh = load_even4(vp.add(idx_g));
                    let inv_vh = f32x4_sub(v_one, vh);

                    let g_n = load_even4(gp.add(idx_g - s));
                    let g_s = load_even4(gp.add(idx_g + s));
                    let g_w = load_even4(gp.add(idx_g - 1));
                    let g_e = load_even4(gp.add(idx_g + 1));

                    let g_n2 = load_even4(gp.add(idx_g - s2));
                    let g_s2 = load_even4(gp.add(idx_g + s2));
                    let g_w2 = load_even4(gp.add(idx_g - 2));
                    let g_e2 = load_even4(gp.add(idx_g + 2));

                    let g_n3 = load_even4(gp.add(idx_g - s3));
                    let g_s3 = load_even4(gp.add(idx_g + s3));
                    let g_w3 = load_even4(gp.add(idx_g - 3));
                    let g_e3 = load_even4(gp.add(idx_g + 3));

                    let (v_rp, h_rp, v_bp, h_bp) = if row_is_r {
                        (op, cp, cp, op)
                    } else {
                        (cp, op, op, cp)
                    };

                    let gn_base = f32x4_add(f32x4_abs(f32x4_sub(gc, g_n)), f32x4_abs(f32x4_sub(g_n, g_n2)));
                    let gs_base = f32x4_add(f32x4_abs(f32x4_sub(gc, g_s)), f32x4_abs(f32x4_sub(g_s, g_s2)));
                    let gw_base = f32x4_add(f32x4_abs(f32x4_sub(gc, g_w)), f32x4_abs(f32x4_sub(g_w, g_w2)));
                    let ge_base = f32x4_add(f32x4_abs(f32x4_sub(gc, g_e)), f32x4_abs(f32x4_sub(g_e, g_e2)));

                    let r_cd_n = f32x4_sub(load_even4(v_rp.add(idx_g - s)), g_n);
                    let r_cd_s = f32x4_sub(load_even4(v_rp.add(idx_g + s)), g_s);
                    let r_cd_w = f32x4_sub(load_even4(h_rp.add(idx_g - 1)), g_w);
                    let r_cd_e = f32x4_sub(load_even4(h_rp.add(idx_g + 1)), g_e);

                    let rn_raw = f32x4_add(gn_base, f32x4_mul(v_half, f32x4_abs(f32x4_sub(r_cd_n, f32x4_sub(load_even4(v_rp.add(idx_g - s3)), g_n3)))));
                    let rs_raw = f32x4_add(gs_base, f32x4_mul(v_half, f32x4_abs(f32x4_sub(r_cd_s, f32x4_sub(load_even4(v_rp.add(idx_g + s3)), g_s3)))));
                    let rw_raw = f32x4_add(gw_base, f32x4_mul(v_half, f32x4_abs(f32x4_sub(r_cd_w, f32x4_sub(load_even4(h_rp.add(idx_g - 3)), g_w3)))));
                    let re_raw = f32x4_add(ge_base, f32x4_mul(v_half, f32x4_abs(f32x4_sub(r_cd_e, f32x4_sub(load_even4(h_rp.add(idx_g + 3)), g_e3)))));

                    let rn_g = f32x4_add(v_eps, f32x4_mul(rn_raw, rn_raw));
                    let rs_g = f32x4_add(v_eps, f32x4_mul(rs_raw, rs_raw));
                    let rw_g = f32x4_add(v_eps, f32x4_mul(rw_raw, rw_raw));
                    let re_g = f32x4_add(v_eps, f32x4_mul(re_raw, re_raw));

                    let r_cd_v = f32x4_div(f32x4_add(f32x4_mul(rs_g, r_cd_n), f32x4_mul(rn_g, r_cd_s)), f32x4_add(rn_g, rs_g));
                    let r_cd_h = f32x4_div(f32x4_add(f32x4_mul(re_g, r_cd_w), f32x4_mul(rw_g, r_cd_e)), f32x4_add(rw_g, re_g));
                    let gr_r = f32x4_pmin(v_max_r, f32x4_pmax(v_zero, f32x4_add(gc, f32x4_add(f32x4_mul(vh, r_cd_h), f32x4_mul(inv_vh, r_cd_v)))));

                    let b_cd_n = f32x4_sub(load_even4(v_bp.add(idx_g - s)), g_n);
                    let b_cd_s = f32x4_sub(load_even4(v_bp.add(idx_g + s)), g_s);
                    let b_cd_w = f32x4_sub(load_even4(h_bp.add(idx_g - 1)), g_w);
                    let b_cd_e = f32x4_sub(load_even4(h_bp.add(idx_g + 1)), g_e);

                    let bn_raw = f32x4_add(gn_base, f32x4_mul(v_half, f32x4_abs(f32x4_sub(b_cd_n, f32x4_sub(load_even4(v_bp.add(idx_g - s3)), g_n3)))));
                    let bs_raw = f32x4_add(gs_base, f32x4_mul(v_half, f32x4_abs(f32x4_sub(b_cd_s, f32x4_sub(load_even4(v_bp.add(idx_g + s3)), g_s3)))));
                    let bw_raw = f32x4_add(gw_base, f32x4_mul(v_half, f32x4_abs(f32x4_sub(b_cd_w, f32x4_sub(load_even4(h_bp.add(idx_g - 3)), g_w3)))));
                    let be_raw = f32x4_add(ge_base, f32x4_mul(v_half, f32x4_abs(f32x4_sub(b_cd_e, f32x4_sub(load_even4(h_bp.add(idx_g + 3)), g_e3)))));

                    let bn_g = f32x4_add(v_eps, f32x4_mul(bn_raw, bn_raw));
                    let bs_g = f32x4_add(v_eps, f32x4_mul(bs_raw, bs_raw));
                    let bw_g = f32x4_add(v_eps, f32x4_mul(bw_raw, bw_raw));
                    let be_g = f32x4_add(v_eps, f32x4_mul(be_raw, be_raw));

                    let b_cd_v = f32x4_div(f32x4_add(f32x4_mul(bs_g, b_cd_n), f32x4_mul(bn_g, b_cd_s)), f32x4_add(bn_g, bs_g));
                    let b_cd_h = f32x4_div(f32x4_add(f32x4_mul(be_g, b_cd_w), f32x4_mul(bw_g, b_cd_e)), f32x4_add(bw_g, be_g));
                    let gr_b = f32x4_pmin(v_max_b, f32x4_pmax(v_zero, f32x4_add(gc, f32x4_add(f32x4_mul(vh, b_cd_h), f32x4_mul(inv_vh, b_cd_v)))));

                    // Interleave the 4 green and 4 non-green pixels back into pixel order (0..4, 4..8).
                    let (r0, r1, g0, g1, b0, b1) = if g_even {
                        (
                            i32x4_shuffle::<0, 4, 1, 5>(gr_r, nc_r),
                            i32x4_shuffle::<2, 6, 3, 7>(gr_r, nc_r),
                            i32x4_shuffle::<0, 4, 1, 5>(gc, nc_g),
                            i32x4_shuffle::<2, 6, 3, 7>(gc, nc_g),
                            i32x4_shuffle::<0, 4, 1, 5>(gr_b, nc_b),
                            i32x4_shuffle::<2, 6, 3, 7>(gr_b, nc_b),
                        )
                    } else {
                        (
                            i32x4_shuffle::<0, 4, 1, 5>(nc_r, gr_r),
                            i32x4_shuffle::<2, 6, 3, 7>(nc_r, gr_r),
                            i32x4_shuffle::<0, 4, 1, 5>(nc_g, gc),
                            i32x4_shuffle::<2, 6, 3, 7>(nc_g, gc),
                            i32x4_shuffle::<0, 4, 1, 5>(nc_b, gr_b),
                            i32x4_shuffle::<2, 6, 3, 7>(nc_b, gr_b),
                        )
                    };

                    emit4(r0, g0, b0, out_ptr.add(dx * bpp));
                    emit4(r1, g1, b1, out_ptr.add((dx + 4) * bpp));
                    dx += 8;
                }
            }

            while dx < tile_w {
                let tx = HALO + dx;
                let idx = row + tx;
                let is_green = ((tx & 1) == 0) == g_even;

                let cam = if !is_green {
                    let gv = *gp.add(idx);
                    if row_is_r {
                        [*cp.add(idx), gv, *op.add(idx)]
                    } else {
                        [*op.add(idx), gv, *cp.add(idx)]
                    }
                } else {
                    let gc = *gp.add(idx);
                    let vh = *vp.add(idx);

                    let g_n = *gp.add(idx - s);
                    let g_s = *gp.add(idx + s);
                    let g_w = *gp.add(idx - 1);
                    let g_e = *gp.add(idx + 1);

                    let g_n2 = *gp.add(idx - s2);
                    let g_s2 = *gp.add(idx + s2);
                    let g_w2 = *gp.add(idx - 2);
                    let g_e2 = *gp.add(idx + 2);

                    let (r_n, r_s, r_w, r_e, b_n, b_s, b_w, b_e, r_n3, r_s3, r_w3, r_e3, b_n3, b_s3, b_w3, b_e3) =
                        if row_is_r {
                            (
                                *op.add(idx - s),
                                *op.add(idx + s),
                                *cp.add(idx - 1),
                                *cp.add(idx + 1),
                                *cp.add(idx - s),
                                *cp.add(idx + s),
                                *op.add(idx - 1),
                                *op.add(idx + 1),
                                *op.add(idx - s3),
                                *op.add(idx + s3),
                                *cp.add(idx - 3),
                                *cp.add(idx + 3),
                                *cp.add(idx - s3),
                                *cp.add(idx + s3),
                                *op.add(idx - 3),
                                *op.add(idx + 3),
                            )
                        } else {
                            (
                                *cp.add(idx - s),
                                *cp.add(idx + s),
                                *op.add(idx - 1),
                                *op.add(idx + 1),
                                *op.add(idx - s),
                                *op.add(idx + s),
                                *cp.add(idx - 1),
                                *cp.add(idx + 1),
                                *cp.add(idx - s3),
                                *cp.add(idx + s3),
                                *op.add(idx - 3),
                                *op.add(idx + 3),
                                *op.add(idx - s3),
                                *op.add(idx + s3),
                                *cp.add(idx - 3),
                                *cp.add(idx + 3),
                            )
                        };

                    let g_n3 = *gp.add(idx - s3);
                    let g_s3 = *gp.add(idx + s3);
                    let g_w3 = *gp.add(idx - 3);
                    let g_e3 = *gp.add(idx + 3);

                    let gn_base = (gc - g_n).abs() + (g_n - g_n2).abs();
                    let gs_base = (gc - g_s).abs() + (g_s - g_s2).abs();
                    let gw_base = (gc - g_w).abs() + (g_w - g_w2).abs();
                    let ge_base = (gc - g_e).abs() + (g_e - g_e2).abs();

                    let r_cd_n = r_n - g_n;
                    let r_cd_s = r_s - g_s;
                    let r_cd_w = r_w - g_w;
                    let r_cd_e = r_e - g_e;

                    let rn_raw = gn_base + 0.5 * (r_cd_n - (r_n3 - g_n3)).abs();
                    let rs_raw = gs_base + 0.5 * (r_cd_s - (r_s3 - g_s3)).abs();
                    let rw_raw = gw_base + 0.5 * (r_cd_w - (r_w3 - g_w3)).abs();
                    let re_raw = ge_base + 0.5 * (r_cd_e - (r_e3 - g_e3)).abs();

                    let rn_g = eps + rn_raw * rn_raw;
                    let rs_g = eps + rs_raw * rs_raw;
                    let rw_g = eps + rw_raw * rw_raw;
                    let re_g = eps + re_raw * re_raw;

                    let r_cd_v = (rs_g * r_cd_n + rn_g * r_cd_s) / (rn_g + rs_g);
                    let r_cd_h = (re_g * r_cd_w + rw_g * r_cd_e) / (rw_g + re_g);
                    let r_val = (gc + vh * r_cd_h + (1.0 - vh) * r_cd_v).clamp(0.0, max_r);

                    let b_cd_n = b_n - g_n;
                    let b_cd_s = b_s - g_s;
                    let b_cd_w = b_w - g_w;
                    let b_cd_e = b_e - g_e;

                    let bn_raw = gn_base + 0.5 * (b_cd_n - (b_n3 - g_n3)).abs();
                    let bs_raw = gs_base + 0.5 * (b_cd_s - (b_s3 - g_s3)).abs();
                    let bw_raw = gw_base + 0.5 * (b_cd_w - (b_w3 - g_w3)).abs();
                    let be_raw = ge_base + 0.5 * (b_cd_e - (b_e3 - g_e3)).abs();

                    let bn_g = eps + bn_raw * bn_raw;
                    let bs_g = eps + bs_raw * bs_raw;
                    let bw_g = eps + bw_raw * bw_raw;
                    let be_g = eps + be_raw * be_raw;

                    let b_cd_v = (bs_g * b_cd_n + bn_g * b_cd_s) / (bn_g + bs_g);
                    let b_cd_h = (be_g * b_cd_w + bw_g * b_cd_e) / (bw_g + be_g);
                    let b_val = (gc + vh * b_cd_h + (1.0 - vh) * b_cd_v).clamp(0.0, max_b);

                    [r_val, gc, b_val]
                };

                if LINEAR_F16 {
                    write_linear_f16_pixel(out_row, dx * 8, cam, scaled_matrix);
                } else {
                    write_rgb_pixel(out_row, dx * 4, cam, scaled_matrix, table);
                }
                dx += 1;
            }
        }
    }
}

/// Blits an RGBA8 tile (`tile_h x tile_w`, starting at sensor `(y0, x0)`) into the oriented output.
#[allow(clippy::too_many_arguments)]
fn blit_oriented_tile(
    tile_rgba: &[u8],
    tile_w: usize,
    tile_h: usize,
    y0: usize,
    x0: usize,
    w: usize,
    h: usize,
    orientation: u16,
    rgba: &mut [u8],
) {
    let sp = tile_rgba.as_ptr();
    let dp = rgba.as_mut_ptr();

    match orientation {
        1 => {
            for dy in 0..tile_h {
                let dst_off = ((y0 + dy) * w + x0) * 4;
                let src_off = dy * tile_w * 4;
                rgba[dst_off..dst_off + tile_w * 4]
                    .copy_from_slice(&tile_rgba[src_off..src_off + tile_w * 4]);
            }
        }
        2 => {
            for dy in 0..tile_h {
                let oy = y0 + dy;
                for dx in 0..tile_w {
                    let ox = w - 1 - (x0 + dx);
                    unsafe {
                        let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 4) as *const u32);
                        core::ptr::write_unaligned(dp.add((oy * w + ox) * 4) as *mut u32, px);
                    }
                }
            }
        }
        3 => {
            for dy in 0..tile_h {
                let oy = h - 1 - (y0 + dy);
                for dx in 0..tile_w {
                    let ox = w - 1 - (x0 + dx);
                    unsafe {
                        let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 4) as *const u32);
                        core::ptr::write_unaligned(dp.add((oy * w + ox) * 4) as *mut u32, px);
                    }
                }
            }
        }
        4 => {
            for dy in 0..tile_h {
                let oy = h - 1 - (y0 + dy);
                let dst_off = (oy * w + x0) * 4;
                let src_off = dy * tile_w * 4;
                rgba[dst_off..dst_off + tile_w * 4]
                    .copy_from_slice(&tile_rgba[src_off..src_off + tile_w * 4]);
            }
        }
        // Transposed orientations (ow = h, oh = w), blocked in 32-wide strips for cache locality.
        5 => {
            const SUB: usize = 32;
            let mut bx = 0usize;
            while bx < tile_w {
                let bx_end = (bx + SUB).min(tile_w);
                for dx in bx..bx_end {
                    let oy = x0 + dx;
                    let dst_row = (oy * h + y0) * 4;
                    for dy in 0..tile_h {
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 4) as *const u32);
                            core::ptr::write_unaligned(dp.add(dst_row + dy * 4) as *mut u32, px);
                        }
                    }
                }
                bx = bx_end;
            }
        }
        6 => {
            const SUB: usize = 32;
            let ox_start = h - (y0 + tile_h);
            let mut bx = 0usize;
            while bx < tile_w {
                let bx_end = (bx + SUB).min(tile_w);
                for dx in bx..bx_end {
                    let oy = x0 + dx;
                    let dst_row = (oy * h + ox_start) * 4;
                    for k in 0..tile_h {
                        let dy = tile_h - 1 - k;
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 4) as *const u32);
                            core::ptr::write_unaligned(dp.add(dst_row + k * 4) as *mut u32, px);
                        }
                    }
                }
                bx = bx_end;
            }
        }
        7 => {
            const SUB: usize = 32;
            let ox_start = h - (y0 + tile_h);
            let mut bx = 0usize;
            while bx < tile_w {
                let bx_end = (bx + SUB).min(tile_w);
                for dx in bx..bx_end {
                    let oy = w - 1 - (x0 + dx);
                    let dst_row = (oy * h + ox_start) * 4;
                    for k in 0..tile_h {
                        let dy = tile_h - 1 - k;
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 4) as *const u32);
                            core::ptr::write_unaligned(dp.add(dst_row + k * 4) as *mut u32, px);
                        }
                    }
                }
                bx = bx_end;
            }
        }
        8 => {
            const SUB: usize = 32;
            let mut bx = 0usize;
            while bx < tile_w {
                let bx_end = (bx + SUB).min(tile_w);
                for dx in bx..bx_end {
                    let oy = w - 1 - (x0 + dx);
                    let dst_row = (oy * h + y0) * 4;
                    for dy in 0..tile_h {
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 4) as *const u32);
                            core::ptr::write_unaligned(dp.add(dst_row + dy * 4) as *mut u32, px);
                        }
                    }
                }
                bx = bx_end;
            }
        }
        _ => {
            for dy in 0..tile_h {
                let dst_off = ((y0 + dy) * w + x0) * 4;
                let src_off = dy * tile_w * 4;
                rgba[dst_off..dst_off + tile_w * 4]
                    .copy_from_slice(&tile_rgba[src_off..src_off + tile_w * 4]);
            }
        }
    }
}

/// Develops a standard 2x2 Bayer mosaic (`w >= 3 && h >= 3`) using tiled clean-room RCD.
#[allow(clippy::too_many_arguments)]
pub(crate) fn develop_bayer_rcd(
    raw: &RawImage,
    data: &[u16],
    w: usize,
    h: usize,
    top: usize,
    left: usize,
    full_w: usize,
    wb: [f32; 3],
    matrix: &[[f32; 3]; 3],
    table: &[u8; SRGB_STEPS + 1],
    rgb_c: [[usize; 2]; 2],
    raw_c: [[usize; 2]; 2],
    orientation: u16,
) -> (usize, usize, Vec<u8>) {
    // Normalize Bayer values by max_wb into [0.0, 1.0] so all RCD epsilons are WB-invariant,
    // and fold max_wb into the camera-to-sRGB colour matrix at zero per-pixel cost.
    let wb_scale = wb[0].max(wb[1]).max(wb[2]).max(1.0);
    let inv_scale = 1.0 / wb_scale;
    let max_ch = [wb[0] * inv_scale, wb[1] * inv_scale, wb[2] * inv_scale];

    let mut scaled_matrix = [[0.0f32; 3]; 3];
    for r in 0..3 {
        for c in 0..3 {
            scaled_matrix[r][c] = matrix[r][c] * wb_scale;
        }
    }

    let mut phases = [[PhaseNorm { black: 0.0, range: 1.0, wb: 1.0 }; 2]; 2];
    for py in 0..2 {
        for px in 0..2 {
            let rc = raw_c[py][px].min(3);
            let black = raw.blacklevels[rc] as f32;
            let white = raw.whitelevels[rc] as f32;
            let range = (white - black).max(1.0);
            phases[py][px] = PhaseNorm {
                black,
                range,
                wb: wb[rgb_c[py][px]] * inv_scale,
            };
        }
    }

    let swap = matches!(orientation, 5..=8);
    let (ow, oh) = if swap { (h, w) } else { (w, h) };
    let mut rgba = vec![0u8; ow * oh * 4];

    // Constant ~415 KB tile working set (reused across all tiles):
    // cfa, vh_dir, g, scratch (vh_raw in Pass 1, then opp in Pass 3/4), and tile_rgba (64 KB).
    let mut cfa = vec![0.0f32; MAX_PIXELS];
    let mut scratch = vec![0.0f32; MAX_PIXELS];
    let mut vh_dir = vec![0.0f32; MAX_PIXELS];
    let mut g = vec![0.0f32; MAX_PIXELS];
    let mut tile_rgba = vec![0u8; TILE * TILE * 4];

    let mut y0 = 0usize;
    while y0 < h {
        let tile_h = TILE.min(h - y0);
        let th = tile_h + 2 * HALO;
        let mut x0 = 0usize;
        while x0 < w {
            let tile_w = TILE.min(w - x0);
            let tw = tile_w + 2 * HALO;

            fill_tile_cfa(data, w, h, top, left, full_w, y0, x0, tw, th, &phases, &mut cfa);
            compute_vh_dir(&cfa, &mut scratch, &mut vh_dir, tw, th, &rgb_c);
            interpolate_green(&cfa, &vh_dir, &mut g, tw, th, &rgb_c, max_ch[1]);
            // Reuse `scratch` (dead after compute_vh_dir) as the opposite-channel plane `opp`.
            interpolate_diagonal_chroma(&cfa, &g, &mut scratch, tw, th, &rgb_c, max_ch);
            resolve_tile_rgba::<false>(
                &cfa,
                &g,
                &scratch,
                &vh_dir,
                tw,
                tile_w,
                tile_h,
                &rgb_c,
                max_ch,
                &scaled_matrix,
                table,
                &mut tile_rgba,
            );
            blit_oriented_tile(&tile_rgba, tile_w, tile_h, y0, x0, w, h, orientation, &mut rgba);

            x0 += TILE;
        }
        y0 += TILE;
    }

    (ow, oh, rgba)
}

/// Blits an RGBA16F tile (8 bytes/pixel) into the oriented output.
#[allow(clippy::too_many_arguments)]
fn blit_oriented_tile_f16(
    tile_rgba: &[u8],
    tile_w: usize,
    tile_h: usize,
    y0: usize,
    x0: usize,
    w: usize,
    h: usize,
    orientation: u16,
    rgba: &mut [u8],
) {
    let sp = tile_rgba.as_ptr();
    let dp = rgba.as_mut_ptr();
    match orientation {
        1 => {
            for dy in 0..tile_h {
                let dst_off = ((y0 + dy) * w + x0) * 8;
                let src_off = dy * tile_w * 8;
                rgba[dst_off..dst_off + tile_w * 8]
                    .copy_from_slice(&tile_rgba[src_off..src_off + tile_w * 8]);
            }
        }
        2 => {
            for dy in 0..tile_h {
                let oy = y0 + dy;
                for dx in 0..tile_w {
                    let ox = w - 1 - (x0 + dx);
                    unsafe {
                        let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 8) as *const u64);
                        core::ptr::write_unaligned(dp.add((oy * w + ox) * 8) as *mut u64, px);
                    }
                }
            }
        }
        3 => {
            for dy in 0..tile_h {
                let oy = h - 1 - (y0 + dy);
                for dx in 0..tile_w {
                    let ox = w - 1 - (x0 + dx);
                    unsafe {
                        let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 8) as *const u64);
                        core::ptr::write_unaligned(dp.add((oy * w + ox) * 8) as *mut u64, px);
                    }
                }
            }
        }
        4 => {
            for dy in 0..tile_h {
                let oy = h - 1 - (y0 + dy);
                let dst_off = (oy * w + x0) * 8;
                let src_off = dy * tile_w * 8;
                rgba[dst_off..dst_off + tile_w * 8]
                    .copy_from_slice(&tile_rgba[src_off..src_off + tile_w * 8]);
            }
        }
        5 => {
            const SUB: usize = 32;
            let mut bx = 0usize;
            while bx < tile_w {
                let bx_end = (bx + SUB).min(tile_w);
                for dx in bx..bx_end {
                    let oy = x0 + dx;
                    let dst_row = (oy * h + y0) * 8;
                    for dy in 0..tile_h {
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 8) as *const u64);
                            core::ptr::write_unaligned(dp.add(dst_row + dy * 8) as *mut u64, px);
                        }
                    }
                }
                bx = bx_end;
            }
        }
        6 => {
            const SUB: usize = 32;
            let ox_start = h - (y0 + tile_h);
            let mut bx = 0usize;
            while bx < tile_w {
                let bx_end = (bx + SUB).min(tile_w);
                for dx in bx..bx_end {
                    let oy = x0 + dx;
                    let dst_row = (oy * h + ox_start) * 8;
                    for k in 0..tile_h {
                        let dy = tile_h - 1 - k;
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 8) as *const u64);
                            core::ptr::write_unaligned(dp.add(dst_row + k * 8) as *mut u64, px);
                        }
                    }
                }
                bx = bx_end;
            }
        }
        7 => {
            const SUB: usize = 32;
            let ox_start = h - (y0 + tile_h);
            let mut bx = 0usize;
            while bx < tile_w {
                let bx_end = (bx + SUB).min(tile_w);
                for dx in bx..bx_end {
                    let oy = w - 1 - (x0 + dx);
                    let dst_row = (oy * h + ox_start) * 8;
                    for k in 0..tile_h {
                        let dy = tile_h - 1 - k;
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 8) as *const u64);
                            core::ptr::write_unaligned(dp.add(dst_row + k * 8) as *mut u64, px);
                        }
                    }
                }
                bx = bx_end;
            }
        }
        8 => {
            const SUB: usize = 32;
            let mut bx = 0usize;
            while bx < tile_w {
                let bx_end = (bx + SUB).min(tile_w);
                for dx in bx..bx_end {
                    let oy = w - 1 - (x0 + dx);
                    let dst_row = (oy * h + y0) * 8;
                    for dy in 0..tile_h {
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * tile_w + dx) * 8) as *const u64);
                            core::ptr::write_unaligned(dp.add(dst_row + dy * 8) as *mut u64, px);
                        }
                    }
                }
                bx = bx_end;
            }
        }
        _ => {
            for dy in 0..tile_h {
                let dst_off = ((y0 + dy) * w + x0) * 8;
                let src_off = dy * tile_w * 8;
                rgba[dst_off..dst_off + tile_w * 8]
                    .copy_from_slice(&tile_rgba[src_off..src_off + tile_w * 8]);
            }
        }
    }
}

/// Develops a standard 2x2 Bayer mosaic (`w >= 3 && h >= 3`) using tiled clean-room RCD
/// into upright linear sRGB RGBA16F (8 bytes/pixel, little-endian IEEE 754 binary16).
#[allow(clippy::too_many_arguments)]
pub(crate) fn develop_bayer_rcd_f16(
    raw: &RawImage,
    data: &[u16],
    w: usize,
    h: usize,
    top: usize,
    left: usize,
    full_w: usize,
    wb: [f32; 3],
    matrix: &[[f32; 3]; 3],
    rgb_c: [[usize; 2]; 2],
    raw_c: [[usize; 2]; 2],
    orientation: u16,
) -> (usize, usize, Vec<u8>) {
    let wb_scale = wb[0].max(wb[1]).max(wb[2]).max(1.0);
    let inv_scale = 1.0 / wb_scale;
    let max_ch = [wb[0] * inv_scale, wb[1] * inv_scale, wb[2] * inv_scale];

    let mut scaled_matrix = [[0.0f32; 3]; 3];
    for r in 0..3 {
        for c in 0..3 {
            scaled_matrix[r][c] = matrix[r][c] * wb_scale;
        }
    }

    let mut phases = [[PhaseNorm { black: 0.0, range: 1.0, wb: 1.0 }; 2]; 2];
    for py in 0..2 {
        for px in 0..2 {
            let rc = raw_c[py][px].min(3);
            let black = raw.blacklevels[rc] as f32;
            let white = raw.whitelevels[rc] as f32;
            let range = (white - black).max(1.0);
            phases[py][px] = PhaseNorm {
                black,
                range,
                wb: wb[rgb_c[py][px]] * inv_scale,
            };
        }
    }

    let swap = matches!(orientation, 5..=8);
    let (ow, oh) = if swap { (h, w) } else { (w, h) };
    let mut rgba = vec![0u8; ow * oh * 8];
    let dummy_table = [0u8; SRGB_STEPS + 1];

    let mut cfa = vec![0.0f32; MAX_PIXELS];
    let mut scratch = vec![0.0f32; MAX_PIXELS];
    let mut vh_dir = vec![0.0f32; MAX_PIXELS];
    let mut g = vec![0.0f32; MAX_PIXELS];
    let mut tile_rgba = vec![0u8; TILE * TILE * 8];

    let mut y0 = 0usize;
    while y0 < h {
        let tile_h = TILE.min(h - y0);
        let th = tile_h + 2 * HALO;
        let mut x0 = 0usize;
        while x0 < w {
            let tile_w = TILE.min(w - x0);
            let tw = tile_w + 2 * HALO;

            fill_tile_cfa(data, w, h, top, left, full_w, y0, x0, tw, th, &phases, &mut cfa);
            compute_vh_dir(&cfa, &mut scratch, &mut vh_dir, tw, th, &rgb_c);
            interpolate_green(&cfa, &vh_dir, &mut g, tw, th, &rgb_c, max_ch[1]);
            interpolate_diagonal_chroma(&cfa, &g, &mut scratch, tw, th, &rgb_c, max_ch);
            resolve_tile_rgba::<true>(
                &cfa,
                &g,
                &scratch,
                &vh_dir,
                tw,
                tile_w,
                tile_h,
                &rgb_c,
                max_ch,
                &scaled_matrix,
                &dummy_table,
                &mut tile_rgba,
            );
            blit_oriented_tile_f16(&tile_rgba, tile_w, tile_h, y0, x0, w, h, orientation, &mut rgba);

            x0 += TILE;
        }
        y0 += TILE;
    }

    (ow, oh, rgba)
}

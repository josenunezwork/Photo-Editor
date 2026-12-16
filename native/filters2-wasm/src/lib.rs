//! Whole-image pixel filters (crate 2) for the editor, exported as plain `extern "C"` functions (no wasm-bindgen).
//!
//! Each op is a port of a JS function that stays the reference and the fallback:
//! - `gaussian_blur_f32`      = `gaussianBlurPlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `reduce_f32`             = `reducePlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `expand_f32`             = `expandPlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `laplacian3x3_f32`       = `laplacian3x3` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `pyramid_accum_band_f32` = fused Laplacian band accumulate in `blendImagesByWeightMaps`, within 1/255.
//! - `dehaze_rgba`            = `dehaze` (src/lib/pixelOps/dehaze.ts), within 1/255.
//!
//! Protocol: the host calls `alloc(len)` for every buffer it passes (16-byte aligned), copies inputs in, calls
//! the op, reads the output buffer, frees buffers, and drops/rebuilds the instance whenever linear memory grows
//! past the retain threshold. Ops return 0 on success and non-zero on invalid args or allocation failure.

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

#[inline(always)]
fn clamp_isize(v: isize, max: isize) -> usize {
    if v < 0 {
        0
    } else if v > max {
        max as usize
    } else {
        v as usize
    }
}

#[inline(always)]
fn promote_lo(v: v128) -> v128 {
    f64x2_promote_low_f32x4(v)
}

#[inline(always)]
fn promote_hi(v: v128) -> v128 {
    f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 0, 1>(v, v))
}

#[inline(always)]
fn pack_f32x4(lo: v128, hi: v128) -> v128 {
    let a = f32x4_demote_f64x2_zero(lo);
    let b = f32x4_demote_f64x2_zero(hi);
    i32x4_shuffle::<0, 1, 4, 5>(a, b)
}

// ---------------------------------------------------------------------------------------------------------------
// Separable Gaussian blur (f64x2 SIMD accumulation for bit-exact JS parity, in-place L2 sliding ring buffer)

/// Maximum radius handled by `gaussian_blur_f32`.
const GAUSSIAN_MAX_RADIUS: usize = 4096;
/// Up to this radius (<= 64, <= 129 rows), stream horizontal rows through an f64 ring buffer (holding exact
/// f32-rounded horizontal results) so the vertical pass executes zero f32->f64 promotes inside the tap loop.
const GAUSSIAN_RING_MAX_RADIUS: usize = 64;

/// Checks exact kernel symmetry so symmetric Gaussian kernels can fold pairs `(x[-d] + x[+d]) * k[d]`.
#[inline]
unsafe fn is_symmetric(kernel: *const f32, k_len: usize) -> bool {
    let radius = k_len / 2;
    for d in 1..=radius {
        if (*kernel.add(radius - d)).to_bits() != (*kernel.add(radius + d)).to_bits() {
            return false;
        }
    }
    true
}

/// Horizontal blur of one row from `src[0..w]` (f32) into `dst[0..w]` (f64, rounded through f32 to match JS's
/// `Float32Array` horizontal intermediate), using pre-promoted padded `pad[0..w + 2*radius]`.
#[inline]
unsafe fn blur_row_horiz_to_f64(
    src: *const f32,
    pad: *mut f64,
    dst: *mut f64,
    w: usize,
    kernel: *const f32,
    k_len: usize,
    radius: usize,
    sym: bool,
) {
    // Replicate-edge padding into L1-resident f64 scratch once per row: eliminates all clamps and promotes.
    let left_val = *src as f64;
    for i in 0..radius {
        *pad.add(i) = left_val;
    }
    let body = pad.add(radius);
    let mut x = 0usize;
    while x + 4 <= w {
        let v = v128_load(src.add(x) as *const v128);
        v128_store(body.add(x) as *mut v128, promote_lo(v));
        v128_store(body.add(x + 2) as *mut v128, promote_hi(v));
        x += 4;
    }
    while x < w {
        *body.add(x) = *src.add(x) as f64;
        x += 1;
    }
    let right_val = *src.add(w - 1) as f64;
    let tail = body.add(w);
    for i in 0..radius {
        *tail.add(i) = right_val;
    }

    let mut x = 0usize;
    if sym {
        let kc = f64x2_splat(*kernel.add(radius) as f64);
        while x + 4 <= w {
            let c = body.add(x);
            let mut a0 = f64x2_mul(kc, v128_load(c as *const v128));
            let mut a1 = f64x2_mul(kc, v128_load(c.add(2) as *const v128));
            for d in 1..=radius {
                let kw = f64x2_splat(*kernel.add(radius + d) as f64);
                let l = c.sub(d);
                let r = c.add(d);
                let s0 = f64x2_add(v128_load(l as *const v128), v128_load(r as *const v128));
                let s1 = f64x2_add(v128_load(l.add(2) as *const v128), v128_load(r.add(2) as *const v128));
                a0 = f64x2_add(a0, f64x2_mul(kw, s0));
                a1 = f64x2_add(a1, f64x2_mul(kw, s1));
            }
            // Round through f32 to match JS's `horizontal: Float32Array`, then keep promoted f64 in ring.
            let packed = pack_f32x4(a0, a1);
            v128_store(dst.add(x) as *mut v128, promote_lo(packed));
            v128_store(dst.add(x + 2) as *mut v128, promote_hi(packed));
            x += 4;
        }
        while x < w {
            let c = body.add(x);
            let mut sum = (*kernel.add(radius) as f64) * *c;
            for d in 1..=radius {
                sum += (*kernel.add(radius + d) as f64) * (*c.sub(d) + *c.add(d));
            }
            *dst.add(x) = (sum as f32) as f64;
            x += 1;
        }
    } else {
        let zero = f64x2_splat(0.0);
        while x + 4 <= w {
            let mut a0 = zero;
            let mut a1 = zero;
            let base = pad.add(x);
            for t in 0..k_len {
                let kw = f64x2_splat(*kernel.add(t) as f64);
                let p = base.add(t);
                a0 = f64x2_add(a0, f64x2_mul(kw, v128_load(p as *const v128)));
                a1 = f64x2_add(a1, f64x2_mul(kw, v128_load(p.add(2) as *const v128)));
            }
            let packed = pack_f32x4(a0, a1);
            v128_store(dst.add(x) as *mut v128, promote_lo(packed));
            v128_store(dst.add(x + 2) as *mut v128, promote_hi(packed));
            x += 4;
        }
        while x < w {
            let mut sum = 0.0f64;
            let base = pad.add(x);
            for t in 0..k_len {
                sum += (*kernel.add(t) as f64) * *base.add(t);
            }
            *dst.add(x) = (sum as f32) as f64;
            x += 1;
        }
    }
}

#[inline]
unsafe fn blur_row_vert_from_f64(
    row_ptrs: &[*const f64],
    dst: *mut f32,
    w: usize,
    kernel: *const f32,
    k_len: usize,
    radius: usize,
    sym: bool,
) {
    let mut x = 0usize;
    if sym {
        let kc = f64x2_splat(*kernel.add(radius) as f64);
        let rc = *row_ptrs.get_unchecked(radius);
        while x + 8 <= w {
            let mut a0 = f64x2_mul(kc, v128_load(rc.add(x) as *const v128));
            let mut a1 = f64x2_mul(kc, v128_load(rc.add(x + 2) as *const v128));
            let mut a2 = f64x2_mul(kc, v128_load(rc.add(x + 4) as *const v128));
            let mut a3 = f64x2_mul(kc, v128_load(rc.add(x + 6) as *const v128));
            for d in 1..=radius {
                let kw = f64x2_splat(*kernel.add(radius + d) as f64);
                let rp_lo = (*row_ptrs.get_unchecked(radius - d)).add(x);
                let rp_hi = (*row_ptrs.get_unchecked(radius + d)).add(x);
                a0 = f64x2_add(a0, f64x2_mul(kw, f64x2_add(v128_load(rp_lo as *const v128), v128_load(rp_hi as *const v128))));
                a1 = f64x2_add(a1, f64x2_mul(kw, f64x2_add(v128_load(rp_lo.add(2) as *const v128), v128_load(rp_hi.add(2) as *const v128))));
                a2 = f64x2_add(a2, f64x2_mul(kw, f64x2_add(v128_load(rp_lo.add(4) as *const v128), v128_load(rp_hi.add(4) as *const v128))));
                a3 = f64x2_add(a3, f64x2_mul(kw, f64x2_add(v128_load(rp_lo.add(6) as *const v128), v128_load(rp_hi.add(6) as *const v128))));
            }
            v128_store(dst.add(x) as *mut v128, pack_f32x4(a0, a1));
            v128_store(dst.add(x + 4) as *mut v128, pack_f32x4(a2, a3));
            x += 8;
        }
        while x + 4 <= w {
            let mut a0 = f64x2_mul(kc, v128_load(rc.add(x) as *const v128));
            let mut a1 = f64x2_mul(kc, v128_load(rc.add(x + 2) as *const v128));
            for d in 1..=radius {
                let kw = f64x2_splat(*kernel.add(radius + d) as f64);
                let rp_lo = (*row_ptrs.get_unchecked(radius - d)).add(x);
                let rp_hi = (*row_ptrs.get_unchecked(radius + d)).add(x);
                a0 = f64x2_add(a0, f64x2_mul(kw, f64x2_add(v128_load(rp_lo as *const v128), v128_load(rp_hi as *const v128))));
                a1 = f64x2_add(a1, f64x2_mul(kw, f64x2_add(v128_load(rp_lo.add(2) as *const v128), v128_load(rp_hi.add(2) as *const v128))));
            }
            v128_store(dst.add(x) as *mut v128, pack_f32x4(a0, a1));
            x += 4;
        }
        while x < w {
            let mut sum = (*kernel.add(radius) as f64) * *rc.add(x);
            for d in 1..=radius {
                sum += (*kernel.add(radius + d) as f64)
                    * (*(*row_ptrs.get_unchecked(radius - d)).add(x) + *(*row_ptrs.get_unchecked(radius + d)).add(x));
            }
            *dst.add(x) = sum as f32;
            x += 1;
        }
    } else {
        let zero = f64x2_splat(0.0);
        while x + 4 <= w {
            let mut a0 = zero;
            let mut a1 = zero;
            for t in 0..k_len {
                let kw = f64x2_splat(*kernel.add(t) as f64);
                let rp = (*row_ptrs.get_unchecked(t)).add(x);
                a0 = f64x2_add(a0, f64x2_mul(kw, v128_load(rp as *const v128)));
                a1 = f64x2_add(a1, f64x2_mul(kw, v128_load(rp.add(2) as *const v128)));
            }
            v128_store(dst.add(x) as *mut v128, pack_f32x4(a0, a1));
            x += 4;
        }
        while x < w {
            let mut sum = 0.0f64;
            for t in 0..k_len {
                sum += (*kernel.add(t) as f64) * *(*row_ptrs.get_unchecked(t)).add(x);
            }
            *dst.add(x) = sum as f32;
            x += 1;
        }
    }
}

/// In-place separable Gaussian blur on a single `w * h` f32 plane using `kernel[0..k_len]` (`k_len = 2*r + 1`).
/// For `r <= 64`, streams horizontal rows through an f64 ring buffer (~1.2 MB at 6000 px, sigma=4) to keep peak
/// WASM memory to 1 plane + ring and avoid per-tap f32->f64 promotion.
#[no_mangle]
pub extern "C" fn gaussian_blur_f32(
    buf: *mut f32,
    w: usize,
    h: usize,
    kernel: *const f32,
    k_len: usize,
) -> i32 {
    if buf.is_null() || kernel.is_null() || w == 0 || h == 0 || k_len == 0 || k_len % 2 == 0 {
        return 1;
    }
    let radius = k_len / 2;
    if radius > GAUSSIAN_MAX_RADIUS {
        return 1;
    }
    let Some(total) = w.checked_mul(h) else {
        return 1;
    };
    let Some(pad_len) = w.checked_add(radius * 2) else {
        return 1;
    };
    let Some(mut pad) = try_vec(pad_len, 0.0f64) else {
        return 1;
    };
    let pad_ptr = pad.as_mut_ptr();
    let max_y = (h - 1) as isize;
    let r_isize = radius as isize;
    let sym = unsafe { is_symmetric(kernel, k_len) };

    if radius <= GAUSSIAN_RING_MAX_RADIUS {
        let Some(ring_elems) = k_len.checked_mul(w) else {
            return 1;
        };
        let Some(mut ring) = try_vec(ring_elems, 0.0f64) else {
            return 1;
        };
        let ring_ptr = ring.as_mut_ptr();
        let mut row_ptrs = [core::ptr::null::<f64>(); GAUSSIAN_RING_MAX_RADIUS * 2 + 1];
        let mut computed: isize = -1;

        unsafe {
            for y in 0..h {
                let target_hi = (y + radius).min(h - 1) as isize;
                while computed < target_hi {
                    computed += 1;
                    let hy = computed as usize;
                    let slot = hy % k_len;
                    blur_row_horiz_to_f64(
                        buf.add(hy * w),
                        pad_ptr,
                        ring_ptr.add(slot * w),
                        w,
                        kernel,
                        k_len,
                        radius,
                        sym,
                    );
                }
                let yi = y as isize;
                for t in 0..k_len {
                    let sy = clamp_isize(yi + t as isize - r_isize, max_y);
                    row_ptrs[t] = ring_ptr.add((sy % k_len) * w);
                }
                blur_row_vert_from_f64(&row_ptrs[..k_len], buf.add(y * w), w, kernel, k_len, radius, sym);
            }
        }
        return 0;
    }

    // Large-radius fallback: full temporary horizontal f32 plane + f64 row promotion per output row.
    let Some(mut tmp) = try_vec(total, 0.0f32) else {
        return 1;
    };
    let Some(mut row_f64) = try_vec(w, 0.0f64) else {
        return 1;
    };
    let Some(mut row_ptrs) = try_vec(k_len, core::ptr::null::<f32>()) else {
        return 1;
    };
    let tmp_ptr = tmp.as_mut_ptr();
    let row_f64_ptr = row_f64.as_mut_ptr();

    unsafe {
        for y in 0..h {
            blur_row_horiz_to_f64(buf.add(y * w), pad_ptr, row_f64_ptr, w, kernel, k_len, radius, sym);
            let dst_row = tmp_ptr.add(y * w);
            for x in 0..w {
                *dst_row.add(x) = *row_f64_ptr.add(x) as f32;
            }
        }
        let zero = f64x2_splat(0.0);
        for y in 0..h {
            let yi = y as isize;
            for t in 0..k_len {
                let sy = clamp_isize(yi + t as isize - r_isize, max_y);
                row_ptrs[t] = tmp_ptr.add(sy * w);
            }
            let out_row = buf.add(y * w);
            let mut x = 0usize;
            while x + 4 <= w {
                let mut a0 = zero;
                let mut a1 = zero;
                for t in 0..k_len {
                    let kw = f64x2_splat(*kernel.add(t) as f64);
                    let v = v128_load((*row_ptrs.get_unchecked(t)).add(x) as *const v128);
                    a0 = f64x2_add(a0, f64x2_mul(kw, promote_lo(v)));
                    a1 = f64x2_add(a1, f64x2_mul(kw, promote_hi(v)));
                }
                v128_store(out_row.add(x) as *mut v128, pack_f32x4(a0, a1));
                x += 4;
            }
            while x < w {
                let mut sum = 0.0f64;
                for t in 0..k_len {
                    sum += (*kernel.add(t) as f64) * (*(*row_ptrs.get_unchecked(t)).add(x) as f64);
                }
                *out_row.add(x) = sum as f32;
                x += 1;
            }
        }
    }
    0
}

// ---------------------------------------------------------------------------------------------------------------
// Burt & Adelson 5-tap reducePlane (`[1, 4, 6, 4, 1] / 16`, ceil halving, 5-row L1 ring buffer)

#[inline]
unsafe fn reduce_row_horiz(src: *const f32, dst: *mut f32, w: usize, out_w: usize) {
    let max_x = (w - 1) as isize;
    if w < 5 {
        for x in 0..out_w {
            let c = (x * 2) as isize;
            let v = *src.add(clamp_isize(c - 2, max_x))
                + 4.0 * *src.add(clamp_isize(c - 1, max_x))
                + 6.0 * *src.add(clamp_isize(c, max_x))
                + 4.0 * *src.add(clamp_isize(c + 1, max_x))
                + *src.add(clamp_isize(c + 2, max_x));
            *dst.add(x) = v * 0.0625;
        }
        return;
    }

    // x = 0: centre = 0 (left two taps clamp to 0)
    *dst = (*src + 4.0 * *src + 6.0 * *src + 4.0 * *src.add(1) + *src.add(2)) * 0.0625;

    let mut x = 1usize;
    let w4 = f32x4_splat(4.0);
    let w6 = f32x4_splat(6.0);
    let w16 = f32x4_splat(0.0625);

    // SIMD 4 output pixels at a time: reads src[2*x - 2 .. 2*x + 10) safely inside 0..w.
    if 2 * x + 10 <= w {
        let mut v0 = v128_load(src.add(2 * x - 2) as *const v128);
        while 2 * x + 10 <= w {
            let base = src.add(2 * x - 2);
            let v1 = v128_load(base.add(4) as *const v128);
            let v2 = v128_load(base.add(8) as *const v128);
            let tm2 = i32x4_shuffle::<0, 2, 4, 6>(v0, v1); // [0, 2, 4, 6]
            let tm1 = i32x4_shuffle::<1, 3, 5, 7>(v0, v1); // [1, 3, 5, 7]
            let tp2 = i32x4_shuffle::<0, 2, 4, 6>(v1, v2); // [4, 6, 8, 10]
            let odd12 = i32x4_shuffle::<1, 3, 5, 7>(v1, v2); // [5, 7, 9, 11]
            let t0 = i32x4_shuffle::<1, 2, 3, 6>(tm2, tp2); // [2, 4, 6, 8]
            let tp1 = i32x4_shuffle::<1, 2, 3, 6>(tm1, odd12); // [3, 5, 7, 9]

            let s = f32x4_add(
                f32x4_add(tm2, tp2),
                f32x4_add(
                    f32x4_mul(w4, f32x4_add(tm1, tp1)),
                    f32x4_mul(w6, t0),
                ),
            );
            v128_store(dst.add(x) as *mut v128, f32x4_mul(s, w16));
            v0 = v2;
            x += 4;
        }
    }

    // Scalar interior tail
    while x < out_w && 2 * x + 2 < w {
        let c = 2 * x;
        let v = *src.add(c - 2)
            + 4.0 * *src.add(c - 1)
            + 6.0 * *src.add(c)
            + 4.0 * *src.add(c + 1)
            + *src.add(c + 2);
        *dst.add(x) = v * 0.0625;
        x += 1;
    }

    // Right border (clamped)
    while x < out_w {
        let c = (x * 2) as isize;
        let v = *src.add(clamp_isize(c - 2, max_x))
            + 4.0 * *src.add(clamp_isize(c - 1, max_x))
            + 6.0 * *src.add(clamp_isize(c, max_x))
            + 4.0 * *src.add(clamp_isize(c + 1, max_x))
            + *src.add(clamp_isize(c + 2, max_x));
        *dst.add(x) = v * 0.0625;
        x += 1;
    }
}

/// 5-tap Burt & Adelson reduction from `w x h` to `ceil(w/2) x ceil(h/2)`.
#[no_mangle]
pub extern "C" fn reduce_f32(src: *const f32, dst: *mut f32, w: usize, h: usize) -> i32 {
    if src.is_null() || dst.is_null() || w == 0 || h == 0 {
        return 1;
    }
    if w.checked_mul(h).is_none() {
        return 1;
    }
    let out_w = (w + 1) >> 1;
    let out_h = (h + 1) >> 1;
    let Some(ring_elems) = 5usize.checked_mul(out_w) else {
        return 1;
    };
    let Some(mut ring) = try_vec(ring_elems, 0.0f32) else {
        return 1;
    };
    let ring_ptr = ring.as_mut_ptr();
    let max_y = (h - 1) as isize;
    let mut computed: isize = -1;

    let w4 = f32x4_splat(4.0);
    let w6 = f32x4_splat(6.0);
    let w16 = f32x4_splat(0.0625);

    unsafe {
        for oy in 0..out_h {
            let c = (oy * 2) as isize;
            let target_hi = (c + 2).min(max_y);
            while computed < target_hi {
                computed += 1;
                let hy = computed as usize;
                reduce_row_horiz(src.add(hy * w), ring_ptr.add((hy % 5) * out_w), w, out_w);
            }

            let r0 = ring_ptr.add((clamp_isize(c - 2, max_y) % 5) * out_w);
            let r1 = ring_ptr.add((clamp_isize(c - 1, max_y) % 5) * out_w);
            let r2 = ring_ptr.add((clamp_isize(c, max_y) % 5) * out_w);
            let r3 = ring_ptr.add((clamp_isize(c + 1, max_y) % 5) * out_w);
            let r4 = ring_ptr.add((clamp_isize(c + 2, max_y) % 5) * out_w);
            let out_row = dst.add(oy * out_w);

            let mut x = 0usize;
            while x + 8 <= out_w {
                let s0 = f32x4_add(
                    f32x4_add(v128_load(r0.add(x) as *const v128), v128_load(r4.add(x) as *const v128)),
                    f32x4_add(
                        f32x4_mul(
                            w4,
                            f32x4_add(v128_load(r1.add(x) as *const v128), v128_load(r3.add(x) as *const v128)),
                        ),
                        f32x4_mul(w6, v128_load(r2.add(x) as *const v128)),
                    ),
                );
                let x4 = x + 4;
                let s1 = f32x4_add(
                    f32x4_add(v128_load(r0.add(x4) as *const v128), v128_load(r4.add(x4) as *const v128)),
                    f32x4_add(
                        f32x4_mul(
                            w4,
                            f32x4_add(v128_load(r1.add(x4) as *const v128), v128_load(r3.add(x4) as *const v128)),
                        ),
                        f32x4_mul(w6, v128_load(r2.add(x4) as *const v128)),
                    ),
                );
                v128_store(out_row.add(x) as *mut v128, f32x4_mul(s0, w16));
                v128_store(out_row.add(x4) as *mut v128, f32x4_mul(s1, w16));
                x += 8;
            }
            while x + 4 <= out_w {
                let s0 = f32x4_add(
                    f32x4_add(v128_load(r0.add(x) as *const v128), v128_load(r4.add(x) as *const v128)),
                    f32x4_add(
                        f32x4_mul(
                            w4,
                            f32x4_add(v128_load(r1.add(x) as *const v128), v128_load(r3.add(x) as *const v128)),
                        ),
                        f32x4_mul(w6, v128_load(r2.add(x) as *const v128)),
                    ),
                );
                v128_store(out_row.add(x) as *mut v128, f32x4_mul(s0, w16));
                x += 4;
            }
            while x < out_w {
                let v = *r0.add(x)
                    + 4.0 * *r1.add(x)
                    + 6.0 * *r2.add(x)
                    + 4.0 * *r3.add(x)
                    + *r4.add(x);
                *out_row.add(x) = v * 0.0625;
                x += 1;
            }
        }
    }
    0
}

// ---------------------------------------------------------------------------------------------------------------
// Bilinear expandPlane (`f32x4`, exact 2x gather-free SIMD fast path + precomputed-table general path)

/// Bilinear upsample from `sw x sh` to `tw x th`.
#[no_mangle]
pub extern "C" fn expand_f32(
    src: *const f32,
    sw: usize,
    sh: usize,
    dst: *mut f32,
    tw: usize,
    th: usize,
) -> i32 {
    if src.is_null() || dst.is_null() || sw == 0 || sh == 0 || tw == 0 || th == 0 {
        return 1;
    }
    if sw.checked_mul(sh).is_none() || tw.checked_mul(th).is_none() {
        return 1;
    }

    let max_y_f = (sh - 1) as f64;
    let max_y = sh - 1;
    let scale_y = (sh as f64) / (th as f64);

    // Fast path for exact 2x horizontal upsample (e.g. 3000 -> 6000, 1500 -> 3000): zero gathers, 8 outputs/iter.
    if tw == sw * 2 && sw >= 2 {
        let q25 = f32x4_splat(0.25);
        let q75 = f32x4_splat(0.75);
        unsafe {
            for y in 0..th {
                let mut sy = (y as f64 + 0.5) * scale_y - 0.5;
                if sy < 0.0 {
                    sy = 0.0;
                } else if sy > max_y_f {
                    sy = max_y_f;
                }
                let y0 = sy.floor() as usize;
                let y1 = if y0 < max_y { y0 + 1 } else { max_y };
                let fy = (sy - y0 as f64) as f32;
                let vfy = f32x4_splat(fy);
                let row_a = src.add(y0 * sw);
                let row_b = src.add(y1 * sw);
                let out_row = dst.add(y * tw);

                // x = 0: sx = -0.25 -> clamps to 0
                let a_first = *row_a;
                *out_row = a_first + (*row_b - a_first) * fy;

                // x = 2*k + 1, 2*k + 2 for k = 0 .. sw - 1
                let mut k = 0usize;
                while k + 4 < sw {
                    let a0 = v128_load(row_a.add(k) as *const v128);
                    let a1 = v128_load(row_a.add(k + 1) as *const v128);
                    let da = f32x4_sub(a1, a0);
                    let t_odd = f32x4_add(a0, f32x4_mul(da, q25));
                    let t_even = f32x4_add(a0, f32x4_mul(da, q75));

                    let b0 = v128_load(row_b.add(k) as *const v128);
                    let b1 = v128_load(row_b.add(k + 1) as *const v128);
                    let db = f32x4_sub(b1, b0);
                    let b_odd = f32x4_add(b0, f32x4_mul(db, q25));
                    let b_even = f32x4_add(b0, f32x4_mul(db, q75));

                    let o_odd = f32x4_add(t_odd, f32x4_mul(f32x4_sub(b_odd, t_odd), vfy));
                    let o_even = f32x4_add(t_even, f32x4_mul(f32x4_sub(b_even, t_even), vfy));

                    let lo = i32x4_shuffle::<0, 4, 1, 5>(o_odd, o_even);
                    let hi = i32x4_shuffle::<2, 6, 3, 7>(o_odd, o_even);
                    let dst_k = out_row.add(2 * k + 1);
                    v128_store(dst_k as *mut v128, lo);
                    v128_store(dst_k.add(4) as *mut v128, hi);
                    k += 4;
                }

                while k + 1 < sw {
                    let a0 = *row_a.add(k);
                    let da = *row_a.add(k + 1) - a0;
                    let b0 = *row_b.add(k);
                    let db = *row_b.add(k + 1) - b0;
                    let t1 = a0 + da * 0.25;
                    let b1 = b0 + db * 0.25;
                    *out_row.add(2 * k + 1) = t1 + (b1 - t1) * fy;
                    let t2 = a0 + da * 0.75;
                    let b2 = b0 + db * 0.75;
                    *out_row.add(2 * k + 2) = t2 + (b2 - t2) * fy;
                    k += 1;
                }

                // x = tw - 1: sx = sw - 0.75 > sw - 1 -> clamps to sw - 1
                let a_last = *row_a.add(sw - 1);
                *out_row.add(tw - 1) = a_last + (*row_b.add(sw - 1) - a_last) * fy;
            }
        }
        return 0;
    }

    // General path (odd target widths, sw == 1, or arbitrary dimensions): precompute x0/x1/fx once.
    let Some(mut x0_tab) = try_vec(tw, 0usize) else {
        return 1;
    };
    let Some(mut x1_tab) = try_vec(tw, 0usize) else {
        return 1;
    };
    let Some(mut fx_tab) = try_vec(tw, 0.0f32) else {
        return 1;
    };
    let max_x_f = (sw - 1) as f64;
    let max_x = sw - 1;
    let scale_x = (sw as f64) / (tw as f64);

    for x in 0..tw {
        let mut sx = (x as f64 + 0.5) * scale_x - 0.5;
        if sx < 0.0 {
            sx = 0.0;
        } else if sx > max_x_f {
            sx = max_x_f;
        }
        let x0 = sx.floor() as usize;
        x0_tab[x] = x0;
        x1_tab[x] = if x0 < max_x { x0 + 1 } else { max_x };
        fx_tab[x] = (sx - x0 as f64) as f32;
    }

    let x0p = x0_tab.as_ptr();
    let x1p = x1_tab.as_ptr();
    let fxp = fx_tab.as_ptr();

    unsafe {
        for y in 0..th {
            let mut sy = (y as f64 + 0.5) * scale_y - 0.5;
            if sy < 0.0 {
                sy = 0.0;
            } else if sy > max_y_f {
                sy = max_y_f;
            }
            let y0 = sy.floor() as usize;
            let y1 = if y0 < max_y { y0 + 1 } else { max_y };
            let fy = (sy - y0 as f64) as f32;
            let vfy = f32x4_splat(fy);
            let row_a = src.add(y0 * sw);
            let row_b = src.add(y1 * sw);
            let out_row = dst.add(y * tw);

            let mut x = 0usize;
            while x + 4 <= tw {
                let i0 = *x0p.add(x);
                let i1 = *x0p.add(x + 1);
                let i2 = *x0p.add(x + 2);
                let i3 = *x0p.add(x + 3);
                let j0 = *x1p.add(x);
                let j1 = *x1p.add(x + 1);
                let j2 = *x1p.add(x + 2);
                let j3 = *x1p.add(x + 3);
                let a0 = f32x4(*row_a.add(i0), *row_a.add(i1), *row_a.add(i2), *row_a.add(i3));
                let a1 = f32x4(*row_a.add(j0), *row_a.add(j1), *row_a.add(j2), *row_a.add(j3));
                let b0 = f32x4(*row_b.add(i0), *row_b.add(i1), *row_b.add(i2), *row_b.add(i3));
                let b1 = f32x4(*row_b.add(j0), *row_b.add(j1), *row_b.add(j2), *row_b.add(j3));
                let vfx = v128_load(fxp.add(x) as *const v128);
                let top = f32x4_add(a0, f32x4_mul(f32x4_sub(a1, a0), vfx));
                let bot = f32x4_add(b0, f32x4_mul(f32x4_sub(b1, b0), vfx));
                let out = f32x4_add(top, f32x4_mul(f32x4_sub(bot, top), vfy));
                v128_store(out_row.add(x) as *mut v128, out);
                x += 4;
            }
            while x < tw {
                let x0 = *x0p.add(x);
                let x1 = *x1p.add(x);
                let fx = *fxp.add(x);
                let a0 = *row_a.add(x0);
                let top = a0 + (*row_a.add(x1) - a0) * fx;
                let b0 = *row_b.add(x0);
                let bot = b0 + (*row_b.add(x1) - b0) * fx;
                *out_row.add(x) = top + (bot - top) * fy;
                x += 1;
            }
        }
    }
    0
}

// ---------------------------------------------------------------------------------------------------------------
// 4-neighbour discrete Laplacian (`[[0,1,0],[1,-4,1],[0,1,0]]`, replicate-edge)
//
// Accumulated in f64x2 in exact JS left-to-right order so cancellation near zero (where
// Exposure Fusion adds FUSION_WEIGHT_EPSILON = 1e-12) is bit-identical to the JS reference.

#[no_mangle]
pub extern "C" fn laplacian3x3_f32(src: *const f32, dst: *mut f32, w: usize, h: usize) -> i32 {
    if src.is_null() || dst.is_null() || w == 0 || h == 0 || w.checked_mul(h).is_none() {
        return 1;
    }
    let v4 = f64x2_splat(4.0);
    let max_y = h - 1;

    unsafe {
        for y in 0..h {
            let up = src.add(y.saturating_sub(1) * w);
            let row = src.add(y * w);
            let down = src.add((y + 1).min(max_y) * w);
            let out = dst.add(y * w);

            if w == 1 {
                let c = *row as f64;
                *out = (((*up as f64 + *down as f64) + c) + c - 4.0 * c) as f32;
                continue;
            }

            // x = 0 (left replicates)
            let c0 = *row as f64;
            *out = (((*up as f64 + *down as f64) + c0) + *row.add(1) as f64 - 4.0 * c0) as f32;

            let interior_end = w - 1;
            let mut x = 1usize;
            while x + 4 <= interior_end {
                let u = v128_load(up.add(x) as *const v128);
                let d = v128_load(down.add(x) as *const v128);
                let l = v128_load(row.add(x - 1) as *const v128);
                let r = v128_load(row.add(x + 1) as *const v128);
                let c = v128_load(row.add(x) as *const v128);

                let lo = f64x2_sub(
                    f64x2_add(
                        f64x2_add(f64x2_add(promote_lo(u), promote_lo(d)), promote_lo(l)),
                        promote_lo(r),
                    ),
                    f64x2_mul(v4, promote_lo(c)),
                );
                let hi = f64x2_sub(
                    f64x2_add(
                        f64x2_add(f64x2_add(promote_hi(u), promote_hi(d)), promote_hi(l)),
                        promote_hi(r),
                    ),
                    f64x2_mul(v4, promote_hi(c)),
                );
                v128_store(out.add(x) as *mut v128, pack_f32x4(lo, hi));
                x += 4;
            }
            while x < interior_end {
                let c = *row.add(x) as f64;
                *out.add(x) = (((*up.add(x) as f64 + *down.add(x) as f64) + *row.add(x - 1) as f64)
                    + *row.add(x + 1) as f64
                    - 4.0 * c) as f32;
                x += 1;
            }

            // x = w - 1 (right replicates)
            let last = w - 1;
            let cl = *row.add(last) as f64;
            *out.add(last) = (((*up.add(last) as f64 + *down.add(last) as f64) + *row.add(last - 1) as f64)
                + cl
                - 4.0 * cl) as f32;
        }
    }
    0
}

// ---------------------------------------------------------------------------------------------------------------
// Fused Laplacian band weighted accumulate: `acc[i] += weight[i] * (current[i] - expanded[i])`
// (or `acc[i] += weight[i] * current[i]` when `expanded` is null for the coarsest residual level)

#[no_mangle]
pub extern "C" fn pyramid_accum_band_f32(
    acc: *mut f32,
    weight: *const f32,
    current: *const f32,
    expanded: *const f32,
    len: usize,
) -> i32 {
    if acc.is_null() || weight.is_null() || current.is_null() {
        return 1;
    }
    unsafe {
        let mut i = 0usize;
        if expanded.is_null() {
            while i + 16 <= len {
                for off in [0usize, 4, 8, 12] {
                    let k = i + off;
                    let a = v128_load(acc.add(k) as *const v128);
                    let w = v128_load(weight.add(k) as *const v128);
                    let c = v128_load(current.add(k) as *const v128);
                    v128_store(acc.add(k) as *mut v128, f32x4_add(a, f32x4_mul(w, c)));
                }
                i += 16;
            }
            while i + 4 <= len {
                let a = v128_load(acc.add(i) as *const v128);
                let w = v128_load(weight.add(i) as *const v128);
                let c = v128_load(current.add(i) as *const v128);
                v128_store(acc.add(i) as *mut v128, f32x4_add(a, f32x4_mul(w, c)));
                i += 4;
            }
            while i < len {
                *acc.add(i) += *weight.add(i) * *current.add(i);
                i += 1;
            }
        } else {
            while i + 16 <= len {
                for off in [0usize, 4, 8, 12] {
                    let k = i + off;
                    let a = v128_load(acc.add(k) as *const v128);
                    let w = v128_load(weight.add(k) as *const v128);
                    let c = v128_load(current.add(k) as *const v128);
                    let e = v128_load(expanded.add(k) as *const v128);
                    v128_store(acc.add(k) as *mut v128, f32x4_add(a, f32x4_mul(w, f32x4_sub(c, e))));
                }
                i += 16;
            }
            while i + 4 <= len {
                let a = v128_load(acc.add(i) as *const v128);
                let w = v128_load(weight.add(i) as *const v128);
                let c = v128_load(current.add(i) as *const v128);
                let e = v128_load(expanded.add(i) as *const v128);
                v128_store(acc.add(i) as *mut v128, f32x4_add(a, f32x4_mul(w, f32x4_sub(c, e))));
                i += 4;
            }
            while i < len {
                *acc.add(i) += *weight.add(i) * (*current.add(i) - *expanded.add(i));
                i += 1;
            }
        }
    }
    0
}

// ---------------------------------------------------------------------------------------------------------------
// Single-image Dark Channel Prior dehazing (`dehaze_rgba`, in-place RGBA with 2 reused f32 scratch planes)

/// Compute per-pixel RGB min into `dst_u8[0..total]` (alpha-0 pixels get 255) and return total count of alpha-0 holes.
#[inline]
unsafe fn dehaze_channel_min_u8(rgba: *const u8, dst_u8: *mut u8, total: usize) -> usize {
    let mask_ff = u32x4_splat(0xFF);
    let mask_alpha = u32x4_splat(0xFF00_0000);
    let zero = u32x4_splat(0);
    let v255 = u32x4_splat(255);
    let mut holes = 0usize;
    let mut i = 0usize;

    while i + 16 <= total {
        let p0 = v128_load(rgba.add(i * 4) as *const v128);
        let p1 = v128_load(rgba.add((i + 4) * 4) as *const v128);
        let p2 = v128_load(rgba.add((i + 8) * 4) as *const v128);
        let p3 = v128_load(rgba.add((i + 12) * 4) as *const v128);

        let az0 = i32x4_eq(v128_and(p0, mask_alpha), zero);
        let az1 = i32x4_eq(v128_and(p1, mask_alpha), zero);
        let az2 = i32x4_eq(v128_and(p2, mask_alpha), zero);
        let az3 = i32x4_eq(v128_and(p3, mask_alpha), zero);

        let m0 = {
            let r = v128_and(p0, mask_ff);
            let g = v128_and(u32x4_shr(p0, 8), mask_ff);
            let b = v128_and(u32x4_shr(p0, 16), mask_ff);
            v128_bitselect(v255, u32x4_min(u32x4_min(r, g), b), az0)
        };
        let m1 = {
            let r = v128_and(p1, mask_ff);
            let g = v128_and(u32x4_shr(p1, 8), mask_ff);
            let b = v128_and(u32x4_shr(p1, 16), mask_ff);
            v128_bitselect(v255, u32x4_min(u32x4_min(r, g), b), az1)
        };
        let m2 = {
            let r = v128_and(p2, mask_ff);
            let g = v128_and(u32x4_shr(p2, 8), mask_ff);
            let b = v128_and(u32x4_shr(p2, 16), mask_ff);
            v128_bitselect(v255, u32x4_min(u32x4_min(r, g), b), az2)
        };
        let m3 = {
            let r = v128_and(p3, mask_ff);
            let g = v128_and(u32x4_shr(p3, 8), mask_ff);
            let b = v128_and(u32x4_shr(p3, 16), mask_ff);
            v128_bitselect(v255, u32x4_min(u32x4_min(r, g), b), az3)
        };

        let lo16 = u16x8_narrow_i32x4(m0, m1);
        let hi16 = u16x8_narrow_i32x4(m2, m3);
        v128_store(dst_u8.add(i) as *mut v128, u8x16_narrow_i16x8(lo16, hi16));

        let any_az = v128_or(v128_or(az0, az1), v128_or(az2, az3));
        if v128_any_true(any_az) {
            holes += (i32x4_bitmask(az0).count_ones()
                + i32x4_bitmask(az1).count_ones()
                + i32x4_bitmask(az2).count_ones()
                + i32x4_bitmask(az3).count_ones()) as usize;
        }
        i += 16;
    }

    while i < total {
        let p = i * 4;
        if *rgba.add(p + 3) == 0 {
            *dst_u8.add(i) = 255;
            holes += 1;
        } else {
            let r = *rgba.add(p);
            let g = *rgba.add(p + 1);
            let b = *rgba.add(p + 2);
            *dst_u8.add(i) = r.min(g).min(b);
        }
        i += 1;
    }
    holes
}

/// In-place horizontal van Herk u8 erosion with replicate borders.
unsafe fn van_herk_u8_horiz_inplace(buf: *mut u8, w: usize, h: usize, r: usize) -> bool {
    if r == 0 || w <= 1 {
        return true;
    }
    if r >= w - 1 {
        for y in 0..h {
            let row = buf.add(y * w);
            let mut m = *row;
            for x in 1..w {
                m = m.min(*row.add(x));
            }
            core::ptr::write_bytes(row, m, w);
        }
        return true;
    }

    let win = 2 * r + 1;
    let pad_len = w + 2 * r;
    let Some(mut pad) = try_vec(pad_len, 0u8) else { return false; };
    let Some(mut pre) = try_vec(pad_len, 0u8) else { return false; };
    let Some(mut suf) = try_vec(pad_len, 0u8) else { return false; };
    let pad_p = pad.as_mut_ptr();
    let pre_p = pre.as_mut_ptr();
    let suf_p = suf.as_mut_ptr();
    let off = win - 1;

    for y in 0..h {
        let row = buf.add(y * w);
        core::ptr::write_bytes(pad_p, *row, r);
        core::ptr::copy_nonoverlapping(row, pad_p.add(r), w);
        core::ptr::write_bytes(pad_p.add(r + w), *row.add(w - 1), r);

        let mut b = 0usize;
        while b < pad_len {
            let end = (b + win).min(pad_len);
            let mut m = *pad_p.add(b);
            *pre_p.add(b) = m;
            for k in (b + 1)..end {
                m = m.min(*pad_p.add(k));
                *pre_p.add(k) = m;
            }
            let mut m = *pad_p.add(end - 1);
            *suf_p.add(end - 1) = m;
            let mut k = end - 1;
            while k > b {
                k -= 1;
                m = m.min(*pad_p.add(k));
                *suf_p.add(k) = m;
            }
            b += win;
        }

        let mut x = 0usize;
        while x + 16 <= w {
            let a = v128_load(suf_p.add(x) as *const v128);
            let b_v = v128_load(pre_p.add(x + off) as *const v128);
            v128_store(row.add(x) as *mut v128, u8x16_min(a, b_v));
            x += 16;
        }
        while x < w {
            *row.add(x) = (*suf_p.add(x)).min(*pre_p.add(x + off));
            x += 1;
        }
    }
    true
}

/// Row-major L1-tiled vertical van Herk u8 erosion using `u8x16_min` (16 columns per SIMD op).
unsafe fn van_herk_u8_vert(src: *const u8, dst: *mut u8, w: usize, h: usize, r: usize) -> bool {
    if r == 0 || h <= 1 {
        core::ptr::copy_nonoverlapping(src, dst, w * h);
        return true;
    }
    if r >= h - 1 {
        let Some(mut min_row) = try_vec(w, 255u8) else { return false; };
        let mp = min_row.as_mut_ptr();
        core::ptr::copy_nonoverlapping(src, mp, w);
        for y in 1..h {
            let row = src.add(y * w);
            let mut x = 0usize;
            while x + 16 <= w {
                let a = v128_load(mp.add(x) as *const v128);
                let b = v128_load(row.add(x) as *const v128);
                v128_store(mp.add(x) as *mut v128, u8x16_min(a, b));
                x += 16;
            }
            while x < w {
                *mp.add(x) = (*mp.add(x)).min(*row.add(x));
                x += 1;
            }
        }
        for y in 0..h {
            core::ptr::copy_nonoverlapping(mp, dst.add(y * w), w);
        }
        return true;
    }

    let win = 2 * r + 1;
    let max_y = (h - 1) as isize;
    let r_isize = r as isize;
    let tile_cap = ((32768 / win).min(256).max(16)) & !15;
    let Some(mut suf_block) = try_vec(win * tile_cap, 0u8) else { return false; };
    let Some(mut pre_row) = try_vec(tile_cap, 0u8) else { return false; };
    let suf_p = suf_block.as_mut_ptr();
    let pre_p = pre_row.as_mut_ptr();

    let mut y_start = 0usize;
    while y_start < h {
        let block_rows = win.min(h - y_start);
        let mut x_base = 0usize;
        while x_base < w {
            let tile_w = tile_cap.min(w - x_base);

            // Suffix minima down from k = win - 1 to 0
            let ry_last = clamp_isize((y_start + win - 1) as isize - r_isize, max_y);
            core::ptr::copy_nonoverlapping(src.add(ry_last * w + x_base), suf_p.add((win - 1) * tile_w), tile_w);

            let mut k = win - 1;
            while k > 0 {
                k -= 1;
                let ry = clamp_isize((y_start + k) as isize - r_isize, max_y);
                let s_row = src.add(ry * w + x_base);
                let prev = suf_p.add((k + 1) * tile_w);
                let cur = suf_p.add(k * tile_w);
                let mut j = 0usize;
                while j + 32 <= tile_w {
                    let a0 = v128_load(prev.add(j) as *const v128);
                    let b0 = v128_load(s_row.add(j) as *const v128);
                    let a1 = v128_load(prev.add(j + 16) as *const v128);
                    let b1 = v128_load(s_row.add(j + 16) as *const v128);
                    v128_store(cur.add(j) as *mut v128, u8x16_min(a0, b0));
                    v128_store(cur.add(j + 16) as *mut v128, u8x16_min(a1, b1));
                    j += 32;
                }
                while j + 16 <= tile_w {
                    let a = v128_load(prev.add(j) as *const v128);
                    let b = v128_load(s_row.add(j) as *const v128);
                    v128_store(cur.add(j) as *mut v128, u8x16_min(a, b));
                    j += 16;
                }
                while j < tile_w {
                    *cur.add(j) = (*prev.add(j)).min(*s_row.add(j));
                    j += 1;
                }
            }

            // k = 0 output row
            core::ptr::copy_nonoverlapping(suf_p, dst.add(y_start * w + x_base), tile_w);

            // k = 1 .. block_rows - 1
            for k in 1..block_rows {
                let ry = clamp_isize((y_start + win + k - 1) as isize - r_isize, max_y);
                let s_row = src.add(ry * w + x_base);
                let suf_cur = suf_p.add(k * tile_w);
                let out_row = dst.add((y_start + k) * w + x_base);
                if k == 1 {
                    let mut j = 0usize;
                    while j + 32 <= tile_w {
                        let p0 = v128_load(s_row.add(j) as *const v128);
                        let p1 = v128_load(s_row.add(j + 16) as *const v128);
                        v128_store(pre_p.add(j) as *mut v128, p0);
                        v128_store(pre_p.add(j + 16) as *mut v128, p1);
                        let sf0 = v128_load(suf_cur.add(j) as *const v128);
                        let sf1 = v128_load(suf_cur.add(j + 16) as *const v128);
                        v128_store(out_row.add(j) as *mut v128, u8x16_min(sf0, p0));
                        v128_store(out_row.add(j + 16) as *mut v128, u8x16_min(sf1, p1));
                        j += 32;
                    }
                    while j + 16 <= tile_w {
                        let p = v128_load(s_row.add(j) as *const v128);
                        v128_store(pre_p.add(j) as *mut v128, p);
                        let sf = v128_load(suf_cur.add(j) as *const v128);
                        v128_store(out_row.add(j) as *mut v128, u8x16_min(sf, p));
                        j += 16;
                    }
                    while j < tile_w {
                        let p = *s_row.add(j);
                        *pre_p.add(j) = p;
                        *out_row.add(j) = (*suf_cur.add(j)).min(p);
                        j += 1;
                    }
                } else {
                    let mut j = 0usize;
                    while j + 32 <= tile_w {
                        let p0 = u8x16_min(v128_load(pre_p.add(j) as *const v128), v128_load(s_row.add(j) as *const v128));
                        let p1 = u8x16_min(v128_load(pre_p.add(j + 16) as *const v128), v128_load(s_row.add(j + 16) as *const v128));
                        v128_store(pre_p.add(j) as *mut v128, p0);
                        v128_store(pre_p.add(j + 16) as *mut v128, p1);
                        let sf0 = v128_load(suf_cur.add(j) as *const v128);
                        let sf1 = v128_load(suf_cur.add(j + 16) as *const v128);
                        v128_store(out_row.add(j) as *mut v128, u8x16_min(sf0, p0));
                        v128_store(out_row.add(j + 16) as *mut v128, u8x16_min(sf1, p1));
                        j += 32;
                    }
                    while j + 16 <= tile_w {
                        let p = u8x16_min(v128_load(pre_p.add(j) as *const v128), v128_load(s_row.add(j) as *const v128));
                        v128_store(pre_p.add(j) as *mut v128, p);
                        let sf = v128_load(suf_cur.add(j) as *const v128);
                        v128_store(out_row.add(j) as *mut v128, u8x16_min(sf, p));
                        j += 16;
                    }
                    while j < tile_w {
                        let p = (*pre_p.add(j)).min(*s_row.add(j));
                        *pre_p.add(j) = p;
                        *out_row.add(j) = (*suf_cur.add(j)).min(p);
                        j += 1;
                    }
                }
            }
            x_base += tile_cap;
        }
        y_start += win;
    }
    true
}

/// Atmospheric light estimation via 256-bin histogram over `dark_u8`, SIMD-skipping below-threshold blocks.
unsafe fn dehaze_estimate_atmosphere(
    rgba: *const u8,
    dark_u8: *const u8,
    total: usize,
    holes: usize,
) -> (u8, u8, u8) {
    let visible = total - holes;
    let pick = ((visible as f64) * 0.001).floor().max(1.0) as usize;
    let mut hist = [0u32; 256];
    if holes == 0 {
        for i in 0..total {
            hist[*dark_u8.add(i) as usize] += 1;
        }
    } else {
        for i in 0..total {
            if *rgba.add(i * 4 + 3) != 0 {
                hist[*dark_u8.add(i) as usize] += 1;
            }
        }
    }

    let mut threshold = 255u8;
    let mut accum = 0usize;
    for v in (0..256).rev() {
        accum += hist[v] as usize;
        if accum >= pick {
            threshold = v as u8;
            break;
        }
    }

    let v_thresh = u8x16_splat(threshold);
    let mut best = -1i32;
    let mut best_r = 0u8;
    let mut best_g = 0u8;
    let mut best_b = 0u8;
    let mut i = 0usize;
    while i + 16 <= total {
        let d = v128_load(dark_u8.add(i) as *const v128);
        let mask = u8x16_ge(d, v_thresh);
        if v128_any_true(mask) {
            let mut bits = u8x16_bitmask(mask) as u32;
            while bits != 0 {
                let lane = bits.trailing_zeros() as usize;
                bits &= bits - 1;
                let p = (i + lane) * 4;
                if holes == 0 || *rgba.add(p + 3) != 0 {
                    let r = *rgba.add(p);
                    let g = *rgba.add(p + 1);
                    let b = *rgba.add(p + 2);
                    let intensity = r as i32 + g as i32 + b as i32;
                    if intensity > best {
                        best = intensity;
                        best_r = r;
                        best_g = g;
                        best_b = b;
                    }
                }
            }
        }
        i += 16;
    }
    while i < total {
        if *dark_u8.add(i) >= threshold && (holes == 0 || *rgba.add(i * 4 + 3) != 0) {
            let p = i * 4;
            let r = *rgba.add(p);
            let g = *rgba.add(p + 1);
            let b = *rgba.add(p + 2);
            let intensity = r as i32 + g as i32 + b as i32;
            if intensity > best {
                best = intensity;
                best_r = r;
                best_g = g;
                best_b = b;
            }
        }
        i += 1;
    }
    (best_r.max(1), best_g.max(1), best_b.max(1))
}

/// Compute `norm_min[i] = alpha==0 ? +inf : min(r/ar, g/ag, b/ab)` using `f32x4`.
unsafe fn dehaze_norm_min_f32(
    rgba: *const u8,
    dst: *mut f32,
    total: usize,
    ar: u8,
    ag: u8,
    ab: u8,
    has_holes: bool,
) {
    let inv_ar = (1.0 / ar as f64) as f32;
    let inv_ag = (1.0 / ag as f64) as f32;
    let inv_ab = (1.0 / ab as f64) as f32;
    let v_inv_ar = f32x4_splat(inv_ar);
    let v_inv_ag = f32x4_splat(inv_ag);
    let v_inv_ab = f32x4_splat(inv_ab);
    let mask_ff = u32x4_splat(0xFF);
    let mask_alpha = u32x4_splat(0xFF00_0000);
    let zero = u32x4_splat(0);
    let v_inf = f32x4_splat(f32::INFINITY);

    let mut i = 0usize;
    if !has_holes {
        while i + 4 <= total {
            let px = v128_load(rgba.add(i * 4) as *const v128);
            let r = f32x4_mul(f32x4_convert_u32x4(v128_and(px, mask_ff)), v_inv_ar);
            let g = f32x4_mul(f32x4_convert_u32x4(v128_and(u32x4_shr(px, 8), mask_ff)), v_inv_ag);
            let b = f32x4_mul(f32x4_convert_u32x4(v128_and(u32x4_shr(px, 16), mask_ff)), v_inv_ab);
            v128_store(dst.add(i) as *mut v128, f32x4_pmin(f32x4_pmin(r, g), b));
            i += 4;
        }
    } else {
        while i + 4 <= total {
            let px = v128_load(rgba.add(i * 4) as *const v128);
            let r = f32x4_mul(f32x4_convert_u32x4(v128_and(px, mask_ff)), v_inv_ar);
            let g = f32x4_mul(f32x4_convert_u32x4(v128_and(u32x4_shr(px, 8), mask_ff)), v_inv_ag);
            let b = f32x4_mul(f32x4_convert_u32x4(v128_and(u32x4_shr(px, 16), mask_ff)), v_inv_ab);
            let m = f32x4_pmin(f32x4_pmin(r, g), b);
            let az = i32x4_eq(v128_and(px, mask_alpha), zero);
            v128_store(dst.add(i) as *mut v128, v128_bitselect(v_inf, m, az));
            i += 4;
        }
    }
    while i < total {
        let p = i * 4;
        if has_holes && *rgba.add(p + 3) == 0 {
            *dst.add(i) = f32::INFINITY;
        } else {
            let r = *rgba.add(p) as f32 * inv_ar;
            let g = *rgba.add(p + 1) as f32 * inv_ag;
            let b = *rgba.add(p + 2) as f32 * inv_ab;
            let m = if r < g { r } else { g };
            *dst.add(i) = if b < m { b } else { m };
        }
        i += 1;
    }
}

/// In-place horizontal van Herk f32 erosion with replicate borders (`f32x4_pmin` combine).
unsafe fn van_herk_f32_horiz_inplace(buf: *mut f32, w: usize, h: usize, r: usize) -> bool {
    if r == 0 || w <= 1 {
        return true;
    }
    if r >= w - 1 {
        for y in 0..h {
            let row = buf.add(y * w);
            let mut m = *row;
            for x in 1..w {
                let v = *row.add(x);
                if v < m {
                    m = v;
                }
            }
            let vm = f32x4_splat(m);
            let mut x = 0usize;
            while x + 4 <= w {
                v128_store(row.add(x) as *mut v128, vm);
                x += 4;
            }
            while x < w {
                *row.add(x) = m;
                x += 1;
            }
        }
        return true;
    }

    let win = 2 * r + 1;
    let pad_len = w + 2 * r;
    let Some(mut pad) = try_vec(pad_len, 0.0f32) else { return false; };
    let Some(mut pre) = try_vec(pad_len, 0.0f32) else { return false; };
    let Some(mut suf) = try_vec(pad_len, 0.0f32) else { return false; };
    let pad_p = pad.as_mut_ptr();
    let pre_p = pre.as_mut_ptr();
    let suf_p = suf.as_mut_ptr();
    let off = win - 1;

    for y in 0..h {
        let row = buf.add(y * w);
        let first = *row;
        for i in 0..r {
            *pad_p.add(i) = first;
        }
        core::ptr::copy_nonoverlapping(row, pad_p.add(r), w);
        let last = *row.add(w - 1);
        let tail = pad_p.add(r + w);
        for i in 0..r {
            *tail.add(i) = last;
        }

        let mut b = 0usize;
        while b < pad_len {
            let end = (b + win).min(pad_len);
            let mut m = *pad_p.add(b);
            *pre_p.add(b) = m;
            for k in (b + 1)..end {
                let v = *pad_p.add(k);
                if v < m {
                    m = v;
                }
                *pre_p.add(k) = m;
            }
            let mut m = *pad_p.add(end - 1);
            *suf_p.add(end - 1) = m;
            let mut k = end - 1;
            while k > b {
                k -= 1;
                let v = *pad_p.add(k);
                if v < m {
                    m = v;
                }
                *suf_p.add(k) = m;
            }
            b += win;
        }

        let mut x = 0usize;
        while x + 4 <= w {
            let a = v128_load(suf_p.add(x) as *const v128);
            let b_v = v128_load(pre_p.add(x + off) as *const v128);
            v128_store(row.add(x) as *mut v128, f32x4_pmin(a, b_v));
            x += 4;
        }
        while x < w {
            let a = *suf_p.add(x);
            let b_v = *pre_p.add(x + off);
            *row.add(x) = if a < b_v { a } else { b_v };
            x += 1;
        }
    }
    true
}

/// Row-major L1-tiled vertical van Herk f32 erosion using `f32x4_pmin` (4 columns per SIMD op).
unsafe fn van_herk_f32_vert(src: *const f32, dst: *mut f32, w: usize, h: usize, r: usize) -> bool {
    if r == 0 || h <= 1 {
        core::ptr::copy_nonoverlapping(src, dst, w * h);
        return true;
    }
    if r >= h - 1 {
        let Some(mut min_row) = try_vec(w, f32::INFINITY) else { return false; };
        let mp = min_row.as_mut_ptr();
        core::ptr::copy_nonoverlapping(src, mp, w);
        for y in 1..h {
            let row = src.add(y * w);
            let mut x = 0usize;
            while x + 4 <= w {
                let a = v128_load(mp.add(x) as *const v128);
                let b = v128_load(row.add(x) as *const v128);
                v128_store(mp.add(x) as *mut v128, f32x4_pmin(a, b));
                x += 4;
            }
            while x < w {
                let a = *mp.add(x);
                let b = *row.add(x);
                *mp.add(x) = if a < b { a } else { b };
                x += 1;
            }
        }
        for y in 0..h {
            core::ptr::copy_nonoverlapping(mp, dst.add(y * w), w);
        }
        return true;
    }

    let win = 2 * r + 1;
    let max_y = (h - 1) as isize;
    let r_isize = r as isize;
    let tile_cap = ((8192 / win).min(128).max(4)) & !3;
    let Some(mut suf_block) = try_vec(win * tile_cap, 0.0f32) else { return false; };
    let Some(mut pre_row) = try_vec(tile_cap, 0.0f32) else { return false; };
    let suf_p = suf_block.as_mut_ptr();
    let pre_p = pre_row.as_mut_ptr();

    let mut y_start = 0usize;
    while y_start < h {
        let block_rows = win.min(h - y_start);
        let mut x_base = 0usize;
        while x_base < w {
            let tile_w = tile_cap.min(w - x_base);

            let ry_last = clamp_isize((y_start + win - 1) as isize - r_isize, max_y);
            core::ptr::copy_nonoverlapping(src.add(ry_last * w + x_base), suf_p.add((win - 1) * tile_w), tile_w);

            let mut k = win - 1;
            while k > 0 {
                k -= 1;
                let ry = clamp_isize((y_start + k) as isize - r_isize, max_y);
                let s_row = src.add(ry * w + x_base);
                let prev = suf_p.add((k + 1) * tile_w);
                let cur = suf_p.add(k * tile_w);
                let mut j = 0usize;
                while j + 8 <= tile_w {
                    let a0 = v128_load(prev.add(j) as *const v128);
                    let b0 = v128_load(s_row.add(j) as *const v128);
                    let a1 = v128_load(prev.add(j + 4) as *const v128);
                    let b1 = v128_load(s_row.add(j + 4) as *const v128);
                    v128_store(cur.add(j) as *mut v128, f32x4_pmin(a0, b0));
                    v128_store(cur.add(j + 4) as *mut v128, f32x4_pmin(a1, b1));
                    j += 8;
                }
                while j + 4 <= tile_w {
                    let a = v128_load(prev.add(j) as *const v128);
                    let b = v128_load(s_row.add(j) as *const v128);
                    v128_store(cur.add(j) as *mut v128, f32x4_pmin(a, b));
                    j += 4;
                }
                while j < tile_w {
                    let a = *prev.add(j);
                    let b = *s_row.add(j);
                    *cur.add(j) = if a < b { a } else { b };
                    j += 1;
                }
            }

            core::ptr::copy_nonoverlapping(suf_p, dst.add(y_start * w + x_base), tile_w);

            for k in 1..block_rows {
                let ry = clamp_isize((y_start + win + k - 1) as isize - r_isize, max_y);
                let s_row = src.add(ry * w + x_base);
                let suf_cur = suf_p.add(k * tile_w);
                let out_row = dst.add((y_start + k) * w + x_base);
                if k == 1 {
                    let mut j = 0usize;
                    while j + 8 <= tile_w {
                        let p0 = v128_load(s_row.add(j) as *const v128);
                        let p1 = v128_load(s_row.add(j + 4) as *const v128);
                        v128_store(pre_p.add(j) as *mut v128, p0);
                        v128_store(pre_p.add(j + 4) as *mut v128, p1);
                        let sf0 = v128_load(suf_cur.add(j) as *const v128);
                        let sf1 = v128_load(suf_cur.add(j + 4) as *const v128);
                        v128_store(out_row.add(j) as *mut v128, f32x4_pmin(sf0, p0));
                        v128_store(out_row.add(j + 4) as *mut v128, f32x4_pmin(sf1, p1));
                        j += 8;
                    }
                    while j + 4 <= tile_w {
                        let p = v128_load(s_row.add(j) as *const v128);
                        v128_store(pre_p.add(j) as *mut v128, p);
                        let sf = v128_load(suf_cur.add(j) as *const v128);
                        v128_store(out_row.add(j) as *mut v128, f32x4_pmin(sf, p));
                        j += 4;
                    }
                    while j < tile_w {
                        let p = *s_row.add(j);
                        *pre_p.add(j) = p;
                        let sf = *suf_cur.add(j);
                        *out_row.add(j) = if sf < p { sf } else { p };
                        j += 1;
                    }
                } else {
                    let mut j = 0usize;
                    while j + 8 <= tile_w {
                        let p0 = f32x4_pmin(v128_load(pre_p.add(j) as *const v128), v128_load(s_row.add(j) as *const v128));
                        let p1 = f32x4_pmin(v128_load(pre_p.add(j + 4) as *const v128), v128_load(s_row.add(j + 4) as *const v128));
                        v128_store(pre_p.add(j) as *mut v128, p0);
                        v128_store(pre_p.add(j + 4) as *mut v128, p1);
                        let sf0 = v128_load(suf_cur.add(j) as *const v128);
                        let sf1 = v128_load(suf_cur.add(j + 4) as *const v128);
                        v128_store(out_row.add(j) as *mut v128, f32x4_pmin(sf0, p0));
                        v128_store(out_row.add(j + 4) as *mut v128, f32x4_pmin(sf1, p1));
                        j += 8;
                    }
                    while j + 4 <= tile_w {
                        let p = f32x4_pmin(v128_load(pre_p.add(j) as *const v128), v128_load(s_row.add(j) as *const v128));
                        v128_store(pre_p.add(j) as *mut v128, p);
                        let sf = v128_load(suf_cur.add(j) as *const v128);
                        v128_store(out_row.add(j) as *mut v128, f32x4_pmin(sf, p));
                        j += 4;
                    }
                    while j < tile_w {
                        let p0 = *pre_p.add(j);
                        let sv = *s_row.add(j);
                        let p = if p0 < sv { p0 } else { sv };
                        *pre_p.add(j) = p;
                        let sf = *suf_cur.add(j);
                        *out_row.add(j) = if sf < p { sf } else { p };
                        j += 1;
                    }
                }
            }
            x_base += tile_cap;
        }
        y_start += win;
    }
    true
}

/// Write horizontal truncated box blur of `prefix[0..=w]` into `dst_row[0..w]`.
#[inline]
unsafe fn box_blur_horiz_from_prefix(prefix: *const f64, dst_row: *mut f32, w: usize, sr: usize) {
    if sr < w && w > 2 * sr {
        // Left truncated border: x0 = 0, x1 = x + sr
        for x in 0..sr {
            let x1 = x + sr;
            *dst_row.add(x) = ((*prefix.add(x1 + 1) - *prefix) / ((x1 + 1) as f64)) as f32;
        }
        // Interior: constant window 2*sr + 1, vectorized in f64x2 (4 outputs/iter)
        let inv = f64x2_splat(1.0 / ((2 * sr + 1) as f64));
        let interior_end = w - sr;
        let mut x = sr;
        while x + 4 <= interior_end {
            let hi0 = v128_load(prefix.add(x + sr + 1) as *const v128);
            let lo0 = v128_load(prefix.add(x - sr) as *const v128);
            let hi1 = v128_load(prefix.add(x + sr + 3) as *const v128);
            let lo1 = v128_load(prefix.add(x - sr + 2) as *const v128);
            let s0 = f64x2_mul(f64x2_sub(hi0, lo0), inv);
            let s1 = f64x2_mul(f64x2_sub(hi1, lo1), inv);
            v128_store(dst_row.add(x) as *mut v128, pack_f32x4(s0, s1));
            x += 4;
        }
        let inv_s = 1.0 / ((2 * sr + 1) as f64);
        while x < interior_end {
            *dst_row.add(x) = ((*prefix.add(x + sr + 1) - *prefix.add(x - sr)) * inv_s) as f32;
            x += 1;
        }
        // Right truncated border: x0 = x - sr, x1 = w - 1
        let max_x = w - 1;
        let p_end = *prefix.add(w);
        for x in interior_end..w {
            let x0 = x - sr;
            *dst_row.add(x) = ((p_end - *prefix.add(x0)) / ((max_x - x0 + 1) as f64)) as f32;
        }
    } else {
        let max_x = w - 1;
        for x in 0..w {
            let x0 = x.saturating_sub(sr);
            let x1 = x.saturating_add(sr).min(max_x);
            *dst_row.add(x) = ((*prefix.add(x1 + 1) - *prefix.add(x0)) / ((x1 - x0 + 1) as f64)) as f32;
        }
    }
}

/// Update `col_sums[0..w]` (`f64`) by adding `add_row` (`f32`) using `f64x2_add`.
#[inline]
unsafe fn col_sums_add_row(col_sums: *mut f64, add_row: *const f32, w: usize) {
    let mut x = 0usize;
    while x + 4 <= w {
        let v = v128_load(add_row.add(x) as *const v128);
        let c0 = v128_load(col_sums.add(x) as *const v128);
        let c1 = v128_load(col_sums.add(x + 2) as *const v128);
        v128_store(col_sums.add(x) as *mut v128, f64x2_add(c0, promote_lo(v)));
        v128_store(col_sums.add(x + 2) as *mut v128, f64x2_add(c1, promote_hi(v)));
        x += 4;
    }
    while x < w {
        *col_sums.add(x) += *add_row.add(x) as f64;
        x += 1;
    }
}

/// Update `col_sums[0..w]` (`f64`) by subtracting `sub_row` (`f32`) using `f64x2_sub`.
#[inline]
unsafe fn col_sums_sub_row(col_sums: *mut f64, sub_row: *const f32, w: usize) {
    let mut x = 0usize;
    while x + 4 <= w {
        let v = v128_load(sub_row.add(x) as *const v128);
        let c0 = v128_load(col_sums.add(x) as *const v128);
        let c1 = v128_load(col_sums.add(x + 2) as *const v128);
        v128_store(col_sums.add(x) as *mut v128, f64x2_sub(c0, promote_lo(v)));
        v128_store(col_sums.add(x + 2) as *mut v128, f64x2_sub(c1, promote_hi(v)));
        x += 4;
    }
    while x < w {
        *col_sums.add(x) -= *sub_row.add(x) as f64;
        x += 1;
    }
}

/// Recover 4 RGBA pixels in SIMD: `J = (I - A) / max(t, t0) + A`, clamping to [0, 255] with ties-to-even rounding.
#[inline(always)]
unsafe fn recover_4px_simd(
    orig: v128,
    vt: v128,
    var: v128,
    vag: v128,
    vab: v128,
    vt0: v128,
    v1: v128,
    mask_ff: v128,
    mask_alpha: v128,
    zero: v128,
    v255: v128,
    has_holes: bool,
) -> v128 {
    let tt = f32x4_pmax(vt, vt0);
    let inv_tt = f32x4_div(v1, tt);
    let r = f32x4_convert_u32x4(v128_and(orig, mask_ff));
    let g = f32x4_convert_u32x4(v128_and(u32x4_shr(orig, 8), mask_ff));
    let b = f32x4_convert_u32x4(v128_and(u32x4_shr(orig, 16), mask_ff));
    let rf = f32x4_add(f32x4_mul(f32x4_sub(r, var), inv_tt), var);
    let gf = f32x4_add(f32x4_mul(f32x4_sub(g, vag), inv_tt), vag);
    let bf = f32x4_add(f32x4_mul(f32x4_sub(b, vab), inv_tt), vab);
    let ru = u32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_pmax(zero, f32x4_pmin(v255, rf))));
    let gu = u32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_pmax(zero, f32x4_pmin(v255, gf))));
    let bu = u32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_pmax(zero, f32x4_pmin(v255, bf))));
    let packed = v128_or(
        v128_or(ru, u32x4_shl(gu, 8)),
        v128_or(u32x4_shl(bu, 16), v128_and(orig, mask_alpha)),
    );
    if has_holes {
        let az = i32x4_eq(v128_and(orig, mask_alpha), zero);
        v128_bitselect(orig, packed, az)
    } else {
        packed
    }
}

#[inline(always)]
unsafe fn recover_1px_scalar(px: *mut u8, t_val: f32, ar: f32, ag: f32, ab: f32, t0: f32, has_holes: bool) {
    if has_holes && *px.add(3) == 0 {
        return;
    }
    let tt = if t_val < t0 { t0 } else { t_val };
    let inv_tt = 1.0f32 / tt;
    let r = ((*px as f32 - ar) * inv_tt + ar).clamp(0.0, 255.0).round_ties_even() as u8;
    let g = ((*px.add(1) as f32 - ag) * inv_tt + ag).clamp(0.0, 255.0).round_ties_even() as u8;
    let b = ((*px.add(2) as f32 - ab) * inv_tt + ab).clamp(0.0, 255.0).round_ties_even() as u8;
    *px = r;
    *px.add(1) = g;
    *px.add(2) = b;
}

/// In-place Dark Channel Prior dehazing on a `w * h` RGBA buffer (`w * h * 4` bytes).
/// Uses 2 reused `f32` scratch planes (reused for `u8` dark channel in phase 1, and fused vertical box blur +
/// radiance recovery in phase 3 so even alpha-0 holed images never need a 3rd plane).
#[no_mangle]
pub extern "C" fn dehaze_rgba(
    rgba: *mut u8,
    w: usize,
    h: usize,
    patch_radius: usize,
    omega: f32,
    t0: f32,
    smooth_radius: usize,
) -> i32 {
    if rgba.is_null() || w == 0 || h == 0 || !omega.is_finite() || !t0.is_finite() {
        return 1;
    }
    let Some(total) = w.checked_mul(h) else {
        return 1;
    };
    if total.checked_mul(4).is_none() {
        return 1;
    }

    let r = patch_radius.max(1);
    let omega = omega.clamp(0.0, 1.0);
    let t0 = t0.clamp(0.01, 0.9);
    let sr = smooth_radius;

    let Some(mut plane_a) = try_vec(total, 0.0f32) else {
        return 1;
    };
    let Some(mut plane_b) = try_vec(total, 0.0f32) else {
        return 1;
    };

    unsafe {
        // Phase 1: u8 dark channel (reusing first `total` bytes of plane_a / plane_b) + atmosphere estimation.
        let ch_min_u8 = plane_a.as_mut_ptr() as *mut u8;
        let dark_u8 = plane_b.as_mut_ptr() as *mut u8;
        let holes = dehaze_channel_min_u8(rgba, ch_min_u8, total);
        if holes == total {
            return 0;
        }
        let has_holes = holes > 0;
        if !van_herk_u8_horiz_inplace(ch_min_u8, w, h, r) {
            return 1;
        }
        if !van_herk_u8_vert(ch_min_u8, dark_u8, w, h, r) {
            return 1;
        }
        let (ar_u8, ag_u8, ab_u8) = dehaze_estimate_atmosphere(rgba, dark_u8, total, holes);

        // Phase 2: normalized dark channel I/A in f32 (plane_a -> plane_b).
        let pa = plane_a.as_mut_ptr();
        let pb = plane_b.as_mut_ptr();
        dehaze_norm_min_f32(rgba, pa, total, ar_u8, ag_u8, ab_u8, has_holes);
        if !van_herk_f32_horiz_inplace(pa, w, h, r) {
            return 1;
        }
        if !van_herk_f32_vert(pa, pb, w, h, r) {
            return 1;
        }

        // Phase 3: transmission t = 1 - omega * normDark, optional box blur, and fused radiance recovery.
        let ar = ar_u8 as f32;
        let ag = ag_u8 as f32;
        let ab = ab_u8 as f32;
        let var = f32x4_splat(ar);
        let vag = f32x4_splat(ag);
        let vab = f32x4_splat(ab);
        let vt0 = f32x4_splat(t0);
        let v1 = f32x4_splat(1.0);
        let v_omega = f32x4_splat(omega);
        let mask_ff = u32x4_splat(0xFF);
        let mask_alpha = u32x4_splat(0xFF00_0000);
        let zero = f32x4_splat(0.0);
        let v255 = f32x4_splat(255.0);

        if sr == 0 {
            let mut i = 0usize;
            while i + 4 <= total {
                let orig = v128_load(rgba.add(i * 4) as *const v128);
                let nd = v128_load(pb.add(i) as *const v128);
                let vt = f32x4_sub(v1, f32x4_mul(v_omega, nd));
                let out = recover_4px_simd(orig, vt, var, vag, vab, vt0, v1, mask_ff, mask_alpha, zero, v255, has_holes);
                v128_store(rgba.add(i * 4) as *mut v128, out);
                i += 4;
            }
            while i < total {
                let t_val = 1.0f32 - omega * *pb.add(i);
                recover_1px_scalar(rgba.add(i * 4), t_val, ar, ag, ab, t0, has_holes);
                i += 1;
            }
            return 0;
        }

        let Some(mut prefix) = try_vec(w + 1, 0.0f64) else {
            return 1;
        };
        let Some(mut col_sums) = try_vec(w, 0.0f64) else {
            return 1;
        };
        let pref_p = prefix.as_mut_ptr();
        let col_p = col_sums.as_mut_ptr();
        let omega_f64 = omega as f64;
        let max_y = h - 1;
        let init_y1 = sr.min(max_y);

        if !has_holes {
            // Horizontal box blur of `t = 1 - omega * normDark` from plane_b -> plane_a.
            for y in 0..h {
                let src_row = pb.add(y * w);
                *pref_p = 0.0;
                let mut acc = 0.0f64;
                for x in 0..w {
                    let t_f32 = (1.0 - omega_f64 * (*src_row.add(x) as f64)) as f32;
                    acc += t_f32 as f64;
                    *pref_p.add(x + 1) = acc;
                }
                box_blur_horiz_from_prefix(pref_p, pa.add(y * w), w, sr);
            }

            // Vertical box blur of plane_a fused directly with radiance recovery into rgba.
            for y in 0..=init_y1 {
                col_sums_add_row(col_p, pa.add(y * w), w);
            }
            for y in 0..h {
                let y0 = y.saturating_sub(sr);
                let y1 = y.saturating_add(sr).min(max_y);
                if y > 0 {
                    let prev_y0 = (y - 1).saturating_sub(sr);
                    let prev_y1 = (y - 1).saturating_add(sr).min(max_y);
                    if y0 > prev_y0 {
                        col_sums_sub_row(col_p, pa.add(prev_y0 * w), w);
                    }
                    if y1 > prev_y1 {
                        col_sums_add_row(col_p, pa.add(y1 * w), w);
                    }
                }
                let inv = 1.0 / ((y1 - y0 + 1) as f64);
                let v_inv = f64x2_splat(inv);
                let rgba_row = rgba.add(y * w * 4);
                let mut x = 0usize;
                while x + 4 <= w {
                    let s0 = f64x2_mul(v128_load(col_p.add(x) as *const v128), v_inv);
                    let s1 = f64x2_mul(v128_load(col_p.add(x + 2) as *const v128), v_inv);
                    let vt = pack_f32x4(s0, s1);
                    let orig = v128_load(rgba_row.add(x * 4) as *const v128);
                    let out = recover_4px_simd(orig, vt, var, vag, vab, vt0, v1, mask_ff, mask_alpha, zero, v255, false);
                    v128_store(rgba_row.add(x * 4) as *mut v128, out);
                    x += 4;
                }
                while x < w {
                    let t_val = (*col_p.add(x) * inv) as f32;
                    recover_1px_scalar(rgba_row.add(x * 4), t_val, ar, ag, ab, t0, false);
                    x += 1;
                }
            }
            return 0;
        }

        // Masked box blur (holes > 0):
        // Step A: horizontal blur of tv = (alpha == 0 ? 0 : 1 - omega * normDark) from plane_b -> plane_a.
        for y in 0..h {
            let src_row = pb.add(y * w);
            let rgba_row = rgba.add(y * w * 4);
            *pref_p = 0.0;
            let mut acc = 0.0f64;
            for x in 0..w {
                if *rgba_row.add(x * 4 + 3) != 0 {
                    let t_f32 = (1.0 - omega_f64 * (*src_row.add(x) as f64)) as f32;
                    acc += t_f32 as f64;
                }
                *pref_p.add(x + 1) = acc;
            }
            box_blur_horiz_from_prefix(pref_p, pa.add(y * w), w, sr);
        }

        // Step B: vertical blur of tv_horiz from plane_a -> plane_b (`tv_blur`).
        for y in 0..=init_y1 {
            col_sums_add_row(col_p, pa.add(y * w), w);
        }
        for y in 0..h {
            let y0 = y.saturating_sub(sr);
            let y1 = y.saturating_add(sr).min(max_y);
            if y > 0 {
                let prev_y0 = (y - 1).saturating_sub(sr);
                let prev_y1 = (y - 1).saturating_add(sr).min(max_y);
                if y0 > prev_y0 {
                    col_sums_sub_row(col_p, pa.add(prev_y0 * w), w);
                }
                if y1 > prev_y1 {
                    col_sums_add_row(col_p, pa.add(y1 * w), w);
                }
            }
            let inv = 1.0 / ((y1 - y0 + 1) as f64);
            let v_inv = f64x2_splat(inv);
            let dst_row = pb.add(y * w);
            let mut x = 0usize;
            while x + 4 <= w {
                let s0 = f64x2_mul(v128_load(col_p.add(x) as *const v128), v_inv);
                let s1 = f64x2_mul(v128_load(col_p.add(x + 2) as *const v128), v_inv);
                v128_store(dst_row.add(x) as *mut v128, pack_f32x4(s0, s1));
                x += 4;
            }
            while x < w {
                *dst_row.add(x) = (*col_p.add(x) * inv) as f32;
                x += 1;
            }
        }

        // Step C: horizontal blur of vis = (alpha == 0 ? 0 : 1) directly from rgba -> plane_a.
        for y in 0..h {
            let rgba_row = rgba.add(y * w * 4);
            *pref_p = 0.0;
            let mut acc = 0.0f64;
            for x in 0..w {
                if *rgba_row.add(x * 4 + 3) != 0 {
                    acc += 1.0;
                }
                *pref_p.add(x + 1) = acc;
            }
            box_blur_horiz_from_prefix(pref_p, pa.add(y * w), w, sr);
        }

        // Step D: vertical blur of vis_horiz (plane_a) fused with t = vis_blur > 0 ? tv_blur / vis_blur : t0 and recovery.
        col_sums.fill(0.0);
        for y in 0..=init_y1 {
            col_sums_add_row(col_p, pa.add(y * w), w);
        }
        for y in 0..h {
            let y0 = y.saturating_sub(sr);
            let y1 = y.saturating_add(sr).min(max_y);
            if y > 0 {
                let prev_y0 = (y - 1).saturating_sub(sr);
                let prev_y1 = (y - 1).saturating_add(sr).min(max_y);
                if y0 > prev_y0 {
                    col_sums_sub_row(col_p, pa.add(prev_y0 * w), w);
                }
                if y1 > prev_y1 {
                    col_sums_add_row(col_p, pa.add(y1 * w), w);
                }
            }
            let inv = 1.0 / ((y1 - y0 + 1) as f64);
            let v_inv = f64x2_splat(inv);
            let tv_row = pb.add(y * w);
            let rgba_row = rgba.add(y * w * 4);
            let mut x = 0usize;
            while x + 4 <= w {
                let s0 = f64x2_mul(v128_load(col_p.add(x) as *const v128), v_inv);
                let s1 = f64x2_mul(v128_load(col_p.add(x + 2) as *const v128), v_inv);
                let vis_b = pack_f32x4(s0, s1);
                let tv_b = v128_load(tv_row.add(x) as *const v128);
                let vis_pos = f32x4_gt(vis_b, zero);
                let vt = v128_bitselect(f32x4_div(tv_b, vis_b), vt0, vis_pos);
                let orig = v128_load(rgba_row.add(x * 4) as *const v128);
                let out = recover_4px_simd(orig, vt, var, vag, vab, vt0, v1, mask_ff, mask_alpha, zero, v255, true);
                v128_store(rgba_row.add(x * 4) as *mut v128, out);
                x += 4;
            }
            while x < w {
                let vis_b = (*col_p.add(x) * inv) as f32;
                let t_val = if vis_b > 0.0 { *tv_row.add(x) / vis_b } else { t0 };
                recover_1px_scalar(rgba_row.add(x * 4), t_val, ar, ag, ab, t0, true);
                x += 1;
            }
        }
    }
    0
}

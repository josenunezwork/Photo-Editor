//! Whole-image pixel filters (crate 2) for the editor, exported as plain `extern "C"` functions (no wasm-bindgen).
//!
//! Each op is a port of a JS function that stays the reference and the fallback:
//! - `gaussian_blur_f32`      = `gaussianBlurPlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `reduce_f32`             = `reducePlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `expand_f32`             = `expandPlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `laplacian3x3_f32`       = `laplacian3x3` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `pyramid_accum_band_f32` = fused Laplacian band accumulate in `blendImagesByWeightMaps`, within 1/255.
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

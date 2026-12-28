//! Whole-image pixel filters (crate 2) for the editor, exported as plain `extern "C"` functions (no wasm-bindgen).
//!
//! Each op is a port of a JS function that stays the reference and the fallback:
//! - `gaussian_blur_f32`      = `gaussianBlurPlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `reduce_f32`             = `reducePlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `expand_f32`             = `expandPlane` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `laplacian3x3_f32`       = `laplacian3x3` (src/lib/pixelOps/imagePyramid.ts), within 1/255.
//! - `pyramid_accum_band_f32` = fused Laplacian band accumulate in `blendImagesByWeightMaps`, within 1/255.
//! - `dehaze_rgba`            = `dehaze` (src/lib/pixelOps/dehaze.ts), within 1/255.
//! - `canny_rgba`             = `canny` (src/lib/pixelOps/canny.ts), bit-identical.
//! - `photo_denoise_rgba`     = `denoiseStrip` (src/lib/pixelOps/photoDenoise.ts), within 1/255.
//! - `photo_bm3d_rgba`        = `bm3dStrip` (src/lib/pixelOps/photoDenoise.ts), within 1/255.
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

// ---------------------------------------------------------------------------------------------------------------
// Canny edge detector (`canny_rgba`, bit-identical to src/lib/pixelOps/canny.ts)
//
// Pipeline:
//   1. Rec.709 f64x2 luminance into `plane_a` (f32) + alpha-0 hole detection.
//   2. Optional ring-by-ring BFS `fill_hidden_luma` (only when alpha-0 pixels exist).
//   3. In-place left-to-right f64x2 separable Gaussian blur on `plane_a` (JS-supplied f64 kernel,
//      streaming f64 ring buffer for r <= 64, full-plane fallback for 64 < r <= 4096).
//   4. Branchless f64x2 Sobel -> `plane_b` (f32 magSq) + `byte_plane` (u8 algebraic 4-sector).
//   5. NMS comparing magSq directly -> `plane_a` (sqrt only on surviving maxima, alpha-0 zeroed).
//   6. 1024-bin percentile histogram -> high/low thresholds -> unrolled interior DFS hysteresis
//      reusing `byte_plane` (label) and `plane_b`'s freed allocation (stack).
//   7. SIMD render into `rgba` in-place (RGB = 0 or 255, alpha preserved verbatim).

const CANNY_REC709_R: f64 = 0.2126;
const CANNY_REC709_G: f64 = 0.7152;
const CANNY_REC709_B: f64 = 0.0722;
const CANNY_TAN_PI_8: f64 = core::f64::consts::SQRT_2 - 1.0;
const CANNY_TAN_3PI_8: f64 = core::f64::consts::SQRT_2 + 1.0;

#[inline]
unsafe fn paint_black_rgba(rgba: *mut u8, total: usize) {
    let mask_alpha = u32x4_splat(0xff00_0000);
    let mut p = 0usize;
    while p + 4 <= total {
        let ptr = rgba.add(p * 4) as *mut v128;
        let orig = v128_load(ptr);
        v128_store(ptr, v128_and(orig, mask_alpha));
        p += 4;
    }
    while p < total {
        let i = p * 4;
        *rgba.add(i) = 0;
        *rgba.add(i + 1) = 0;
        *rgba.add(i + 2) = 0;
        p += 1;
    }
}

#[inline]
unsafe fn has_filled_neighbour(pending: *const u8, p: usize, w: usize, h: usize) -> bool {
    let x = p % w;
    let y = p / w;
    let y0 = y.saturating_sub(1);
    let y1 = if y + 1 < h { y + 1 } else { h - 1 };
    let x0 = x.saturating_sub(1);
    let x1 = if x + 1 < w { x + 1 } else { w - 1 };
    for ny in y0..=y1 {
        let row = ny * w;
        for nx in x0..=x1 {
            if *pending.add(row + nx) == 0 {
                return true;
            }
        }
    }
    false
}

unsafe fn canny_fill_hidden_luma(
    lum: *mut f32,
    rgba: *const u8,
    w: usize,
    h: usize,
    total: usize,
    hidden_count: usize,
) -> bool {
    let Some(mut pending) = try_vec(total, 0u8) else {
        return false;
    };
    let Some(mut frontier) = try_vec(hidden_count, 0u32) else {
        return false;
    };
    let Some(mut next) = try_vec(hidden_count, 0u32) else {
        return false;
    };
    let Some(mut values) = try_vec(hidden_count, 0.0f32) else {
        return false;
    };
    let pend = pending.as_mut_ptr();
    for p in 0..total {
        if *rgba.add(p * 4 + 3) == 0 {
            *pend.add(p) = 1;
        }
    }
    let mut frontier_len = 0usize;
    for p in 0..total {
        if *pend.add(p) == 0 {
            continue;
        }
        *lum.add(p) = 0.0;
        if has_filled_neighbour(pend, p, w, h) {
            *frontier.as_mut_ptr().add(frontier_len) = p as u32;
            frontier_len += 1;
        }
    }
    let vals = values.as_mut_ptr();
    while frontier_len > 0 {
        let f_ptr = frontier.as_ptr();
        for k in 0..frontier_len {
            let p = *f_ptr.add(k) as usize;
            let x = p % w;
            let y = p / w;
            let y0 = y.saturating_sub(1);
            let y1 = if y + 1 < h { y + 1 } else { h - 1 };
            let x0 = x.saturating_sub(1);
            let x1 = if x + 1 < w { x + 1 } else { w - 1 };
            let mut sum = 0.0f64;
            let mut count = 0u32;
            for ny in y0..=y1 {
                let row = ny * w;
                for nx in x0..=x1 {
                    let q = row + nx;
                    if *pend.add(q) == 0 {
                        sum += *lum.add(q) as f64;
                        count += 1;
                    }
                }
            }
            *vals.add(k) = (sum / (count as f64)) as f32;
        }
        for k in 0..frontier_len {
            let p = *f_ptr.add(k) as usize;
            *lum.add(p) = *vals.add(k);
            *pend.add(p) = 0;
        }
        let n_ptr = next.as_mut_ptr();
        let mut next_len = 0usize;
        for k in 0..frontier_len {
            let p = *f_ptr.add(k) as usize;
            let x = p % w;
            let y = p / w;
            let y0 = y.saturating_sub(1);
            let y1 = if y + 1 < h { y + 1 } else { h - 1 };
            let x0 = x.saturating_sub(1);
            let x1 = if x + 1 < w { x + 1 } else { w - 1 };
            for ny in y0..=y1 {
                let row = ny * w;
                for nx in x0..=x1 {
                    let q = row + nx;
                    if *pend.add(q) == 1 {
                        *pend.add(q) = 2;
                        *n_ptr.add(next_len) = q as u32;
                        next_len += 1;
                    }
                }
            }
        }
        for k in 0..next_len {
            let q = *n_ptr.add(k) as usize;
            *pend.add(q) = 1;
        }
        core::mem::swap(&mut frontier, &mut next);
        frontier_len = next_len;
    }
    true
}

/// Horizontal blur of one RGBA row directly into `dst[0..w]` (f64 holding exact f32-rounded
/// results) by fusing Rec.709 f64->f32 luminance extraction into `pad[radius..radius+w]`.
/// Bit-identical to computing `lum` into a `Float32Array` first and then calling `canny_blur_row_horiz_f64`.
#[inline]
unsafe fn canny_luma_blur_row_horiz_f64(
    rgba_row: *const u8,
    pad: *mut f64,
    dst: *mut f64,
    w: usize,
    kernel: *const f64,
    k_len: usize,
    radius: usize,
) {
    let body = pad.add(radius);
    let mask_ff = u32x4_splat(0xff);
    let wr = f64x2_splat(CANNY_REC709_R);
    let wg = f64x2_splat(CANNY_REC709_G);
    let wb = f64x2_splat(CANNY_REC709_B);
    let mut x = 0usize;
    while x + 4 <= w {
        let px = v128_load(rgba_row.add(x * 4) as *const v128);
        let r = v128_and(px, mask_ff);
        let g = v128_and(u32x4_shr(px, 8), mask_ff);
        let b = v128_and(u32x4_shr(px, 16), mask_ff);
        let l_lo = f64x2_add(
            f64x2_add(f64x2_mul(f64x2_convert_low_u32x4(r), wr), f64x2_mul(f64x2_convert_low_u32x4(g), wg)),
            f64x2_mul(f64x2_convert_low_u32x4(b), wb),
        );
        let l_hi = f64x2_add(
            f64x2_add(
                f64x2_mul(f64x2_convert_low_u32x4(i32x4_shuffle::<2, 3, 0, 1>(r, r)), wr),
                f64x2_mul(f64x2_convert_low_u32x4(i32x4_shuffle::<2, 3, 0, 1>(g, g)), wg),
            ),
            f64x2_mul(f64x2_convert_low_u32x4(i32x4_shuffle::<2, 3, 0, 1>(b, b)), wb),
        );
        // Round through f32 to match JS `lum: Float32Array`, then keep promoted f64 in `pad`.
        let packed = pack_f32x4(l_lo, l_hi);
        v128_store(body.add(x) as *mut v128, promote_lo(packed));
        v128_store(body.add(x + 2) as *mut v128, promote_hi(packed));
        x += 4;
    }
    while x < w {
        let i = x * 4;
        let lum = (*rgba_row.add(i) as f64) * CANNY_REC709_R
            + (*rgba_row.add(i + 1) as f64) * CANNY_REC709_G
            + (*rgba_row.add(i + 2) as f64) * CANNY_REC709_B;
        *body.add(x) = (lum as f32) as f64;
        x += 1;
    }
    let left_val = *body;
    for i in 0..radius {
        *pad.add(i) = left_val;
    }
    let right_val = *body.add(w - 1);
    let tail = body.add(w);
    for i in 0..radius {
        *tail.add(i) = right_val;
    }
    canny_blur_row_horiz_from_pad(pad, dst, w, kernel, k_len);
}

/// Horizontal blur of one row from `src[0..w]` (f32) into `dst[0..w]` (f64 holding exact f32-rounded
/// results) in exact left-to-right f64 tap order so output is bit-identical to JS `canny.ts`.
#[inline]
unsafe fn canny_blur_row_horiz_f64(
    src: *const f32,
    pad: *mut f64,
    dst: *mut f64,
    w: usize,
    kernel: *const f64,
    k_len: usize,
    radius: usize,
) {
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
    canny_blur_row_horiz_from_pad(pad, dst, w, kernel, k_len);
}

#[inline]
unsafe fn canny_blur_row_horiz_from_pad(
    pad: *const f64,
    dst: *mut f64,
    w: usize,
    kernel: *const f64,
    k_len: usize,
) {
    let zero = f64x2_splat(0.0);
    let mut x = 0usize;
    while x + 8 <= w {
        let mut a0 = zero;
        let mut a1 = zero;
        let mut a2 = zero;
        let mut a3 = zero;
        let base = pad.add(x);
        for t in 0..k_len {
            let kw = f64x2_splat(*kernel.add(t));
            let p = base.add(t);
            a0 = f64x2_add(a0, f64x2_mul(v128_load(p as *const v128), kw));
            a1 = f64x2_add(a1, f64x2_mul(v128_load(p.add(2) as *const v128), kw));
            a2 = f64x2_add(a2, f64x2_mul(v128_load(p.add(4) as *const v128), kw));
            a3 = f64x2_add(a3, f64x2_mul(v128_load(p.add(6) as *const v128), kw));
        }
        let p0 = pack_f32x4(a0, a1);
        let p1 = pack_f32x4(a2, a3);
        v128_store(dst.add(x) as *mut v128, promote_lo(p0));
        v128_store(dst.add(x + 2) as *mut v128, promote_hi(p0));
        v128_store(dst.add(x + 4) as *mut v128, promote_lo(p1));
        v128_store(dst.add(x + 6) as *mut v128, promote_hi(p1));
        x += 8;
    }
    while x + 4 <= w {
        let mut a0 = zero;
        let mut a1 = zero;
        let base = pad.add(x);
        for t in 0..k_len {
            let kw = f64x2_splat(*kernel.add(t));
            let p = base.add(t);
            a0 = f64x2_add(a0, f64x2_mul(v128_load(p as *const v128), kw));
            a1 = f64x2_add(a1, f64x2_mul(v128_load(p.add(2) as *const v128), kw));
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
            sum += *base.add(t) * *kernel.add(t);
        }
        *dst.add(x) = (sum as f32) as f64;
        x += 1;
    }
}

/// Vertical blur of one row from `row_ptrs[0..k_len]` (f64) into `dst[0..w]` (f32) in exact
/// left-to-right f64 tap order.
#[inline]
unsafe fn canny_blur_row_vert_f64(
    row_ptrs: &[*const f64],
    dst: *mut f32,
    w: usize,
    kernel: *const f64,
    k_len: usize,
) {
    let k0 = f64x2_splat(*kernel);
    let r0 = *row_ptrs.get_unchecked(0);
    let mut x = 0usize;
    while x + 8 <= w {
        let mut a0 = f64x2_mul(v128_load(r0.add(x) as *const v128), k0);
        let mut a1 = f64x2_mul(v128_load(r0.add(x + 2) as *const v128), k0);
        let mut a2 = f64x2_mul(v128_load(r0.add(x + 4) as *const v128), k0);
        let mut a3 = f64x2_mul(v128_load(r0.add(x + 6) as *const v128), k0);
        for t in 1..k_len {
            let kw = f64x2_splat(*kernel.add(t));
            let rp = (*row_ptrs.get_unchecked(t)).add(x);
            a0 = f64x2_add(a0, f64x2_mul(v128_load(rp as *const v128), kw));
            a1 = f64x2_add(a1, f64x2_mul(v128_load(rp.add(2) as *const v128), kw));
            a2 = f64x2_add(a2, f64x2_mul(v128_load(rp.add(4) as *const v128), kw));
            a3 = f64x2_add(a3, f64x2_mul(v128_load(rp.add(6) as *const v128), kw));
        }
        v128_store(dst.add(x) as *mut v128, pack_f32x4(a0, a1));
        v128_store(dst.add(x + 4) as *mut v128, pack_f32x4(a2, a3));
        x += 8;
    }
    while x + 4 <= w {
        let mut a0 = f64x2_mul(v128_load(r0.add(x) as *const v128), k0);
        let mut a1 = f64x2_mul(v128_load(r0.add(x + 2) as *const v128), k0);
        for t in 1..k_len {
            let kw = f64x2_splat(*kernel.add(t));
            let rp = (*row_ptrs.get_unchecked(t)).add(x);
            a0 = f64x2_add(a0, f64x2_mul(v128_load(rp as *const v128), kw));
            a1 = f64x2_add(a1, f64x2_mul(v128_load(rp.add(2) as *const v128), kw));
        }
        v128_store(dst.add(x) as *mut v128, pack_f32x4(a0, a1));
        x += 4;
    }
    while x < w {
        let mut sum = *r0.add(x) * *kernel;
        for t in 1..k_len {
            sum += *(*row_ptrs.get_unchecked(t)).add(x) * *kernel.add(t);
        }
        *dst.add(x) = sum as f32;
        x += 1;
    }
}

#[inline(always)]
fn canny_sector_f64x2(
    gx: v128,
    gy: v128,
    v_tan_pi_8: v128,
    v_tan_3pi_8: v128,
    v_zero_f64: v128,
    v_zero_i64: v128,
    v_one_i64: v128,
    v_two_i64: v128,
    v_three_i64: v128,
) -> v128 {
    let agx = f64x2_abs(gx);
    let agy = f64x2_abs(gy);
    let is_s0 = f64x2_lt(agy, f64x2_mul(v_tan_pi_8, agx));
    let is_s2 = f64x2_ge(agy, f64x2_mul(v_tan_3pi_8, agx));
    let same_sign = i64x2_eq(f64x2_gt(gx, v_zero_f64), f64x2_gt(gy, v_zero_f64));
    let diag = v128_bitselect(v_one_i64, v_three_i64, same_sign);
    let non_s0 = v128_bitselect(v_two_i64, diag, is_s2);
    v128_bitselect(v_zero_i64, non_s0, is_s0)
}

/// Computes one Sobel row (`magSq` into `mag_dst[0..w]`, algebraic 4-sector into `sec_dst[0..w]`)
/// from three L1/L2-resident `sm` rows (`sm_prev`, `sm_curr`, `sm_next`).
#[inline]
unsafe fn canny_sobel_row(
    sm_prev: *const f32,
    sm_curr: *const f32,
    sm_next: *const f32,
    mag_dst: *mut f32,
    sec_dst: *mut u8,
    w: usize,
) {
    *mag_dst = 0.0;
    *mag_dst.add(w - 1) = 0.0;
    let v_tan_pi_8 = f64x2_splat(CANNY_TAN_PI_8);
    let v_tan_3pi_8 = f64x2_splat(CANNY_TAN_3PI_8);
    let v_zero_f64 = f64x2_splat(0.0);
    let v_zero_i64 = i64x2_splat(0);
    let v_one_i64 = i64x2_splat(1);
    let v_two_i64 = i64x2_splat(2);
    let v_three_i64 = i64x2_splat(3);

    let mut x = 1usize;
    while x + 4 <= w - 1 {
        let va = v128_load(sm_prev.add(x - 1) as *const v128);
        let vb = v128_load(sm_prev.add(x) as *const v128);
        let vc = v128_load(sm_prev.add(x + 1) as *const v128);
        let vd = v128_load(sm_curr.add(x - 1) as *const v128);
        let vf = v128_load(sm_curr.add(x + 1) as *const v128);
        let vg = v128_load(sm_next.add(x - 1) as *const v128);
        let vh = v128_load(sm_next.add(x) as *const v128);
        let vi = v128_load(sm_next.add(x + 1) as *const v128);

        let a0 = promote_lo(va);
        let b0 = promote_lo(vb);
        let c0 = promote_lo(vc);
        let d0 = promote_lo(vd);
        let f0 = promote_lo(vf);
        let g0 = promote_lo(vg);
        let h0 = promote_lo(vh);
        let i0 = promote_lo(vi);
        let gx0 = f64x2_sub(
            f64x2_add(f64x2_add(c0, f64x2_add(f0, f0)), i0),
            f64x2_add(f64x2_add(a0, f64x2_add(d0, d0)), g0),
        );
        let gy0 = f64x2_sub(
            f64x2_add(f64x2_add(g0, f64x2_add(h0, h0)), i0),
            f64x2_add(f64x2_add(a0, f64x2_add(b0, b0)), c0),
        );
        let msq0 = f64x2_add(f64x2_mul(gx0, gx0), f64x2_mul(gy0, gy0));
        let sec0 = canny_sector_f64x2(
            gx0, gy0, v_tan_pi_8, v_tan_3pi_8, v_zero_f64, v_zero_i64, v_one_i64, v_two_i64, v_three_i64,
        );

        let a1 = promote_hi(va);
        let b1 = promote_hi(vb);
        let c1 = promote_hi(vc);
        let d1 = promote_hi(vd);
        let f1 = promote_hi(vf);
        let g1 = promote_hi(vg);
        let h1 = promote_hi(vh);
        let i1 = promote_hi(vi);
        let gx1 = f64x2_sub(
            f64x2_add(f64x2_add(c1, f64x2_add(f1, f1)), i1),
            f64x2_add(f64x2_add(a1, f64x2_add(d1, d1)), g1),
        );
        let gy1 = f64x2_sub(
            f64x2_add(f64x2_add(g1, f64x2_add(h1, h1)), i1),
            f64x2_add(f64x2_add(a1, f64x2_add(b1, b1)), c1),
        );
        let msq1 = f64x2_add(f64x2_mul(gx1, gx1), f64x2_mul(gy1, gy1));
        let sec1 = canny_sector_f64x2(
            gx1, gy1, v_tan_pi_8, v_tan_3pi_8, v_zero_f64, v_zero_i64, v_one_i64, v_two_i64, v_three_i64,
        );

        v128_store(mag_dst.add(x) as *mut v128, pack_f32x4(msq0, msq1));
        let packed_sec = i8x16_shuffle::<0, 8, 16, 24, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0>(sec0, sec1);
        core::ptr::write_unaligned(sec_dst.add(x) as *mut u32, u32x4_extract_lane::<0>(packed_sec));
        x += 4;
    }
    while x < w - 1 {
        let a = *sm_prev.add(x - 1) as f64;
        let b = *sm_prev.add(x) as f64;
        let c = *sm_prev.add(x + 1) as f64;
        let d = *sm_curr.add(x - 1) as f64;
        let f = *sm_curr.add(x + 1) as f64;
        let g = *sm_next.add(x - 1) as f64;
        let hh = *sm_next.add(x) as f64;
        let ii = *sm_next.add(x + 1) as f64;
        let gx = (c + 2.0 * f + ii) - (a + 2.0 * d + g);
        let gy = (g + 2.0 * hh + ii) - (a + 2.0 * b + c);
        *mag_dst.add(x) = (gx * gx + gy * gy) as f32;
        let agx = gx.abs();
        let agy = gy.abs();
        *sec_dst.add(x) = if agy < CANNY_TAN_PI_8 * agx {
            0
        } else if agy >= CANNY_TAN_3PI_8 * agx {
            2
        } else if (gx > 0.0) == (gy > 0.0) {
            1
        } else {
            3
        };
        x += 1;
    }
}

/// Computes one NMS row from three L1/L2-resident `magSq` rows + one `sector` row into `nms_dst[0..w]`.
/// Uses branchless `f32x4` SIMD across 4 pixels per step to eliminate the 4-way sector branch
/// misprediction while keeping exact `f64x2_sqrt` -> `f32` rounding for bit-identical JS parity.
#[inline]
unsafe fn canny_nms_row(
    m_prev: *const f32,
    m_curr: *const f32,
    m_next: *const f32,
    sec_row: *const u8,
    rgba_row: *const u8,
    nms_dst: *mut f32,
    w: usize,
    has_hidden: bool,
    non_zero: &mut usize,
    max_mag: &mut f64,
) {
    let v_zero = f32x4_splat(0.0);
    let v_zero_u32 = u32x4_splat(0);
    let v_one_u32 = u32x4_splat(1);
    let v_two_u32 = u32x4_splat(2);
    let mut v_max = f32x4_splat(*max_mag as f32);
    let mut nz = *non_zero;
    let mut x = 1usize;

    while x + 4 <= w - 1 {
        let vc = v128_load(m_curr.add(x) as *const v128);
        let pos = f32x4_gt(vc, v_zero);
        let mut active = pos;
        if has_hidden {
            let px = v128_load(rgba_row.add(x * 4) as *const v128);
            let a = u32x4_shr(px, 24);
            active = v128_and(active, u32x4_ne(a, v_zero_u32));
        }
        if !v128_any_true(active) {
            v128_store(nms_dst.add(x) as *mut v128, v_zero);
            x += 4;
            continue;
        }

        // Compare vc against all 4 compass-sector neighbour pairs branchlessly.
        let ok0 = v128_and(
            f32x4_ge(vc, v128_load(m_curr.add(x - 1) as *const v128)),
            f32x4_ge(vc, v128_load(m_curr.add(x + 1) as *const v128)),
        );
        let ok1 = v128_and(
            f32x4_ge(vc, v128_load(m_prev.add(x + 1) as *const v128)),
            f32x4_ge(vc, v128_load(m_next.add(x - 1) as *const v128)),
        );
        let ok2 = v128_and(
            f32x4_ge(vc, v128_load(m_prev.add(x) as *const v128)),
            f32x4_ge(vc, v128_load(m_next.add(x) as *const v128)),
        );
        let ok3 = v128_and(
            f32x4_ge(vc, v128_load(m_prev.add(x - 1) as *const v128)),
            f32x4_ge(vc, v128_load(m_next.add(x + 1) as *const v128)),
        );

        let sec_u8 = v128_load32_zero(sec_row.add(x) as *const u32);
        let sec = u32x4_extend_low_u16x8(u16x8_extend_low_u8x16(sec_u8));
        let bit0 = u32x4_ne(v128_and(sec, v_one_u32), v_zero_u32);
        let bit1 = u32x4_ne(v128_and(sec, v_two_u32), v_zero_u32);
        let ok01 = v128_bitselect(ok1, ok0, bit0);
        let ok23 = v128_bitselect(ok3, ok2, bit0);
        let ok = v128_bitselect(ok23, ok01, bit1);

        let surv = v128_and(active, ok);
        let mask = i32x4_bitmask(surv);
        if mask == 0 {
            v128_store(nms_dst.add(x) as *mut v128, v_zero);
        } else {
            let r_lo = f64x2_sqrt(promote_lo(vc));
            let r_hi = f64x2_sqrt(promote_hi(vc));
            let roots = v128_and(pack_f32x4(r_lo, r_hi), surv);
            v128_store(nms_dst.add(x) as *mut v128, roots);
            nz += mask.count_ones() as usize;
            v_max = f32x4_max(v_max, roots);
        }
        x += 4;
    }

    // Reduce SIMD max lanes into scalar max_mag.
    let mut max_m = *max_mag;
    let m0 = f32x4_extract_lane::<0>(v_max) as f64;
    let m1 = f32x4_extract_lane::<1>(v_max) as f64;
    let m2 = f32x4_extract_lane::<2>(v_max) as f64;
    let m3 = f32x4_extract_lane::<3>(v_max) as f64;
    if m0 > max_m { max_m = m0; }
    if m1 > max_m { max_m = m1; }
    if m2 > max_m { max_m = m2; }
    if m3 > max_m { max_m = m3; }

    while x < w - 1 {
        if has_hidden && *rgba_row.add(x * 4 + 3) == 0 {
            *nms_dst.add(x) = 0.0;
            x += 1;
            continue;
        }
        let m = *m_curr.add(x);
        if m <= 0.0 {
            *nms_dst.add(x) = 0.0;
            x += 1;
            continue;
        }
        let (n1, n2) = match *sec_row.add(x) {
            0 => (*m_curr.add(x - 1), *m_curr.add(x + 1)),
            1 => (*m_prev.add(x + 1), *m_next.add(x - 1)),
            2 => (*m_prev.add(x), *m_next.add(x)),
            _ => (*m_prev.add(x - 1), *m_next.add(x + 1)),
        };
        if m >= n1 && m >= n2 {
            let root = (m as f64).sqrt() as f32;
            *nms_dst.add(x) = root;
            nz += 1;
            let r64 = root as f64;
            if r64 > max_m {
                max_m = r64;
            }
        } else {
            *nms_dst.add(x) = 0.0;
        }
        x += 1;
    }

    *non_zero = nz;
    *max_mag = max_m;
}

/// Counts alpha-0 pixels in `rgba[0..total*4]` using `u32x4` SIMD (zero branches on opaque frames).
#[inline]
unsafe fn count_alpha_zero(rgba: *const u8, total: usize) -> usize {
    let zero_u32 = u32x4_splat(0);
    let mut hidden_count = 0usize;
    let mut p = 0usize;
    while p + 4 <= total {
        let px = v128_load(rgba.add(p * 4) as *const v128);
        let a = u32x4_shr(px, 24);
        if v128_any_true(u32x4_eq(a, zero_u32)) {
            let base = p * 4;
            if *rgba.add(base + 3) == 0 { hidden_count += 1; }
            if *rgba.add(base + 7) == 0 { hidden_count += 1; }
            if *rgba.add(base + 11) == 0 { hidden_count += 1; }
            if *rgba.add(base + 15) == 0 { hidden_count += 1; }
        }
        p += 4;
    }
    while p < total {
        if *rgba.add(p * 4 + 3) == 0 {
            hidden_count += 1;
        }
        p += 1;
    }
    hidden_count
}

/// Extracts Rec.709 luminance (`f64 -> f32`) into `dst[0..total]`.
#[inline]
unsafe fn extract_luma_plane(rgba: *const u8, dst: *mut f32, total: usize) {
    let mask_ff = u32x4_splat(0xff);
    let wr = f64x2_splat(CANNY_REC709_R);
    let wg = f64x2_splat(CANNY_REC709_G);
    let wb = f64x2_splat(CANNY_REC709_B);
    let mut p = 0usize;
    while p + 4 <= total {
        let px = v128_load(rgba.add(p * 4) as *const v128);
        let r = v128_and(px, mask_ff);
        let g = v128_and(u32x4_shr(px, 8), mask_ff);
        let b = v128_and(u32x4_shr(px, 16), mask_ff);
        let l_lo = f64x2_add(
            f64x2_add(f64x2_mul(f64x2_convert_low_u32x4(r), wr), f64x2_mul(f64x2_convert_low_u32x4(g), wg)),
            f64x2_mul(f64x2_convert_low_u32x4(b), wb),
        );
        let l_hi = f64x2_add(
            f64x2_add(
                f64x2_mul(f64x2_convert_low_u32x4(i32x4_shuffle::<2, 3, 0, 1>(r, r)), wr),
                f64x2_mul(f64x2_convert_low_u32x4(i32x4_shuffle::<2, 3, 0, 1>(g, g)), wg),
            ),
            f64x2_mul(f64x2_convert_low_u32x4(i32x4_shuffle::<2, 3, 0, 1>(b, b)), wb),
        );
        v128_store(dst.add(p) as *mut v128, pack_f32x4(l_lo, l_hi));
        p += 4;
    }
    while p < total {
        let i = p * 4;
        let lum = (*rgba.add(i) as f64) * CANNY_REC709_R
            + (*rgba.add(i + 1) as f64) * CANNY_REC709_G
            + (*rgba.add(i + 2) as f64) * CANNY_REC709_B;
        *dst.add(p) = lum as f32;
        p += 1;
    }
}

/// Fused L2-streaming pipeline for `radius <= GAUSSIAN_RING_MAX_RADIUS`: streams
/// (luma when opaque) -> horizontal blur -> vertical blur -> Sobel -> NMS using tiny
/// row rings (~0.6 MB at 6k), writing only `nms` into `plane_a` (96 MB at 6k).
/// When `has_hidden` is true, `plane_a` already holds hole-filled luma and row `y_nms` is
/// overwritten only after row `min(h - 1, y_nms + 2 + radius)` has been consumed.
unsafe fn canny_stream_to_nms(
    rgba: *const u8,
    plane_a: *mut f32,
    w: usize,
    h: usize,
    kernel: *const f64,
    k_len: usize,
    radius: usize,
    has_hidden: bool,
) -> Option<(usize, f64)> {
    let pad_len = w.checked_add(radius * 2)?;
    let ring_elems = k_len.checked_mul(w)?;
    let ring3 = 3usize.checked_mul(w)?;
    let ring2 = 2usize.checked_mul(w)?;
    let mut pad = try_vec(pad_len, 0.0f64)?;
    let mut h_ring = try_vec(ring_elems, 0.0f64)?;
    let mut sm_ring = try_vec(ring3, 0.0f32)?;
    let mut mag_ring = try_vec(ring3, 0.0f32)?;
    let mut sec_ring = try_vec(ring2, 0u8)?;

    let pad_ptr = pad.as_mut_ptr();
    let h_ptr = h_ring.as_mut_ptr();
    let sm_ptr = sm_ring.as_mut_ptr();
    let mag_ptr = mag_ring.as_mut_ptr();
    let sec_ptr = sec_ring.as_mut_ptr();

    let max_y = (h - 1) as isize;
    let r_isize = radius as isize;
    let mut row_ptrs = [core::ptr::null::<f64>(); GAUSSIAN_RING_MAX_RADIUS * 2 + 1];
    let mut h_computed: isize = -1;
    let mut sm_computed: isize = -1;

    let ensure_sm = |target_y: isize, h_comp: &mut isize, sm_comp: &mut isize, rptrs: &mut [*const f64]| {
        while *sm_comp < target_y {
            *sm_comp += 1;
            let y_sm = *sm_comp as usize;
            let target_hi = (y_sm + radius).min(h - 1) as isize;
            while *h_comp < target_hi {
                *h_comp += 1;
                let hy = *h_comp as usize;
                let dst = h_ptr.add((hy % k_len) * w);
                if has_hidden {
                    canny_blur_row_horiz_f64(plane_a.add(hy * w), pad_ptr, dst, w, kernel, k_len, radius);
                } else {
                    canny_luma_blur_row_horiz_f64(rgba.add(hy * w * 4), pad_ptr, dst, w, kernel, k_len, radius);
                }
            }
            let yi = y_sm as isize;
            for t in 0..k_len {
                let sy = clamp_isize(yi + t as isize - r_isize, max_y);
                rptrs[t] = h_ptr.add((sy % k_len) * w);
            }
            canny_blur_row_vert_f64(&rptrs[..k_len], sm_ptr.add((y_sm % 3) * w), w, kernel, k_len);
        }
    };

    // Row y_sob = 0 is already all-zero in mag_ring[0..w]. Prime y_sob = 1 (valid since h >= 3).
    ensure_sm(2, &mut h_computed, &mut sm_computed, &mut row_ptrs);
    canny_sobel_row(
        sm_ptr,
        sm_ptr.add(w),
        sm_ptr.add(2 * w),
        mag_ptr.add(w),
        sec_ptr.add(w),
        w,
    );

    let mut non_zero = 0usize;
    let mut max_mag = 0.0f64;
    for y_nms in 1..(h - 1) {
        let y_sob = y_nms + 1;
        let next_mag_slot = mag_ptr.add((y_sob % 3) * w);
        if y_sob < h - 1 {
            ensure_sm((y_sob + 1) as isize, &mut h_computed, &mut sm_computed, &mut row_ptrs);
            canny_sobel_row(
                sm_ptr.add(((y_sob - 1) % 3) * w),
                sm_ptr.add((y_sob % 3) * w),
                sm_ptr.add(((y_sob + 1) % 3) * w),
                next_mag_slot,
                sec_ptr.add((y_sob % 2) * w),
                w,
            );
        } else {
            core::ptr::write_bytes(next_mag_slot, 0, w);
        }
        canny_nms_row(
            mag_ptr.add(((y_nms - 1) % 3) * w),
            mag_ptr.add((y_nms % 3) * w),
            next_mag_slot,
            sec_ptr.add((y_nms % 2) * w),
            rgba.add(y_nms * w * 4),
            plane_a.add(y_nms * w),
            w,
            has_hidden,
            &mut non_zero,
            &mut max_mag,
        );
    }

    Some((non_zero, max_mag))
}

/// Large-radius fallback (`64 < radius <= GAUSSIAN_MAX_RADIUS`): full temporary horizontal f32 plane,
/// then fused vertical blur -> Sobel -> NMS row rings.
unsafe fn canny_large_radius_to_nms(
    rgba: *const u8,
    plane_a: *mut f32,
    w: usize,
    h: usize,
    total: usize,
    kernel: *const f64,
    k_len: usize,
    radius: usize,
    has_hidden: bool,
) -> Option<(usize, f64)> {
    let pad_len = w.checked_add(radius * 2)?;
    let ring3 = 3usize.checked_mul(w)?;
    let ring2 = 2usize.checked_mul(w)?;
    let mut pad = try_vec(pad_len, 0.0f64)?;
    let mut row_f64 = try_vec(w, 0.0f64)?;
    let mut tmp = try_vec(total, 0.0f32)?;
    let mut row_ptrs = try_vec(k_len, core::ptr::null::<f32>())?;
    let mut sm_ring = try_vec(ring3, 0.0f32)?;
    let mut mag_ring = try_vec(ring3, 0.0f32)?;
    let mut sec_ring = try_vec(ring2, 0u8)?;

    let pad_ptr = pad.as_mut_ptr();
    let row_f64_ptr = row_f64.as_mut_ptr();
    let tmp_ptr = tmp.as_mut_ptr();
    let sm_ptr = sm_ring.as_mut_ptr();
    let mag_ptr = mag_ring.as_mut_ptr();
    let sec_ptr = sec_ring.as_mut_ptr();

    for y in 0..h {
        if has_hidden {
            canny_blur_row_horiz_f64(plane_a.add(y * w), pad_ptr, row_f64_ptr, w, kernel, k_len, radius);
        } else {
            canny_luma_blur_row_horiz_f64(rgba.add(y * w * 4), pad_ptr, row_f64_ptr, w, kernel, k_len, radius);
        }
        let dst_row = tmp_ptr.add(y * w);
        for x in 0..w {
            *dst_row.add(x) = *row_f64_ptr.add(x) as f32;
        }
    }

    let max_y = (h - 1) as isize;
    let r_isize = radius as isize;
    let mut sm_computed: isize = -1;
    let ensure_sm = |target_y: isize, sm_comp: &mut isize, rptrs: &mut [*const f32]| {
        while *sm_comp < target_y {
            *sm_comp += 1;
            let y_sm = *sm_comp as usize;
            let yi = y_sm as isize;
            for t in 0..k_len {
                let sy = clamp_isize(yi + t as isize - r_isize, max_y);
                rptrs[t] = tmp_ptr.add(sy * w);
            }
            let out_row = sm_ptr.add((y_sm % 3) * w);
            let k0 = f64x2_splat(*kernel);
            let r0 = *rptrs.get_unchecked(0);
            let mut x = 0usize;
            while x + 4 <= w {
                let v0 = v128_load(r0.add(x) as *const v128);
                let mut a0 = f64x2_mul(promote_lo(v0), k0);
                let mut a1 = f64x2_mul(promote_hi(v0), k0);
                for t in 1..k_len {
                    let kw = f64x2_splat(*kernel.add(t));
                    let v = v128_load((*rptrs.get_unchecked(t)).add(x) as *const v128);
                    a0 = f64x2_add(a0, f64x2_mul(promote_lo(v), kw));
                    a1 = f64x2_add(a1, f64x2_mul(promote_hi(v), kw));
                }
                v128_store(out_row.add(x) as *mut v128, pack_f32x4(a0, a1));
                x += 4;
            }
            while x < w {
                let mut sum = (*r0.add(x) as f64) * *kernel;
                for t in 1..k_len {
                    sum += (*(*rptrs.get_unchecked(t)).add(x) as f64) * *kernel.add(t);
                }
                *out_row.add(x) = sum as f32;
                x += 1;
            }
        }
    };

    ensure_sm(2, &mut sm_computed, &mut row_ptrs);
    canny_sobel_row(sm_ptr, sm_ptr.add(w), sm_ptr.add(2 * w), mag_ptr.add(w), sec_ptr.add(w), w);

    let mut non_zero = 0usize;
    let mut max_mag = 0.0f64;
    for y_nms in 1..(h - 1) {
        let y_sob = y_nms + 1;
        let next_mag_slot = mag_ptr.add((y_sob % 3) * w);
        if y_sob < h - 1 {
            ensure_sm((y_sob + 1) as isize, &mut sm_computed, &mut row_ptrs);
            canny_sobel_row(
                sm_ptr.add(((y_sob - 1) % 3) * w),
                sm_ptr.add((y_sob % 3) * w),
                sm_ptr.add(((y_sob + 1) % 3) * w),
                next_mag_slot,
                sec_ptr.add((y_sob % 2) * w),
                w,
            );
        } else {
            core::ptr::write_bytes(next_mag_slot, 0, w);
        }
        canny_nms_row(
            mag_ptr.add(((y_nms - 1) % 3) * w),
            mag_ptr.add((y_nms % 3) * w),
            next_mag_slot,
            sec_ptr.add((y_nms % 2) * w),
            rgba.add(y_nms * w * 4),
            plane_a.add(y_nms * w),
            w,
            has_hidden,
            &mut non_zero,
            &mut max_mag,
        );
    }

    Some((non_zero, max_mag))
}

/// Full Canny edge detector in-place on `rgba[0..w*h*4]` using the JS-computed f64 Gaussian kernel.
/// Bit-identical to `src/lib/pixelOps/canny.ts`. Streams luma -> blur -> Sobel -> NMS through L2
/// row rings so peak WASM linear memory stays ~226 MB at 24 MP (under the 256 MiB retain threshold).
/// Returns 0 on success, non-zero on invalid args or OOM.
#[no_mangle]
pub extern "C" fn canny_rgba(
    rgba: *mut u8,
    w: usize,
    h: usize,
    kernel: *const f64,
    k_len: usize,
    high_p: f64,
    low_ratio: f64,
) -> i32 {
    if rgba.is_null() || kernel.is_null() || w < 3 || h < 3 || k_len == 0 || k_len % 2 == 0 {
        return 1;
    }
    let radius = k_len / 2;
    if radius > GAUSSIAN_MAX_RADIUS {
        return 1;
    }
    if !high_p.is_finite()
        || !low_ratio.is_finite()
        || high_p <= 0.0
        || high_p >= 1.0
        || low_ratio <= 0.0
        || low_ratio >= 1.0
    {
        return 1;
    }
    let Some(total) = w.checked_mul(h) else {
        return 1;
    };
    if total.checked_mul(4).is_none() || total > u32::MAX as usize {
        return 1;
    }

    unsafe {
        // Stage 1: Quick SIMD alpha-0 scan. Fully transparent layers paint black immediately.
        let hidden_count = count_alpha_zero(rgba, total);
        if hidden_count == total {
            paint_black_rgba(rgba, total);
            return 0;
        }
        let has_hidden = hidden_count > 0;

        // Allocate single f32 plane (uninitialised; every interior pixel is written before read).
        let mut plane_a: Vec<f32> = Vec::new();
        if plane_a.try_reserve_exact(total).is_err() {
            return 1;
        }
        let pa = plane_a.as_mut_ptr();

        // If alpha-0 holes exist, extract luma into plane_a and fill hidden pixels ring-by-ring.
        if has_hidden {
            extract_luma_plane(rgba, pa, total);
            if !canny_fill_hidden_luma(pa, rgba, w, h, total, hidden_count) {
                return 1;
            }
        }

        // Stages 2-4 fused: (luma if opaque) -> blur -> Sobel -> NMS into plane_a.
        let Some((non_zero, max_mag)) = (if radius <= GAUSSIAN_RING_MAX_RADIUS {
            canny_stream_to_nms(rgba, pa, w, h, kernel, k_len, radius, has_hidden)
        } else {
            canny_large_radius_to_nms(rgba, pa, w, h, total, kernel, k_len, radius, has_hidden)
        }) else {
            return 1;
        };

        if non_zero == 0 || max_mag <= 0.0 {
            paint_black_rgba(rgba, total);
            return 0;
        }

        // Stage 5: 1024-bin percentile histogram and double thresholds (4-wide SIMD zero skip).
        const BINS: usize = 1024;
        let mut hist = [0u32; BINS];
        let scale = ((BINS - 1) as f64) / max_mag;
        let v_zero_f32 = f32x4_splat(0.0);
        for y in 1..(h - 1) {
            let row = y * w;
            let mut x = 1usize;
            while x + 4 <= w - 1 {
                let v = v128_load(pa.add(row + x) as *const v128);
                let mask = i32x4_bitmask(f32x4_gt(v, v_zero_f32));
                if mask != 0 {
                    for lane in 0..4 {
                        if (mask & (1 << lane)) != 0 {
                            let val = *pa.add(row + x + lane) as f64;
                            let mut bin = (val * scale) as i32;
                            if bin < 0 {
                                bin = 0;
                            } else if bin >= BINS as i32 {
                                bin = (BINS - 1) as i32;
                            }
                            *hist.get_unchecked_mut(bin as usize) += 1;
                        }
                    }
                }
                x += 4;
            }
            while x < w - 1 {
                let v = *pa.add(row + x);
                if v > 0.0 {
                    let mut bin = ((v as f64) * scale) as i32;
                    if bin < 0 {
                        bin = 0;
                    } else if bin >= BINS as i32 {
                        bin = (BINS - 1) as i32;
                    }
                    *hist.get_unchecked_mut(bin as usize) += 1;
                }
                x += 1;
            }
        }
        let target = high_p * (non_zero as f64);
        let mut cum = 0usize;
        let mut high_bin = BINS - 1;
        for b in 0..BINS {
            cum += hist[b] as usize;
            if (cum as f64) >= target {
                high_bin = b;
                break;
            }
        }
        let mut high = (high_bin as f64) / scale;
        if high <= 0.0 {
            high = max_mag / (BINS as f64);
        }
        let low = high * low_ratio;

        // Stage 6: Hysteresis (`label` 24 MB + `stack` bounded by `non_zero`, typically ~10 MB at 6k).
        let Some(mut byte_plane) = try_vec(total, 0u8) else {
            return 1;
        };
        let mut stack: Vec<u32> = Vec::new();
        if stack.try_reserve_exact(non_zero).is_err() {
            return 1;
        }
        let bp = byte_plane.as_mut_ptr();
        let stack_ptr = stack.as_mut_ptr();

        // Lower-bound f32 threshold so 4-wide SIMD skip never misses a pixel with (v as f64) >= low.
        let mut low_guard = low as f32;
        if (low_guard as f64) > low && low_guard > 0.0 {
            low_guard = f32::from_bits(low_guard.to_bits() - 1);
        }
        let v_low_guard = f32x4_splat(low_guard);

        const WEAK: u8 = 1;
        const STRONG: u8 = 2;
        let mut sp = 0usize;
        for y in 1..(h - 1) {
            let row = y * w;
            let mut x = 1usize;
            while x + 4 <= w - 1 {
                let v = v128_load(pa.add(row + x) as *const v128);
                let mask = i32x4_bitmask(f32x4_ge(v, v_low_guard));
                if mask != 0 {
                    for lane in 0..4 {
                        if (mask & (1 << lane)) != 0 {
                            let p = row + x + lane;
                            let m = *pa.add(p) as f64;
                            if m >= high {
                                *bp.add(p) = STRONG;
                                *stack_ptr.add(sp) = p as u32;
                                sp += 1;
                            } else if m >= low {
                                *bp.add(p) = WEAK;
                            }
                        }
                    }
                }
                x += 4;
            }
            while x < w - 1 {
                let p = row + x;
                let m = *pa.add(p) as f64;
                if m >= high {
                    *bp.add(p) = STRONG;
                    *stack_ptr.add(sp) = p as u32;
                    sp += 1;
                } else if m >= low {
                    *bp.add(p) = WEAK;
                }
                x += 1;
            }
        }

        // Border pixels are never labelled WEAK or STRONG (low > 0 and borders are excluded above),
        // so every popped pixel is strictly interior and all 8 neighbours are in-bounds.
        while sp > 0 {
            sp -= 1;
            let p = *stack_ptr.add(sp) as usize;
            let n0 = p - w - 1;
            if *bp.add(n0) == WEAK { *bp.add(n0) = STRONG; *stack_ptr.add(sp) = n0 as u32; sp += 1; }
            let n1 = p - w;
            if *bp.add(n1) == WEAK { *bp.add(n1) = STRONG; *stack_ptr.add(sp) = n1 as u32; sp += 1; }
            let n2 = p - w + 1;
            if *bp.add(n2) == WEAK { *bp.add(n2) = STRONG; *stack_ptr.add(sp) = n2 as u32; sp += 1; }
            let n3 = p - 1;
            if *bp.add(n3) == WEAK { *bp.add(n3) = STRONG; *stack_ptr.add(sp) = n3 as u32; sp += 1; }
            let n4 = p + 1;
            if *bp.add(n4) == WEAK { *bp.add(n4) = STRONG; *stack_ptr.add(sp) = n4 as u32; sp += 1; }
            let n5 = p + w - 1;
            if *bp.add(n5) == WEAK { *bp.add(n5) = STRONG; *stack_ptr.add(sp) = n5 as u32; sp += 1; }
            let n6 = p + w;
            if *bp.add(n6) == WEAK { *bp.add(n6) = STRONG; *stack_ptr.add(sp) = n6 as u32; sp += 1; }
            let n7 = p + w + 1;
            if *bp.add(n7) == WEAK { *bp.add(n7) = STRONG; *stack_ptr.add(sp) = n7 as u32; sp += 1; }
        }

        // Stage 7: Render strong -> 255 white, else 0 black; preserve alpha verbatim.
        let v_strong = u8x16_splat(STRONG);
        let v_zero = u8x16_splat(0);
        let mask_alpha = u32x4_splat(0xff00_0000);
        let mut p = 0usize;
        while p + 4 <= total {
            let lbl = v128_load32_zero(bp.add(p) as *const u32);
            let eq = u8x16_eq(lbl, v_strong);
            let rgb = i8x16_shuffle::<0, 0, 0, 16, 1, 1, 1, 16, 2, 2, 2, 16, 3, 3, 3, 16>(eq, v_zero);
            let dst = rgba.add(p * 4) as *mut v128;
            let orig = v128_load(dst);
            v128_store(dst, v128_or(v128_and(orig, mask_alpha), rgb));
            p += 4;
        }
        while p < total {
            let v = if *bp.add(p) == STRONG { 255u8 } else { 0u8 };
            let i = p * 4;
            *rgba.add(i) = v;
            *rgba.add(i + 1) = v;
            *rgba.add(i + 2) = v;
            p += 1;
        }
    }
    0
}

// ---------------------------------------------------------------------------------------------------------------
// Full-size photo noise reduction (non-local means over integer opponent channels)

/// Offsets into the f32 table built by `kernelTable` (src/lib/pixelOps/photoDenoise.ts).
const DENOISE_LEVELS: usize = 1021;
const DENOISE_HIDDEN: usize = DENOISE_LEVELS * 2;
const DENOISE_SETTINGS: usize = DENOISE_HIDDEN + 2;
/// Columns handled at a time: the running sums of every displacement then stay in the L2 cache.
const DENOISE_TILE: usize = 256;
/// Spare columns past the right padding, so 8-wide loads never need a scalar tail.
const DENOISE_SPARE: usize = 16;

/// Cleans rows `keep_from .. keep_from + keep_rows` of an RGBA strip into `dst`, which holds only those rows.
/// Same arithmetic as `denoiseStrip` in photoDenoise.ts, within one byte step; every patch sum is an exact integer,
/// so a row comes out the same whichever strip it is computed in. Returns 3 on arguments outside those limits.
#[no_mangle]
pub extern "C" fn photo_denoise_rgba(
    src: *const u8, w: u32, h: u32, keep_from: u32, keep_rows: u32, dst: *mut u8,
    patch_radius: u32, search_radius: u32, table: *const f32,
) -> u32 {
    let (w, h, from, rows) = (w as usize, h as usize, keep_from as usize, keep_rows as usize);
    if w == 0 || rows == 0 || from + rows > h || !(1..=4).contains(&patch_radius) || !(1..=16).contains(&search_radius) {
        return 3;
    }
    let data = unsafe { core::slice::from_raw_parts(src, w * h * 4) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, w * rows * 4) };
    let table = unsafe { core::slice::from_raw_parts(table, DENOISE_SETTINGS + 5) };
    let done = if data.chunks_exact(4).any(|p| p[3] == 0) {
        photo_denoise::<true>(data, w, h, from, rows, out, patch_radius as usize, search_radius as usize, table, false)
    } else {
        photo_denoise::<false>(data, w, h, from, rows, out, patch_radius as usize, search_radius as usize, table, false)
    };
    if done.is_some() { 0 } else { 1 }
}

/// Adds (or, with `ADD` false, subtracts) one row of squared differences to the running column sums. `p` and `q` are
/// the row starts in the Y, Co, Cg and solid planes. With `HIDDEN`, a pair touching a transparent pixel counts `hidden`.
#[inline(always)]
unsafe fn denoise_add_row<const HIDDEN: bool, const ADD: bool>(
    col_y: *mut i32, col_c: *mut i32, p: [*const i16; 4], q: [*const i16; 4], n: usize, hidden: [i32; 2],
) {
    let mut x = 0;
    while x < n {
        let d = |c: usize| i16x8_sub(v128_load(p[c].add(x) as *const v128), v128_load(q[c].add(x) as *const v128));
        let (dy, d_o, dg) = (d(0), d(1), d(2));
        let mut y0 = i32x4_extmul_low_i16x8(dy, dy);
        let mut y1 = i32x4_extmul_high_i16x8(dy, dy);
        let o3 = i16x8_add(d_o, i16x8_add(d_o, d_o));
        let mut c0 = i32x4_dot_i16x8(i16x8_shuffle::<0, 8, 1, 9, 2, 10, 3, 11>(d_o, dg), i16x8_shuffle::<0, 8, 1, 9, 2, 10, 3, 11>(o3, dg));
        let mut c1 = i32x4_dot_i16x8(i16x8_shuffle::<4, 12, 5, 13, 6, 14, 7, 15>(d_o, dg), i16x8_shuffle::<4, 12, 5, 13, 6, 14, 7, 15>(o3, dg));
        if HIDDEN {
            let solid = v128_and(v128_load(p[3].add(x) as *const v128), v128_load(q[3].add(x) as *const v128));
            let (s0, s1) = (i32x4_extend_low_i16x8(solid), i32x4_extend_high_i16x8(solid));
            let (hy, hc) = (i32x4_splat(hidden[0]), i32x4_splat(hidden[1]));
            y0 = v128_bitselect(y0, hy, s0);
            y1 = v128_bitselect(y1, hy, s1);
            c0 = v128_bitselect(c0, hc, s0);
            c1 = v128_bitselect(c1, hc, s1);
        }
        let put = |at: *mut i32, v: v128| {
            let at = at as *mut v128;
            v128_store(at, if ADD { i32x4_add(v128_load(at), v) } else { i32x4_sub(v128_load(at), v) });
        };
        put(col_y.add(x), y0);
        put(col_y.add(x + 4), y1);
        put(col_c.add(x), c0);
        put(col_c.add(x + 4), c1);
        x += 8;
    }
}

/// `sum(col[x .. x + side])` for four neighbouring `x`, as f32.
#[inline(always)]
unsafe fn denoise_box(col: *const i32, side: usize) -> v128 {
    let mut s = v128_load(col as *const v128);
    for k in 1..side {
        s = i32x4_add(s, v128_load(col.add(k) as *const v128));
    }
    f32x4_convert_i32x4(s)
}

#[allow(clippy::too_many_arguments)]
fn photo_denoise<const HIDDEN: bool>(
    data: &[u8], w: usize, h: usize, from: usize, rows: usize, out: &mut [u8], patch: usize, search: usize, table: &[f32], chroma_only: bool,
) -> Option<()> {
    let pad = patch + search;
    let (pw, ph) = (w + 2 * pad + DENOISE_SPARE, rows + 2 * pad);
    let plane = pw * ph;
    // Y = R + 2G + B, Co = R - B, Cg = 2G - R - B, and all ones where the pixel is not fully transparent.
    let mut planes = try_vec(plane * if HIDDEN { 4 } else { 3 }, 0i16)?;
    for y in 0..ph {
        let sy = (y + from).saturating_sub(pad).min(h - 1);
        for x in 0..pw {
            let s = (sy * w + x.saturating_sub(pad).min(w - 1)) * 4;
            let at = y * pw + x;
            if HIDDEN {
                if data[s + 3] == 0 {
                    continue;
                }
                planes[3 * plane + at] = -1;
            }
            let (r, g, b) = (data[s] as i16, data[s + 1] as i16, data[s + 2] as i16);
            planes[at] = r + 2 * g + b;
            planes[plane + at] = r - b;
            planes[2 * plane + at] = 2 * g - r - b;
        }
    }
    let base = planes.as_ptr();
    let solid_plane = if HIDDEN { 3 } else { 0 };
    let row_at = |at: usize| unsafe { [base.add(at), base.add(plane + at), base.add(2 * plane + at), base.add(solid_plane * plane + at)] };

    let side = 2 * patch + 1;
    let area = (side * side) as f32;
    let hidden = [table[DENOISE_HIDDEN] as i32, table[DENOISE_HIDDEN + 1] as i32];
    let &[fall_y, fall_c, cross_y, cross_c, amount] = &table[DENOISE_SETTINGS..DENOISE_SETTINGS + 5] else { return None };
    let (fall_y, fall_c) = (f32x4_splat(fall_y), f32x4_splat(fall_c));
    let (share_y, share_c) = (f32x4_splat(1.0 / (1.0 + cross_y)), f32x4_splat(1.0 / (1.0 + cross_c)));
    let (cross_y, cross_c) = (f32x4_splat(cross_y), f32x4_splat(cross_c));
    let (one, zero) = (f32x4_splat(1.0), f32x4_splat(0.0));

    let reach = (2 * search + 1) as isize;
    let count = (reach * reach) as usize;
    // Columns kept per displacement: a tile, its patch margin and the 8-wide overrun.
    let stride = DENOISE_TILE + 2 * patch + DENOISE_SPARE;
    let mut columns = try_vec(2 * count * stride, 0i32)?;
    let mut sums = try_vec(5 * DENOISE_TILE, 0f32)?;
    let mut unit = try_vec(2 * DENOISE_TILE, 0f32)?;

    for x0 in (0..w).step_by(DENOISE_TILE) {
        let tw = DENOISE_TILE.min(w - x0);
        let n = (tw + 2 * patch + 7) & !7;
        columns.fill(0);
        let col = columns.as_mut_ptr();
        // `row` is a padded plane row; the first column summed is `patch` left of the tile.
        let start = |row: usize| row * pw + search + x0;
        let shifted = |row: usize, k: usize| {
            let (dy, dx) = (k as isize / reach - search as isize, k as isize % reach - search as isize);
            (start(row) as isize + dy * pw as isize + dx) as usize
        };
        let self_k = count / 2;
        for k in 0..count {
            // Self-shift (dx = 0, dy = 0): zero difference even beside alpha-0 pixels.
            if k == self_k {
                continue;
            }
            let (cy, cc) = unsafe { (col.add(2 * k * stride), col.add((2 * k + 1) * stride)) };
            for row in search..search + 2 * patch {
                unsafe { denoise_add_row::<HIDDEN, true>(cy, cc, row_at(start(row)), row_at(shifted(row, k)), n, hidden) };
            }
        }
        for y in 0..rows {
            for x in 0..tw {
                let (mut sum, mut solid) = (0i32, 0i32);
                for dy in 0..side {
                    let at = start(y + search + dy) + x;
                    for p in at..at + side {
                        sum += planes[p] as i32;
                        solid += if HIDDEN { -(planes[3 * plane + p] as i32) } else { 1 };
                    }
                }
                let level = if solid > 0 { (sum / solid) as usize } else { 0 };
                unit[x] = table[level] / area;
                unit[DENOISE_TILE + x] = table[DENOISE_LEVELS + level] / area;
            }
            sums.fill(0.0);
            let acc = sums.as_mut_ptr();
            for k in 0..count {
                let (cy, cc) = unsafe { (col.add(2 * k * stride), col.add((2 * k + 1) * stride)) };
                if k != self_k {
                    let enter = y + search + 2 * patch;
                    unsafe { denoise_add_row::<HIDDEN, true>(cy, cc, row_at(start(enter)), row_at(shifted(enter, k)), n, hidden) };
                }
                let q = row_at(shifted(y + pad, k) + patch);
                let mut x = 0;
                while x < tw {
                    unsafe {
                        let near = |at: *const f32| v128_load(at.add(x) as *const v128);
                        let dy = f32x4_mul(denoise_box(cy.add(x), side), near(unit.as_ptr()));
                        let dc = f32x4_mul(denoise_box(cc.add(x), side), near(unit.as_ptr().add(DENOISE_TILE)));
                        // Noise alone makes two equal patches differ by 1 unit; only what exceeds it counts against a match.
                        let far = |a: v128, b: v128, cross: v128, share: v128, fall: v128| {
                            let d = f32x4_sub(f32x4_mul(f32x4_add(a, f32x4_mul(cross, b)), share), one);
                            let left = f32x4_pmax(zero, f32x4_sub(one, f32x4_mul(f32x4_pmax(zero, d), fall)));
                            let half = f32x4_mul(left, left);
                            f32x4_mul(half, half)
                        };
                        let mut wc = far(dc, dy, cross_c, share_c, fall_c);
                        let solid = if HIDDEN { i32x4_load_extend_i16x4(q[3].add(x)) } else { zero };
                        if HIDDEN {
                            wc = v128_and(wc, solid);
                        }
                        let value = |c: usize| f32x4_convert_i32x4(i32x4_load_extend_i16x4(q[c].add(x)));
                        let add = |slot: usize, v: v128| {
                            let at = acc.add(slot * DENOISE_TILE + x) as *mut v128;
                            v128_store(at, f32x4_add(v128_load(at), v));
                        };
                        if !chroma_only {
                            let mut wy = far(dy, dc, cross_y, share_y, fall_y);
                            if HIDDEN {
                                wy = v128_and(wy, solid);
                            }
                            add(0, wy);
                            add(1, f32x4_mul(wy, value(0)));
                        }
                        add(2, wc);
                        add(3, f32x4_mul(wc, value(1)));
                        add(4, f32x4_mul(wc, value(2)));
                    }
                    x += 4;
                }
                if k != self_k {
                    let leave = y + search;
                    unsafe { denoise_add_row::<HIDDEN, false>(cy, cc, row_at(start(leave)), row_at(shifted(leave, k)), n, hidden) };
                }
            }
            for x in 0..tw {
                let s = ((y + from) * w + x0 + x) * 4;
                let d = (y * w + x0 + x) * 4;
                out[d..d + 4].copy_from_slice(&data[s..s + 4]);
                if HIDDEN && data[s + 3] == 0 {
                    continue;
                }
                let (r, g, b) = (data[s] as f32, data[s + 1] as f32, data[s + 2] as f32);
                let mix = |now: f32, slot: usize, weight: usize| {
                    let wt = sums[weight * DENOISE_TILE + x];
                    if wt > 0.0 {
                        now + amount * (sums[slot * DENOISE_TILE + x] / wt - now)
                    } else {
                        now
                    }
                };
                let (ny, no, ng) = (
                    if chroma_only { r + 2.0 * g + b } else { mix(r + 2.0 * g + b, 1, 0) },
                    mix(r - b, 3, 2),
                    mix(2.0 * g - r - b, 4, 2),
                );
                let byte = |v: f32| (v + 0.5).floor().clamp(0.0, 255.0) as u8;
                out[d] = byte((ny - ng) * 0.25 + no * 0.5);
                out[d + 1] = byte((ny + ng) * 0.25);
                out[d + 2] = byte((ny - ng) * 0.25 - no * 0.5);
            }
        }
    }
    Some(())
}

// ---------------------------------------------------------------------------------------------------------------
// Heavy-grain collaborative denoising (2-step 8x8 DCT + WHT BM3D on luma, fused with 2-pass NLM chroma)

/// Bayer-demosaiced + JPEG normalized 2D 8x8 DCT noise std-dev multipliers (sqrt-blended, AC unit variance).
const BM3D_PSD_Y: [f32; 64] = [
    1.564652, 1.411748, 1.332143, 1.240154, 1.136776, 1.005044, 0.919942, 0.884644,
    1.411748, 1.355849, 1.279886, 1.195326, 1.087686, 0.982147, 0.894872, 0.858541,
    1.335555, 1.294028, 1.229094, 1.144753, 1.049354, 0.949161, 0.874296, 0.820609,
    1.254745, 1.206694, 1.144753, 1.070823, 0.986769, 0.919942, 0.837079, 0.774986,
    1.128743, 1.083495, 1.036265, 0.977504, 0.904982, 0.853225, 0.732744, 0.667777,
    1.000507, 0.982147, 0.944356, 0.884644, 0.837079, 0.713870, 0.476971, 0.426612,
    0.924874, 0.894872, 0.884644, 0.837079, 0.707468, 0.426612, 0.286182, 0.238485,
    0.889773, 0.894872, 0.853225, 0.774986, 0.588052, 0.404720, 0.238485, 0.238485,
];

/// Smooth 6x6 aggregation window for center-6x6 reference-block accumulation.
const BM3D_WIN6: [f32; 36] = [
    0.0625, 0.1825, 0.2425, 0.2425, 0.1825, 0.0625,
    0.1825, 0.5329, 0.7081, 0.7081, 0.5329, 0.1825,
    0.2425, 0.7081, 0.9409, 0.9409, 0.7081, 0.2425,
    0.2425, 0.7081, 0.9409, 0.9409, 0.7081, 0.2425,
    0.1825, 0.5329, 0.7081, 0.7081, 0.5329, 0.1825,
    0.0625, 0.1825, 0.2425, 0.2425, 0.1825, 0.0625,
];

const BM3D_C1: f32 = 0.49039264; // cos(pi/16) * 0.5
const BM3D_S1: f32 = 0.09754516; // sin(pi/16) * 0.5
const BM3D_C2: f32 = 0.46193977; // cos(2*pi/16) * 0.5
const BM3D_S2: f32 = 0.19134172; // sin(2*pi/16) * 0.5
const BM3D_C3: f32 = 0.41573481; // cos(3*pi/16) * 0.5
const BM3D_S3: f32 = 0.27778512; // sin(3*pi/16) * 0.5
const BM3D_ISQRT8: f32 = 0.35355339; // 1 / sqrt(8)
const BM3D_MAX_G: usize = 16;
const BM3D_MAX_POOL: usize = 64;
const BM3D_SX: isize = 10;

/// Transposes a 4x4 block of f32x4 vectors in place.
#[inline(never)]
fn transpose_4x4(r0: v128, r1: v128, r2: v128, r3: v128) -> (v128, v128, v128, v128) {
    let t0 = i32x4_shuffle::<0, 4, 1, 5>(r0, r1);
    let t1 = i32x4_shuffle::<2, 6, 3, 7>(r0, r1);
    let t2 = i32x4_shuffle::<0, 4, 1, 5>(r2, r3);
    let t3 = i32x4_shuffle::<2, 6, 3, 7>(r2, r3);
    (
        i32x4_shuffle::<0, 1, 4, 5>(t0, t2),
        i32x4_shuffle::<2, 3, 6, 7>(t0, t2),
        i32x4_shuffle::<0, 1, 4, 5>(t1, t3),
        i32x4_shuffle::<2, 3, 6, 7>(t1, t3),
    )
}

/// 1D forward orthonormal 8-point DCT on 4 parallel lanes (v0..v7 are 8 rows of 4 elements).
#[inline(never)]
fn dct1d_fwd_4(v: [v128; 8]) -> [v128; 8] {
    let s07 = f32x4_add(v[0], v[7]);
    let d07 = f32x4_sub(v[0], v[7]);
    let s16 = f32x4_add(v[1], v[6]);
    let d16 = f32x4_sub(v[1], v[6]);
    let s25 = f32x4_add(v[2], v[5]);
    let d25 = f32x4_sub(v[2], v[5]);
    let s34 = f32x4_add(v[3], v[4]);
    let d34 = f32x4_sub(v[3], v[4]);

    let e0 = f32x4_add(s07, s34);
    let e1 = f32x4_add(s16, s25);
    let e2 = f32x4_sub(s07, s34);
    let e3 = f32x4_sub(s16, s25);

    let is8 = f32x4_splat(BM3D_ISQRT8);
    let c1 = f32x4_splat(BM3D_C1);
    let s1 = f32x4_splat(BM3D_S1);
    let c2 = f32x4_splat(BM3D_C2);
    let s2 = f32x4_splat(BM3D_S2);
    let c3 = f32x4_splat(BM3D_C3);
    let s3 = f32x4_splat(BM3D_S3);

    [
        f32x4_mul(f32x4_add(e0, e1), is8),
        f32x4_add(f32x4_add(f32x4_mul(d07, c1), f32x4_mul(d16, c3)), f32x4_add(f32x4_mul(d25, s3), f32x4_mul(d34, s1))),
        f32x4_add(f32x4_mul(e2, c2), f32x4_mul(e3, s2)),
        f32x4_sub(f32x4_sub(f32x4_mul(d07, c3), f32x4_mul(d16, s1)), f32x4_add(f32x4_mul(d25, c1), f32x4_mul(d34, s3))),
        f32x4_mul(f32x4_sub(e0, e1), is8),
        f32x4_add(f32x4_sub(f32x4_mul(d07, s3), f32x4_mul(d16, c1)), f32x4_add(f32x4_mul(d25, s1), f32x4_mul(d34, c3))),
        f32x4_sub(f32x4_mul(e2, s2), f32x4_mul(e3, c2)),
        f32x4_sub(f32x4_sub(f32x4_mul(d07, s1), f32x4_mul(d16, s3)), f32x4_sub(f32x4_mul(d34, c1), f32x4_mul(d25, c3))),
    ]
}

/// 1D inverse orthonormal 8-point DCT on 4 parallel lanes.
#[inline(never)]
fn dct1d_inv_4(y: [v128; 8]) -> [v128; 8] {
    let is8 = f32x4_splat(BM3D_ISQRT8);
    let c1 = f32x4_splat(BM3D_C1);
    let s1 = f32x4_splat(BM3D_S1);
    let c2 = f32x4_splat(BM3D_C2);
    let s2 = f32x4_splat(BM3D_S2);
    let c3 = f32x4_splat(BM3D_C3);
    let s3 = f32x4_splat(BM3D_S3);

    let e0 = f32x4_mul(f32x4_add(y[0], y[4]), is8);
    let e1 = f32x4_mul(f32x4_sub(y[0], y[4]), is8);
    let e2 = f32x4_add(f32x4_mul(y[2], c2), f32x4_mul(y[6], s2));
    let e3 = f32x4_sub(f32x4_mul(y[2], s2), f32x4_mul(y[6], c2));
    let s07 = f32x4_add(e0, e2);
    let s34 = f32x4_sub(e0, e2);
    let s16 = f32x4_add(e1, e3);
    let s25 = f32x4_sub(e1, e3);

    let d07 = f32x4_add(f32x4_add(f32x4_mul(y[1], c1), f32x4_mul(y[3], c3)), f32x4_add(f32x4_mul(y[5], s3), f32x4_mul(y[7], s1)));
    let d16 = f32x4_sub(f32x4_sub(f32x4_mul(y[1], c3), f32x4_mul(y[3], s1)), f32x4_add(f32x4_mul(y[5], c1), f32x4_mul(y[7], s3)));
    let d25 = f32x4_add(f32x4_sub(f32x4_mul(y[1], s3), f32x4_mul(y[3], c1)), f32x4_add(f32x4_mul(y[5], s1), f32x4_mul(y[7], c3)));
    let d34 = f32x4_sub(f32x4_sub(f32x4_mul(y[1], s1), f32x4_mul(y[3], s3)), f32x4_sub(f32x4_mul(y[7], c1), f32x4_mul(y[5], c3)));

    [
        f32x4_add(s07, d07),
        f32x4_add(s16, d16),
        f32x4_add(s25, d25),
        f32x4_add(s34, d34),
        f32x4_sub(s34, d34),
        f32x4_sub(s25, d25),
        f32x4_sub(s16, d16),
        f32x4_sub(s07, d07),
    ]
}

/// Shared 2D 8x8 DCT core (forward when `inv == false`, inverse when `inv == true`) to keep WASM size compact.
#[inline(never)]
unsafe fn bm3d_dct2d_core(lo: [v128; 8], hi: [v128; 8], inv: bool, dst: *mut f32) {
    let cl = if inv { dct1d_inv_4(lo) } else { dct1d_fwd_4(lo) };
    let ch = if inv { dct1d_inv_4(hi) } else { dct1d_fwd_4(hi) };
    let (a0, a1, a2, a3) = transpose_4x4(cl[0], cl[1], cl[2], cl[3]);
    let (b0, b1, b2, b3) = transpose_4x4(ch[0], ch[1], ch[2], ch[3]);
    let (c0, c1, c2, c3) = transpose_4x4(cl[4], cl[5], cl[6], cl[7]);
    let (d0, d1, d2, d3) = transpose_4x4(ch[4], ch[5], ch[6], ch[7]);
    let rt_in = [a0, a1, a2, a3, b0, b1, b2, b3];
    let rb_in = [c0, c1, c2, c3, d0, d1, d2, d3];
    let rt = if inv { dct1d_inv_4(rt_in) } else { dct1d_fwd_4(rt_in) };
    let rb = if inv { dct1d_inv_4(rb_in) } else { dct1d_fwd_4(rb_in) };
    let (o0, o1, o2, o3) = transpose_4x4(rt[0], rt[1], rt[2], rt[3]);
    let (o4, o5, o6, o7) = transpose_4x4(rt[4], rt[5], rt[6], rt[7]);
    let (p0, p1, p2, p3) = transpose_4x4(rb[0], rb[1], rb[2], rb[3]);
    let (p4, p5, p6, p7) = transpose_4x4(rb[4], rb[5], rb[6], rb[7]);
    let rows_lo = [o0, o1, o2, o3, p0, p1, p2, p3];
    let rows_hi = [o4, o5, o6, o7, p4, p5, p6, p7];
    for r in 0..8 {
        v128_store(dst.add(r * 8) as *mut v128, rows_lo[r]);
        v128_store(dst.add(r * 8 + 4) as *mut v128, rows_hi[r]);
    }
}

/// Forward 2D 8x8 DCT directly from an i16 plane at `(px, py)` into `dst[0..64]`.
#[inline(never)]
unsafe fn bm3d_dct2d_fwd_from_i16(plane: *const i16, pw: usize, px: usize, py: usize, dst: *mut f32) {
    let mut lo = [f32x4_splat(0.0); 8];
    let mut hi = [f32x4_splat(0.0); 8];
    for r in 0..8 {
        let row = v128_load(plane.add((py + r) * pw + px) as *const v128);
        lo[r] = f32x4_convert_i32x4(i32x4_extend_low_i16x8(row));
        hi[r] = f32x4_convert_i32x4(i32x4_extend_high_i16x8(row));
    }
    bm3d_dct2d_core(lo, hi, false, dst);
}

/// Inverse 2D 8x8 DCT from `src[0..64]` into `dst[0..64]`.
#[inline(never)]
unsafe fn bm3d_dct2d_inv(src: *const f32, dst: *mut f32) {
    let mut lo = [f32x4_splat(0.0); 8];
    let mut hi = [f32x4_splat(0.0); 8];
    for r in 0..8 {
        lo[r] = v128_load(src.add(r * 8) as *const v128);
        hi[r] = v128_load(src.add(r * 8 + 4) as *const v128);
    }
    bm3d_dct2d_core(lo, hi, true, dst);
}

/// In-place orthonormal 1D Walsh-Hadamard transform of length `k_len` (power of 2 <= 16) across all 64 coefficients.
#[inline(never)]
unsafe fn bm3d_wht_1d(buf: *mut f32, k_len: usize) {
    if k_len <= 1 {
        return;
    }
    let scale = f32x4_splat(1.0 / (k_len as f32).sqrt());
    let mut h = 1usize;
    while h < k_len {
        let mut i = 0usize;
        while i < k_len {
            for j in i..i + h {
                let pa = buf.add(j * 64);
                let pb = buf.add((j + h) * 64);
                let mut c = 0usize;
                while c < 64 {
                    let a = v128_load(pa.add(c) as *const v128);
                    let b = v128_load(pb.add(c) as *const v128);
                    v128_store(pa.add(c) as *mut v128, f32x4_add(a, b));
                    v128_store(pb.add(c) as *mut v128, f32x4_sub(a, b));
                    c += 4;
                }
            }
            i += h << 1;
        }
        h <<= 1;
    }
    let total = k_len * 64;
    let mut idx = 0usize;
    while idx < total {
        let p = buf.add(idx) as *mut v128;
        v128_store(p, f32x4_mul(v128_load(p), scale));
        idx += 4;
    }
}

/// Exact integer 8x8 patch matching on i16 Y plane (`Y = R + 2G + B`), mutual Chebyshev sep >= 2.
#[inline(never)]
unsafe fn bm3d_find_matches(
    plane: *const i16, pw: usize, ph: usize, rx: usize, ry: usize, sx: isize, sy: isize, tau_ssd: i32,
    match_x: &mut [usize; BM3D_MAX_G], match_y: &mut [usize; BM3D_MAX_G],
) -> usize {
    let ref_rows = [
        v128_load(plane.add(ry * pw + rx) as *const v128),
        v128_load(plane.add((ry + 1) * pw + rx) as *const v128),
        v128_load(plane.add((ry + 2) * pw + rx) as *const v128),
        v128_load(plane.add((ry + 3) * pw + rx) as *const v128),
        v128_load(plane.add((ry + 4) * pw + rx) as *const v128),
        v128_load(plane.add((ry + 5) * pw + rx) as *const v128),
        v128_load(plane.add((ry + 6) * pw + rx) as *const v128),
        v128_load(plane.add((ry + 7) * pw + rx) as *const v128),
    ];

    let mut pool_x = [0usize; BM3D_MAX_POOL];
    let mut pool_y = [0usize; BM3D_MAX_POOL];
    let mut pool_d = [0i32; BM3D_MAX_POOL];
    let mut p_count = 0usize;
    let mut worst_idx = 0usize;
    let mut worst_d = 0i32;

    // `pw = w + 2 * pad_x + 8` includes 8 trailing SIMD-overrun columns; exclude them so right-edge search matches left edge.
    let max_x = (pw - 16) as isize;
    let max_y = (ph - 8) as isize;
    let rxi = rx as isize;
    let ryi = ry as isize;

    for dy in -sy..=sy {
        let cyi = ryi + dy;
        if cyi < 0 || cyi > max_y {
            continue;
        }
        let cy = cyi as usize;
        let ady = dy.abs();
        let row_base = cy * pw;
        for dx in -sx..=sx {
            if dx == 0 && dy == 0 {
                continue;
            }
            let adx = dx.abs();
            if adx < 2 && ady < 2 {
                continue;
            }
            let cxi = rxi + dx;
            if cxi < 0 || cxi > max_x {
                continue;
            }
            let cx = cxi as usize;
            let limit = if p_count == BM3D_MAX_POOL { worst_d } else { tau_ssd };
            let p = plane.add(row_base + cx);
            let d0 = i16x8_sub(ref_rows[0], v128_load(p as *const v128));
            let d1 = i16x8_sub(ref_rows[1], v128_load(p.add(pw) as *const v128));
            let d2 = i16x8_sub(ref_rows[2], v128_load(p.add(2 * pw) as *const v128));
            let d3 = i16x8_sub(ref_rows[3], v128_load(p.add(3 * pw) as *const v128));
            let mut acc = i32x4_add(
                i32x4_add(i32x4_dot_i16x8(d0, d0), i32x4_dot_i16x8(d1, d1)),
                i32x4_add(i32x4_dot_i16x8(d2, d2), i32x4_dot_i16x8(d3, d3)),
            );
            let s_hi = i32x4_extract_lane::<0>(acc)
                + i32x4_extract_lane::<1>(acc)
                + i32x4_extract_lane::<2>(acc)
                + i32x4_extract_lane::<3>(acc);
            if s_hi >= limit {
                continue;
            }
            let d4 = i16x8_sub(ref_rows[4], v128_load(p.add(4 * pw) as *const v128));
            let d5 = i16x8_sub(ref_rows[5], v128_load(p.add(5 * pw) as *const v128));
            let d6 = i16x8_sub(ref_rows[6], v128_load(p.add(6 * pw) as *const v128));
            let d7 = i16x8_sub(ref_rows[7], v128_load(p.add(7 * pw) as *const v128));
            acc = i32x4_add(
                i32x4_add(i32x4_dot_i16x8(d4, d4), i32x4_dot_i16x8(d5, d5)),
                i32x4_add(i32x4_dot_i16x8(d6, d6), i32x4_dot_i16x8(d7, d7)),
            );
            let ssd = s_hi
                + i32x4_extract_lane::<0>(acc)
                + i32x4_extract_lane::<1>(acc)
                + i32x4_extract_lane::<2>(acc)
                + i32x4_extract_lane::<3>(acc);
            if ssd >= limit {
                continue;
            }
            if p_count < BM3D_MAX_POOL {
                pool_x[p_count] = cx;
                pool_y[p_count] = cy;
                pool_d[p_count] = ssd;
                if ssd > worst_d {
                    worst_d = ssd;
                    worst_idx = p_count;
                }
                p_count += 1;
            } else {
                pool_x[worst_idx] = cx;
                pool_y[worst_idx] = cy;
                pool_d[worst_idx] = ssd;
                worst_d = -1;
                for k in 0..BM3D_MAX_POOL {
                    if pool_d[k] > worst_d {
                        worst_d = pool_d[k];
                        worst_idx = k;
                    }
                }
            }
        }
    }

    for i in 1..p_count {
        let (dx, dy, dd) = (pool_x[i], pool_y[i], pool_d[i]);
        let mut j = i;
        while j > 0 && pool_d[j - 1] > dd {
            pool_x[j] = pool_x[j - 1];
            pool_y[j] = pool_y[j - 1];
            pool_d[j] = pool_d[j - 1];
            j -= 1;
        }
        pool_x[j] = dx;
        pool_y[j] = dy;
        pool_d[j] = dd;
    }

    match_x[0] = rx;
    match_y[0] = ry;
    let mut count = 1usize;
    for i in 0..p_count {
        if count >= BM3D_MAX_G {
            break;
        }
        let (cx, cy) = (pool_x[i], pool_y[i]);
        let mut close = false;
        for k in 1..count {
            if cx.abs_diff(match_x[k]) < 2 && cy.abs_diff(match_y[k]) < 2 {
                close = true;
                break;
            }
        }
        if !close {
            match_x[count] = cx;
            match_y[count] = cy;
            count += 1;
        }
    }
    let mut pow2 = 1usize;
    while pow2 * 2 <= count {
        pow2 *= 2;
    }
    pow2
}

/// Builds a padded i16 Y plane (`Y = R + 2G + B`) for BM3D with horizontal-only opaque fill so transparent pixels
/// never leak RGB and never expand the vertical halo.
#[inline(never)]
fn bm3d_build_y_plane(
    data: &[u8], w: usize, h: usize, from: usize, rows: usize, pad_y: usize, hidden: bool,
) -> Option<(Vec<i16>, usize, usize)> {
    let pad_x = 1usize;
    let pw = w + 2 * pad_x + 8; // 8 spare shorts for unaligned i16x8 loads
    let ph = rows + 2 * pad_y;
    let mut plane = try_vec(pw * ph, 0i16)?;
    for y in 0..ph {
        let sy = (y + from).saturating_sub(pad_y).min(h - 1);
        let row_off = y * pw;
        if !hidden {
            for x in 0..w {
                let s = (sy * w + x) * 4;
                plane[row_off + pad_x + x] = data[s] as i16 + 2 * data[s + 1] as i16 + data[s + 2] as i16;
            }
        } else {
            let mut last_y: i16 = -1;
            for x in 0..w {
                let s = (sy * w + x) * 4;
                if data[s + 3] != 0 {
                    last_y = data[s] as i16 + 2 * data[s + 1] as i16 + data[s + 2] as i16;
                    plane[row_off + pad_x + x] = last_y;
                } else {
                    plane[row_off + pad_x + x] = last_y;
                }
            }
            if last_y < 0 {
                for x in 0..w {
                    plane[row_off + pad_x + x] = 512;
                }
            } else {
                let mut next_y = last_y;
                for x in (0..w).rev() {
                    let v = plane[row_off + pad_x + x];
                    if v < 0 {
                        plane[row_off + pad_x + x] = next_y;
                    } else {
                        next_y = v;
                    }
                }
            }
        }
        let left = plane[row_off + pad_x];
        plane[row_off] = left;
        let right = plane[row_off + pad_x + w - 1];
        for x in w..pw - pad_x {
            plane[row_off + pad_x + x] = right;
        }
    }
    Some((plane, pw, ph))
}

/// One pass of heavy-grain denoising: fused NLM chroma + BM3D luma (`basic` null => Step 1, non-null => Step 2).
/// Same arithmetic as `bm3dStrip` in photoDenoise.ts, within one byte step.
#[no_mangle]
pub extern "C" fn photo_bm3d_rgba(
    src: *const u8, basic: *const u8, w: u32, h: u32, keep_from: u32, keep_rows: u32, dst: *mut u8,
    patch_radius: u32, search_radius: u32, table: *const f32, strength: f32,
) -> u32 {
    let (w, h, from, rows) = (w as usize, h as usize, keep_from as usize, keep_rows as usize);
    if w < 8 || h < 8 || rows == 0 || from + rows > h
        || !(1..=4).contains(&patch_radius) || !(1..=16).contains(&search_radius)
        || patch_radius + search_radius < 7
    {
        return 3;
    }
    let data = unsafe { core::slice::from_raw_parts(src, w * h * 4) };
    let basic_slice = if basic.is_null() { None } else { Some(unsafe { core::slice::from_raw_parts(basic, w * h * 4) }) };
    let out = unsafe { core::slice::from_raw_parts_mut(dst, w * rows * 4) };
    let table = unsafe { core::slice::from_raw_parts(table, DENOISE_SETTINGS + 5) };
    let hidden = data.chunks_exact(4).any(|p| p[3] == 0);
    let done = photo_bm3d(data, basic_slice, w, h, from, rows, out, patch_radius as usize, search_radius as usize, table, strength, hidden);
    if done.is_some() { 0 } else { 1 }
}

#[allow(clippy::too_many_arguments)]
fn photo_bm3d(
    data: &[u8], basic: Option<&[u8]>, w: usize, h: usize, from: usize, rows: usize, out: &mut [u8],
    patch: usize, search: usize, table: &[f32], strength: f32, hidden: bool,
) -> Option<()> {
    // 1. Chroma-only NLM pass on `basic` (Step 2) or `data` (Step 1) with a capped (<=2, <=5) window.
    let chroma_src = basic.unwrap_or(data);
    let (c_patch, c_search) = (patch.min(2), search.min(5));
    if hidden {
        photo_denoise::<true>(chroma_src, w, h, from, rows, out, c_patch, c_search, table, true)?;
    } else {
        photo_denoise::<false>(chroma_src, w, h, from, rows, out, c_patch, c_search, table, true)?;
    }

    // 2. BM3D luma pass (Step 1 when `basic` is None, Step 2 collaborative Wiener when Some).
    let sy = ((patch + search) - 6).min(5) as isize;
    let pad_y = (sy as usize) + 6;
    let (pad_noisy, pw, ph) = bm3d_build_y_plane(data, w, h, from, rows, pad_y, hidden)?;
    let pad_basic_owned = match basic {
        Some(b) => Some(bm3d_build_y_plane(b, w, h, from, rows, pad_y, hidden)?.0),
        None => None,
    };
    let pad_basic = pad_basic_owned.as_deref().unwrap_or(&pad_noisy);

    let mut xs = Vec::new();
    let max_ox = w.saturating_sub(6);
    let mut x = 0usize;
    while x < max_ox {
        xs.push(x);
        x += 2;
    }
    if xs.last().copied() != Some(max_ox) {
        xs.push(max_ox);
    }

    let mut ys = Vec::new();
    let oy_start = (from.saturating_sub(5) / 2) * 2;
    let max_oy = h.saturating_sub(6);
    let mut gy = oy_start;
    while gy <= from + rows - 1 && gy <= max_oy {
        ys.push(gy as isize - from as isize);
        gy += 2;
    }
    if max_oy >= from.saturating_sub(5) && max_oy <= from + rows - 1 {
        let last = max_oy as isize - from as isize;
        if ys.last().copied() != Some(last) {
            ys.push(last);
        }
    }

    let mut num = try_vec(w * rows, 0.0f32)?;
    let mut den = try_vec(w * rows, 0.0f32)?;
    let mut group_spec = [0.0f32; BM3D_MAX_G * 64];
    let mut group_basic = [0.0f32; BM3D_MAX_G * 64];
    let mut patch_out = [0.0f32; 64];
    let mut match_x = [0usize; BM3D_MAX_G];
    let mut match_y = [0usize; BM3D_MAX_G];
    let s2_mul = strength * strength;
    let is_step2 = basic.is_some();

    for &oy0 in &ys {
        let ry = (pad_y as isize + oy0 - 1) as usize;
        for &ox0 in &xs {
            let rx = ox0; // pad_x == 1, so rx = 1 + ox0 - 1 = ox0
            let mut y_sum = 0i32;
            for r in 0..8 {
                let row = (ry + r) * pw + rx;
                for c in 0..8 {
                    y_sum += pad_noisy[row + c] as i32;
                }
            }
            let level = ((y_sum + 32) / 64).clamp(0, 1020) as usize;
            let var_y = (0.5 / table[level]) * s2_mul;
            let sig_y = var_y.sqrt();

            let weight = unsafe {
                let zero_v = f32x4_splat(0.0);
                let one_v = f32x4_splat(1.0);
                let eps_v = f32x4_splat(1e-6);
                let psd_ptr = BM3D_PSD_Y.as_ptr();
                let spec_ptr = group_spec.as_mut_ptr();
                if !is_step2 {
                    let tau_ssd = ((2.75 * var_y + 64.0) * 64.0) as i32;
                    let k_len = bm3d_find_matches(pad_noisy.as_ptr(), pw, ph, rx, ry, BM3D_SX, sy, tau_ssd, &mut match_x, &mut match_y);
                    for k in 0..k_len {
                        bm3d_dct2d_fwd_from_i16(pad_noisy.as_ptr(), pw, match_x[k], match_y[k], spec_ptr.add(k * 64));
                    }
                    bm3d_wht_1d(spec_ptr, k_len);
                    let mut ac_e = 0.0f32;
                    for c in 1..64 {
                        ac_e += group_spec[c] * group_spec[c];
                    }
                    let lam0 = if k_len <= 2 {
                        0.90f32
                    } else if k_len == BM3D_MAX_G {
                        let flat = ((125.0 - ac_e / var_y) * (1.0 / 30.0)).clamp(0.0, 1.0);
                        1.30f32 + flat * 1.10f32
                    } else {
                        1.50f32
                    };
                    let inv_sqrt_v = f32x4_splat(1.0 / (k_len as f32).sqrt());
                    let lam0_sig = f32x4_splat(lam0 * sig_y);
                    let thrp_sig = f32x4_splat(3.0 * sig_y);
                    let mut eff_nz_v = zero_v;
                    let mut c = 0usize;
                    while c < 64 {
                        let psd = v128_load(psd_ptr.add(c) as *const v128);
                        let mut thr0 = f32x4_mul(lam0_sig, psd);
                        if c == 0 {
                            thr0 = f32x4_replace_lane::<0>(thr0, 0.0);
                        }
                        let thr_p = f32x4_mul(thrp_sig, psd);
                        let v0 = v128_load(spec_ptr.add(c) as *const v128);
                        let ratio = f32x4_div(thr0, f32x4_pmax(eps_v, f32x4_abs(v0)));
                        let g = f32x4_pmax(zero_v, f32x4_sub(one_v, f32x4_mul(ratio, ratio)));
                        let mut sum_v = f32x4_mul(v0, g);
                        eff_nz_v = f32x4_add(eff_nz_v, f32x4_mul(g, g));
                        for k in 1..k_len {
                            let vk = v128_load(spec_ptr.add(k * 64 + c) as *const v128);
                            let keep = f32x4_ge(f32x4_abs(vk), thr_p);
                            sum_v = f32x4_add(sum_v, v128_and(vk, keep));
                            eff_nz_v = f32x4_add(eff_nz_v, v128_and(one_v, keep));
                        }
                        v128_store(spec_ptr.add(c) as *mut v128, if k_len > 1 { f32x4_mul(sum_v, inv_sqrt_v) } else { sum_v });
                        c += 4;
                    }
                    bm3d_dct2d_inv(spec_ptr, patch_out.as_mut_ptr());
                    let eff_nz = f32x4_extract_lane::<0>(eff_nz_v) + f32x4_extract_lane::<1>(eff_nz_v)
                        + f32x4_extract_lane::<2>(eff_nz_v) + f32x4_extract_lane::<3>(eff_nz_v);
                    (k_len as f32) / eff_nz.max(1.0)
                } else {
                    let tau_ssd = ((0.21 * var_y).max(32.0) * 64.0) as i32;
                    let k_len = bm3d_find_matches(pad_basic.as_ptr(), pw, ph, rx, ry, BM3D_SX, sy, tau_ssd, &mut match_x, &mut match_y);
                    let basic_ptr = group_basic.as_mut_ptr();
                    for k in 0..k_len {
                        bm3d_dct2d_fwd_from_i16(pad_noisy.as_ptr(), pw, match_x[k], match_y[k], spec_ptr.add(k * 64));
                        bm3d_dct2d_fwd_from_i16(pad_basic.as_ptr(), pw, match_x[k], match_y[k], basic_ptr.add(k * 64));
                    }
                    bm3d_wht_1d(spec_ptr, k_len);
                    bm3d_wht_1d(basic_ptr, k_len);
                    let mut ac_e = 0.0f32;
                    for c in 1..64 {
                        ac_e += group_basic[c] * group_basic[c];
                    }
                    let w0 = if k_len <= 2 {
                        0.36f32
                    } else if k_len == BM3D_MAX_G {
                        let flat = ((65.0 - ac_e / var_y) * (1.0 / 20.0)).clamp(0.0, 1.0);
                        0.58f32 + flat * 0.92f32
                    } else {
                        0.74f32
                    };
                    let inv_sqrt_v = f32x4_splat(1.0 / (k_len as f32).sqrt());
                    let w0_sig = f32x4_splat(sig_y * w0);
                    let wp_sig = f32x4_splat(sig_y * 2.2);
                    let mut sum_w2_v = zero_v;
                    let mut c = 0usize;
                    while c < 64 {
                        let psd = v128_load(psd_ptr.add(c) as *const v128);
                        let sw0 = f32x4_mul(w0_sig, psd);
                        let s0 = f32x4_mul(sw0, sw0);
                        let swp = f32x4_mul(wp_sig, psd);
                        let sp = f32x4_mul(swp, swp);
                        let b0 = v128_load(basic_ptr.add(c) as *const v128);
                        let b02 = f32x4_mul(b0, b0);
                        let mut wt0 = f32x4_div(b02, f32x4_add(b02, s0));
                        if c == 0 {
                            wt0 = f32x4_replace_lane::<0>(wt0, 1.0);
                        }
                        let mut sum_v = f32x4_mul(v128_load(spec_ptr.add(c) as *const v128), wt0);
                        sum_w2_v = f32x4_add(sum_w2_v, f32x4_mul(wt0, wt0));
                        for k in 1..k_len {
                            let bk = v128_load(basic_ptr.add(k * 64 + c) as *const v128);
                            let bk2 = f32x4_mul(bk, bk);
                            let wt = f32x4_div(bk2, f32x4_add(bk2, sp));
                            sum_v = f32x4_add(sum_v, f32x4_mul(v128_load(spec_ptr.add(k * 64 + c) as *const v128), wt));
                            sum_w2_v = f32x4_add(sum_w2_v, f32x4_mul(wt, wt));
                        }
                        v128_store(spec_ptr.add(c) as *mut v128, if k_len > 1 { f32x4_mul(sum_v, inv_sqrt_v) } else { sum_v });
                        c += 4;
                    }
                    bm3d_dct2d_inv(spec_ptr, patch_out.as_mut_ptr());
                    let sum_w2 = f32x4_extract_lane::<0>(sum_w2_v) + f32x4_extract_lane::<1>(sum_w2_v)
                        + f32x4_extract_lane::<2>(sum_w2_v) + f32x4_extract_lane::<3>(sum_w2_v);
                    (k_len as f32) / sum_w2.max(1.0)
                }
            };

            for r in 0..6 {
                let oy = oy0 + r as isize;
                if oy < 0 || oy >= rows as isize {
                    continue;
                }
                let row_out = (oy as usize) * w;
                let pr = (r + 1) * 8 + 1;
                let wr = r * 6;
                for c in 0..6 {
                    let ox = ox0 + c;
                    if ox >= w {
                        continue;
                    }
                    let kw = weight * BM3D_WIN6[wr + c];
                    num[row_out + ox] += kw * patch_out[pr + c];
                    den[row_out + ox] += kw;
                }
            }
        }
    }

    // 3. Replace tone (Y) in `out` with BM3D luma (unblended in Step 1 so Step 2 sees full basicY; blended by `amount` in Step 2).
    let amount = table[DENOISE_SETTINGS + 4];
    for y in 0..rows {
        for x in 0..w {
            let idx = y * w + x;
            let d = idx * 4;
            if hidden && out[d + 3] == 0 {
                continue;
            }
            let s = ((y + from) * w + x) * 4;
            let y0 = data[s] as f32 + 2.0 * data[s + 1] as f32 + data[s + 2] as f32;
            let y_est = if den[idx] > 0.0 { num[idx] / den[idx] } else { y0 };
            let ny = if is_step2 { y0 + amount * (y_est - y0) } else { y_est.clamp(0.0, 1020.0) };
            let (r, g, b) = (out[d] as f32, out[d + 1] as f32, out[d + 2] as f32);
            let lift = (ny - (r + 2.0 * g + b)) * 0.25;
            let byte = |v: f32| (v + 0.5).floor().clamp(0.0, 255.0) as u8;
            out[d] = byte(r + lift);
            out[d + 1] = byte(g + lift);
            out[d + 2] = byte(b + lift);
        }
    }
    Some(())
}

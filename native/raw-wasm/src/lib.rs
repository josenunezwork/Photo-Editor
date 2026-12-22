//! Camera RAW to upright sRGB RGBA8, exported as plain `extern "C"` functions so the build needs only cargo and the
//! wasm32-unknown-unknown target (no wasm-bindgen).
//!
//! `dng.rs` reads DNG containers; rawloader (LGPL-2.1, see NOTICE) reads the others (NEF and ARW are the ones the host
//! admits). The develop step below is this crate's own: black/white levels, camera white balance as shot, bilinear or
//! clean-room Ratio-Corrected Demosaicing (RCD), the camera-to-sRGB matrix derived from the file's XYZ-to-camera matrix
//! (rows normalised so white stays white, as dcraw does), the sRGB transfer curve and the file's orientation.
//!
//! `decode_raw_photo` is what the app opens: it also clips highlights to white, applies the file's baseline exposure
//! and a base tone curve. `decode_raw`, `decode_raw_with_demosaic` and `decode_raw_linear_f16` render the plain
//! colorimetric values, without those three.
//!
//! Protocol: the host calls `alloc(len)`, copies the file into it, calls one of the decoders with
//! `(ptr, len, max_pixels[, demosaic])` (demosaic 0 = bilinear, 1 = RCD), then reads `out_len()` bytes at `out_ptr()`,
//! `out_width()` x `out_height()` (already upright), with `out_format()` returning 0 for straight-alpha sRGB RGBA8
//! (4 B/px) or 1 for linear sRGB RGBA16F (8 B/px).
//! Status: 1 decoded, 2 larger than `max_pixels` (refused from the header, before the sensor data is unpacked),
//! 3 sound but not read (a DNG compression or layout, a camera rawloader does not know), 0 anything else that cannot be decoded. A rawloader panic aborts
//! (traps); the host then drops the instance.

mod dng;
mod ljpeg;
mod rcd;

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
use core::arch::wasm32::*;
use rawloader::{RawImage, RawImageData};
use std::alloc::{alloc as raw_alloc, dealloc, Layout};
use std::io::Cursor;

const DEMOSAIC_BILINEAR: u32 = 0;
const DEMOSAIC_RCD: u32 = 1;
const FORMAT_SRGB_RGBA8: u32 = 0;
const FORMAT_LINEAR_RGBA16F: u32 = 1;

static mut OUT: Vec<u8> = Vec::new();
static mut DIMS: (u32, u32) = (0, 0);
static mut OUT_FORMAT: u32 = FORMAT_SRGB_RGBA8;
static mut SRGB_TABLE: Option<Box<[u8; 16385]>> = None;

fn out() -> &'static mut Vec<u8> {
    // Single-threaded wasm instance; the host never calls in re-entrantly.
    unsafe { &mut *core::ptr::addr_of_mut!(OUT) }
}

fn dims() -> &'static mut (u32, u32) {
    unsafe { &mut *core::ptr::addr_of_mut!(DIMS) }
}

fn format_slot() -> &'static mut u32 {
    unsafe { &mut *core::ptr::addr_of_mut!(OUT_FORMAT) }
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return core::ptr::null_mut();
    }
    match Layout::from_size_align(len, 8) {
        Ok(layout) => unsafe { raw_alloc(layout) },
        Err(_) => core::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, 8) {
        unsafe { dealloc(ptr, layout) }
    }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    out().as_ptr()
}

#[no_mangle]
pub extern "C" fn out_len() -> usize {
    out().len()
}

#[no_mangle]
pub extern "C" fn out_width() -> u32 {
    dims().0
}

#[no_mangle]
pub extern "C" fn out_height() -> u32 {
    dims().1
}

/// Output pixel layout of the last decode: `0` = straight-alpha sRGB RGBA8, `1` = linear sRGB RGBA16F.
#[no_mangle]
pub extern "C" fn out_format() -> u32 {
    *format_slot()
}

/// Drops the output buffer's capacity (linear memory does not shrink, but the allocator can reuse it).
#[no_mangle]
pub extern "C" fn release_output() {
    *out() = Vec::new();
    *dims() = (0, 0);
    *format_slot() = FORMAT_SRGB_RGBA8;
}

/// Decodes the RAW file of `len` bytes at `ptr` using the default bilinear demosaic.
#[no_mangle]
pub extern "C" fn decode_raw(ptr: *const u8, len: usize, max_pixels: u32) -> u32 {
    decode_raw_with_demosaic(ptr, len, max_pixels, DEMOSAIC_BILINEAR)
}

/// Decodes the RAW file of `len` bytes at `ptr` with an explicit demosaic mode (`0` = bilinear, `1` = RCD).
/// Unknown mode values fail closed with status `0`.
#[no_mangle]
pub extern "C" fn decode_raw_with_demosaic(
    ptr: *const u8,
    len: usize,
    max_pixels: u32,
    demosaic: u32,
) -> u32 {
    decode_raw_inner(ptr, len, max_pixels, demosaic, FORMAT_SRGB_RGBA8, false)
}

/// Decodes the RAW file of `len` bytes at `ptr` to sRGB RGBA8 as a finished picture: see the module comment.
#[no_mangle]
pub extern "C" fn decode_raw_photo(ptr: *const u8, len: usize, max_pixels: u32, demosaic: u32) -> u32 {
    decode_raw_inner(ptr, len, max_pixels, demosaic, FORMAT_SRGB_RGBA8, true)
}

/// Decodes the RAW file of `len` bytes at `ptr` to linear sRGB RGBA16F (little-endian IEEE 754 binary16,
/// 8 bytes/pixel, opaque alpha `0x3c00`) with an explicit demosaic mode (`0` = bilinear, `1` = RCD).
/// Preserves highlight headroom (> 1.0 up to 65504.0) and avoids 8-bit sRGB quantisation.
#[no_mangle]
pub extern "C" fn decode_raw_linear_f16(
    ptr: *const u8,
    len: usize,
    max_pixels: u32,
    demosaic: u32,
) -> u32 {
    decode_raw_inner(ptr, len, max_pixels, demosaic, FORMAT_LINEAR_RGBA16F, false)
}

fn decode_raw_inner(
    ptr: *const u8,
    len: usize,
    max_pixels: u32,
    demosaic: u32,
    format: u32,
    photo: bool,
) -> u32 {
    release_output();
    if ptr.is_null() || len == 0 || demosaic > DEMOSAIC_RCD || format > FORMAT_LINEAR_RGBA16F {
        return 0;
    }
    let bytes = unsafe { core::slice::from_raw_parts(ptr, len) };
    let (mut raw, exposure) = if dng::is_dng(bytes) {
        match dng::read(bytes, max_pixels as u64) {
            Ok(file) => (file.raw, file.exposure),
            Err(dng::Refusal::TooLarge) => return 2,
            Err(dng::Refusal::Unsupported) => return 3,
            Err(dng::Refusal::Damaged) => return 0,
        }
    } else {
        // The header pass reads the dimensions without unpacking the sensor data.
        // It fails for a camera rawloader has no entry for.
        let Ok(header) = rawloader::decode_dummy(&mut Cursor::new(bytes)) else { return 3 };
        if (header.width as u64) * (header.height as u64) > max_pixels as u64 {
            return 2;
        }
        let Ok(raw) = rawloader::decode(&mut Cursor::new(bytes)) else { return 0 };
        // The makers' reduced-size variants (sRAW, sNEF) arrive as three planes with white balance already in them,
        // and came out with wrong colour on a real file.
        if raw.cpp != 1 {
            return 3;
        }
        (raw, 0.0)
    };
    let (w, h) = cropped_size(&raw);
    if w == 0 || h == 0 {
        return 0;
    }
    let developed = if format == FORMAT_LINEAR_RGBA16F {
        develop_linear_f16(&raw, demosaic)
    } else if photo {
        clip_highlights(&mut raw);
        develop(&raw, demosaic, &photo_table(exposure))
    } else {
        develop(&raw, demosaic, srgb_table())
    };
    // The sensor data goes before the next decode; the output is copied out by the host.
    drop(raw);
    match developed {
        Some((width, height, rgba)) => {
            *out() = rgba;
            *dims() = (width as u32, height as u32);
            *format_slot() = format;
            1
        }
        None => 0,
    }
}

/// Width and height after the file's crop (`crops` is top, right, bottom, left).
fn cropped_size(raw: &RawImage) -> (usize, usize) {
    let [top, right, bottom, left] = raw.crops;
    (raw.width.saturating_sub(left + right), raw.height.saturating_sub(top + bottom))
}

const SRGB_TO_XYZ: [[f32; 3]; 3] = [
    [0.412_456_4, 0.357_576_1, 0.180_437_5],
    [0.212_672_9, 0.715_152_2, 0.072_175_0],
    [0.019_333_9, 0.119_192, 0.950_304_1],
];

fn invert3(m: &[[f32; 3]; 3]) -> Option<[[f32; 3]; 3]> {
    let [[a, b, c], [d, e, f], [g, h, i]] = *m;
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    let s = 1.0 / det;
    Some([
        [(e * i - f * h) * s, (c * h - b * i) * s, (b * f - c * e) * s],
        [(f * g - d * i) * s, (a * i - c * g) * s, (c * d - a * f) * s],
        [(d * h - e * g) * s, (b * g - a * h) * s, (a * e - b * d) * s],
    ])
}

/// Camera RGB (white-balanced) to linear sRGB: the inverse of XYZ-to-camera times sRGB-to-XYZ, rows normalised so
/// a neutral camera value stays neutral. Identity when the file's matrix is missing or singular.
fn camera_to_srgb(raw: &RawImage) -> [[f32; 3]; 3] {
    let identity = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    let xyz_to_cam = [raw.xyz_to_cam[0], raw.xyz_to_cam[1], raw.xyz_to_cam[2]];
    let mut cam_rgb = [[0.0f32; 3]; 3];
    for r in 0..3 {
        for c in 0..3 {
            cam_rgb[r][c] = (0..3).map(|k| xyz_to_cam[r][k] * SRGB_TO_XYZ[k][c]).sum();
        }
        let sum: f32 = cam_rgb[r].iter().sum();
        if !sum.is_finite() || sum.abs() < 1e-9 {
            return identity;
        }
        for c in 0..3 {
            cam_rgb[r][c] /= sum;
        }
    }
    invert3(&cam_rgb).unwrap_or(identity)
}

/// White-balance multipliers for colours 0..2 normalised to green; 1 where the file gives none.
fn white_balance(raw: &RawImage) -> [f32; 3] {
    let wb = raw.wb_coeffs;
    if !(wb[0].is_finite() && wb[1].is_finite() && wb[2].is_finite()) || wb[1] <= 0.0 || wb[0] <= 0.0 || wb[2] <= 0.0 {
        return [1.0, 1.0, 1.0];
    }
    [wb[0] / wb[1], 1.0, wb[2] / wb[1]]
}

fn srgb_encode(linear: f32) -> u8 {
    let v = if linear <= 0.0 {
        0.0
    } else if linear >= 1.0 {
        1.0
    } else if linear <= 0.003_130_8 {
        linear * 12.92
    } else {
        1.055 * linear.powf(1.0 / 2.4) - 0.055
    };
    (v * 255.0 + 0.5) as u8
}

/// Makes every channel reach its ceiling where green does, by lowering the white level by the channel's multiplier.
/// Without it a blown highlight keeps red and blue above green and the matrix turns it pink.
fn clip_highlights(raw: &mut RawImage) {
    let wb = white_balance(raw);
    let least = wb[0].min(wb[1]).min(wb[2]);
    for c in 0..4 {
        let gain = wb[if c > 2 { 1 } else { c }] / least;
        let black = raw.blacklevels[c] as f32;
        let range = (raw.whitelevels[c] as f32 - black).max(1.0);
        raw.whitelevels[c] = (black + (range / gain).round().max(1.0)) as u16;
    }
    raw.wb_coeffs = [1.0, 1.0, 1.0, f32::NAN];
}

/// Linear value to sRGB byte through the base tone curve `x^p (1 + s) / (x^p + s)`. Sensor values shown as they are look
/// dark and flat beside any camera's own picture. Mid grey (0.18) goes to `MID_GREY`, times the baseline exposure; the
/// curve is fixed at 0 and 1, so black stays black and exposure never blows a highlight the sensor held. It is the
/// same for every photo of a camera, never fitted to the picture: a set shot alike stays alike.
fn photo_table(exposure: f32) -> Box<[u8; SRGB_STEPS + 1]> {
    const POWER: f32 = 1.15;
    const MID_GREY: f32 = 0.30;
    let mid = 0.18f32.powf(POWER);
    let target = (MID_GREY * exposure.exp2()).clamp(mid * 1.05, 0.9);
    let shoulder = mid * (1.0 - target) / (target - mid);
    let mut table = Box::new([0u8; SRGB_STEPS + 1]);
    for (i, entry) in table.iter_mut().enumerate() {
        let x = (i as f32 / SRGB_STEPS as f32).powf(POWER);
        *entry = srgb_encode(x * (1.0 + shoulder) / (x + shoulder));
    }
    table
}

pub(crate) const SRGB_STEPS: usize = 16384;

fn srgb_table() -> &'static [u8; SRGB_STEPS + 1] {
    // Single-threaded wasm instance; initialized once and reused across decodes.
    unsafe {
        let slot = &mut *core::ptr::addr_of_mut!(SRGB_TABLE);
        slot.get_or_insert_with(|| {
            let mut tbl = Box::new([0u8; SRGB_STEPS + 1]);
            for (i, entry) in tbl.iter_mut().enumerate() {
                *entry = srgb_encode(i as f32 / SRGB_STEPS as f32);
            }
            tbl
        })
    }
}

#[inline(always)]
fn encode_srgb(linear: f32, table: &[u8; SRGB_STEPS + 1]) -> u8 {
    if linear <= 0.0 {
        0
    } else if linear >= 1.0 {
        255
    } else {
        table[(linear * SRGB_STEPS as f32 + 0.5) as usize]
    }
}

#[inline(always)]
pub(crate) fn write_rgb_pixel(out: &mut [u8], o: usize, cam: [f32; 3], matrix: &[[f32; 3]; 3], table: &[u8; SRGB_STEPS + 1]) {
    let lr = (matrix[0][0] * cam[0] + matrix[0][1] * cam[1]) + matrix[0][2] * cam[2];
    let lg = (matrix[1][0] * cam[0] + matrix[1][1] * cam[1]) + matrix[1][2] * cam[2];
    let lb = (matrix[2][0] * cam[0] + matrix[2][1] * cam[1]) + matrix[2][2] * cam[2];
    out[o] = encode_srgb(lr, table);
    out[o + 1] = encode_srgb(lg, table);
    out[o + 2] = encode_srgb(lb, table);
    out[o + 3] = 255;
}

/// IEEE 754 binary16 `1.0` bit pattern (opaque alpha).
pub(crate) const F16_ONE: u16 = 0x3c00;

/// Converts a linear light f32 sample to IEEE 754 binary16 (round-to-nearest-even),
/// clamping negative / NaN values to `0.0` and capping at max finite half (`65504.0`).
#[inline(always)]
pub(crate) fn f32_to_f16_nonneg(v: f32) -> u16 {
    if !(v > 0.0) {
        return 0;
    }
    if v >= 65504.0 {
        return 0x7bff;
    }
    let bits = v.to_bits();
    let exp = ((bits >> 23) & 0xff) as i32 - 127;
    let mant = bits & 0x007f_ffff;
    if exp < -24 {
        if exp == -25 && mant > 0 {
            return 1;
        }
        return 0;
    }
    if exp < -14 {
        let sig = mant | 0x0080_0000;
        let shift = (-14 - exp) + 13;
        let mut half_mant = sig >> shift;
        let round_bit = 1u32 << (shift - 1);
        let rem = sig & ((1u32 << shift) - 1);
        if rem > round_bit || (rem == round_bit && (half_mant & 1) != 0) {
            half_mant += 1;
        }
        return half_mant as u16;
    }
    let half_exp = ((exp + 15) as u32) << 10;
    let half_mant = mant >> 13;
    let rem = mant & 0x1fff;
    let mut res = half_exp | half_mant;
    if rem > 0x1000 || (rem == 0x1000 && (half_mant & 1) != 0) {
        res += 1;
    }
    res.min(0x7bff) as u16
}

#[inline(always)]
pub(crate) fn write_linear_f16_pixel(out: &mut [u8], o: usize, cam: [f32; 3], matrix: &[[f32; 3]; 3]) {
    let lr = (matrix[0][0] * cam[0] + matrix[0][1] * cam[1]) + matrix[0][2] * cam[2];
    let lg = (matrix[1][0] * cam[0] + matrix[1][1] * cam[1]) + matrix[1][2] * cam[2];
    let lb = (matrix[2][0] * cam[0] + matrix[2][1] * cam[1]) + matrix[2][2] * cam[2];
    let r = f32_to_f16_nonneg(lr).to_le_bytes();
    let g = f32_to_f16_nonneg(lg).to_le_bytes();
    let b = f32_to_f16_nonneg(lb).to_le_bytes();
    let a = F16_ONE.to_le_bytes();
    out[o] = r[0];
    out[o + 1] = r[1];
    out[o + 2] = g[0];
    out[o + 3] = g[1];
    out[o + 4] = b[0];
    out[o + 5] = b[1];
    out[o + 6] = a[0];
    out[o + 7] = a[1];
}

#[derive(Clone, Copy)]
pub(crate) struct PhaseNorm {
    pub(crate) black: f32,
    pub(crate) range: f32,
    pub(crate) wb: f32,
}

#[inline]
pub(crate) fn normalize_bayer_row(src: &[u16], dst: &mut [f32], p0: PhaseNorm, p1: PhaseNorm) {
    let w = src.len();
    debug_assert_eq!(dst.len(), w);
    let mut x = 0usize;

    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    unsafe {
        let black_v = f32x4(p0.black, p1.black, p0.black, p1.black);
        let range_v = f32x4(p0.range, p1.range, p0.range, p1.range);
        let wb_v = f32x4(p0.wb, p1.wb, p0.wb, p1.wb);
        let zero = f32x4_splat(0.0);
        let one = f32x4_splat(1.0);
        let sp = src.as_ptr();
        let dp = dst.as_mut_ptr();
        while x + 8 <= w {
            let raw8 = v128_load(sp.add(x) as *const v128);
            let lo = f32x4_convert_u32x4(u32x4_extend_low_u16x8(raw8));
            let hi = f32x4_convert_u32x4(u32x4_extend_high_u16x8(raw8));
            let n0 = f32x4_div(f32x4_sub(lo, black_v), range_v);
            let n1 = f32x4_div(f32x4_sub(hi, black_v), range_v);
            let c0 = f32x4_pmin(one, f32x4_pmax(zero, n0));
            let c1 = f32x4_pmin(one, f32x4_pmax(zero, n1));
            v128_store(dp.add(x) as *mut v128, f32x4_mul(c0, wb_v));
            v128_store(dp.add(x + 4) as *mut v128, f32x4_mul(c1, wb_v));
            x += 8;
        }
    }

    while x < w {
        let p = if (x & 1) == 0 { p0 } else { p1 };
        dst[x] = ((src[x] as f32 - p.black) / p.range).clamp(0.0, 1.0) * p.wb;
        x += 1;
    }
}

/// Exact 3x3 clamped bilinear demosaic for border pixels (matches the generic `camera_at` stencil).
#[inline]
fn demosaic_border(
    prev: &[f32],
    curr: &[f32],
    next: &[f32],
    y: usize,
    x: usize,
    w: usize,
    h: usize,
    rgb_c: &[[usize; 2]; 2],
) -> [f32; 3] {
    let mut sum = [0.0f32; 3];
    let mut count = [0u32; 3];
    let own = rgb_c[y & 1][x & 1];
    let ny0 = y.saturating_sub(1);
    let ny1 = (y + 1).min(h - 1);
    let nx0 = x.saturating_sub(1);
    let nx1 = (x + 1).min(w - 1);
    for ny in ny0..=ny1 {
        let row = if ny + 1 == y {
            prev
        } else if ny == y {
            curr
        } else {
            next
        };
        let r_row = rgb_c[ny & 1];
        for nx in nx0..=nx1 {
            let c = r_row[nx & 1];
            if c == own && (nx != x || ny != y) {
                continue;
            }
            sum[c] += row[nx];
            count[c] += 1;
        }
    }
    let mut rgb = [0.0f32; 3];
    for c in 0..3 {
        if count[c] > 0 {
            rgb[c] = sum[c] / count[c] as f32;
        }
    }
    rgb
}

fn develop_bayer_row(
    prev: &[f32],
    curr: &[f32],
    next: &[f32],
    y: usize,
    w: usize,
    h: usize,
    rgb_c: &[[usize; 2]; 2],
    matrix: &[[f32; 3]; 3],
    table: &[u8; SRGB_STEPS + 1],
    out: &mut [u8],
) {
    debug_assert!(w >= 3 && h >= 3);
    debug_assert_eq!(out.len(), w * 4);
    if y == 0 || y + 1 == h {
        for x in 0..w {
            let cam = demosaic_border(prev, curr, next, y, x, w, h, rgb_c);
            write_rgb_pixel(out, x * 4, cam, matrix, table);
        }
        return;
    }

    // Left border pixel (x = 0)
    write_rgb_pixel(out, 0, demosaic_border(prev, curr, next, y, 0, w, h, rgb_c), matrix, table);

    let g_even = rgb_c[y & 1][0] == 1;
    let row_is_r = rgb_c[y & 1][0] == 0 || rgb_c[y & 1][1] == 0;
    let mut x = 1usize;

    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    if x + 6 < w {
        unsafe {
            let half = f32x4_splat(0.5);
            let quarter = f32x4_splat(0.25);
            let zero = f32x4_splat(0.0);
            let one = f32x4_splat(1.0);
            let v_steps = f32x4_splat(SRGB_STEPS as f32);
            let m00 = f32x4_splat(matrix[0][0]);
            let m01 = f32x4_splat(matrix[0][1]);
            let m02 = f32x4_splat(matrix[0][2]);
            let m10 = f32x4_splat(matrix[1][0]);
            let m11 = f32x4_splat(matrix[1][1]);
            let m12 = f32x4_splat(matrix[1][2]);
            let m20 = f32x4_splat(matrix[2][0]);
            let m21 = f32x4_splat(matrix[2][1]);
            let m22 = f32x4_splat(matrix[2][2]);

            let pp = prev.as_ptr();
            let cp = curr.as_ptr();
            let np = next.as_ptr();
            let tp = table.as_ptr();
            let op = out.as_mut_ptr();

            let mut p0 = v128_load(pp as *const v128);
            let mut c0 = v128_load(cp as *const v128);
            let mut n0 = v128_load(np as *const v128);

            while x + 6 < w {
                let p1 = v128_load(pp.add(x + 3) as *const v128);
                let c1 = v128_load(cp.add(x + 3) as *const v128);
                let n1 = v128_load(np.add(x + 3) as *const v128);

                let tl = p0;
                let tc = i32x4_shuffle::<1, 2, 3, 4>(p0, p1);
                let tr = i32x4_shuffle::<2, 3, 4, 5>(p0, p1);

                let ml = c0;
                let mc = i32x4_shuffle::<1, 2, 3, 4>(c0, c1);
                let mr = i32x4_shuffle::<2, 3, 4, 5>(c0, c1);

                let bl = n0;
                let bc = i32x4_shuffle::<1, 2, 3, 4>(n0, n1);
                let br = i32x4_shuffle::<2, 3, 4, 5>(n0, n1);

                p0 = p1;
                c0 = c1;
                n0 = n1;

                let h_avg = f32x4_mul(f32x4_add(ml, mr), half);
                let v_avg = f32x4_mul(f32x4_add(tc, bc), half);
                let cross_avg = f32x4_mul(f32x4_add(f32x4_add(f32x4_add(tc, ml), mr), bc), quarter);
                let diag_avg = f32x4_mul(f32x4_add(f32x4_add(f32x4_add(tl, tr), bl), br), quarter);

                // x is odd (1, 5, 9, ...), so lanes (0, 2) have px = 1 and lanes (1, 3) have px = 0.
                let (row_ch, green, col_ch) = if g_even {
                    (
                        i32x4_shuffle::<0, 5, 2, 7>(mc, h_avg),
                        i32x4_shuffle::<0, 5, 2, 7>(cross_avg, mc),
                        i32x4_shuffle::<0, 5, 2, 7>(diag_avg, v_avg),
                    )
                } else {
                    (
                        i32x4_shuffle::<0, 5, 2, 7>(h_avg, mc),
                        i32x4_shuffle::<0, 5, 2, 7>(mc, cross_avg),
                        i32x4_shuffle::<0, 5, 2, 7>(v_avg, diag_avg),
                    )
                };
                let (r, b) = if row_is_r { (row_ch, col_ch) } else { (col_ch, row_ch) };

                let lr = f32x4_add(f32x4_add(f32x4_mul(m00, r), f32x4_mul(m01, green)), f32x4_mul(m02, b));
                let lg = f32x4_add(f32x4_add(f32x4_mul(m10, r), f32x4_mul(m11, green)), f32x4_mul(m12, b));
                let lb = f32x4_add(f32x4_add(f32x4_mul(m20, r), f32x4_mul(m21, green)), f32x4_mul(m22, b));

                let ir = u32x4_trunc_sat_f32x4(f32x4_add(f32x4_mul(f32x4_pmin(one, f32x4_pmax(zero, lr)), v_steps), half));
                let ig = u32x4_trunc_sat_f32x4(f32x4_add(f32x4_mul(f32x4_pmin(one, f32x4_pmax(zero, lg)), v_steps), half));
                let ib = u32x4_trunc_sat_f32x4(f32x4_add(f32x4_mul(f32x4_pmin(one, f32x4_pmax(zero, lb)), v_steps), half));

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

                v128_store(op.add(x * 4) as *mut v128, u32x4(px0, px1, px2, px3));
                x += 4;
            }
        }
    }

    // Scalar interior tail
    while x + 1 < w {
        let is_green = ((x & 1) == 0) == g_even;
        let (row_ch, green, col_ch) = if is_green {
            (
                (curr[x - 1] + curr[x + 1]) * 0.5,
                curr[x],
                (prev[x] + next[x]) * 0.5,
            )
        } else {
            (
                curr[x],
                (((prev[x] + curr[x - 1]) + curr[x + 1]) + next[x]) * 0.25,
                (((prev[x - 1] + prev[x + 1]) + next[x - 1]) + next[x + 1]) * 0.25,
            )
        };
        let cam = if row_is_r { [row_ch, green, col_ch] } else { [col_ch, green, row_ch] };
        write_rgb_pixel(out, x * 4, cam, matrix, table);
        x += 1;
    }

    // Right border pixel (x = w - 1)
    write_rgb_pixel(out, (w - 1) * 4, demosaic_border(prev, curr, next, y, w - 1, w, h, rgb_c), matrix, table);
}

fn reverse_rgba_row(row: &mut [u8]) {
    let w = row.len() / 4;
    let mut lo = 0usize;
    let mut hi = w.saturating_sub(1);
    while lo < hi {
        let a = lo * 4;
        let b = hi * 4;
        for c in 0..4 {
            row.swap(a + c, b + c);
        }
        lo += 1;
        hi -= 1;
    }
}

/// Cache-friendly tiled transpose of a horizontal strip of `strip_h` developed source rows
/// (`sy0..sy0 + strip_h`) into the rotated output buffer (`ow = h`, `oh = w`).
fn transpose_strip(
    strip: &[u8],
    strip_h: usize,
    w: usize,
    h: usize,
    sy0: usize,
    orientation: u16,
    rgba: &mut [u8],
) {
    const TILE_X: usize = 32;
    let sy1 = sy0 + strip_h;
    let sp = strip.as_ptr();
    let dp = rgba.as_mut_ptr();
    let mut bx = 0usize;
    while bx < w {
        let bx_end = (bx + TILE_X).min(w);
        match orientation {
            // 5: ox = sy, oy = sx
            5 => {
                for sx in bx..bx_end {
                    let dst_row = (sx * h + sy0) * 4;
                    for dy in 0..strip_h {
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * w + sx) * 4) as *const u32);
                            core::ptr::write_unaligned(dp.add(dst_row + dy * 4) as *mut u32, px);
                        }
                    }
                }
            }
            // 6: ox = h - 1 - sy, oy = sx  =>  k = 0..strip_h writes contiguously from ox = h - sy1
            6 => {
                let ox_start = h - sy1;
                for sx in bx..bx_end {
                    let dst_row = (sx * h + ox_start) * 4;
                    for k in 0..strip_h {
                        let dy = strip_h - 1 - k;
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * w + sx) * 4) as *const u32);
                            core::ptr::write_unaligned(dp.add(dst_row + k * 4) as *mut u32, px);
                        }
                    }
                }
            }
            // 7: ox = h - 1 - sy, oy = w - 1 - sx
            7 => {
                let ox_start = h - sy1;
                for sx in bx..bx_end {
                    let dst_row = ((w - 1 - sx) * h + ox_start) * 4;
                    for k in 0..strip_h {
                        let dy = strip_h - 1 - k;
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * w + sx) * 4) as *const u32);
                            core::ptr::write_unaligned(dp.add(dst_row + k * 4) as *mut u32, px);
                        }
                    }
                }
            }
            // 8: ox = sy, oy = w - 1 - sx
            _ => {
                for sx in bx..bx_end {
                    let dst_row = ((w - 1 - sx) * h + sy0) * 4;
                    for dy in 0..strip_h {
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * w + sx) * 4) as *const u32);
                            core::ptr::write_unaligned(dp.add(dst_row + dy * 4) as *mut u32, px);
                        }
                    }
                }
            }
        }
        bx = bx_end;
    }
}

/// Fast 2x2 Bayer develop using a 3-row sliding f32 ring buffer, precomputed per-phase affine
/// normalization, wasm32 f32x4 SIMD demosaic + 3x3 colour matrix, and tiled orientation transpose.
fn develop_bayer_2x2(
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
    let mut phases = [[PhaseNorm { black: 0.0, range: 1.0, wb: 1.0 }; 2]; 2];
    for py in 0..2 {
        for px in 0..2 {
            let rc = raw_c[py][px].min(3);
            let black = raw.blacklevels[rc] as f32;
            let white = raw.whitelevels[rc] as f32;
            let range = (white - black).max(1.0);
            phases[py][px] = PhaseNorm { black, range, wb: wb[rgb_c[py][px]] };
        }
    }

    // 3-row sliding ring buffer: 3 * w * 4 bytes (72 KB at w = 6000), stays in L1/L2 cache.
    let mut ring = [vec![0.0f32; w], vec![0.0f32; w], vec![0.0f32; w]];
    let load_row = |sy: usize, dst: &mut [f32]| {
        let base = (top + sy) * full_w + left;
        let py = sy & 1;
        normalize_bayer_row(&data[base..base + w], dst, phases[py][0], phases[py][1]);
    };

    // Prime row 0 and row 1 (h >= 3 guaranteed by caller).
    load_row(0, &mut ring[0]);
    load_row(1, &mut ring[1]);

    let swap = matches!(orientation, 5..=8);
    let (ow, oh) = if swap { (h, w) } else { (w, h) };
    let mut rgba = vec![0u8; ow * oh * 4];

    if !swap {
        for sy in 0..h {
            if sy + 1 < h && sy > 0 {
                load_row(sy + 1, &mut ring[(sy + 1) % 3]);
            }
            let oy = if orientation == 3 || orientation == 4 { h - 1 - sy } else { sy };
            let out_row = &mut rgba[oy * w * 4..(oy + 1) * w * 4];
            let prev = &ring[if sy == 0 { 0 } else { (sy - 1) % 3 }];
            let curr = &ring[sy % 3];
            let next = &ring[(sy + 1) % 3];
            develop_bayer_row(prev, curr, next, sy, w, h, &rgb_c, matrix, table, out_row);
            if orientation == 2 || orientation == 3 {
                reverse_rgba_row(out_row);
            }
        }
    } else {
        // Develop in 32-row strips and transpose in 32x32 cache-friendly blocks.
        const STRIP_H: usize = 32;
        let mut strip = vec![0u8; STRIP_H.min(h) * w * 4];
        let mut sy0 = 0usize;
        while sy0 < h {
            let strip_h = STRIP_H.min(h - sy0);
            for dy in 0..strip_h {
                let sy = sy0 + dy;
                if sy + 1 < h && sy > 0 {
                    load_row(sy + 1, &mut ring[(sy + 1) % 3]);
                }
                let out_row = &mut strip[dy * w * 4..(dy + 1) * w * 4];
                let prev = &ring[if sy == 0 { 0 } else { (sy - 1) % 3 }];
                let curr = &ring[sy % 3];
                let next = &ring[(sy + 1) % 3];
                develop_bayer_row(prev, curr, next, sy, w, h, &rgb_c, matrix, table, out_row);
            }
            transpose_strip(&strip, strip_h, w, h, sy0, orientation, &mut rgba);
            sy0 += strip_h;
        }
    }

    (ow, oh, rgba)
}

/// Upright RGBA8 sRGB pixels of the decoded RAW, or None for a layout this develop step does not handle.
fn develop(raw: &RawImage, demosaic: u32, table: &[u8; SRGB_STEPS + 1]) -> Option<(usize, usize, Vec<u8>)> {
    let RawImageData::Integer(ref data) = raw.data else { return None };
    let (w, h) = cropped_size(raw);
    let [top, _, _, left] = raw.crops;
    let full_w = raw.width * raw.cpp;
    if data.len() < full_w * raw.height || w == 0 || h == 0 {
        return None;
    }
    if raw.cpp != 1 && raw.cpp != 3 {
        return None;
    }
    let wb = white_balance(raw);
    let matrix = camera_to_srgb(raw);
    let orientation = raw.orientation.to_u16();

    // Fast path for standard 2x2 Bayer mosaics (RGGB/BGGR/GRBG/GBRG) at >= 3x3.
    if raw.cpp == 1 && raw.cfa.width == 2 && raw.cfa.height == 2 && w >= 3 && h >= 3 {
        let mut raw_c = [[0usize; 2]; 2];
        let mut rgb_c = [[0usize; 2]; 2];
        for py in 0..2 {
            for px in 0..2 {
                let rc = raw.cfa.color_at(top + py, left + px);
                raw_c[py][px] = rc;
                rgb_c[py][px] = if rc > 2 { 1 } else { rc };
            }
        }
        let is_bayer = matches!(
            rgb_c,
            [[0, 1], [1, 2]] | [[2, 1], [1, 0]] | [[1, 0], [2, 1]] | [[1, 2], [0, 1]]
        );
        if is_bayer {
            return Some(if demosaic == DEMOSAIC_RCD {
                rcd::develop_bayer_rcd(
                    raw, data, w, h, top, left, full_w, wb, &matrix, table, rgb_c, raw_c, orientation,
                )
            } else {
                develop_bayer_2x2(
                    raw, data, w, h, top, left, full_w, wb, &matrix, table, rgb_c, raw_c, orientation,
                )
            });
        }
    }

    // Generic fallback: linear DNG (cpp == 3), non-2x2 CFAs (e.g. X-Trans), or tiny (< 3x3) images.
    let mut blacks = [0.0f32; 4];
    let mut ranges = [1.0f32; 4];
    for c in 0..4 {
        blacks[c] = raw.blacklevels[c] as f32;
        ranges[c] = (raw.whitelevels[c] as f32 - blacks[c]).max(1.0);
    }
    let norm = |value: u16, colour: usize| -> f32 {
        let ci = colour.min(3);
        ((value as f32 - blacks[ci]) / ranges[ci]).clamp(0.0, 1.0)
    };
    let colour = |x: usize, y: usize| -> usize {
        let c = raw.cfa.color_at(top + y, left + x);
        if c > 2 { 1 } else { c }
    };
    let sample = |x: usize, y: usize| -> f32 {
        let rc = raw.cfa.color_at(top + y, left + x);
        let rgb = if rc > 2 { 1 } else { rc };
        norm(data[(top + y) * full_w + left + x], rc) * wb[rgb]
    };
    let camera_at = |x: usize, y: usize| -> [f32; 3] {
        if raw.cpp == 3 {
            let at = (top + y) * full_w + (left + x) * 3;
            return [norm(data[at], 0) * wb[0], norm(data[at + 1], 1) * wb[1], norm(data[at + 2], 2) * wb[2]];
        }
        if raw.cfa.width == 0 {
            // A monochrome sensor.
            return [norm(data[(top + y) * full_w + left + x], 1); 3];
        }
        let mut sum = [0.0f32; 3];
        let mut count = [0u32; 3];
        let own = colour(x, y);
        for ny in y.saturating_sub(1)..=(y + 1).min(h - 1) {
            for nx in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                let c = colour(nx, ny);
                if c == own && (nx != x || ny != y) {
                    continue;
                }
                sum[c] += sample(nx, ny);
                count[c] += 1;
            }
        }
        let mut rgb = [0.0f32; 3];
        for c in 0..3 {
            if count[c] > 0 {
                rgb[c] = sum[c] / count[c] as f32;
            }
        }
        rgb
    };

    let swap = matches!(orientation, 5..=8);
    let (ow, oh) = if swap { (h, w) } else { (w, h) };
    let mut rgba = vec![0u8; ow * oh * 4];
    let write_at = |rgba: &mut [u8], ox: usize, oy: usize, sx: usize, sy: usize| {
        let cam = camera_at(sx, sy);
        write_rgb_pixel(rgba, (oy * ow + ox) * 4, cam, &matrix, table);
    };
    match orientation {
        2 => {
            for y in 0..oh {
                for x in 0..ow {
                    write_at(&mut rgba, x, y, w - 1 - x, y);
                }
            }
        }
        3 => {
            for y in 0..oh {
                for x in 0..ow {
                    write_at(&mut rgba, x, y, w - 1 - x, h - 1 - y);
                }
            }
        }
        4 => {
            for y in 0..oh {
                for x in 0..ow {
                    write_at(&mut rgba, x, y, x, h - 1 - y);
                }
            }
        }
        5 => {
            for y in 0..oh {
                for x in 0..ow {
                    write_at(&mut rgba, x, y, y, x);
                }
            }
        }
        6 => {
            for y in 0..oh {
                for x in 0..ow {
                    write_at(&mut rgba, x, y, y, h - 1 - x);
                }
            }
        }
        7 => {
            for y in 0..oh {
                for x in 0..ow {
                    write_at(&mut rgba, x, y, w - 1 - y, h - 1 - x);
                }
            }
        }
        8 => {
            for y in 0..oh {
                for x in 0..ow {
                    write_at(&mut rgba, x, y, w - 1 - y, x);
                }
            }
        }
        _ => {
            for y in 0..oh {
                for x in 0..ow {
                    write_at(&mut rgba, x, y, x, y);
                }
            }
        }
    }
    Some((ow, oh, rgba))
}

fn develop_bayer_row_f16(
    prev: &[f32],
    curr: &[f32],
    next: &[f32],
    y: usize,
    w: usize,
    h: usize,
    rgb_c: &[[usize; 2]; 2],
    matrix: &[[f32; 3]; 3],
    out: &mut [u8],
) {
    debug_assert!(w >= 3 && h >= 3);
    debug_assert_eq!(out.len(), w * 8);
    if y == 0 || y + 1 == h {
        for x in 0..w {
            let cam = demosaic_border(prev, curr, next, y, x, w, h, rgb_c);
            write_linear_f16_pixel(out, x * 8, cam, matrix);
        }
        return;
    }

    write_linear_f16_pixel(out, 0, demosaic_border(prev, curr, next, y, 0, w, h, rgb_c), matrix);

    let g_even = rgb_c[y & 1][0] == 1;
    let row_is_r = rgb_c[y & 1][0] == 0 || rgb_c[y & 1][1] == 0;
    let mut x = 1usize;

    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    if x + 6 < w {
        unsafe {
            let half = f32x4_splat(0.5);
            let quarter = f32x4_splat(0.25);
            let m00 = f32x4_splat(matrix[0][0]);
            let m01 = f32x4_splat(matrix[0][1]);
            let m02 = f32x4_splat(matrix[0][2]);
            let m10 = f32x4_splat(matrix[1][0]);
            let m11 = f32x4_splat(matrix[1][1]);
            let m12 = f32x4_splat(matrix[1][2]);
            let m20 = f32x4_splat(matrix[2][0]);
            let m21 = f32x4_splat(matrix[2][1]);
            let m22 = f32x4_splat(matrix[2][2]);

            let pp = prev.as_ptr();
            let cp = curr.as_ptr();
            let np = next.as_ptr();
            let op = out.as_mut_ptr();

            let mut p0 = v128_load(pp as *const v128);
            let mut c0 = v128_load(cp as *const v128);
            let mut n0 = v128_load(np as *const v128);

            while x + 6 < w {
                let p1 = v128_load(pp.add(x + 3) as *const v128);
                let c1 = v128_load(cp.add(x + 3) as *const v128);
                let n1 = v128_load(np.add(x + 3) as *const v128);

                let tl = p0;
                let tc = i32x4_shuffle::<1, 2, 3, 4>(p0, p1);
                let tr = i32x4_shuffle::<2, 3, 4, 5>(p0, p1);

                let ml = c0;
                let mc = i32x4_shuffle::<1, 2, 3, 4>(c0, c1);
                let mr = i32x4_shuffle::<2, 3, 4, 5>(c0, c1);

                let bl = n0;
                let bc = i32x4_shuffle::<1, 2, 3, 4>(n0, n1);
                let br = i32x4_shuffle::<2, 3, 4, 5>(n0, n1);

                p0 = p1;
                c0 = c1;
                n0 = n1;

                let h_avg = f32x4_mul(f32x4_add(ml, mr), half);
                let v_avg = f32x4_mul(f32x4_add(tc, bc), half);
                let cross_avg = f32x4_mul(f32x4_add(f32x4_add(f32x4_add(tc, ml), mr), bc), quarter);
                let diag_avg = f32x4_mul(f32x4_add(f32x4_add(f32x4_add(tl, tr), bl), br), quarter);

                let (row_ch, green, col_ch) = if g_even {
                    (
                        i32x4_shuffle::<0, 5, 2, 7>(mc, h_avg),
                        i32x4_shuffle::<0, 5, 2, 7>(cross_avg, mc),
                        i32x4_shuffle::<0, 5, 2, 7>(diag_avg, v_avg),
                    )
                } else {
                    (
                        i32x4_shuffle::<0, 5, 2, 7>(h_avg, mc),
                        i32x4_shuffle::<0, 5, 2, 7>(mc, cross_avg),
                        i32x4_shuffle::<0, 5, 2, 7>(v_avg, diag_avg),
                    )
                };
                let (r, b) = if row_is_r { (row_ch, col_ch) } else { (col_ch, row_ch) };

                let lr = f32x4_add(f32x4_add(f32x4_mul(m00, r), f32x4_mul(m01, green)), f32x4_mul(m02, b));
                let lg = f32x4_add(f32x4_add(f32x4_mul(m10, r), f32x4_mul(m11, green)), f32x4_mul(m12, b));
                let lb = f32x4_add(f32x4_add(f32x4_mul(m20, r), f32x4_mul(m21, green)), f32x4_mul(m22, b));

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

                v128_store(op.add(x * 8) as *mut v128, u64x2(p0w, p1w));
                v128_store(op.add((x + 2) * 8) as *mut v128, u64x2(p2w, p3w));
                x += 4;
            }
        }
    }

    while x + 1 < w {
        let is_green = ((x & 1) == 0) == g_even;
        let (row_ch, green, col_ch) = if is_green {
            (
                (curr[x - 1] + curr[x + 1]) * 0.5,
                curr[x],
                (prev[x] + next[x]) * 0.5,
            )
        } else {
            (
                curr[x],
                (((prev[x] + curr[x - 1]) + curr[x + 1]) + next[x]) * 0.25,
                (((prev[x - 1] + prev[x + 1]) + next[x - 1]) + next[x + 1]) * 0.25,
            )
        };
        let cam = if row_is_r { [row_ch, green, col_ch] } else { [col_ch, green, row_ch] };
        write_linear_f16_pixel(out, x * 8, cam, matrix);
        x += 1;
    }

    write_linear_f16_pixel(out, (w - 1) * 8, demosaic_border(prev, curr, next, y, w - 1, w, h, rgb_c), matrix);
}

fn reverse_rgba16f_row(row: &mut [u8]) {
    let w = row.len() / 8;
    let mut lo = 0usize;
    let mut hi = w.saturating_sub(1);
    while lo < hi {
        let a = lo * 8;
        let b = hi * 8;
        for c in 0..8 {
            row.swap(a + c, b + c);
        }
        lo += 1;
        hi -= 1;
    }
}

fn transpose_strip_f16(
    strip: &[u8],
    strip_h: usize,
    w: usize,
    h: usize,
    sy0: usize,
    orientation: u16,
    rgba: &mut [u8],
) {
    const TILE_X: usize = 32;
    let sy1 = sy0 + strip_h;
    let sp = strip.as_ptr();
    let dp = rgba.as_mut_ptr();
    let mut bx = 0usize;
    while bx < w {
        let bx_end = (bx + TILE_X).min(w);
        match orientation {
            5 => {
                for sx in bx..bx_end {
                    let dst_row = (sx * h + sy0) * 8;
                    for dy in 0..strip_h {
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * w + sx) * 8) as *const u64);
                            core::ptr::write_unaligned(dp.add(dst_row + dy * 8) as *mut u64, px);
                        }
                    }
                }
            }
            6 => {
                let ox_start = h - sy1;
                for sx in bx..bx_end {
                    let dst_row = (sx * h + ox_start) * 8;
                    for k in 0..strip_h {
                        let dy = strip_h - 1 - k;
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * w + sx) * 8) as *const u64);
                            core::ptr::write_unaligned(dp.add(dst_row + k * 8) as *mut u64, px);
                        }
                    }
                }
            }
            7 => {
                let ox_start = h - sy1;
                for sx in bx..bx_end {
                    let dst_row = ((w - 1 - sx) * h + ox_start) * 8;
                    for k in 0..strip_h {
                        let dy = strip_h - 1 - k;
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * w + sx) * 8) as *const u64);
                            core::ptr::write_unaligned(dp.add(dst_row + k * 8) as *mut u64, px);
                        }
                    }
                }
            }
            _ => {
                for sx in bx..bx_end {
                    let dst_row = ((w - 1 - sx) * h + sy0) * 8;
                    for dy in 0..strip_h {
                        unsafe {
                            let px = core::ptr::read_unaligned(sp.add((dy * w + sx) * 8) as *const u64);
                            core::ptr::write_unaligned(dp.add(dst_row + dy * 8) as *mut u64, px);
                        }
                    }
                }
            }
        }
        bx = bx_end;
    }
}

#[allow(clippy::too_many_arguments)]
fn develop_bayer_2x2_f16(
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
    let mut phases = [[PhaseNorm { black: 0.0, range: 1.0, wb: 1.0 }; 2]; 2];
    for py in 0..2 {
        for px in 0..2 {
            let rc = raw_c[py][px].min(3);
            let black = raw.blacklevels[rc] as f32;
            let white = raw.whitelevels[rc] as f32;
            let range = (white - black).max(1.0);
            phases[py][px] = PhaseNorm { black, range, wb: wb[rgb_c[py][px]] };
        }
    }

    let mut ring = [vec![0.0f32; w], vec![0.0f32; w], vec![0.0f32; w]];
    let load_row = |sy: usize, dst: &mut [f32]| {
        let base = (top + sy) * full_w + left;
        let py = sy & 1;
        normalize_bayer_row(&data[base..base + w], dst, phases[py][0], phases[py][1]);
    };

    load_row(0, &mut ring[0]);
    load_row(1, &mut ring[1]);

    let swap = matches!(orientation, 5..=8);
    let (ow, oh) = if swap { (h, w) } else { (w, h) };
    let mut rgba = vec![0u8; ow * oh * 8];

    if !swap {
        for sy in 0..h {
            if sy + 1 < h && sy > 0 {
                load_row(sy + 1, &mut ring[(sy + 1) % 3]);
            }
            let oy = if orientation == 3 || orientation == 4 { h - 1 - sy } else { sy };
            let out_row = &mut rgba[oy * w * 8..(oy + 1) * w * 8];
            let prev = &ring[if sy == 0 { 0 } else { (sy - 1) % 3 }];
            let curr = &ring[sy % 3];
            let next = &ring[(sy + 1) % 3];
            develop_bayer_row_f16(prev, curr, next, sy, w, h, &rgb_c, matrix, out_row);
            if orientation == 2 || orientation == 3 {
                reverse_rgba16f_row(out_row);
            }
        }
    } else {
        const STRIP_H: usize = 32;
        let mut strip = vec![0u8; STRIP_H.min(h) * w * 8];
        let mut sy0 = 0usize;
        while sy0 < h {
            let strip_h = STRIP_H.min(h - sy0);
            for dy in 0..strip_h {
                let sy = sy0 + dy;
                if sy + 1 < h && sy > 0 {
                    load_row(sy + 1, &mut ring[(sy + 1) % 3]);
                }
                let out_row = &mut strip[dy * w * 8..(dy + 1) * w * 8];
                let prev = &ring[if sy == 0 { 0 } else { (sy - 1) % 3 }];
                let curr = &ring[sy % 3];
                let next = &ring[(sy + 1) % 3];
                develop_bayer_row_f16(prev, curr, next, sy, w, h, &rgb_c, matrix, out_row);
            }
            transpose_strip_f16(&strip, strip_h, w, h, sy0, orientation, &mut rgba);
            sy0 += strip_h;
        }
    }

    (ow, oh, rgba)
}

/// Upright linear sRGB RGBA16F pixels (little-endian IEEE 754 binary16, 8 bytes/pixel) of the decoded RAW.
fn develop_linear_f16(raw: &RawImage, demosaic: u32) -> Option<(usize, usize, Vec<u8>)> {
    let RawImageData::Integer(ref data) = raw.data else { return None };
    let (w, h) = cropped_size(raw);
    let [top, _, _, left] = raw.crops;
    let full_w = raw.width * raw.cpp;
    if data.len() < full_w * raw.height || w == 0 || h == 0 {
        return None;
    }
    if raw.cpp != 1 && raw.cpp != 3 {
        return None;
    }
    let wb = white_balance(raw);
    let matrix = camera_to_srgb(raw);
    let orientation = raw.orientation.to_u16();

    if raw.cpp == 1 && raw.cfa.width == 2 && raw.cfa.height == 2 && w >= 3 && h >= 3 {
        let mut raw_c = [[0usize; 2]; 2];
        let mut rgb_c = [[0usize; 2]; 2];
        for py in 0..2 {
            for px in 0..2 {
                let rc = raw.cfa.color_at(top + py, left + px);
                raw_c[py][px] = rc;
                rgb_c[py][px] = if rc > 2 { 1 } else { rc };
            }
        }
        let is_bayer = matches!(
            rgb_c,
            [[0, 1], [1, 2]] | [[2, 1], [1, 0]] | [[1, 0], [2, 1]] | [[1, 2], [0, 1]]
        );
        if is_bayer {
            return Some(if demosaic == DEMOSAIC_RCD {
                rcd::develop_bayer_rcd_f16(
                    raw, data, w, h, top, left, full_w, wb, &matrix, rgb_c, raw_c, orientation,
                )
            } else {
                develop_bayer_2x2_f16(
                    raw, data, w, h, top, left, full_w, wb, &matrix, rgb_c, raw_c, orientation,
                )
            });
        }
    }

    let mut blacks = [0.0f32; 4];
    let mut ranges = [1.0f32; 4];
    for c in 0..4 {
        blacks[c] = raw.blacklevels[c] as f32;
        ranges[c] = (raw.whitelevels[c] as f32 - blacks[c]).max(1.0);
    }
    let norm = |value: u16, colour: usize| -> f32 {
        let ci = colour.min(3);
        ((value as f32 - blacks[ci]) / ranges[ci]).clamp(0.0, 1.0)
    };
    let colour = |x: usize, y: usize| -> usize {
        let c = raw.cfa.color_at(top + y, left + x);
        if c > 2 { 1 } else { c }
    };
    let sample = |x: usize, y: usize| -> f32 {
        let rc = raw.cfa.color_at(top + y, left + x);
        let rgb = if rc > 2 { 1 } else { rc };
        norm(data[(top + y) * full_w + left + x], rc) * wb[rgb]
    };
    let camera_at = |x: usize, y: usize| -> [f32; 3] {
        if raw.cpp == 3 {
            let at = (top + y) * full_w + (left + x) * 3;
            return [norm(data[at], 0) * wb[0], norm(data[at + 1], 1) * wb[1], norm(data[at + 2], 2) * wb[2]];
        }
        if raw.cfa.width == 0 {
            // A monochrome sensor.
            return [norm(data[(top + y) * full_w + left + x], 1); 3];
        }
        let mut sum = [0.0f32; 3];
        let mut count = [0u32; 3];
        let own = colour(x, y);
        for ny in y.saturating_sub(1)..=(y + 1).min(h - 1) {
            for nx in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                let c = colour(nx, ny);
                if c == own && (nx != x || ny != y) {
                    continue;
                }
                sum[c] += sample(nx, ny);
                count[c] += 1;
            }
        }
        let mut rgb = [0.0f32; 3];
        for c in 0..3 {
            if count[c] > 0 {
                rgb[c] = sum[c] / count[c] as f32;
            }
        }
        rgb
    };

    let swap = matches!(orientation, 5..=8);
    let (ow, oh) = if swap { (h, w) } else { (w, h) };
    let mut rgba = vec![0u8; ow * oh * 8];
    let write_at = |rgba: &mut [u8], ox: usize, oy: usize, sx: usize, sy: usize| {
        let cam = camera_at(sx, sy);
        write_linear_f16_pixel(rgba, (oy * ow + ox) * 8, cam, &matrix);
    };
    match orientation {
        2 => { for y in 0..oh { for x in 0..ow { write_at(&mut rgba, x, y, w - 1 - x, y); } } }
        3 => { for y in 0..oh { for x in 0..ow { write_at(&mut rgba, x, y, w - 1 - x, h - 1 - y); } } }
        4 => { for y in 0..oh { for x in 0..ow { write_at(&mut rgba, x, y, x, h - 1 - y); } } }
        5 => { for y in 0..oh { for x in 0..ow { write_at(&mut rgba, x, y, y, x); } } }
        6 => { for y in 0..oh { for x in 0..ow { write_at(&mut rgba, x, y, y, h - 1 - x); } } }
        7 => { for y in 0..oh { for x in 0..ow { write_at(&mut rgba, x, y, w - 1 - y, h - 1 - x); } } }
        8 => { for y in 0..oh { for x in 0..ow { write_at(&mut rgba, x, y, w - 1 - y, x); } } }
        _ => { for y in 0..oh { for x in 0..ow { write_at(&mut rgba, x, y, x, y); } } }
    }
    Some((ow, oh, rgba))
}

//! Camera RAW to upright sRGB RGBA8, exported as plain `extern "C"` functions so the build needs only cargo and the
//! wasm32-unknown-unknown target (no wasm-bindgen).
//!
//! rawloader (LGPL-2.1, see NOTICE) parses the container and unpacks the sensor data. The develop step below is
//! this crate's own: black/white levels, camera white balance as shot (DNG `AsShotNeutral`), bilinear demosaic,
//! the camera-to-sRGB matrix derived from the file's XYZ-to-camera matrix (rows normalised so white stays white,
//! as dcraw does), the sRGB transfer curve, 8-bit output and the file's orientation.
//!
//! Protocol: the host calls `alloc(len)`, copies the file into it, calls `decode_raw(ptr, len, max_pixels)`, then
//! reads `out_len()` bytes of straight-alpha RGBA8 at `out_ptr()`, `out_width()` x `out_height()` (already upright).
//! Status: 1 decoded, 2 larger than `max_pixels` (refused from the header, before the sensor data is unpacked),
//! 0 not a RAW this decoder reads. A panic aborts (traps); the host then drops the instance.

use rawloader::{RawImage, RawImageData};
use std::alloc::{alloc as raw_alloc, dealloc, Layout};
use std::io::Cursor;

static mut OUT: Vec<u8> = Vec::new();
static mut DIMS: (u32, u32) = (0, 0);

fn out() -> &'static mut Vec<u8> {
    // Single-threaded wasm instance; the host never calls in re-entrantly.
    unsafe { &mut *core::ptr::addr_of_mut!(OUT) }
}

fn dims() -> &'static mut (u32, u32) {
    unsafe { &mut *core::ptr::addr_of_mut!(DIMS) }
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

/// Drops the output buffer's capacity (linear memory does not shrink, but the allocator can reuse it).
#[no_mangle]
pub extern "C" fn release_output() {
    *out() = Vec::new();
    *dims() = (0, 0);
}

/// Decodes the RAW file of `len` bytes at `ptr`. See the module comment for the status values.
#[no_mangle]
pub extern "C" fn decode_raw(ptr: *const u8, len: usize, max_pixels: u32) -> u32 {
    release_output();
    if ptr.is_null() || len == 0 {
        return 0;
    }
    let bytes = unsafe { core::slice::from_raw_parts(ptr, len) };
    // The header pass reads the dimensions without unpacking the sensor data.
    let Ok(header) = rawloader::decode_dummy(&mut Cursor::new(bytes)) else { return 0 };
    let (w, h) = cropped_size(&header);
    if w == 0 || h == 0 {
        return 0;
    }
    if (header.width as u64) * (header.height as u64) > max_pixels as u64 || (w as u64) * (h as u64) > max_pixels as u64 {
        return 2;
    }
    let Ok(raw) = rawloader::decode(&mut Cursor::new(bytes)) else { return 0 };
    match develop(&raw) {
        Some((width, height, rgba)) => {
            *out() = rgba;
            *dims() = (width as u32, height as u32);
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

/// Upright RGBA8 sRGB pixels of the decoded RAW, or None for a layout this develop step does not handle.
fn develop(raw: &RawImage) -> Option<(usize, usize, Vec<u8>)> {
    let RawImageData::Integer(ref data) = raw.data else { return None };
    let (w, h) = cropped_size(raw);
    let [top, _, _, left] = raw.crops;
    let full_w = raw.width * raw.cpp;
    if data.len() < full_w * raw.height || w == 0 || h == 0 {
        return None;
    }
    let wb = white_balance(raw);
    let matrix = camera_to_srgb(raw);
    // sRGB transfer through a 16384-step table: powf per channel dominated the develop time.
    const STEPS: usize = 16384;
    let table: Vec<u8> = (0..=STEPS).map(|i| srgb_encode(i as f32 / STEPS as f32)).collect();
    let encode = |linear: f32| -> u8 {
        if linear <= 0.0 { 0 } else if linear >= 1.0 { 255 } else { table[(linear * STEPS as f32 + 0.5) as usize] }
    };
    let norm = |value: u16, colour: usize| -> f32 {
        let black = raw.blacklevels[colour.min(3)] as f32;
        let white = raw.whitelevels[colour.min(3)] as f32;
        let range = (white - black).max(1.0);
        ((value as f32 - black) / range).clamp(0.0, 1.0)
    };
    if raw.cpp != 1 && raw.cpp != 3 {
        return None;
    }
    // Colour index of the sensor pixel at cropped (x, y); the fourth CFA colour is read as green.
    let colour = |x: usize, y: usize| -> usize {
        let c = raw.cfa.color_at(top + y, left + x);
        if c > 2 { 1 } else { c }
    };
    let sample = |x: usize, y: usize| -> f32 {
        norm(data[(top + y) * full_w + left + x], raw.cfa.color_at(top + y, left + x)) * wb[colour(x, y)]
    };
    // White-balanced linear camera RGB at cropped (x, y). A mosaic is demosaiced bilinearly: each missing colour is
    // the mean of that colour in the 3x3 neighbourhood. Computed per output pixel, so no full-size float copy exists.
    let camera_at = |x: usize, y: usize| -> [f32; 3] {
        if raw.cpp == 3 {
            let at = (top + y) * full_w + (left + x) * 3;
            return [norm(data[at], 0) * wb[0], norm(data[at + 1], 1) * wb[1], norm(data[at + 2], 2) * wb[2]];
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
    // Orientation (EXIF numbering): output (x, y) reads source (sx, sy).
    let orientation = raw.orientation.to_u16();
    let swap = matches!(orientation, 5..=8);
    let (ow, oh) = if swap { (h, w) } else { (w, h) };
    let mut rgba = vec![0u8; ow * oh * 4];
    for y in 0..oh {
        for x in 0..ow {
            let (sx, sy) = match orientation {
                2 => (w - 1 - x, y),
                3 => (w - 1 - x, h - 1 - y),
                4 => (x, h - 1 - y),
                5 => (y, x),
                6 => (y, h - 1 - x),
                7 => (w - 1 - y, h - 1 - x),
                8 => (w - 1 - y, x),
                _ => (x, y),
            };
            let cam = camera_at(sx, sy);
            let o = (y * ow + x) * 4;
            for c in 0..3 {
                let linear = matrix[c][0] * cam[0] + matrix[c][1] * cam[1] + matrix[c][2] * cam[2];
                rgba[o + c] = encode(linear);
            }
            rgba[o + 3] = 255;
        }
    }
    Some((ow, oh, rgba))
}

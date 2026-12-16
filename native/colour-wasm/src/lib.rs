//! Colour decode helpers for the CLI/Method source decode (`scripts/marketplaceBatch/decode.ts`), exported as plain
//! `extern "C"` functions so the build needs only cargo and the wasm32-unknown-unknown target (no wasm-bindgen).
//!
//! Protocol: the host calls `alloc(len)` for each input buffer, copies bytes in, calls an operation, then reads
//! `out_len()` bytes at `out_ptr()` (plus `out_width()`, `out_height()`, `out_flags()`). The output buffer is owned
//! here and reused by the next call; `free` returns an input buffer. Every operation returns 1 on success and a
//! negative code on failure (see `Fail`).
//!
//! - `transform_rgba8`: in place, straight-alpha RGBA8 from an RGB or grey ICC profile (matrix/TRC or LUT) to sRGB.
//! - `decode_webp_rgba`: a WebP (lossy, lossless, alpha, first frame of an animation) to straight-alpha RGBA8. The
//!   profile is not applied: the host reads it and calls `transform_rgba8`, as for every other container.
//! - `decode_cmyk_jpeg_to_srgb`: a 4-component JPEG (CMYK or YCCK, Adobe inverted or not) plus its CMYK ICC profile
//!   to sRGB RGBA8 (alpha 255).
//!
//! Rendering intent: the caller asks for one (0 perceptual, 1 relative colorimetric, 2 saturation, 3 absolute). A
//! LUT profile without the table for that intent is converted with its relative colorimetric table (`A2B1`), and
//! without that with whatever `A2B0` it has. Chromium (skcms) converts a source with its `A2B0` (perceptual) table,
//! so the host asks for perceptual. Matrix/TRC and grey profiles have one transform whatever the intent.

use moxcms::{ColorProfile, DataColorSpace, Layout, RenderingIntent, TransformOptions};
use std::alloc::{alloc as raw_alloc, dealloc, Layout as AllocLayout};

#[repr(i32)]
pub enum Fail {
    BadArgs = -1,
    BadProfile = -2,
    UnsupportedProfile = -3,
    Transform = -4,
    Decode = -5,
    TooLarge = -6,
}

#[cfg(feature = "codecs")] struct Output {
    bytes: Vec<u8>,
    width: u32,
    height: u32,
    flags: u32,
}

#[cfg(feature = "codecs")] static mut OUT: Output = Output { bytes: Vec::new(), width: 0, height: 0, flags: 0 };

#[cfg(feature = "codecs")] fn out() -> &'static mut Output {
    // Single-threaded wasm instance; the host never calls in re-entrantly.
    unsafe { &mut *core::ptr::addr_of_mut!(OUT) }
}

/// Pixels converted per transform call: bounds the scratch copy to 256 KiB whatever the photo size.
const CHUNK_PIXELS: usize = 65_536;
/// The host refuses larger photos before calling; this only bounds a malformed header.
#[cfg(feature = "codecs")] const MAX_PIXELS: u64 = 64_000_000;

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return core::ptr::null_mut();
    }
    match AllocLayout::from_size_align(len, 8) {
        Ok(layout) => unsafe { raw_alloc(layout) },
        Err(_) => core::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    if let Ok(layout) = AllocLayout::from_size_align(len, 8) {
        unsafe { dealloc(ptr, layout) }
    }
}

#[cfg(feature = "codecs")] #[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    out().bytes.as_ptr()
}

#[cfg(feature = "codecs")] #[no_mangle]
pub extern "C" fn out_len() -> usize {
    out().bytes.len()
}

#[cfg(feature = "codecs")] #[no_mangle]
pub extern "C" fn out_width() -> u32 {
    out().width
}

#[cfg(feature = "codecs")] #[no_mangle]
pub extern "C" fn out_height() -> u32 {
    out().height
}

/// Bit 0: the decoded image has an alpha channel.
#[cfg(feature = "codecs")] #[no_mangle]
pub extern "C" fn out_flags() -> u32 {
    out().flags
}

/// Drops the output buffer's capacity (linear memory does not shrink, but the allocator can reuse it).
#[cfg(feature = "codecs")] #[no_mangle]
pub extern "C" fn release_output() {
    *out() = Output { bytes: Vec::new(), width: 0, height: 0, flags: 0 };
}

fn slice<'a>(ptr: *const u8, len: usize) -> Option<&'a [u8]> {
    if ptr.is_null() || len == 0 {
        return None;
    }
    Some(unsafe { core::slice::from_raw_parts(ptr, len) })
}

fn slice_mut<'a>(ptr: *mut u8, len: usize) -> Option<&'a mut [u8]> {
    if ptr.is_null() || len == 0 {
        return None;
    }
    Some(unsafe { core::slice::from_raw_parts_mut(ptr, len) })
}

/// The intent to convert `profile` with, given the caller's request (see the module note).
pub fn effective_intent(profile: &ColorProfile, requested: u32) -> RenderingIntent {
    let wanted = match requested {
        1 => RenderingIntent::RelativeColorimetric,
        2 => RenderingIntent::Saturation,
        3 => RenderingIntent::AbsoluteColorimetric,
        _ => RenderingIntent::Perceptual,
    };
    let has_table = match wanted {
        RenderingIntent::Perceptual => profile.lut_a_to_b_perceptual.is_some(),
        RenderingIntent::Saturation => profile.lut_a_to_b_saturation.is_some(),
        _ => profile.lut_a_to_b_colorimetric.is_some(),
    };
    let is_lut = profile.lut_a_to_b_perceptual.is_some()
        || profile.lut_a_to_b_colorimetric.is_some()
        || profile.lut_a_to_b_saturation.is_some();
    if !is_lut || has_table {
        wanted
    } else if profile.lut_a_to_b_colorimetric.is_some() {
        RenderingIntent::RelativeColorimetric
    } else {
        RenderingIntent::Perceptual
    }
}

fn options(profile: &ColorProfile, intent: u32) -> TransformOptions {
    TransformOptions {
        rendering_intent: effective_intent(profile, intent),
        // Float LUT evaluation: the fixed-point paths trade about one 8-bit step for speed, and decode accuracy is
        // what is compared against Chromium.
        prefer_fixed_point: false,
        ..TransformOptions::default()
    }
}

/// Converts straight-alpha RGBA8 `pixels` in place from `icc` (RGB or grey colour space) to sRGB.
pub fn transform_rgba8_in_place(icc: &[u8], pixels: &mut [u8], intent: u32) -> Result<(), Fail> {
    if pixels.len() % 4 != 0 {
        return Err(Fail::BadArgs);
    }
    let profile = ColorProfile::new_from_slice(icc).map_err(|_| Fail::BadProfile)?;
    let srgb = ColorProfile::new_srgb();
    let opts = options(&profile, intent);
    match profile.color_space {
        DataColorSpace::Rgb => {
            let transform = profile
                .create_transform_8bit(Layout::Rgba, &srgb, Layout::Rgba, opts)
                .map_err(|_| Fail::UnsupportedProfile)?;
            let mut scratch = vec![0u8; CHUNK_PIXELS.min(pixels.len() / 4) * 4];
            for chunk in pixels.chunks_mut(CHUNK_PIXELS * 4) {
                let src = &mut scratch[..chunk.len()];
                src.copy_from_slice(chunk);
                transform.transform(src, chunk).map_err(|_| Fail::Transform)?;
            }
            Ok(())
        }
        DataColorSpace::Gray => {
            let transform = profile
                .create_transform_8bit(Layout::GrayAlpha, &srgb, Layout::Rgba, opts)
                .map_err(|_| Fail::UnsupportedProfile)?;
            let mut scratch = vec![0u8; CHUNK_PIXELS.min(pixels.len() / 4) * 2];
            for chunk in pixels.chunks_mut(CHUNK_PIXELS * 4) {
                let n = chunk.len() / 4;
                let src = &mut scratch[..n * 2];
                for i in 0..n {
                    // A grey JPEG/PNG decodes with R = G = B; the red sample is the grey value.
                    src[i * 2] = chunk[i * 4];
                    src[i * 2 + 1] = chunk[i * 4 + 3];
                }
                transform.transform(src, chunk).map_err(|_| Fail::Transform)?;
            }
            Ok(())
        }
        _ => Err(Fail::UnsupportedProfile),
    }
}

#[no_mangle]
pub extern "C" fn transform_rgba8(icc_ptr: *const u8, icc_len: usize, px_ptr: *mut u8, px_len: usize, intent: u32) -> i32 {
    let (Some(icc), Some(pixels)) = (slice(icc_ptr, icc_len), slice_mut(px_ptr, px_len)) else {
        return Fail::BadArgs as i32;
    };
    match transform_rgba8_in_place(icc, pixels, intent) {
        Ok(()) => 1,
        Err(code) => code as i32,
    }
}

/// Decodes a WebP to straight-alpha RGBA8 (first frame of an animation). Returns (rgba, width, height, has_alpha).
#[cfg(feature = "codecs")] pub fn decode_webp(bytes: &[u8]) -> Result<(Vec<u8>, u32, u32, bool), Fail> {
    let mut decoder = image_webp::WebPDecoder::new(std::io::Cursor::new(bytes)).map_err(|_| Fail::Decode)?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(Fail::TooLarge);
    }
    let has_alpha = decoder.has_alpha();
    let pixels = width as usize * height as usize;
    let size = decoder.output_buffer_size().ok_or(Fail::TooLarge)?;
    // Allocate the RGBA size once and expand RGB in place from the back, so there is no second full-size copy.
    let mut rgba = vec![0u8; pixels * 4];
    decoder.read_image(&mut rgba[..size]).map_err(|_| Fail::Decode)?;
    if !has_alpha {
        for i in (0..pixels).rev() {
            rgba[i * 4 + 3] = 255;
            rgba[i * 4 + 2] = rgba[i * 3 + 2];
            rgba[i * 4 + 1] = rgba[i * 3 + 1];
            rgba[i * 4] = rgba[i * 3];
        }
    }
    Ok((rgba, width, height, has_alpha))
}

#[cfg(feature = "codecs")] #[no_mangle]
pub extern "C" fn decode_webp_rgba(ptr: *const u8, len: usize) -> i32 {
    let Some(bytes) = slice(ptr, len) else { return Fail::BadArgs as i32 };
    match decode_webp(bytes) {
        Ok((rgba, width, height, alpha)) => {
            *out() = Output { bytes: rgba, width, height, flags: u32::from(alpha) };
            1
        }
        Err(code) => code as i32,
    }
}

/// True when the JPEG carries an Adobe APP14 segment before its first scan (Adobe stores CMYK inverted).
#[cfg(feature = "codecs")] pub fn has_adobe_marker(bytes: &[u8]) -> bool {
    let mut at = 2usize;
    while at + 4 <= bytes.len() {
        if bytes[at] != 0xff {
            at += 1;
            continue;
        }
        let marker = bytes[at + 1];
        if marker == 0xff {
            at += 1;
            continue;
        }
        if marker == 0xd8 || marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            at += 2;
            continue;
        }
        if marker == 0xda || marker == 0xd9 {
            return false;
        }
        let length = usize::from(bytes[at + 2]) << 8 | usize::from(bytes[at + 3]);
        if marker == 0xee && length >= 7 && at + 9 <= bytes.len() && &bytes[at + 4..at + 9] == b"Adobe" {
            return true;
        }
        at += 2 + length;
    }
    false
}

#[cfg(feature = "codecs")] fn clamp_u8(v: f32) -> u8 {
    if v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        (v + 0.5) as u8
    }
}

/// True when an EOI marker follows the first scan. Entropy-coded data never holds FF D9 (an FF is always followed by
/// 00 or a restart marker), so its absence means the scan was cut short. zune-jpeg fills a truncated scan; the old
/// Pillow route (and libjpeg) refuse it, and so does this decoder.
#[cfg(feature = "codecs")] pub fn has_complete_scan(bytes: &[u8]) -> bool {
    let mut at = 2usize;
    // Find the first SOS by walking marker segments.
    loop {
        if at + 4 > bytes.len() {
            return false;
        }
        if bytes[at] != 0xff {
            at += 1;
            continue;
        }
        let marker = bytes[at + 1];
        if marker == 0xff || marker == 0x01 || (0xd0..=0xd8).contains(&marker) {
            at += if marker == 0xff { 1 } else { 2 };
            continue;
        }
        if marker == 0xd9 {
            return false;
        }
        let length = usize::from(bytes[at + 2]) << 8 | usize::from(bytes[at + 3]);
        at += 2 + length;
        if marker == 0xda {
            break;
        }
    }
    bytes.get(at..).is_some_and(|rest| rest.windows(2).any(|w| w == [0xff, 0xd9]))
}

/// Decodes a 4-component JPEG to ink amounts (ICC convention: 0 = no ink), one CMYK quadruple per pixel.
#[cfg(feature = "codecs")] pub fn decode_cmyk_ink(bytes: &[u8]) -> Result<(Vec<u8>, u32, u32), Fail> {
    use zune_jpeg::zune_core::bytestream::ZCursor;
    use zune_jpeg::zune_core::colorspace::ColorSpace;
    use zune_jpeg::zune_core::options::DecoderOptions;
    let base = DecoderOptions::default()
        .set_max_width(65_535)
        .set_max_height(65_535)
        .set_strict_mode(false);
    if !has_complete_scan(bytes) {
        return Err(Fail::Decode);
    }
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(bytes), base);
    decoder.decode_headers().map_err(|_| Fail::Decode)?;
    let input = decoder.input_colorspace().ok_or(Fail::Decode)?;
    if input != ColorSpace::CMYK && input != ColorSpace::YCCK {
        return Err(Fail::Decode);
    }
    let info = decoder.info().ok_or(Fail::Decode)?;
    let (width, height) = (u32::from(info.width), u32::from(info.height));
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(Fail::TooLarge);
    }
    // Same colour space in and out: the decoder copies the four upsampled planes without converting them.
    decoder.set_options(base.jpeg_set_out_colorspace(input));
    let size = decoder.output_buffer_size().ok_or(Fail::Decode)?;
    if size != width as usize * height as usize * 4 {
        return Err(Fail::Decode);
    }
    let mut samples = vec![0u8; size];
    decoder.decode_into(&mut samples).map_err(|_| Fail::Decode)?;
    let adobe = has_adobe_marker(bytes);
    if input == ColorSpace::YCCK {
        // libjpeg's YCCK -> CMYK is C = 255 - R(YCbCr) with K passed through; YCCK is only ever written Adobe-style
        // (inverted), so the ink is C = R and K = 255 - K.
        for px in samples.chunks_exact_mut(4) {
            let y = f32::from(px[0]);
            let cb = f32::from(px[1]) - 128.0;
            let cr = f32::from(px[2]) - 128.0;
            px[0] = clamp_u8(y + 1.402 * cr);
            px[1] = clamp_u8(y - 0.344_136 * cb - 0.714_136 * cr);
            px[2] = clamp_u8(y + 1.772 * cb);
            px[3] = 255 - px[3];
        }
    } else if adobe {
        for v in samples.iter_mut() {
            *v = 255 - *v;
        }
    }
    Ok((samples, width, height))
}

/// A profiled 4-component JPEG to sRGB RGBA8 (alpha 255). Returns (rgba, width, height).
#[cfg(feature = "codecs")] pub fn decode_cmyk_jpeg(bytes: &[u8], icc: &[u8], intent: u32) -> Result<(Vec<u8>, u32, u32), Fail> {
    let profile = ColorProfile::new_from_slice(icc).map_err(|_| Fail::BadProfile)?;
    if profile.color_space != DataColorSpace::Cmyk {
        return Err(Fail::UnsupportedProfile);
    }
    let srgb = ColorProfile::new_srgb();
    let transform = profile
        .create_transform_8bit(Layout::Rgba, &srgb, Layout::Rgba, options(&profile, intent))
        .map_err(|_| Fail::UnsupportedProfile)?;
    let (mut pixels, width, height) = decode_cmyk_ink(bytes)?;
    let mut scratch = vec![0u8; CHUNK_PIXELS.min(pixels.len() / 4) * 4];
    for chunk in pixels.chunks_mut(CHUNK_PIXELS * 4) {
        let src = &mut scratch[..chunk.len()];
        src.copy_from_slice(chunk);
        transform.transform(src, chunk).map_err(|_| Fail::Transform)?;
        for px in chunk.chunks_exact_mut(4) {
            px[3] = 255;
        }
    }
    Ok((pixels, width, height))
}

#[cfg(feature = "codecs")] #[no_mangle]
pub extern "C" fn decode_cmyk_jpeg_to_srgb(ptr: *const u8, len: usize, icc_ptr: *const u8, icc_len: usize, intent: u32) -> i32 {
    let (Some(bytes), Some(icc)) = (slice(ptr, len), slice(icc_ptr, icc_len)) else {
        return Fail::BadArgs as i32;
    };
    match decode_cmyk_jpeg(bytes, icc, intent) {
        Ok((rgba, width, height)) => {
            *out() = Output { bytes: rgba, width, height, flags: 0 };
            1
        }
        Err(code) => code as i32,
    }
}

#[cfg(not(feature = "codecs"))]
struct PreparedTransform {
    is_gray: bool,
    executor: std::sync::Arc<dyn moxcms::TransformExecutor<u8> + Send + Sync>,
}

#[cfg(not(feature = "codecs"))]
static mut PREPARED: Option<PreparedTransform> = None;

/// True when the profile's tag table carries any `A2B0`/`A2B1`/`A2B2` LUT tag. The slim build has no `moxcms/lut`, so
/// it would silently ignore the table on a dual-tag (matrix/TRC or kTRC plus LUT) profile and return wrong colours.
#[cfg(not(feature = "codecs"))]
fn has_a2b_tag(icc: &[u8]) -> bool {
    let Some(count) = icc.get(128..132).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize) else {
        return false;
    };
    (0..count.min(1024)).any(|i| {
        let at = 132 + i * 12;
        matches!(icc.get(at..at + 4), Some(sig) if sig == b"A2B0" || sig == b"A2B1" || sig == b"A2B2")
    })
}

/// Parses `icc` and builds its 8-bit transform to sRGB once, so the host can stream large photos in fixed-size
/// chunks without re-parsing the profile or exceeding a few megabytes of linear memory. Clears any prior transform
/// first so a failure never leaves a stale one active.
#[cfg(not(feature = "codecs"))]
#[no_mangle]
pub extern "C" fn prepare_transform(icc_ptr: *const u8, icc_len: usize, intent: u32) -> i32 {
    unsafe { *core::ptr::addr_of_mut!(PREPARED) = None; }
    let Some(icc) = slice(icc_ptr, icc_len) else {
        return Fail::BadArgs as i32;
    };
    let Ok(profile) = ColorProfile::new_from_slice(icc) else {
        return Fail::BadProfile as i32;
    };
    if has_a2b_tag(icc) {
        return Fail::UnsupportedProfile as i32;
    }
    let srgb = ColorProfile::new_srgb();
    let opts = options(&profile, intent);
    let prepared = match profile.color_space {
        DataColorSpace::Rgb => profile
            .create_transform_8bit(Layout::Rgba, &srgb, Layout::Rgba, opts)
            .map(|executor| PreparedTransform { is_gray: false, executor }),
        DataColorSpace::Gray => profile
            .create_transform_8bit(Layout::GrayAlpha, &srgb, Layout::Rgba, opts)
            .map(|executor| PreparedTransform { is_gray: true, executor }),
        _ => return Fail::UnsupportedProfile as i32,
    };
    match prepared {
        Ok(p) => {
            unsafe { *core::ptr::addr_of_mut!(PREPARED) = Some(p); }
            1
        }
        Err(_) => Fail::UnsupportedProfile as i32,
    }
}

/// Applies the prepared transform in place to a straight-alpha RGBA8 chunk.
#[cfg(not(feature = "codecs"))]
#[no_mangle]
pub extern "C" fn apply_transform_rgba8(px_ptr: *mut u8, px_len: usize) -> i32 {
    let Some(pixels) = slice_mut(px_ptr, px_len) else {
        return Fail::BadArgs as i32;
    };
    if pixels.len() % 4 != 0 {
        return Fail::BadArgs as i32;
    }
    let prepared = unsafe { (*core::ptr::addr_of!(PREPARED)).as_ref() };
    let Some(prepared) = prepared else {
        return Fail::BadArgs as i32;
    };
    if !prepared.is_gray {
        let mut scratch = vec![0u8; CHUNK_PIXELS.min(pixels.len() / 4) * 4];
        for chunk in pixels.chunks_mut(CHUNK_PIXELS * 4) {
            let src = &mut scratch[..chunk.len()];
            src.copy_from_slice(chunk);
            if prepared.executor.transform(src, chunk).is_err() {
                return Fail::Transform as i32;
            }
        }
    } else {
        let mut scratch = vec![0u8; CHUNK_PIXELS.min(pixels.len() / 4) * 2];
        for chunk in pixels.chunks_mut(CHUNK_PIXELS * 4) {
            let n = chunk.len() / 4;
            let src = &mut scratch[..n * 2];
            for i in 0..n {
                src[i * 2] = chunk[i * 4];
                src[i * 2 + 1] = chunk[i * 4 + 3];
            }
            if prepared.executor.transform(src, chunk).is_err() {
                return Fail::Transform as i32;
            }
        }
    }
    1
}

/// Drops the prepared transform so its LUT memory can be reused.
#[cfg(not(feature = "codecs"))]
#[no_mangle]
pub extern "C" fn clear_transform() {
    unsafe { *core::ptr::addr_of_mut!(PREPARED) = None; }
}

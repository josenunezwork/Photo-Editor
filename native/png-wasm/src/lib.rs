//! RGBA8 PNG encoder for the CLI Method save, exported as plain `extern "C"` functions so the build needs only cargo
//! and the wasm32-unknown-unknown target (no wasm-bindgen).
//!
//! Protocol: the host calls `alloc(len)` for an input buffer, copies straight-alpha RGBA8 pixels (or one byte per
//! pixel for a mask) into it, calls `encode_rgba8` / `encode_mask`, then reads `out_len()` bytes at `out_ptr()`.
//! The output buffer is owned here and reused by the next call; `free` returns an input buffer.
//!
//! `mode` packs two choices: the low byte is the row filter (0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth, 5 Adaptive,
//! 6 MinEntropy) and the next byte the deflate setting (0 fdeflate ultra-fast, 1-9 a zlib level). Bit 16 writes the same
//! pixels without what they do not need: at most 256 colors as a palette, a picture without transparency without alpha.

use png::{BitDepth, ColorType, DeflateCompression, Encoder, Filter};
use std::alloc::{alloc as raw_alloc, dealloc, Layout};

static mut OUT: Vec<u8> = Vec::new();

fn out() -> &'static mut Vec<u8> {
    // Single-threaded wasm instance; the host never calls in re-entrantly.
    unsafe { &mut *core::ptr::addr_of_mut!(OUT) }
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

/// Drops the output buffer's capacity (the instance's linear memory does not shrink, but the allocator can reuse it).
#[no_mangle]
pub extern "C" fn release_output() {
    *out() = Vec::new();
}

fn filter_of(mode: u32) -> Option<Filter> {
    Some(match mode & 0xff {
        0 => Filter::NoFilter,
        1 => Filter::Sub,
        2 => Filter::Up,
        3 => Filter::Avg,
        4 => Filter::Paeth,
        5 => Filter::Adaptive,
        6 => Filter::MinEntropy,
        _ => return None,
    })
}

fn deflate_of(mode: u32) -> Option<DeflateCompression> {
    Some(match (mode >> 8) & 0xff {
        0 => DeflateCompression::FdeflateUltraFast,
        level @ 1..=9 => DeflateCompression::Level(level as u8),
        _ => return None,
    })
}

struct Slim {
    pixels: Vec<u8>,
    /// Red, green and blue of each color, and its alpha.
    palette: Option<(Vec<u8>, Vec<u8>)>,
}

/// The picture with one byte per pixel, or three, where that says everything. None: it needs all four.
fn slim(pixels: &[u8]) -> Option<Slim> {
    const SLOTS: usize = 1024;
    let slot_of = |color: u32| (color.wrapping_mul(0x9e37_79b1) >> 22) as usize;
    let mut slots = [(0u32, u16::MAX); SLOTS];
    let (mut colors, mut alphas, mut numbers) = (Vec::new(), Vec::new(), Vec::new());
    let mut last = (0u32, u16::MAX);
    let mut few = true;
    for pixel in pixels.chunks_exact(4) {
        let color = u32::from_le_bytes([pixel[0], pixel[1], pixel[2], pixel[3]]);
        if last.1 == u16::MAX || last.0 != color {
            let mut at = slot_of(color);
            while slots[at].1 != u16::MAX && slots[at].0 != color {
                at = (at + 1) % SLOTS;
            }
            if slots[at].1 == u16::MAX {
                if alphas.len() == 256 {
                    few = false;
                    break;
                }
                slots[at] = (color, alphas.len() as u16);
                colors.extend_from_slice(&pixel[..3]);
                alphas.push(pixel[3]);
            }
            last = slots[at];
        }
        numbers.push(last.1 as u8);
    }
    if few {
        return Some(Slim { pixels: numbers, palette: Some((colors, alphas)) });
    }
    if pixels.chunks_exact(4).any(|pixel| pixel[3] != 255) {
        return None;
    }
    let mut pixels_without = Vec::with_capacity(pixels.len() / 4 * 3);
    for pixel in pixels.chunks_exact(4) {
        pixels_without.extend_from_slice(&pixel[..3]);
    }
    Some(Slim { pixels: pixels_without, palette: None })
}

fn encode(pixels: &[u8], width: u32, height: u32, mode: u32) -> bool {
    let (Some(filter), Some(deflate)) = (filter_of(mode), deflate_of(mode)) else { return false };
    let buffer = out();
    buffer.clear();
    let slim = if mode & 0x1_0000 != 0 { slim(pixels) } else { None };
    let mut encoder = Encoder::new(&mut *buffer, width, height);
    encoder.set_color(ColorType::Rgba);
    encoder.set_depth(BitDepth::Eight);
    encoder.set_deflate_compression(deflate);
    encoder.set_filter(filter);
    let mut pixels = pixels;
    if let Some(slim) = &slim {
        pixels = &slim.pixels;
        if let Some((colors, alphas)) = &slim.palette {
            encoder.set_color(ColorType::Indexed);
            encoder.set_palette(&colors[..]);
            if alphas.iter().any(|&alpha| alpha != 255) {
                encoder.set_trns(&alphas[..]);
            }
            // Neighbouring numbers of a palette are not neighbouring colors: a row filter only makes noise of them.
            encoder.set_filter(Filter::NoFilter);
        } else {
            encoder.set_color(ColorType::Rgb);
        }
    }
    let Ok(mut writer) = encoder.write_header() else { return false };
    if writer.write_image_data(pixels).is_err() {
        return false;
    }
    writer.finish().is_ok()
}

fn rgba_len(width: u32, height: u32) -> Option<usize> {
    if width == 0 || height == 0 {
        return None;
    }
    (width as usize).checked_mul(height as usize)?.checked_mul(4)
}

/// Encodes `len` bytes of straight-alpha RGBA8 at `ptr`. Returns 1 on success (bytes at `out_ptr`), 0 on failure.
#[no_mangle]
pub extern "C" fn encode_rgba8(ptr: *const u8, len: usize, width: u32, height: u32, mode: u32) -> u32 {
    if ptr.is_null() || rgba_len(width, height) != Some(len) {
        out().clear();
        return 0;
    }
    let pixels = unsafe { core::slice::from_raw_parts(ptr, len) };
    if encode(pixels, width, height, mode) { 1 } else { out().clear(); 0 }
}

/// Encodes a one-byte-per-pixel mask as the RGBA8 PNG the native reader requires (R=G=B=value, A=255).
#[no_mangle]
pub extern "C" fn encode_mask(ptr: *const u8, len: usize, width: u32, height: u32, mode: u32) -> u32 {
    let Some(rgba) = rgba_len(width, height) else { out().clear(); return 0 };
    if ptr.is_null() || len * 4 != rgba {
        out().clear();
        return 0;
    }
    let mask = unsafe { core::slice::from_raw_parts(ptr, len) };
    let mut expanded = Vec::with_capacity(rgba);
    for &v in mask {
        expanded.extend_from_slice(&[v, v, v, 255]);
    }
    if encode(&expanded, width, height, mode) { 1 } else { out().clear(); 0 }
}

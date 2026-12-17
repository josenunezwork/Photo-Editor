//! RGBA8 PNG encoder for the CLI Method save, exported as plain `extern "C"` functions so the build needs only cargo
//! and the wasm32-unknown-unknown target (no wasm-bindgen).
//!
//! Protocol: the host calls `alloc(len)` for an input buffer, copies straight-alpha RGBA8 pixels (or one byte per
//! pixel for a mask) into it, calls `encode_rgba8` / `encode_mask`, then reads `out_len()` bytes at `out_ptr()`.
//! The output buffer is owned here and reused by the next call; `free` returns an input buffer.
//!
//! `mode` packs two choices: the low byte is the row filter (0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth, 5 Adaptive,
//! 6 MinEntropy) and the next byte the deflate setting (0 fdeflate ultra-fast, 1-9 a zlib level).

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

fn encode(pixels: &[u8], width: u32, height: u32, mode: u32) -> bool {
    let (Some(filter), Some(deflate)) = (filter_of(mode), deflate_of(mode)) else { return false };
    let buffer = out();
    buffer.clear();
    let mut encoder = Encoder::new(&mut *buffer, width, height);
    encoder.set_color(ColorType::Rgba);
    encoder.set_depth(BitDepth::Eight);
    encoder.set_deflate_compression(deflate);
    encoder.set_filter(filter);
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

//! RGBA8 JPEG encoder for the CLI exports (jpeg-encoder 0.7.1), exported as plain `extern "C"` functions so the
//! build needs only cargo and the wasm32-unknown-unknown target (no wasm-bindgen).
//!
//! Protocol: the host calls `alloc(len)` for an input buffer, copies RGBA8 pixels into it (alpha is ignored, as in
//! jpeg-js), calls `encode_rgba8`, then reads `out_len()` bytes at `out_ptr()`. The output buffer is owned here and
//! reused by the next call; `free` returns an input buffer.
//!
//! `mode` packs the settings: the low byte is the quality (1-100); bit 8 turns on optimised Huffman tables; bit 9
//! writes a progressive file; bit 10 takes the smaller, slower encoder of `small.rs` (its tables are always made for the
//! picture, so bit 8 says nothing there, and below quality 90 it may halve the color). Without bit 10, sampling is always 1x1 for
//! every component (4:4:4) and the quantisation tables are the standard Annex K tables scaled by quality, as in jpeg-js.

mod small;

use jpeg_encoder::{ColorType, Encoder, SamplingFactor};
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

fn encode(pixels: &[u8], width: u16, height: u16, mode: u32) -> bool {
    let quality = (mode & 0xff) as u8;
    if !(1..=100).contains(&quality) || mode >> 11 != 0 {
        return false;
    }
    let buffer = out();
    buffer.clear();
    if mode & 0x400 != 0 {
        #[cfg(not(feature = "tune"))]
        let set = small::Settings::for_quality(quality);
        #[cfg(feature = "tune")]
        let set = unsafe { small::Settings::tuned(&*core::ptr::addr_of!(TUNE)) };
        // The whole module is refused by an engine without these instructions, and the caller then writes with another encoder.
        small::encode(buffer, pixels, width as usize, height as usize, quality, mode & 0x200 != 0, set);
        return true;
    }
    let mut encoder = Encoder::new(&mut *buffer, quality);
    encoder.set_sampling_factor(SamplingFactor::F_1_1);
    encoder.set_optimized_huffman_tables(mode & 0x100 != 0);
    encoder.set_progressive(mode & 0x200 != 0);
    encoder.encode(pixels, width, height, ColorType::Rgba).is_ok() && renumber_components(buffer)
}

/// jpeg-encoder numbers the Y, Cb and Cr components 0, 1, 2; JFIF readers (and the repo's own JPEG inspector) expect
/// 1, 2, 3. Rewrites the ids in the frame header and in every scan header; entropy-coded data is untouched.
fn renumber_components(jpeg: &mut [u8]) -> bool {
    let mut at = 2;
    while at + 2 <= jpeg.len() {
        if jpeg[at] != 0xff {
            return false;
        }
        let marker = jpeg[at + 1];
        if marker == 0xd9 {
            return true;
        }
        if at + 4 > jpeg.len() {
            return false;
        }
        let length = ((jpeg[at + 2] as usize) << 8) | jpeg[at + 3] as usize;
        let end = at + 2 + length;
        if length < 2 || end > jpeg.len() {
            return false;
        }
        match marker {
            0xc0 | 0xc2 => {
                let count = jpeg[at + 9] as usize;
                for i in 0..count {
                    jpeg[at + 10 + i * 3] += 1;
                }
            }
            0xda => {
                let count = jpeg[at + 4] as usize;
                for i in 0..count {
                    jpeg[at + 5 + i * 2] += 1;
                }
                // Skip the entropy-coded data: stop at the next marker that is not a stuffed 0xff00 or a restart.
                at = end;
                while at + 1 < jpeg.len() && !(jpeg[at] == 0xff && jpeg[at + 1] != 0 && !(0xd0..=0xd7).contains(&jpeg[at + 1])) {
                    at += 1;
                }
                continue;
            }
            _ => {}
        }
        at = end;
    }
    false
}

/// Encodes `len` bytes of RGBA8 at `ptr`. Returns 1 on success (bytes at `out_ptr`), 0 on failure.
#[no_mangle]
pub extern "C" fn encode_rgba8(ptr: *const u8, len: usize, width: u32, height: u32, mode: u32) -> u32 {
    let ok = width > 0 && height > 0 && width <= u16::MAX as u32 && height <= u16::MAX as u32
        && (width as usize).checked_mul(height as usize).and_then(|n| n.checked_mul(4)) == Some(len)
        && !ptr.is_null();
    if !ok {
        out().clear();
        return 0;
    }
    let pixels = unsafe { core::slice::from_raw_parts(ptr, len) };
    if encode(pixels, width as u16, height as u16, mode) { 1 } else { out().clear(); 0 }
}

/// Tuning only (feature `tune`): nine numbers steer the small encoder in place of `Settings::for_quality`.
#[cfg(feature = "tune")]
#[no_mangle]
pub static mut TUNE: [f32; 9] = [0.0; 9];

#[cfg(feature = "tune")]
#[no_mangle]
pub extern "C" fn tune(at: usize, value: f32) {
    unsafe { TUNE[at] = value }
}

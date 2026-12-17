//! Linear-light red-black multigrid healing membrane solver for the interactive
//! Healing Brush and Spot Heal tools, exported as plain `extern "C"` functions
//! (no wasm-bindgen).
//!
//! Port of `healRegionLinear(..., multigrid = true)` (`src/tools/paint/heal.ts`
//! and `src/tools/paint/healMembraneMultigrid.ts`), which stays the reference
//! and fallback. Each pixel's `[R, G, B, 0]` membrane vector is packed in one
//! `v128` (`f32x4`) lane so every Gauss-Seidel stencil update, residual
//! restriction, and bilinear prolongation updates all three RGB channels in a
//! single SIMD instruction stream.
//!
//! Protocol: the host calls `alloc(len)` / `free(ptr, len)` to manage input and
//! output buffers (reused across dabs by `healWasm.ts`) and calls
//! `heal_membrane_linear_rgba`. Internal multigrid level buffers are retained
//! inside the module's linear memory across dabs and dropped if the host
//! retires the instance. Returns 0 on success and 1 on allocation failure or
//! invalid dimensions.

use core::arch::wasm32::*;
use std::alloc::{alloc as raw_alloc, dealloc, Layout};
use std::cell::RefCell;

const SETTLED: f32 = 0.000015;
const MAX_CYCLES: usize = 24;
const PRE_SWEEPS: usize = 2;
const POST_SWEEPS: usize = 2;
const SMALLEST_EDGE: usize = 6;
/// Maximum number of multigrid levels (2^20 > 1M edge, well past wasm32 address space).
const MAX_LEVELS: usize = 20;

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

fn try_resize_fill<T: Copy>(v: &mut Vec<T>, len: usize, value: T) -> Option<()> {
    if v.capacity() < len {
        v.clear();
        v.try_reserve(len).ok()?;
    }
    v.clear();
    v.resize(len, value);
    Some(())
}

fn try_reserve_clear<T>(v: &mut Vec<T>, cap: usize) -> Option<()> {
    v.clear();
    if v.capacity() < cap {
        v.try_reserve(cap).ok()?;
    }
    Some(())
}

struct Level {
    width: usize,
    height: usize,
    /// Interleaved `[R, G, B, 0]` unknown; fixed pixels hold the boundary (zero below depth 0).
    u: Vec<v128>,
    /// Right-hand side; empty at depth 0 where RHS is identically zero.
    f: Vec<v128>,
    /// Red (`(x + y) & 1 == 0`) and black (`(x + y) & 1 == 1`) interior pixel indices (`y * width + x`).
    red: Vec<u32>,
    black: Vec<u32>,
    /// Per-row slices into `row_xs` for division-free sequential prolongation.
    row_offsets: Vec<u32>,
    row_xs: Vec<u32>,
    /// `(coarse_pixel, fine_base_pixel)` pairs for division-free restriction.
    coarse_pairs: Vec<(u32, u32)>,
}

impl Level {
    fn new() -> Self {
        Self {
            width: 0,
            height: 0,
            u: Vec::new(),
            f: Vec::new(),
            red: Vec::new(),
            black: Vec::new(),
            row_offsets: Vec::new(),
            row_xs: Vec::new(),
            coarse_pairs: Vec::new(),
        }
    }
}

struct Scratch {
    levels: Vec<Level>,
    free_mask_a: Vec<u8>,
    free_mask_b: Vec<u8>,
}

impl Scratch {
    fn new() -> Self {
        let mut levels = Vec::with_capacity(MAX_LEVELS);
        for _ in 0..MAX_LEVELS {
            levels.push(Level::new());
        }
        Self {
            levels,
            free_mask_a: Vec::new(),
            free_mask_b: Vec::new(),
        }
    }
}

thread_local! {
    static SCRATCH: RefCell<Scratch> = RefCell::new(Scratch::new());
}

/// Branchless 8-step binary search over 255 strictly increasing sRGB encode thresholds.
#[inline(always)]
fn encode_srgb(v: f32, thresholds: &[f32; 255]) -> u8 {
    let mut lo = 0usize;
    unsafe {
        if v >= *thresholds.get_unchecked(127) { lo = 128; }
        if v >= *thresholds.get_unchecked(lo + 63) { lo += 64; }
        if v >= *thresholds.get_unchecked(lo + 31) { lo += 32; }
        if v >= *thresholds.get_unchecked(lo + 15) { lo += 16; }
        if v >= *thresholds.get_unchecked(lo + 7) { lo += 8; }
        if v >= *thresholds.get_unchecked(lo + 3) { lo += 4; }
        if v >= *thresholds.get_unchecked(lo + 1) { lo += 2; }
        if v >= *thresholds.get_unchecked(lo) { lo += 1; }
    }
    lo as u8
}

#[inline(always)]
fn max_rgb_lane(v: v128) -> f32 {
    let a = f32x4_extract_lane::<0>(v);
    let b = f32x4_extract_lane::<1>(v);
    let c = f32x4_extract_lane::<2>(v);
    let ab = if a > b { a } else { b };
    if ab > c { ab } else { c }
}

#[inline(always)]
unsafe fn sweep_slice_top(u_ptr: *mut v128, w: usize, indices: &[u32], quarter: v128) {
    for &p_u32 in indices {
        let p = p_u32 as usize;
        let sum = f32x4_add(
            f32x4_add(*u_ptr.add(p - 1), *u_ptr.add(p + 1)),
            f32x4_add(*u_ptr.add(p - w), *u_ptr.add(p + w)),
        );
        *u_ptr.add(p) = f32x4_mul(sum, quarter);
    }
}

#[inline(always)]
unsafe fn sweep_slice_top_track(u_ptr: *mut v128, w: usize, indices: &[u32], quarter: v128, max_diff: &mut v128) {
    let mut md = *max_diff;
    for &p_u32 in indices {
        let p = p_u32 as usize;
        let prev = *u_ptr.add(p);
        let sum = f32x4_add(
            f32x4_add(*u_ptr.add(p - 1), *u_ptr.add(p + 1)),
            f32x4_add(*u_ptr.add(p - w), *u_ptr.add(p + w)),
        );
        let next = f32x4_mul(sum, quarter);
        *u_ptr.add(p) = next;
        md = f32x4_pmax(md, f32x4_abs(f32x4_sub(next, prev)));
    }
    *max_diff = md;
}

#[inline(always)]
unsafe fn sweep_slice_rhs(u_ptr: *mut v128, f_ptr: *const v128, w: usize, indices: &[u32], quarter: v128) {
    for &p_u32 in indices {
        let p = p_u32 as usize;
        let sum = f32x4_add(
            f32x4_add(*u_ptr.add(p - 1), *u_ptr.add(p + 1)),
            f32x4_add(*u_ptr.add(p - w), *u_ptr.add(p + w)),
        );
        *u_ptr.add(p) = f32x4_add(f32x4_mul(sum, quarter), *f_ptr.add(p));
    }
}

#[inline(always)]
unsafe fn sweep_slice_rhs_track(u_ptr: *mut v128, f_ptr: *const v128, w: usize, indices: &[u32], quarter: v128, max_diff: &mut v128) {
    let mut md = *max_diff;
    for &p_u32 in indices {
        let p = p_u32 as usize;
        let prev = *u_ptr.add(p);
        let sum = f32x4_add(
            f32x4_add(*u_ptr.add(p - 1), *u_ptr.add(p + 1)),
            f32x4_add(*u_ptr.add(p - w), *u_ptr.add(p + w)),
        );
        let next = f32x4_add(f32x4_mul(sum, quarter), *f_ptr.add(p));
        *u_ptr.add(p) = next;
        md = f32x4_pmax(md, f32x4_abs(f32x4_sub(next, prev)));
    }
    *max_diff = md;
}

/// Red-black Gauss-Seidel smoother. `is_top` skips loading `f` (identically zero at depth 0).
fn sweep(level: &mut Level, is_top: bool, sweeps: usize, need_change: bool) -> f32 {
    let w = level.width;
    debug_assert!(level.u.len() >= w * level.height);
    if !is_top {
        debug_assert!(level.f.len() >= w * level.height);
    }
    let u_ptr = level.u.as_mut_ptr();
    let f_ptr = level.f.as_ptr();
    let red = &level.red;
    let black = &level.black;
    let quarter = f32x4_splat(0.25);
    let mut change = 0.0f32;

    // SAFETY: `red` and `black` only hold interior pixels (1 <= x < w-1, 1 <= y < h-1).
    unsafe {
        for pass in 0..sweeps {
            let track = need_change && pass + 1 == sweeps;
            if is_top {
                if track {
                    let mut max_diff = f32x4_splat(0.0);
                    sweep_slice_top_track(u_ptr, w, red, quarter, &mut max_diff);
                    sweep_slice_top_track(u_ptr, w, black, quarter, &mut max_diff);
                    change = max_rgb_lane(max_diff);
                } else {
                    sweep_slice_top(u_ptr, w, red, quarter);
                    sweep_slice_top(u_ptr, w, black, quarter);
                }
            } else if track {
                let mut max_diff = f32x4_splat(0.0);
                sweep_slice_rhs_track(u_ptr, f_ptr, w, red, quarter, &mut max_diff);
                sweep_slice_rhs_track(u_ptr, f_ptr, w, black, quarter, &mut max_diff);
                change = max_rgb_lane(max_diff);
            } else {
                sweep_slice_rhs(u_ptr, f_ptr, w, red, quarter);
                sweep_slice_rhs(u_ptr, f_ptr, w, black, quarter);
            }
        }
    }
    change
}

fn cycle(levels: &mut [Level], depth: usize) -> f32 {
    let is_top = depth == 0;
    if depth + 1 >= levels.len() {
        let mut change = 1.0f32;
        let mut pass = 0usize;
        while pass < 64 && change > 1e-7 {
            change = sweep(&mut levels[depth], is_top, 1, true);
            pass += 1;
        }
        return change;
    }

    sweep(&mut levels[depth], is_top, PRE_SWEEPS, false);

    // Restrict: coarse RHS = sum of the 4 child residuals.
    {
        let (head, tail) = levels.split_at_mut(depth + 1);
        let level = &head[depth];
        let next = &mut tail[0];
        let w = level.width;
        let quarter = f32x4_splat(0.25);
        let zero = f32x4_splat(0.0);
        next.u.fill(zero);

        let u_ptr = level.u.as_ptr();
        let f_ptr = level.f.as_ptr();
        let nf_ptr = next.f.as_mut_ptr();

        if is_top {
            for &(cp_u32, base_u32) in &level.coarse_pairs {
                let cp = cp_u32 as usize;
                let base = base_u32 as usize;
                // SAFETY: `coarse_pairs` only includes coarse pixels whose 4 children are interior fine pixels.
                unsafe {
                    let k0 = base;
                    let k1 = base + 1;
                    let k2 = base + w;
                    let k3 = base + w + 1;

                    let r0 = f32x4_sub(
                        f32x4_mul(
                            f32x4_add(
                                f32x4_add(*u_ptr.add(k0 - 1), *u_ptr.add(k0 + 1)),
                                f32x4_add(*u_ptr.add(k0 - w), *u_ptr.add(k0 + w)),
                            ),
                            quarter,
                        ),
                        *u_ptr.add(k0),
                    );
                    let r1 = f32x4_sub(
                        f32x4_mul(
                            f32x4_add(
                                f32x4_add(*u_ptr.add(k1 - 1), *u_ptr.add(k1 + 1)),
                                f32x4_add(*u_ptr.add(k1 - w), *u_ptr.add(k1 + w)),
                            ),
                            quarter,
                        ),
                        *u_ptr.add(k1),
                    );
                    let r2 = f32x4_sub(
                        f32x4_mul(
                            f32x4_add(
                                f32x4_add(*u_ptr.add(k2 - 1), *u_ptr.add(k2 + 1)),
                                f32x4_add(*u_ptr.add(k2 - w), *u_ptr.add(k2 + w)),
                            ),
                            quarter,
                        ),
                        *u_ptr.add(k2),
                    );
                    let r3 = f32x4_sub(
                        f32x4_mul(
                            f32x4_add(
                                f32x4_add(*u_ptr.add(k3 - 1), *u_ptr.add(k3 + 1)),
                                f32x4_add(*u_ptr.add(k3 - w), *u_ptr.add(k3 + w)),
                            ),
                            quarter,
                        ),
                        *u_ptr.add(k3),
                    );
                    *nf_ptr.add(cp) = f32x4_add(f32x4_add(r0, r1), f32x4_add(r2, r3));
                }
            }
        } else {
            for &(cp_u32, base_u32) in &level.coarse_pairs {
                let cp = cp_u32 as usize;
                let base = base_u32 as usize;
                unsafe {
                    let k0 = base;
                    let k1 = base + 1;
                    let k2 = base + w;
                    let k3 = base + w + 1;

                    let r0 = f32x4_sub(
                        f32x4_add(
                            f32x4_mul(
                                f32x4_add(
                                    f32x4_add(*u_ptr.add(k0 - 1), *u_ptr.add(k0 + 1)),
                                    f32x4_add(*u_ptr.add(k0 - w), *u_ptr.add(k0 + w)),
                                ),
                                quarter,
                            ),
                            *f_ptr.add(k0),
                        ),
                        *u_ptr.add(k0),
                    );
                    let r1 = f32x4_sub(
                        f32x4_add(
                            f32x4_mul(
                                f32x4_add(
                                    f32x4_add(*u_ptr.add(k1 - 1), *u_ptr.add(k1 + 1)),
                                    f32x4_add(*u_ptr.add(k1 - w), *u_ptr.add(k1 + w)),
                                ),
                                quarter,
                            ),
                            *f_ptr.add(k1),
                        ),
                        *u_ptr.add(k1),
                    );
                    let r2 = f32x4_sub(
                        f32x4_add(
                            f32x4_mul(
                                f32x4_add(
                                    f32x4_add(*u_ptr.add(k2 - 1), *u_ptr.add(k2 + 1)),
                                    f32x4_add(*u_ptr.add(k2 - w), *u_ptr.add(k2 + w)),
                                ),
                                quarter,
                            ),
                            *f_ptr.add(k2),
                        ),
                        *u_ptr.add(k2),
                    );
                    let r3 = f32x4_sub(
                        f32x4_add(
                            f32x4_mul(
                                f32x4_add(
                                    f32x4_add(*u_ptr.add(k3 - 1), *u_ptr.add(k3 + 1)),
                                    f32x4_add(*u_ptr.add(k3 - w), *u_ptr.add(k3 + w)),
                                ),
                                quarter,
                            ),
                            *f_ptr.add(k3),
                        ),
                        *u_ptr.add(k3),
                    );
                    *nf_ptr.add(cp) = f32x4_add(f32x4_add(r0, r1), f32x4_add(r2, r3));
                }
            }
        }
    }

    cycle(levels, depth + 1);

    // Bilinear prolongation at pixel centres.
    {
        let (head, tail) = levels.split_at_mut(depth + 1);
        let level = &mut head[depth];
        let next = &tail[0];
        let w = level.width;
        let h = level.height;
        let cw = next.width;
        let max_x = cw - 1;
        let max_y = next.height - 1;
        let v025 = f32x4_splat(0.25);
        let v075 = f32x4_splat(0.75);

        let u_ptr = level.u.as_mut_ptr();
        let c_ptr = next.u.as_ptr();
        let row_offsets = &level.row_offsets;
        let row_xs = &level.row_xs;

        for y in 1..h.saturating_sub(1) {
            let start = row_offsets[y] as usize;
            let end = row_offsets[y + 1] as usize;
            if start == end {
                continue;
            }
            let y0 = (y - 1) >> 1;
            let y1 = if y0 < max_y { y0 + 1 } else { max_y };
            let ty_v = if (y & 1) != 0 { v025 } else { v075 };
            let r0 = y0 * cw;
            let r1 = y1 * cw;
            let u_row = y * w;
            for &x_u32 in &row_xs[start..end] {
                let x = x_u32 as usize;
                let x0 = (x - 1) >> 1;
                let x1 = if x0 < max_x { x0 + 1 } else { max_x };
                let tx_v = if (x & 1) != 0 { v025 } else { v075 };
                // SAFETY: `x0, x1 <= max_x` and `y0, y1 <= max_y` guarantee coarse indices are in bounds;
                // `x < w` and `y < h` guarantee `u_row + x < w * h`.
                unsafe {
                    let ca = *c_ptr.add(r0 + x0);
                    let cb = *c_ptr.add(r0 + x1);
                    let cd = *c_ptr.add(r1 + x0);
                    let ce = *c_ptr.add(r1 + x1);
                    let top = f32x4_add(ca, f32x4_mul(f32x4_sub(cb, ca), tx_v));
                    let bot = f32x4_add(cd, f32x4_mul(f32x4_sub(ce, cd), tx_v));
                    let corr = f32x4_add(top, f32x4_mul(f32x4_sub(bot, top), ty_v));
                    let dst = u_ptr.add(u_row + x);
                    *dst = f32x4_add(*dst, corr);
                }
            }
        }
    }

    sweep(&mut levels[depth], is_top, POST_SWEEPS, true)
}

/// Solves the linear-light multigrid healing membrane for an RGBA8 patch.
///
/// `tables` holds 256 `f32` sRGB-byte-to-linear values followed by 255 `f32`
/// encode thresholds (byte `k` is chosen once `linear >= thresholds[k - 1]`).
#[no_mangle]
pub extern "C" fn heal_membrane_linear_rgba(
    src: *const u8,
    dst: *const u8,
    mask: *const u8,
    out: *mut u8,
    w: u32,
    h: u32,
    tables: *const f32,
) -> u32 {
    match heal_membrane_linear(src, dst, mask, out, w as usize, h as usize, tables) {
        Some(()) => 0,
        None => 1,
    }
}

fn heal_membrane_linear(
    src_ptr: *const u8,
    dst_ptr: *const u8,
    mask_ptr: *const u8,
    out_ptr: *mut u8,
    w: usize,
    h: usize,
    tables_ptr: *const f32,
) -> Option<()> {
    let total = w.checked_mul(h)?;
    if total == 0 {
        return Some(());
    }
    let rgba_len = total.checked_mul(4)?;
    if src_ptr.is_null() || dst_ptr.is_null() || mask_ptr.is_null() || out_ptr.is_null() || tables_ptr.is_null() {
        return None;
    }
    let src = unsafe { core::slice::from_raw_parts(src_ptr, rgba_len) };
    let dst = unsafe { core::slice::from_raw_parts(dst_ptr, rgba_len) };
    let mask = unsafe { core::slice::from_raw_parts(mask_ptr, total) };
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, rgba_len) };
    let to_linear: &[f32; 256] = unsafe { &*(tables_ptr as *const [f32; 256]) };
    let thresholds: &[f32; 255] = unsafe { &*(tables_ptr.add(256) as *const [f32; 255]) };

    out.copy_from_slice(src);

    SCRATCH.with(|cell| {
        let mut scratch_guard = cell.borrow_mut();
        let scratch = &mut *scratch_guard;
        let zero = f32x4_splat(0.0);

        // Initialize level 0 membrane with boundary corrections and mean over boundary pixels.
        // Every index in 0..total is overwritten below, so only grow capacity when needed.
        if scratch.levels[0].u.len() < total {
            try_resize_fill(&mut scratch.levels[0].u, total, zero)?;
        }
        let mut mean_r = 0.0f64;
        let mut mean_g = 0.0f64;
        let mut mean_b = 0.0f64;
        let mut boundary_count = 0usize;
        {
            let u0 = &mut scratch.levels[0].u;
            for i in 0..total {
                if mask[i] != 0 {
                    continue;
                }
                boundary_count += 1;
                let o = i * 4;
                let cr = to_linear[dst[o] as usize] as f64 - to_linear[src[o] as usize] as f64;
                let cg = to_linear[dst[o + 1] as usize] as f64 - to_linear[src[o + 1] as usize] as f64;
                let cb = to_linear[dst[o + 2] as usize] as f64 - to_linear[src[o + 2] as usize] as f64;
                mean_r += cr;
                mean_g += cg;
                mean_b += cb;
                u0[i] = f32x4(cr as f32, cg as f32, cb as f32, 0.0);
            }
            if boundary_count == 0 {
                return Some(());
            }
            let bc = boundary_count as f64;
            let mean_v = f32x4((mean_r / bc) as f32, (mean_g / bc) as f32, (mean_b / bc) as f32, 0.0);
            for i in 0..total {
                if mask[i] != 0 {
                    u0[i] = mean_v;
                }
            }
        }

        // Build top-level interior free mask (outer border is always boundary).
        try_resize_fill(&mut scratch.free_mask_a, total, 0u8)?;
        if w >= 3 && h >= 3 {
            for y in 1..h - 1 {
                let row = y * w;
                for x in 1..w - 1 {
                    let p = row + x;
                    if mask[p] != 0 {
                        scratch.free_mask_a[p] = 1;
                    }
                }
            }
        }

        let mut use_a = true;
        let mut lw = w;
        let mut lh = h;
        let mut num_levels = 0usize;

        while num_levels < MAX_LEVELS {
            let free_mask = if use_a { &scratch.free_mask_a } else { &scratch.free_mask_b };
            let level = &mut scratch.levels[num_levels];
            level.width = lw;
            level.height = lh;

            let max_inner = lw.saturating_sub(2).saturating_mul(lh.saturating_sub(2));
            let half_inner = (max_inner + 1) >> 1;
            try_reserve_clear(&mut level.red, half_inner)?;
            try_reserve_clear(&mut level.black, half_inner)?;
            try_reserve_clear(&mut level.row_xs, max_inner)?;
            try_resize_fill(&mut level.row_offsets, lh + 1, 0u32)?;
            level.coarse_pairs.clear();

            if lw >= 3 && lh >= 3 {
                // Single sequential pass populates prolongation row lists and red/black sweep lists.
                for y in 1..lh - 1 {
                    level.row_offsets[y] = level.row_xs.len() as u32;
                    let row = y * lw;
                    for x in 1..lw - 1 {
                        let p = row + x;
                        if free_mask[p] != 0 {
                            level.row_xs.push(x as u32);
                            // Match JS redBlack order: parity 0 visits (x + y) odd first, then even.
                            if ((x + y) & 1) != 0 {
                                level.red.push(p as u32);
                            } else {
                                level.black.push(p as u32);
                            }
                        }
                    }
                }
                level.row_offsets[lh - 1] = level.row_xs.len() as u32;
                level.row_offsets[lh] = level.row_xs.len() as u32;
            }

            if level.red.is_empty() && level.black.is_empty() {
                break;
            }

            if num_levels > 0 {
                let len = lw * lh;
                try_resize_fill(&mut level.u, len, zero)?;
                try_resize_fill(&mut level.f, len, zero)?;
            } else {
                level.f.clear();
            }

            let cur_idx = num_levels;
            num_levels += 1;

            if lw.min(lh) <= SMALLEST_EDGE || num_levels >= MAX_LEVELS {
                break;
            }

            let cw = lw >> 1;
            let ch = lh >> 1;
            let coarse_len = cw * ch;
            if use_a {
                try_resize_fill(&mut scratch.free_mask_b, coarse_len, 0u8)?;
            } else {
                try_resize_fill(&mut scratch.free_mask_a, coarse_len, 0u8)?;
            }

            let (cur_mask, next_mask) = if use_a {
                (&scratch.free_mask_a, &mut scratch.free_mask_b)
            } else {
                (&scratch.free_mask_b, &mut scratch.free_mask_a)
            };
            let pairs = &mut scratch.levels[cur_idx].coarse_pairs;
            try_reserve_clear(pairs, coarse_len)?;
            for cy in 1..ch.saturating_sub(1) {
                let fine_y = cy * 2 * lw;
                let coarse_row = cy * cw;
                for cx in 1..cw.saturating_sub(1) {
                    let at = fine_y + cx * 2;
                    if cur_mask[at] != 0
                        && cur_mask[at + 1] != 0
                        && cur_mask[at + lw] != 0
                        && cur_mask[at + lw + 1] != 0
                    {
                        let cp = coarse_row + cx;
                        next_mask[cp] = 1;
                        pairs.push((cp as u32, at as u32));
                    }
                }
            }
            if pairs.is_empty() {
                break;
            }
            use_a = !use_a;
            lw = cw;
            lh = ch;
        }

        if num_levels > 0 {
            let active = &mut scratch.levels[..num_levels];
            for _ in 0..MAX_CYCLES {
                if cycle(active, 0) < SETTLED {
                    break;
                }
            }
        }

        // Write healed linear-light pixels back to sRGB bytes via threshold binary search.
        let u0 = &scratch.levels[0].u;
        for i in 0..total {
            if mask[i] == 0 {
                continue;
            }
            let m = u0[i];
            let o = i * 4;
            let r = (to_linear[src[o] as usize] + f32x4_extract_lane::<0>(m)).clamp(0.0, 1.0);
            let g = (to_linear[src[o + 1] as usize] + f32x4_extract_lane::<1>(m)).clamp(0.0, 1.0);
            let b = (to_linear[src[o + 2] as usize] + f32x4_extract_lane::<2>(m)).clamp(0.0, 1.0);
            out[o] = encode_srgb(r, thresholds);
            out[o + 1] = encode_srgb(g, thresholds);
            out[o + 2] = encode_srgb(b, thresholds);
        }

        Some(())
    })
}

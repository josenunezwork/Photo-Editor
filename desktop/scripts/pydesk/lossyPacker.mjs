// @ts-check
/** Packs the pixels of one JPEG or WebP in a thread of its own, so that whoever waits for it can be heard meanwhile, and ends with it. */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

const { chroma, data, height, kind, quality, width } = workerData, name = kind === 'jpeg' ? 'mozjpeg_enc' : 'webp_enc_simd';
// In the packaged app they lie beside this file (scripts/packDeskPython.mjs).
const own = fileURLToPath(new URL('./codecs', import.meta.url)), codec = join(existsSync(own) ? own : dirname(createRequire(import.meta.url).resolve(`@jsquash/${kind}/codec/enc/${name}.js`)), name);
const { default: make } = await import(pathToFileURL(`${codec}.js`).href);
const packer = await make({
  noInitialRun: true, printErr: () => undefined,
  instantiateWasm: (/** @type {WebAssembly.Imports} */ imports, /** @type {(one: WebAssembly.Instance) => void} */ done) => { const one = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(`${codec}.wasm`)), imports); done(one); return one.exports; },
});
const made = packer.encode(data, width, height, kind === 'jpeg' ? {
  // The usual tables, so that a quality read from a file says the same here.
  quality, baseline: false, arithmetic: false, progressive: true, optimize_coding: true, smoothing: 0, color_space: 3, quant_table: 0, trellis_multipass: false, trellis_opt_zero: false, trellis_opt_table: false, trellis_loops: 1,
  auto_subsample: false, chroma_subsample: chroma, separate_chroma_quality: false, chroma_quality: quality,
} : {
  quality, target_size: 0, target_PSNR: 0, method: 3, sns_strength: 50, filter_strength: 60, filter_sharpness: 0, filter_type: 1, partitions: 0, segments: 4, pass: 1, show_compressed: 0, preprocessing: 0, autofilter: 0, partition_limit: 0,
  alpha_compression: 1, alpha_filtering: 1, alpha_quality: 100, lossless: 0, exact: 0, image_hint: 0, emulate_jpeg_size: 0, thread_level: 0, low_memory: 0, near_lossless: 100, use_delta_palette: 0, use_sharp_yuv: 0,
});
parentPort?.postMessage(made ? new Uint8Array(made) : null);

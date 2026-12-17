// JPEG -> straight RGBA8 decode over libjpeg-turbo 3 for the CLI/Method source decoder
// (scripts/marketplaceBatch/jpegTurboNative.ts loads it; jpegWasmDecode.ts falls back to mozjpeg WASM when it is absent
// or throws). Built by build.sh, never committed.
//
// The contract is "the mozjpeg WASM decoder's pixels, or throw": the caller hands any throw to the WASM path, so a refusal
// costs speed, never a different result. It uses libjpeg's own API with the settings tj3Decompress8 used before (accurate
// integer IDCT, fancy chroma upsampling, RGBA out; the fast IDCT turned pure-white 255 into 254) and refuses:
// - any libjpeg warning (truncated or corrupt data, a bad restart marker): libjpeg would otherwise return grey fill;
// - any whole byte of entropy data left unread at the end of a scan or restart interval. The WASM decoder (32-bit bit
//   buffer) reports those as "extraneous bytes before marker" and refuses; this build's 64-bit bit buffer prefetches
//   them and drops them silently, so they are counted here instead;
// - any block too large for either IDCT below to equal the C IDCT the WASM runs (32-bit, range-masked output).
// Each block takes one of two IDCTs, both giving the WASM decoder's integers:
// - the Neon IDCT (int16 dequantisation and workspace, saturating output) while
//   |output - 128| <= (1/8) * sum |coef * q| * w_u * w_v (w_0 = 1, w_k = sqrt(2) cos(pi/16)) <= 384, under the 511 at which
//   C wraps; the same bound keeps the Neon workspace within 12288 and its pairwise int16 sums within 32767. Ordinary
//   blocks stay inside it (a full-contrast edge block is about 2300 of the 3072);
// - otherwise libjpeg-turbo's plain C jpeg_idct_islow, the same code as mozjpeg's. It differs from the WASM build only in
//   JLONG width (64-bit here, 32-bit there), so it agrees while no 32-bit intermediate overflows: a worst-case linear
//   bound over every intermediate of both passes allows sum |coef * q| up to 14107, and 12288 is used. Valid high-contrast
//   blocks (1 px text, checkerboards, saturated colour edges) need at most about 8200 (an orthonormal DCT of samples
//   within +-128 at q = 1); corrupt entropy data goes beyond it and is refused. The sum uses the 16-bit quantval, which
//   the SIMD build's short multiplier would wrap above 32767: any such nonzero term exceeds 12288 and refuses.
// Only 8-bit grey, YCbCr and RGB baseline/progressive Huffman JPEGs with 4:4:4, 4:2:2, 4:2:0 or 4:1:1 chroma are decoded;
// anything else throws so the caller's fallback decides.
//
// The two guards reach libjpeg's internal objects through mirrors of the libjpeg-turbo 3.1 private struct prefixes
// (jpegint.h, jdhuff.h); other versions refuse to compile. Every successful decode proves both hooks ran (else it throws).
//
// decode(bytes) returns { width, height, data, guardedBlocks, cIdctBlocks, scans } where data is a Uint8Array owning a fresh, ordinary
// (detachable) ArrayBuffer that libjpeg writes into directly: no second copy. `abi` lets the loader refuse a stale build.
#include <node_api.h>
#include <stdio.h>
#include <jpeglib.h>
#include <jerror.h>
#include <setjmp.h>
#include <stdint.h>
#include <string.h>
#include <math.h>

#if !defined(LIBJPEG_TURBO_VERSION_NUMBER) || LIBJPEG_TURBO_VERSION_NUMBER < 3001000 || LIBJPEG_TURBO_VERSION_NUMBER >= 3002000
#error "turbo_decode.c mirrors libjpeg-turbo 3.1 internals; check jpegint.h and jdhuff.h before allowing another version"
#endif

#define TURBO_DECODE_ABI 3
/** 8 * 384: the largest weighted coefficient sum for which Neon and C IDCT outputs are proven equal (see the header). */
#define IDCT_SAFE_SUM 3072.0f
/** Largest sum |coef * quantval| sent to the C IDCT: under 14107, where its 32-bit (WASM) intermediates could overflow. */
#define C_IDCT_SAFE_SUM 12288

typedef void (*idct_fn)(j_decompress_ptr, jpeg_component_info *, JCOEFPTR, JSAMPARRAY, JDIMENSION);
/** libjpeg-turbo's 8-bit C accurate IDCT (jidctint.c, declared in the private jdct.h; exported by libturbojpeg.a). */
extern void jpeg_idct_islow(j_decompress_ptr, jpeg_component_info *, JCOEFPTR, JSAMPARRAY, JDIMENSION);

// Prefixes of libjpeg-turbo 3.1 private structs (jpegint.h, jdhuff.h); only these leading fields are touched.
struct mirror_master { void (*prepare_for_output_pass)(j_decompress_ptr); void (*finish_output_pass)(j_decompress_ptr); boolean is_dummy_pass; boolean lossless; };
struct mirror_inputctl { int (*consume_input)(j_decompress_ptr); void (*reset_input_controller)(j_decompress_ptr); void (*start_input_pass)(j_decompress_ptr); void (*finish_input_pass)(j_decompress_ptr); boolean has_multiple_scans; boolean eoi_reached; };
struct mirror_marker { void (*reset_marker_reader)(j_decompress_ptr); int (*read_markers)(j_decompress_ptr); boolean (*read_restart_marker)(j_decompress_ptr); boolean saw_SOI; boolean saw_SOF; int next_restart_num; unsigned int discarded_bytes; };
struct mirror_idct { void (*start_pass)(j_decompress_ptr); idct_fn inverse_DCT[MAX_COMPONENTS]; };
// jdhuff.c and jdphuff.c both start their entropy decoder with { pub; bitread_perm_state bitstate; }.
struct mirror_entropy { void (*start_pass)(j_decompress_ptr); void *decode_mcu; void *decode_mcus; void *process_restart; boolean insufficient_data; size_t get_buffer; int bits_left; };

typedef struct {
  struct jpeg_error_mgr pub;
  jmp_buf jump;
  char message[JMSG_LENGTH_MAX];
  void (*finish_input_pass)(j_decompress_ptr);
  idct_fn idct[3];
  float weights[3][DCTSIZE2];
  int32_t quant[3][DCTSIZE2];
  double guarded_blocks;
  double c_idct_blocks;
  int scans;
} decode_ctx;

static void refuse(j_decompress_ptr cinfo, const char *message) {
  decode_ctx *ctx = (decode_ctx *)cinfo->client_data;
  snprintf(ctx->message, sizeof ctx->message, "%s", message);
  longjmp(ctx->jump, 1);
}

static void on_error_exit(j_common_ptr cinfo) {
  decode_ctx *ctx = (decode_ctx *)cinfo->client_data;
  (*cinfo->err->format_message)(cinfo, ctx->message);
  longjmp(ctx->jump, 1);
}

static void on_emit_message(j_common_ptr cinfo, int level) {
  if (level >= 0) return;  // trace messages
  decode_ctx *ctx = (decode_ctx *)cinfo->client_data;
  (*cinfo->err->format_message)(cinfo, ctx->message);
  longjmp(ctx->jump, 1);
}

static void on_output_message(j_common_ptr cinfo) { (void)cinfo; }

/** Whole entropy-data bytes the decoder fetched or skipped but did not use, plus those still before the next marker. */
static unsigned long unread_entropy_bytes(j_decompress_ptr cinfo) {
  const struct mirror_entropy *entropy = (const struct mirror_entropy *)(const void *)cinfo->entropy;
  const struct mirror_marker *marker = (const struct mirror_marker *)(const void *)cinfo->marker;
  unsigned long count = marker->discarded_bytes + (unsigned long)(entropy->bits_left / 8);
  if (cinfo->unread_marker != 0) return count;  // the bit reader already stopped at the marker
  const JOCTET *p = cinfo->src->next_input_byte;
  size_t n = cinfo->src->bytes_in_buffer, i = 0;
  while (i < n) {
    if (p[i] != 0xFF) { count++; i++; continue; }
    if (i + 1 >= n) { count++; break; }
    if (p[i + 1] == 0x00) { count += 2; i += 2; continue; }  // stuffed FF00, as next_marker counts it
    if (p[i + 1] == 0xFF) { i++; continue; }                 // fill byte before a marker
    break;                                                    // a marker
  }
  return count;
}

static void guarded_finish_input_pass(j_decompress_ptr cinfo) {
  decode_ctx *ctx = (decode_ctx *)cinfo->client_data;
  ctx->scans++;
  if (((const struct mirror_entropy *)(const void *)cinfo->entropy)->insufficient_data) refuse(cinfo, "entropy data ended early");
  if (unread_entropy_bytes(cinfo) != 0) refuse(cinfo, "extraneous bytes after the entropy data (the WASM decoder refuses these)");
  ctx->finish_input_pass(cinfo);
}

static void guarded_idct(j_decompress_ptr cinfo, jpeg_component_info *compptr, JCOEFPTR coef, JSAMPARRAY out, JDIMENSION col) {
  decode_ctx *ctx = (decode_ctx *)cinfo->client_data;
  int ci = compptr->component_index;
  const float *w = ctx->weights[ci];
  float sum = 0.0f;
  for (int i = 0; i < DCTSIZE2; i++) sum += fabsf((float)coef[i]) * w[i];
  ctx->guarded_blocks += 1;
  if (sum <= IDCT_SAFE_SUM) {
    ctx->idct[ci](cinfo, compptr, coef, out, col);
    return;
  }
  const int32_t *q = ctx->quant[ci];
  int64_t plain = 0;
  for (int i = 0; i < DCTSIZE2; i++) plain += (int64_t)(coef[i] < 0 ? -(int32_t)coef[i] : (int32_t)coef[i]) * q[i];
  if (plain > C_IDCT_SAFE_SUM) refuse(cinfo, "coefficients outside the range where the C IDCT equals the WASM decoder");
  ctx->c_idct_blocks += 1;
  jpeg_idct_islow(cinfo, compptr, coef, out, col);
}

/** Wraps the IDCT of every component; needs the quantisation tables, which jpeg_start_decompress has latched. */
static void install_idct_guard(j_decompress_ptr cinfo, decode_ctx *ctx) {
  struct mirror_idct *idct = (struct mirror_idct *)(void *)cinfo->idct;
  const float k = 1.3870399f;  // sqrt(2) * cos(pi / 16), rounded up
  for (int ci = 0; ci < cinfo->num_components; ci++) {
    jpeg_component_info *compptr = &cinfo->comp_info[ci];
    if (compptr->component_index != ci || compptr->quant_table == NULL || idct->inverse_DCT[ci] == NULL)
      refuse(cinfo, "IDCT guard could not be installed");
    for (int v = 0; v < DCTSIZE; v++)
      for (int u = 0; u < DCTSIZE; u++) {
        ctx->quant[ci][v * DCTSIZE + u] = compptr->quant_table->quantval[v * DCTSIZE + u];
        ctx->weights[ci][v * DCTSIZE + u] = (float)compptr->quant_table->quantval[v * DCTSIZE + u] * (u ? k : 1.0f) * (v ? k : 1.0f);
      }
    ctx->idct[ci] = idct->inverse_DCT[ci];
    idct->inverse_DCT[ci] = guarded_idct;
  }
}

/** The accepted shapes: the ones proven byte-identical to the mozjpeg WASM decoder (jpegTurboNative.test.ts). */
static const char *unsupported(j_decompress_ptr cinfo) {
  if (cinfo->data_precision != 8) return "not an 8-bit JPEG";
  if (((const struct mirror_master *)(const void *)cinfo->master)->lossless) return "lossless JPEG not handled natively";
  if (cinfo->arith_code) return "arithmetic coding not handled natively";
  if (cinfo->image_width == 0 || cinfo->image_height == 0) return "bad JPEG size";
  if (cinfo->num_components == 1 && cinfo->jpeg_color_space == JCS_GRAYSCALE) return NULL;
  if (cinfo->num_components != 3 || (cinfo->jpeg_color_space != JCS_YCbCr && cinfo->jpeg_color_space != JCS_RGB))
    return "unsupported JPEG colour space";
  // libjpeg-turbo 3 upsamples 4:4:0 and 4:4:1 chroma with a newer fancy filter than mozjpeg; those and non-standard
  // factor spellings go to the fallback.
  if (cinfo->comp_info[1].h_samp_factor != 1 || cinfo->comp_info[1].v_samp_factor != 1
      || cinfo->comp_info[2].h_samp_factor != 1 || cinfo->comp_info[2].v_samp_factor != 1)
    return "chroma subsampling not handled natively";
  int h = cinfo->comp_info[0].h_samp_factor, v = cinfo->comp_info[0].v_samp_factor;
  if (!((h == 1 && v == 1) || (h == 2 && v == 1) || (h == 2 && v == 2) || (h == 4 && v == 1)))
    return "chroma subsampling not handled natively";
  return NULL;
}

static napi_value Decode(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc < 1) {
    napi_throw_type_error(env, NULL, "decode(bytes: Uint8Array)");
    return NULL;
  }
  bool is_typed = false;
  napi_is_typedarray(env, argv[0], &is_typed);
  if (!is_typed) {
    napi_throw_type_error(env, NULL, "decode(bytes: Uint8Array)");
    return NULL;
  }
  napi_typedarray_type type;
  size_t length = 0, offset = 0;
  void *src = NULL;
  napi_value src_buffer;
  if (napi_get_typedarray_info(env, argv[0], &type, &length, &src, &src_buffer, &offset) != napi_ok || type != napi_uint8_array) {
    napi_throw_type_error(env, NULL, "decode(bytes: Uint8Array)");
    return NULL;
  }
  if (length == 0 || src == NULL) {
    napi_throw_error(env, NULL, "empty JPEG");
    return NULL;
  }

  struct jpeg_decompress_struct cinfo;
  decode_ctx ctx;
  memset(&cinfo, 0, sizeof cinfo);
  memset(&ctx, 0, sizeof ctx);
  napi_value array_buffer = NULL;
  void *out = NULL;
  cinfo.err = jpeg_std_error(&ctx.pub);
  ctx.pub.error_exit = on_error_exit;
  ctx.pub.emit_message = on_emit_message;
  ctx.pub.output_message = on_output_message;
  cinfo.client_data = &ctx;
  if (setjmp(ctx.jump)) {
    jpeg_destroy_decompress(&cinfo);
    napi_throw_error(env, NULL, ctx.message[0] ? ctx.message : "JPEG decode failed");
    return NULL;
  }
  jpeg_create_decompress(&cinfo);
  cinfo.client_data = &ctx;
  struct mirror_inputctl *inputctl = (struct mirror_inputctl *)(void *)cinfo.inputctl;
  ctx.finish_input_pass = inputctl->finish_input_pass;
  inputctl->finish_input_pass = guarded_finish_input_pass;
  jpeg_mem_src(&cinfo, (const unsigned char *)src, (unsigned long)length);
  jpeg_read_header(&cinfo, TRUE);
  const char *why = unsupported(&cinfo);
  if (why) refuse(&cinfo, why);
  uint64_t width = cinfo.image_width, height = cinfo.image_height, out_len = width * height * 4u;
  if (out_len > (uint64_t)SIZE_MAX || width * 4u > (uint64_t)INT32_MAX) refuse(&cinfo, "JPEG too large");
  cinfo.out_color_space = JCS_EXT_RGBA;
  cinfo.dct_method = JDCT_ISLOW;
  cinfo.do_fancy_upsampling = TRUE;
  cinfo.scale_num = cinfo.scale_denom = 1;
  if (napi_create_arraybuffer(env, (size_t)out_len, &out, &array_buffer) != napi_ok || out == NULL)
    refuse(&cinfo, "could not allocate the RGBA buffer");
  jpeg_start_decompress(&cinfo);
  if (cinfo.output_width != width || cinfo.output_height != height || cinfo.output_components != 4)
    refuse(&cinfo, "unexpected output geometry");
  install_idct_guard(&cinfo, &ctx);
  size_t stride = (size_t)width * 4u;
  while (cinfo.output_scanline < cinfo.output_height) {
    JSAMPROW rows[16];
    JDIMENSION want = cinfo.output_height - cinfo.output_scanline;
    if (want > 16) want = 16;
    for (JDIMENSION r = 0; r < want; r++) rows[r] = (JSAMPROW)out + (size_t)(cinfo.output_scanline + r) * stride;
    if (jpeg_read_scanlines(&cinfo, rows, want) == 0) refuse(&cinfo, "no scanlines decoded");
  }
  jpeg_finish_decompress(&cinfo);
  // Proof that both guards ran on this file: a layout mismatch would otherwise pass every block unchecked.
  if (ctx.guarded_blocks < 1 || ctx.scans < 1) refuse(&cinfo, "guard did not run");
  jpeg_destroy_decompress(&cinfo);

  napi_value data, result, w, ht, blocks, c_blocks, scans;
  if (napi_create_typedarray(env, napi_uint8_array, (size_t)out_len, array_buffer, 0, &data) != napi_ok
      || napi_create_object(env, &result) != napi_ok
      || napi_create_int32(env, (int32_t)width, &w) != napi_ok
      || napi_create_int32(env, (int32_t)height, &ht) != napi_ok
      || napi_create_double(env, ctx.guarded_blocks, &blocks) != napi_ok
      || napi_create_double(env, ctx.c_idct_blocks, &c_blocks) != napi_ok
      || napi_create_int32(env, ctx.scans, &scans) != napi_ok
      || napi_set_named_property(env, result, "width", w) != napi_ok
      || napi_set_named_property(env, result, "height", ht) != napi_ok
      || napi_set_named_property(env, result, "data", data) != napi_ok
      || napi_set_named_property(env, result, "guardedBlocks", blocks) != napi_ok
      || napi_set_named_property(env, result, "cIdctBlocks", c_blocks) != napi_ok
      || napi_set_named_property(env, result, "scans", scans) != napi_ok) {
    napi_throw_error(env, NULL, "could not build the result");
    return NULL;
  }
  return result;
}

NAPI_MODULE_INIT() {
  napi_value fn, abi;
  napi_create_function(env, "decode", NAPI_AUTO_LENGTH, Decode, NULL, &fn);
  napi_set_named_property(env, exports, "decode", fn);
  napi_create_int32(env, TURBO_DECODE_ABI, &abi);
  napi_set_named_property(env, exports, "abi", abi);
  return exports;
}

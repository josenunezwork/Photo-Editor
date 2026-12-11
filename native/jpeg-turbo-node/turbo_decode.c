// JPEG -> straight RGBA8 decode over libjpeg-turbo 3 for the CLI/Method source decoder
// (scripts/marketplaceBatch/jpegTurboNative.ts loads it; jpegWasmDecode.ts falls back to mozjpeg WASM when it is absent
// or throws). Built by build.sh into .tmp/native/, never committed.
//
// The settings are what make it exact: the accurate integer IDCT (TJPARAM_FASTDCT=0; the fast one turned pure-white
// 255 into 254), fancy chroma upsampling (TJPARAM_FASTUPSAMPLE=0) and stop-on-warning, so a truncated or corrupt file
// throws instead of returning libjpeg's grey fill. Only 8-bit grey, YCbCr and RGB JPEGs are decoded; anything else
// throws so the caller's fallback decides.
//
// decode(bytes) returns { width, height, data } where data is a Uint8Array owning a fresh, ordinary (detachable)
// ArrayBuffer that libjpeg-turbo writes into directly: no second copy. `abi` lets the loader refuse a stale build.
#include <node_api.h>
#include <turbojpeg.h>
#include <stdint.h>

#define TURBO_DECODE_ABI 1

static napi_value fail(napi_env env, tjhandle h, const char *message) {
  napi_throw_error(env, NULL, message);
  if (h) tj3Destroy(h);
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
  if (length == 0 || src == NULL) return fail(env, NULL, "empty JPEG");

  tjhandle h = tj3Init(TJINIT_DECOMPRESS);
  if (!h) return fail(env, NULL, "tj3Init failed");
  if (tj3Set(h, TJPARAM_STOPONWARNING, 1) != 0 || tj3Set(h, TJPARAM_FASTDCT, 0) != 0 || tj3Set(h, TJPARAM_FASTUPSAMPLE, 0) != 0)
    return fail(env, h, "tj3Set failed");
  if (tj3DecompressHeader(h, (const unsigned char *)src, length) != 0) return fail(env, h, tj3GetErrorStr(h));

  int width = tj3Get(h, TJPARAM_JPEGWIDTH), height = tj3Get(h, TJPARAM_JPEGHEIGHT);
  int precision = tj3Get(h, TJPARAM_PRECISION), colorspace = tj3Get(h, TJPARAM_COLORSPACE);
  if (width <= 0 || height <= 0) return fail(env, h, "bad JPEG size");
  if (precision != 8) return fail(env, h, "not an 8-bit JPEG");
  if (colorspace != TJCS_GRAY && colorspace != TJCS_YCbCr && colorspace != TJCS_RGB) return fail(env, h, "unsupported JPEG colour space");
  // Only the shapes proven byte-identical to the mozjpeg WASM decoder (jpegTurboNative.test.ts). libjpeg-turbo 3
  // upsamples 4:4:0 and 4:4:1 chroma with a newer fancy filter than mozjpeg, and decodes arithmetic and lossless JPEGs
  // that the WASM decoder and jpeg-js refuse; those throw here so the caller's fallback keeps today's result.
  int subsamp = tj3Get(h, TJPARAM_SUBSAMP);
  if (subsamp != TJSAMP_444 && subsamp != TJSAMP_422 && subsamp != TJSAMP_420 && subsamp != TJSAMP_GRAY && subsamp != TJSAMP_411)
    return fail(env, h, "chroma subsampling not handled natively");
  if (tj3Get(h, TJPARAM_ARITHMETIC) != 0) return fail(env, h, "arithmetic coding not handled natively");
  if (tj3Get(h, TJPARAM_LOSSLESS) != 0) return fail(env, h, "lossless JPEG not handled natively");
  uint64_t out_len = (uint64_t)width * (uint64_t)height * 4u;
  if (out_len > (uint64_t)SIZE_MAX || (uint64_t)width * 4u > (uint64_t)INT32_MAX) return fail(env, h, "JPEG too large");

  void *out = NULL;
  napi_value array_buffer;
  if (napi_create_arraybuffer(env, (size_t)out_len, &out, &array_buffer) != napi_ok || out == NULL)
    return fail(env, h, "could not allocate the RGBA buffer");
  if (tj3Decompress8(h, (const unsigned char *)src, length, (unsigned char *)out, width * 4, TJPF_RGBA) != 0)
    return fail(env, h, tj3GetErrorStr(h));
  tj3Destroy(h);

  napi_value data, result, w, ht;
  if (napi_create_typedarray(env, napi_uint8_array, (size_t)out_len, array_buffer, 0, &data) != napi_ok
      || napi_create_object(env, &result) != napi_ok
      || napi_create_int32(env, width, &w) != napi_ok
      || napi_create_int32(env, height, &ht) != napi_ok
      || napi_set_named_property(env, result, "width", w) != napi_ok
      || napi_set_named_property(env, result, "height", ht) != napi_ok
      || napi_set_named_property(env, result, "data", data) != napi_ok)
    return fail(env, NULL, "could not build the result");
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

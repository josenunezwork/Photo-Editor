import modelUrl from '@/assets/models/fsrcnn-x4-160.tflite?url';
import { createLiteRtGeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleLiteRt';
import { browserUrl, loadWasmOnce, type LiteRtModule } from './localSegmentationRuntime';

export const upscaleGeneralImageOnDevice = createLiteRtGeneralImageUpscaler<import('@litertjs/core').Tensor>(async signal => {
  const url = new URL(modelUrl, document.baseURI);
  if (url.origin !== location.origin) throw new Error('The upscale model must be served by the editor.');
  const [module, response] = await Promise.all([
    import('@litertjs/core'),
    fetch(url, { signal, credentials: 'same-origin', cache: 'force-cache', redirect: 'error' }),
  ]);
  if (!response.ok) throw new Error('The bundled upscale model is unavailable.');
  await loadWasmOnce(module as unknown as LiteRtModule, browserUrl('litert-wasm/'));
  return { module, bytes: new Uint8Array(await response.arrayBuffer()) };
});

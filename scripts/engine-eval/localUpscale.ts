import { readFile } from 'node:fs/promises';
import { createLiteRtGeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleLiteRt';
import { loadLiteRtInNode } from '../marketplaceBatch/liteRtNode';

const model = new URL('../../src/assets/models/fsrcnn-x4-160.tflite', import.meta.url);
export const upscaleGeneralImageForEval = createLiteRtGeneralImageUpscaler(async signal => {
  const [module, bytes] = await Promise.all([loadLiteRtInNode(), readFile(model, { signal })]);
  return { module, bytes };
});

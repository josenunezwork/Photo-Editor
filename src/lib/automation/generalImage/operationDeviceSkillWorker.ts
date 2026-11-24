import { renderGeneralImageDeviceSkill, type GeneralImageDeviceSkillRender } from './operationDeviceSkill';

self.onmessage = (event: MessageEvent<GeneralImageDeviceSkillRender>) => {
  const result = renderGeneralImageDeviceSkill(event.data);
  self.postMessage(result, { transfer: result ? [result.image.data.buffer as ArrayBuffer] : [] });
};

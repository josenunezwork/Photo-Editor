import type { AutomationOpenImageDataUrlPayload } from './commands';

export function automationSourceImageMimeType(dataUrl: string): string {
  const match = /^data:(image\/(?:png|jpe?g|webp));base64,/i.exec(dataUrl);

  if (!match) {
    throw new Error('Automation source image must be a PNG, JPEG, or WebP data URL.');
  }

  return match[1].toLowerCase();
}

function automationSourceImageExtension(mimeType: string): string {
  return mimeType === 'image/png'
    ? 'png'
    : mimeType === 'image/webp'
      ? 'webp'
      : 'jpg';
}

export function automationSourceImageFileName(payload: AutomationOpenImageDataUrlPayload, mimeType: string): string {
  const fallback = 'OpenAI source image';
  const rawName = (payload.name ?? fallback).trim() || fallback;
  const safeName = rawName
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96) || fallback;

  return /\.(?:png|jpe?g|webp)$/i.test(safeName)
    ? safeName
    : safeName + '.' + automationSourceImageExtension(mimeType);
}

export async function automationSourceImageFileFromDataUrl(payload: AutomationOpenImageDataUrlPayload): Promise<File> {
  const mimeType = automationSourceImageMimeType(payload.dataUrl);
  const bytes = automationSourceImageBytes(payload.dataUrl);

  if (!automationSourceImageHasSignature(bytes, mimeType)) {
    throw new Error('Automation source image data URL could not be decoded.');
  }

  const buffer = new ArrayBuffer(bytes.byteLength);

  new Uint8Array(buffer).set(bytes);

  const blob = new Blob([buffer], { type: mimeType });
  const fileType = blob.type || mimeType;

  return new File([blob], automationSourceImageFileName(payload, fileType), { type: fileType });
}

function automationSourceImageBytes(dataUrl: string): Uint8Array {
  const commaIndex = dataUrl.indexOf(',');

  if (commaIndex < 0) {
    throw new Error('Automation source image data URL could not be decoded.');
  }

  const encoded = dataUrl.slice(commaIndex + 1).replace(/\s+/g, '');
  let binary = '';

  try {
    binary = atob(encoded);
  } catch {
    throw new Error('Automation source image data URL could not be decoded.');
  }

  if (binary.length === 0) {
    throw new Error('Automation source image data URL could not be decoded.');
  }

  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function automationSourceImageHasSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'image/png') {
    return bytes.length >= 8
      && bytes[0] === 0x89
      && bytes[1] === 0x50
      && bytes[2] === 0x4e
      && bytes[3] === 0x47
      && bytes[4] === 0x0d
      && bytes[5] === 0x0a
      && bytes[6] === 0x1a
      && bytes[7] === 0x0a;
  }

  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
    return bytes.length >= 3
      && bytes[0] === 0xff
      && bytes[1] === 0xd8
      && bytes[2] === 0xff;
  }

  if (mimeType === 'image/webp') {
    return bytes.length >= 12
      && bytes[0] === 0x52
      && bytes[1] === 0x49
      && bytes[2] === 0x46
      && bytes[3] === 0x46
      && bytes[8] === 0x57
      && bytes[9] === 0x45
      && bytes[10] === 0x42
      && bytes[11] === 0x50;
  }

  return false;
}

/** A canvas refusal already has a user-facing toast; callers use this to stop without duplicating it. */
export class AutomationImageOpenRefusal extends Error {
  constructor() { super('The image was not published.'); }
}

export function requireAutomationImagePublication(opened: boolean | void): asserts opened is true {
  if (opened !== true) throw new AutomationImageOpenRefusal();
}

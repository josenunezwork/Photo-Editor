import { keepCodeLogo } from '@/lib/vector/codeLogo';
import { CODE_LOGO_MAX_LENGTH, type VectorCodeLogo } from '@/model/VectorCode';

/** The longest side a logo is kept with: the largest whose file stays small enough for a project. */
const SIDES = [256, 192, 128, 96];

function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('The picture could not be read.'));
    reader.readAsDataURL(blob);
  });
}

/** A small copy of the picture for the middle of a code; null when it is no picture this browser can open. */
export async function readCodeLogo(file: Blob): Promise<VectorCodeLogo | null> {
  const address = URL.createObjectURL(file);
  try {
    // An image element, because it opens SVG files too.
    const picture = new Image();
    picture.src = address;
    await picture.decode();
    const { naturalHeight: height, naturalWidth: width } = picture;
    if (!(width / height >= 0.1 && width / height <= 10)) return null;
    for (const side of SIDES) {
      const scale = Math.min(1, side / Math.max(width, height));
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
      const context = canvas.getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const dataUrl = await asDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
      if (dataUrl.length > CODE_LOGO_MAX_LENGTH) continue;
      keepCodeLogo(dataUrl, canvas);
      return { dataUrl, ratio: width / height };
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(address);
  }
}

/** The logo of the first brand kit that has one; null when there is none or it cannot be opened. */
export async function readBrandLogo(): Promise<VectorCodeLogo | null> {
  const [{ readBrandKits }, { createBrandKitLogoStore }] = await Promise.all([
    import('@/lib/library/brandKitStore'), import('@/lib/library/brandKitLogoStore'),
  ]);
  const read = readBrandKits();
  const logo = read.status === 'ok' ? read.kits.map((kit) => kit.logo ?? kit.logoDark).find(Boolean) : undefined;
  const bytes = logo ? await createBrandKitLogoStore().read(logo) : null;
  return bytes ? readCodeLogo(new Blob([bytes], { type: 'image/png' })) : null;
}

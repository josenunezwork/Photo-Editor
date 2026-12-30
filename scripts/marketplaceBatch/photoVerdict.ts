import type { MarketplaceReportImage } from '@/lib/marketplace';

import type { PhotoVerdict } from '../catalogue/photoDamage';

export interface PhotoAnswer { readonly verdict: PhotoVerdict; readonly reason: string | null }

const PLAIN: Readonly<Record<string, string>> = {
  background: 'The backdrop is not clean white', fill: 'The product is not the usual size in the frame', size: 'The output size is wrong',
  aspect: 'The output shape is wrong', centre: 'The product is off center', halo: 'A rim of the old backdrop shows around the product',
  fringe: 'The edge of the product has a color cast', holes: 'Old backdrop may be left inside the product',
  backdropLeak: 'Old backdrop is left in a narrow gap', specks: 'Loose specks are left beside the product',
  components: 'The product is in more than one piece', debris: 'Loose parts are left beside the product', shadow: 'The shadow breaks the profile rule',
  drift: 'The product color changed', subjectArea: 'The product is too small', subjectVisible: 'Most of the cut-out is white',
  sourceFrame: 'The product touches the edge of the photo', enlargement: 'The photo was enlarged a lot',
  subjectContrast: 'The cut-out does not follow a clear edge', segmentation: 'The cut-out is uncertain',
};

const CUT_OUT: readonly (readonly [RegExp, string | null])[] = [
  [/^nonuniform-background/u, 'The backdrop is not plain enough to cut the product out'],
  [/^frame-or-/u, 'The product could not be told from the backdrop'],
  [/^(?:source retained|supply a reviewed matte|unsafe crop)/u, null],
  [/^subject-policy-/u, 'Not cut out, because --subject-policy asks for a mask of your own'],
  [/^qualified-local-model-failed/u, 'The cut-out model stopped on this photo'],
  [/^(?:local-model-no-mask|no mask candidate)/u, 'The cut-out model found no product'],
  [/^disconnected-subject/u, 'The cut-out is in more than one piece'],
  [/^thin-parts/u, 'The product has thin parts, and some may be missing'],
  [/^shadow-or-reflective/u, 'A shadow or a shiny part made the outline uncertain'],
  [/^interior-background/u, 'An area inside the product was taken for backdrop: check that nothing is missing there'],
  [/^edge-colou?r-not/u, 'The edge of the product may keep some color of the old backdrop'],
  [/^low-contrast/u, 'The product hardly stands out from the backdrop'],
  [/^the cutout touches the edge/u, PLAIN.sourceFrame!],
  [/^final matte/u, 'The cut-out does not look like a product'],
  [/^(?:source-unreadable|decode-failed|jpeg-no-frame|png-no-ihdr)/u, 'The file cannot be read as a photo: ask for it again'],
  [/^too-large/u, 'The photo has too many pixels for this command'],
  [/^unsupported-format/u, 'The file is not a JPEG, PNG or WebP photo'],
  [/^(?:cmyk|icc|colour-space|16-bit|jpeg-precision|heic)[a-z0-9-]*-(?:unsupported|unavailable|requires-browser)/u, 'The color format of the file cannot be read here: save it as an 8-bit sRGB JPEG or PNG'],
];

export function plainReasons(image: Pick<MarketplaceReportImage, 'error' | 'outputs' | 'segmentation'>, decided: string | null = null): string[] {
  const say = (reason: string) => {
    const found = CUT_OUT.find(([pattern]) => pattern.test(reason));
    return found ? found[1] : reason.charAt(0).toUpperCase() + reason.slice(1);
  };
  if (image.error !== null) return [say(image.error) ?? image.error];
  const cutOut = (image.segmentation?.reason ?? '').split('; ').filter(Boolean).map(say);
  const rules = image.outputs.flatMap(output => output.verdict.rules).filter(entry => entry.verdict !== 'pass');
  const checks = [...rules.filter(entry => entry.verdict === 'fail'), ...rules.filter(entry => entry.verdict !== 'fail')]
    .filter(entry => entry.rule !== 'segmentation' || !cutOut.length).map(entry => PLAIN[entry.rule] ?? entry.rule);
  return [...new Set([...decided?.split('; ') ?? [], ...checks, ...cutOut].filter(reason => reason !== null))];
}

export function photoAnswer(image: Pick<MarketplaceReportImage, 'error' | 'outputs' | 'segmentation'>, maskExpected = false): PhotoAnswer {
  if (image.error !== null) return { verdict: 'held', reason: image.error };
  if (!image.outputs.length) return { verdict: 'held', reason: 'No picture was made' };
  const rules = image.outputs.flatMap(output => output.verdict.rules);
  const say = (level: 'fail' | 'warn') => [...new Set(rules.filter(entry => entry.verdict === level)
    .map(entry => entry.rule === 'segmentation' && image.segmentation?.reason ? image.segmentation.reason : PLAIN[entry.rule] ?? entry.rule))];
  const failed = say('fail'), warned = say('warn');
  if (maskExpected && image.segmentation?.route !== 'mask-dir') (failed.length ? failed : warned).unshift('No mask was found for this photo, so the tool made its own cut-out');
  if (failed.length) return { verdict: 'held', reason: failed.join('; ') };
  return warned.length ? { verdict: 'look', reason: warned.join('; ') } : { verdict: 'pass', reason: null };
}

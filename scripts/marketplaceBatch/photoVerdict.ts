// One plain answer per photo from the checker's rules: pass (use it), look (a person should see it) or held (do not use).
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

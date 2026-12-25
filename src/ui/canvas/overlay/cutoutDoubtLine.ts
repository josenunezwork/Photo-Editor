import type { CutoutDoubt } from '@/tools/paint/cutoutMend';

/** One line that says what the app doubts, and what to do about it on the photo. */
export function cutoutDoubtLine(doubt: CutoutDoubt): string {
  switch (doubt.kind) {
    case 'parts': return `${doubt.count.toLocaleString()} separate parts were found. Click the product you mean.`;
    case 'several': return 'More than one product was found. Click the one you mean.';
    case 'nothing': return 'No product was found. Click it, or paint it in.';
    case 'all': return 'Almost the whole photo is kept. Brush away the background.';
    case 'little': return 'Very little is kept. Brush over what is missing.';
    case 'edge': return 'The cut-out runs off the edge of the photo. Check that side.';
    case 'unsure': return 'This cut-out may be wrong. Check its edge.';
  }
}

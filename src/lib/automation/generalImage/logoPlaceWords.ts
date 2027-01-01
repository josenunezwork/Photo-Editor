import type { LogoPlace } from './methodLocalLogoSigns';

const AT: Readonly<Record<LogoPlace['at'], string>> = {
  'top-left': 'at the upper left', top: 'at the top', 'top-right': 'at the upper right', left: 'at the left', middle: 'in the middle', right: 'at the right',
  'bottom-left': 'at the lower left', bottom: 'at the bottom', 'bottom-right': 'at the lower right',
};

/** A stored receipt may be from another version. */
export function isLogoPlace(value: unknown): value is LogoPlace {
  const { near, at } = (value ?? {}) as { readonly near?: unknown; readonly at?: unknown };
  return typeof at === 'string' && Object.hasOwn(AT, at) && (near === 'background' || near === 'beside' || near === 'over' || near === 'outline');
}

/** What holds a photo as `logo-uncertain`, and where to look. Nobody can tell a faint logo from a scrap by its strokes, so the words name both. */
export function logoPlaceWords({ near, at }: LogoPlace): string {
  const where = AT[at];
  if (near === 'over') return `Something like a logo or a label lies over the edge of the product, ${where}. It may also be a part of the product itself.`;
  if (near === 'beside') return `Something lies right beside the product, ${where}: a logo, a scrap, a shadow, or a part of the product that the outline left out.`;
  if (near === 'outline') return `A piece of the outline ${where} floats or hangs on by a thread: a logo, a bit of background, or a part of the product that is only half in it.`;
  return `Something shows on the background ${where}: a logo, a mark on the backdrop or a shadow.`;
}

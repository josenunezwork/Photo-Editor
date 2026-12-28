import type { SetMatchTrait } from '@/lib/automation/agent/creativePartner/setMatchWords';
import { countNoun } from '@/lib/shell/copyFormat';
import type { LeftOutKind } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMatch';
import { onlySoManyPhotosHere, photoNameList } from '@/ui/projects/photoNameList';

const WHY: Partial<Record<LeftOutKind, (many: boolean) => string>> = {
  scene: many => `${many ? 'have' : 'has'} a busy background`,
  pale: many => `with more light ${many ? 'their' : 'its'} pale parts would turn plain white`,
  text: many => `${many ? 'they are pages' : 'it is a page'} of text`,
  cropped: many => `${many ? 'are' : 'is'} cut off by the edge, so the size stays`,
  'product-color': many => `${many ? 'keep their' : 'keeps its'} own light and color, so check ${many ? 'them' : 'it'} if the light was tinted`,
};

export const SET_MATCH_COPY = {
  /** The drafts' name on the grid and in History. */
  label: 'Match the set',
  button: (count: number) => `Match ${count === 1 ? '1 Photo' : `All ${count.toLocaleString('en-US')}`}`,
  /** What a match may change, said before anything is pressed or kept: more than the light a person may think of. */
  changes: (wants: ReadonlySet<SetMatchTrait>) => {
    const parts = [...wants.has('light') ? ['light', 'color'] : [], ...wants.has('background') ? ['background'] : [], ...wants.has('size') ? ['size', 'position'] : []];
    return `This can change each photo’s ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}` : parts[0]!}.`;
  },
  /** Which photos were not matched, and why; empty when none was left out. */
  leftOut: (photos: readonly { readonly title: string; readonly kind: LeftOutKind }[]) => [...new Set(photos.map(photo => WHY[photo.kind] ? photo.kind : null))].map(kind => {
    const titles = photos.filter(photo => (WHY[photo.kind] ? photo.kind : null) === kind).map(photo => photo.title), many = titles.length > 1;
    return kind === 'text' ? `${photoNameList(titles)} ${many ? 'were' : 'was'} left alone: ${WHY.text!(many)}.`
      : kind === 'pale' ? `${photoNameList(titles)} ${many ? 'stay' : 'stays'} darker than the others: ${WHY.pale!(many)}.`
      : kind === 'cropped' || kind === 'product-color' ? `${photoNameList(titles)} ${WHY[kind]!(many)}.`
      : `${photoNameList(titles)} ${many ? 'were' : 'was'} left alone: ${many ? 'they' : 'it'} ${kind ? WHY[kind]!(many) : `${many ? 'are' : 'is'} too far off to match safely`}.`;
  }).join(' '),
  later: (count: number) => count > 0 ? `Ask again for the other ${countNoun(count, 'photo')}.` : '',
  /** Photos that could not be opened or measured. */
  unread: (count: number) => count > 0 ? `${countNoun(count, 'photo')} could not be read, so nothing was changed there.` : '',
  fewRead: (read: number, total: number) => `Only ${read} of ${countNoun(total, 'photo')} could be read, too few to compare. Nothing was changed.`,
  alike: 'These photos already look alike.',
  few: 'A set needs four photos or more. For fewer, name the one to follow: “match them to the first photo”.',
  mixed: 'These photos stand on different backgrounds, so there is no one look to match. Name one to follow by its number, such as “match them to photo 3”, or ask for “white background” first.',
  mixedPattern: 'That photo has a busy background, so the others cannot follow it. Name the number of one on a plain background.',
  noPattern: onlySoManyPhotosHere,
  failed: 'The photos could not be measured. Nothing was changed.',
} as const;

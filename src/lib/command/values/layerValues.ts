import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { readPlace } from './places';

/** Layers told by where they lie, and what a sentence sets on one: "the second layer from the top", "logo at 40%". */

type Page = Pick<Document, 'layers'>;
const ORDINALS: Readonly<Record<string, number>> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5 };
const NTH = `(${Object.keys(ORDINALS).join('|')})`;

/** The same sentence with the layer's own name in it; unchanged when no such layer is there. */
export function withLayerNames({ layers }: Page, sentence: string): string {
  const fromTop = [...layers].reverse(), named = (layer: Layer | undefined, said: string) => (layer ? `the ${layer.name.toLowerCase()} layer` : said);
  return sentence
    .replace(new RegExp(`\\bthe ${NTH} (?:layer|one)(?: (?:from|counted from|at) the (top|bottom)| down)\\b`, 'gu'), (said, nth: string, end?: string) => named(end === 'bottom' ? layers[ORDINALS[nth]! - 1] : fromTop[ORDINALS[nth]! - 1], said))
    .replace(/\bthe (top|topmost|uppermost|bottom|lowest|bottommost) layer\b/gu, (said, end: string) => named(/^(?:top|upper)/u.test(end) ? fromTop[0] : layers[0], said))
    .replace(/\bthe layer (?:with|of|that has|that shows) (?:the |my |a )?([\p{L}\d]+)\b/gu, (said, thing: string) => (layers.some(({ name }) => name.toLowerCase().includes(thing)) ? `the ${thing} layer` : said))
    .replace(/\bthe layer (?:right |directly |just )?(behind|below|under|beneath|above|over) (?:the |my )?(.+?)(?: layer)?(?= (?:should|to|by|at|away|invisible)\b|$)/gu, (said, way: string, name: string) => {
      const at = layers.findIndex(layer => layer.name.toLowerCase() === name);
      return at < 0 ? said : named(layers[at + (/above|over/u.test(way) ? 1 : -1)], said);
    });
}

export interface LayerWish { readonly name: string; readonly id: string; readonly title: (name: string) => string }
const OPACITY = String.raw`(?:opacity|opaque|transparent|transparency|see[- ]through)`;
const WISHES: readonly (readonly [RegExp, string, (name: string) => string])[] = [
  [new RegExp(`^(?:set|change|make|reduce|lower|raise|bring|turn|put|have) (?:(?:down|up) )?(?:the )?opacity of (?:the |my |our )?(.+?) (?:down |up )?(?:to|at|by) .*\\d`, 'u'), 'editor.layer.set-opacity', name => `Set Opacity of ${name}`],
  [new RegExp(`^(?:(?:set|make|have|turn|put|show) )?(?:the |my |our )?(.+?) (?:to |at |by |only |just |be |about |with )*\\d[\\d.]*% ${OPACITY}\\b`, 'u'), 'editor.layer.set-opacity', name => `Set Opacity of ${name}`],
  [new RegExp(`^(?:(?:set|make|change) )?(?:the |my |our )?(.+?)(?:'s)? opacity (?:to |at )?\\d`, 'u'), 'editor.layer.set-opacity', name => `Set Opacity of ${name}`],
  [/^fade (?:the |my |our )?(.+?) (?:down )?(?:to|at) \d[\d.]*%$/u, 'editor.layer.set-opacity', name => `Set Opacity of ${name}`],
];
const WHOLE_NAMES = /^(?:it|this|that|(?:this |the |active |current )?layer|opacity|photo|picture|image)$/u;

/** What a sentence sets on a layer it names first or in the middle; the caller looks whether there is such a layer. */
export function readLayerWish(text: string): LayerWish | null {
  for (const [pattern, id, title] of WISHES) {
    const name = pattern.exec(text)?.[1]?.replace(/ layer$/u, '');
    if (name && !WHOLE_NAMES.test(name)) return { name, id, title };
  }
  return null;
}

/** "Logo to the top right corner", "the logo put it down in the left corner": the same with its verb in front. */
export function withVerbFirst(text: string): string {
  const place = readPlace(text);
  if (!place || /^(?:move|put|place|snap|align|center|centre|bring|send|push|shift|have|write|add|select|crop|cut|make|text)\b/u.test(text)) return text;
  const name = /^(?:the |my |our )?([\p{L}\d ]+?)(?:,)? (?:(?:put|move|place|set) it )?(?:down |up |to |in |into |at |on |goes |should go |should be |belongs )*$/u.exec(text.slice(0, text.indexOf(place.said)).replace(/\s*$/u, ' '))?.[1];
  return name && text.trimEnd().endsWith(place.said) ? `move the ${name} to the ${place.name}${place.name.includes(' ') ? ' corner' : ''}` : text;
}

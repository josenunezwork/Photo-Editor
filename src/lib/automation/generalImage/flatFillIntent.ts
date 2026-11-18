export type GeneralImageFlatFillIntent = 'not-intended' | 'intended' | 'unknown';

const PHOTO = '(?:(?:the |this |my )?(?:whole |entire )?(?:image|photo|picture)|it)';
const FILL_TARGET = `(?:${PHOTO}|everything|(?:the |this |my )?(?:whole |entire )?(?:background|backdrop|canvas|frame|selection))`;
const COLOUR = '(?:(?:light |dark |bright |pale )?(?:black|white|grey|gray|red|orange|yellow|green|blue|purple|pink|brown|beige|ivory|cream|navy|teal|cyan|magenta)|#[a-f0-9]{3}(?:[a-f0-9]{3})?)';
const FLAT_COLOUR = `(?:${COLOUR}|(?:a )?(?:flat|solid|single|uniform) (?:${COLOUR}|colou?r))`;
const FILL_REQUEST = new RegExp(`^(?:${[
  `fill(?: ${FILL_TARGET})? (?:with |in )?${FLAT_COLOUR}`,
  `(?:make|paint|replace|turn|change|set) ${FILL_TARGET} (?:with |in |into |to )?${FLAT_COLOUR}`,
  `(?:use )?(?:a )?(?:solid |flat |uniform )?${COLOUR} (?:card|background|backdrop)`,
  `(?:a )?(?:flat|solid|single|uniform) colou?r(?: (?:card|background|backdrop))?`,
].join('|')})$`);

const NON_FILL_EDIT = new RegExp(`^(?:${[
  `(?:tint|sharpen|brighten|darken|crop|straighten|retouch|denoise|desaturate|upscale)(?: ${PHOTO}| the (?:source|subject))?`,
  `make ${PHOTO} (?:warmer|cooler|brighter|darker|sharper|black and white|gr[ae]yscale)`,
  `(?:make a|convert ${PHOTO} to) black and white(?: photo)?`,
  '(?:remove|blur) (?:the )?(?:background|backdrop)',
  '(?:adjust|increase|improve|enhance|reduce|lower) (?:the )?(?:contrast|saturation|sharpness|brightness|exposure)',
].join('|')})$`);

/** A blank can be refused only when all available prompts clearly describe edits other than a fill. */
export function generalImageFlatFillIntentOf(prompt: string, ...context: string[]): GeneralImageFlatFillIntent {
  let intended = false;
  for (const text of [prompt, ...context]) {
    const request = text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(/^please,? |,? please$/g, '');
    if (FILL_REQUEST.test(request)) intended = true;
    // An ASCII-only prompt can still be in another language. Require a recognised English edit before refusing it.
    else if (!NON_FILL_EDIT.test(request)) return 'unknown';
  }
  return intended ? 'intended' : 'not-intended';
}

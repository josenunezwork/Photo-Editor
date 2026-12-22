import { describe, expect, it } from 'vitest';
import { reviseHandBuiltLook, type HandBuiltLookRevision } from './handBuiltLookWords';
import { HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, handBuiltSizeIssue, validHandBuiltBackground,
  type HandBuiltMethodSettings } from './projectMethodHandBuilt';

const base: HandBuiltMethodSettings = { name: '', request: '', margin: 0.29, background: '#ffffff', shadow: 'keep',
  size: { width: 1600, height: 1600 } };
const photoSize = { width: 4000, height: 3000 };
const revise = (words: string, settings: HandBuiltMethodSettings = base, size: typeof photoSize | null = photoSize) =>
  reviseHandBuiltLook({ words, settings, photoSize: size ?? undefined });
const change = (result: HandBuiltLookRevision) => {
  if (result.kind !== 'change') throw new Error(`expected a change, got ${result.kind}: ${result.reply}`);
  return result;
};

type Expect = Partial<Pick<HandBuiltMethodSettings, 'background' | 'margin' | 'shadow' | 'size'>> & { logos?: 'keep' | 'remove' };

// Each phrasing and the settings it must give, from `base` (white, 29% margin, photo's own shadow, 1600 x 1600).
const CHANGES: readonly (readonly [string, Expect])[] = [
  // Background
  ['light grey', { background: '#f2f2f2' }],
  ['light gray', { background: '#f2f2f2' }],
  ['light gray', { background: '#f2f2f2' }],
  ['Light Grey background please', { background: '#f2f2f2' }],
  ['make the background light grey', { background: '#f2f2f2' }],
  ['lighter grey', { background: '#f2f2f2' }],
  ['darker grey', { background: '#d9d9d9' }],
  ['grey', { background: '#d9d9d9' }],
  ['gray backdrop', { background: '#d9d9d9' }],
  ['dark grey background', { background: '#808080' }],
  ['off-white', { background: '#faf9f6' }],
  ['off white background', { background: '#faf9f6' }],
  ['cream colour', { background: '#f5f0e1' }],
  ['beige color', { background: '#f5f5dc' }],
  ['black background', { background: '#000000' }],
  ['background #eeeeee', { background: '#eeeeee' }],
  ['#F0F0F0', { background: '#f0f0f0' }],
  ['use #abc as the background', { background: '#aabbcc' }],
  ['darker background', { background: '#f2f2f2' }],
  ['slightly lighter grey', { background: '#f2f2f2' }],
  // Room
  ['a bit more room', { margin: 0.34 }],
  ['more room', { margin: 0.34 }],
  ['a little more space around the product', { margin: 0.34 }],
  ['a lot more room', { margin: 0.39 }],
  ['much more margin', { margin: 0.39 }],
  ['less room', { margin: 0.24 }],
  ['a bit less padding', { margin: 0.24 }],
  ['way less margin', { margin: 0.19 }],
  ['tighter margins', { margin: 0.24 }],
  ['bigger product', { margin: 0.24 }],
  ['make the product larger', { margin: 0.24 }],
  ['smaller product', { margin: 0.34 }],
  ['zoom out', { margin: 0.34 }],
  ['fill the frame', { margin: 0.24 }],
  ['margin 20%', { margin: 0.2 }],
  ['20% margin', { margin: 0.2 }],
  ['margin to 12.5 percent', { margin: 0.125 }],
  ['set the margins to 30 per cent', { margin: 0.3 }],
  ['room 15', { margin: 0.15 }],
  ['10% more room', { margin: 0.39 }],
  ['more room by 3%', { margin: 0.32 }],
  ['increase the margin to 40%', { margin: 0.4 }],
  ['margin 60%', { margin: 0.45 }],
  ['margin 1%', { margin: 0.05 }],
  // Shadow
  ['soft shadow', { shadow: 'add' }],
  ['add a soft shadow', { shadow: 'add' }],
  ['add shadow', { shadow: 'add' }],
  ['remove the shadow', { shadow: 'remove' }],
  ['no shadow', { shadow: 'remove' }],
  ['get rid of the shadows', { shadow: 'remove' }],
  // Size
  ['square 2000', { size: { width: 2000, height: 2000 } }],
  ['2000 square', { size: { width: 2000, height: 2000 } }],
  ['2000px square', { size: { width: 2000, height: 2000 } }],
  ['2k square', { size: { width: 2000, height: 2000 } }],
  ['1600 by 2000', { size: { width: 1600, height: 2000 } }],
  ['1600x2000', { size: { width: 1600, height: 2000 } }],
  ['1200 × 800 px', { size: { width: 1200, height: 800 } }],
  ['size 3000 x 3000', { size: { width: 3000, height: 3000 } }],
  ['portrait', { size: { width: 1600, height: 2000 } }],
  ['landscape', { size: { width: 2000, height: 1600 } }],
  ['original size', { size: photoSize }],
  ['keep the original size', { size: photoSize }],
  ["don't resize", { size: photoSize }],
  // Logos
  ['remove the logos', { logos: 'remove' }],
  ['no watermarks', { logos: 'remove' }],
  ['take out the corner logo', { logos: 'remove' }],
  // Combined
  ['lighter grey and a bit more room, square 2000', { background: '#f2f2f2', margin: 0.34, size: { width: 2000, height: 2000 } }],
  ['white background with a soft shadow', { background: '#ffffff', shadow: 'add' }],
  ['light grey, less room and no shadow', { background: '#f2f2f2', margin: 0.24, shadow: 'remove' }],
  ['grey background; margin 10%; portrait', { background: '#d9d9d9', margin: 0.1, size: { width: 1600, height: 2000 } }],
  ['a bit more room then a bit more room', { margin: 0.39 }],
  ['soft shadow plus remove logos', { shadow: 'add', logos: 'remove' }],
  ['Square 1600 by 1600 & #f2f2f2.', { background: '#f2f2f2' }],
];

describe('reviseHandBuiltLook', () => {
  it.each(CHANGES)('%s', (words, expected) => {
    const result = change(revise(words));
    const { logos, ...rest } = expected;
    expect(result.settings).toMatchObject(rest);
    if (logos) expect(result.settings.logos).toEqual({ policy: logos });
    expect(result.reply).not.toMatch(/Did not understand/);
  });

  it('names each change before → after in one line', () => {
    expect(change(revise('lighter grey and a bit more room, square 2000')).reply)
      .toBe('Background white → light gray, size 1600 × 1600 px → 2000 × 2000 px, margin 29% → 34%.');
    expect(change(revise('soft shadow')).reply).toBe("Shadow photo's own → soft.");
    expect(change(revise('remove logos')).reply).toBe('Corner logos kept → removed.');
    expect(change(revise('original size')).reply).toBe('Size 1600 × 1600 px → original (4000 × 3000 px).');
  });

  it('says when the margin hit the end of its range', () => {
    expect(change(revise('margin 60%')).reply).toBe('Margin 29% → 45%. Margin stops at 45%, the most it goes.');
    expect(change(revise('a lot more room', { ...base, margin: 0.4 })).reply).toBe('Margin 40% → 45%. Margin stops at 45%, the most it goes.');
    const atEnd = revise('more room', { ...base, margin: 0.45 });
    expect(atEnd).toMatchObject({ kind: 'refusal', reply: 'Margin is already 45%, the most it goes.' });
    expect(revise('less room', { ...base, margin: 0.05 })).toMatchObject({ kind: 'refusal', reply: 'Margin is already 5%, the least it goes.' });
  });

  it('turns the added shadow off and keeps the photo\'s own', () => {
    const shadowed = { ...base, shadow: 'add' as const };
    expect(change(revise('no soft shadow', shadowed)).settings.shadow).toBe('keep');
    expect(change(revise('turn off the soft shadow', shadowed)).settings.shadow).toBe('keep');
    expect(change(revise("keep the photo's own shadow", shadowed)).settings.shadow).toBe('keep');
    expect(change(revise('original shadow', shadowed)).settings.shadow).toBe('keep');
    expect(change(revise('keep the logos', { ...base, logos: { policy: 'remove' } })).settings.logos).toEqual({ policy: 'keep' });
  });

  it('goes back to white', () => {
    expect(change(revise('white background', { ...base, background: '#d9d9d9' })).reply).toBe('Background gray → white.');
    expect(change(revise('pure white', { ...base, background: '#f2f2f2' })).settings.background).toBe('#ffffff');
  });

  it('reads UK and US spellings as the same request', () => {
    const grey = { ...base, background: '#d9d9d9' };
    for (const [uk, us] of [['product centred, light grey background', 'product centered, light gray background'],
      ['colour the background white', 'color the background white']] as const) {
      expect(revise(us, grey)).toEqual(revise(uk, grey));
      expect(change(revise(us, grey)).settings.background).toMatch(/^#f/);
    }
  });

  it('steps along the greys and says when there is no lighter one', () => {
    expect(change(revise('lighter grey', { ...base, background: '#d9d9d9' })).settings.background).toBe('#e6e6e6');
    expect(change(revise('darker grey', { ...base, background: '#d9d9d9' })).settings.background).toBe('#bfbfbf');
    expect(revise('lighter grey', { ...base, background: '#f2f2f2' })).toMatchObject({ kind: 'refusal', reply: 'That is already the lightest gray.' });
    expect(change(revise('lighter background', { ...base, background: '#f2f2f2' })).settings.background).toBe('#ffffff');
    expect(change(revise('darker background', { ...base, background: '#2f6fd6' })).settings.background).toBe('#2353a1');
  });

  it('applies what it understood and names what it did not', () => {
    const result = change(revise('light grey and make it pop'));
    expect(result.settings.background).toBe('#f2f2f2');
    expect(result.reply).toBe('Background white → light gray. Skipped “make it pop”.');
    expect(change(revise('more room, transparent background')).reply)
      .toBe('Margin 29% → 34%. A see-through background is not possible: the look needs a solid color such as white.');
  });

  it('never says "Did not understand" when a change was applied, and names only the words it skipped', () => {
    // The live example: a change applied and filler words read as a request.
    const live = change(revise('a little more room around each product'));
    expect(live.settings.margin).toBe(0.34);
    expect(live.reply).toBe('Margin 29% → 34%.');
    for (const words of ['a little more room around every item', 'slightly more space around each of the products',
      'a bit more room per product', 'light grey behind each product']) {
      expect(change(revise(words)).reply, words).not.toMatch(/Did not understand|Skipped/);
    }
    // Something taken from the clause: only the leftover word is named, not the whole clause.
    const partial = change(revise('light grey background behind the shiny product'));
    expect(partial.reply).toBe('Background white → light gray. Skipped “shiny”.');
    expect(partial.notes).toEqual(['Skipped “shiny”.']);
  });

  it('reads context words as filler only beside a request the clause made', () => {
    for (const words of ['make it round', 'round photos', 'one product per shot', 'each item']) {
      const result = revise(words);
      expect(result.kind, words).toBe('refusal');
      expect(result.reply, words).toMatch(/^Did not understand/);
    }
  });

  it('reads a change back in short parts', () => {
    const typed = change(revise('light grey background, a bit more room, soft shadow'));
    expect(typed.understood).toBe('Light gray background · more room · soft shadow');
    expect(change(revise('white background with less room and no shadow', { ...base, background: '#f2f2f2' })).understood)
      .toBe('White background · less room · no shadow');
    expect(change(revise('original size, remove the logos')).understood).toBe('Original size · corner logos removed');
    expect(change(revise('square 2000')).understood).toBe('2000 × 2000 px');
  });

  const REFUSALS: readonly (readonly [string, RegExp])[] = [
    ['make it pop', /^Did not understand “make it pop”\. You can change the background/],
    ['transparent background', /^A see-through background is not possible/],
    ['no background', /^A see-through background is not possible/],
    ['see-through', /^A see-through background is not possible/],
    ['remove the reflection', /^Did not understand “remove the reflection”/],
    ['background', /^Did not understand “background”/],
    ['brighter', /^Did not understand “brighter”/],
    ['replace the logo', /^Replacing logos needs a logo file/],
    ['margin 40px', /^Margin is a share of the picture, not pixels/],
    ['20000 x 20000', /^Each side can be from 1 to 16,384 px\./],
    ['16000 by 16000', /^That size is too large to make on this device\./],
    ['white background', /^Nothing to change: the look already has that\.$/],
    ['square 1600', /^Nothing to change/],
    ['', /^You can change the background/],
    ['   ', /^You can change the background/],
  ];
  it.each(REFUSALS)('refuses %j', (words, reply) => {
    const result = revise(words);
    expect(result.kind).toBe('refusal');
    expect(result.reply).toMatch(reply);
    if (result.kind === 'refusal') expect(result.suggestions.length).toBeLessThanOrEqual(3);
  });

  it('refuses the original size when the photos\' size is unknown', () => {
    expect(revise('original size', base, null)).toMatchObject({ kind: 'refusal', reply: "The photos' own size is not known yet." });
  });

  it.each(['undo', 'Undo that', 'go back', 'revert', 'put it back'])('recognises %j as undo', words => {
    expect(revise(words).kind).toBe('undo');
  });

  it('offers suggestions that are each understood as written', () => {
    for (const settings of [base, { ...base, background: '#f2f2f2', shadow: 'add' as const, margin: 0.45 }]) {
      const refusal = revise('make it pop', settings);
      if (refusal.kind !== 'refusal') throw new Error('expected a refusal');
      expect(refusal.suggestions).toHaveLength(3);
      for (const words of refusal.suggestions) expect(revise(words, settings).kind).toBe('change');
    }
  });

  it('keeps settings it was not asked about', () => {
    const settings: HandBuiltMethodSettings = { ...base, name: 'Shop', request: 'Consistent', maxEnlargement: 1.5, whenTooSmall: 'keep-size',
      anchorClipped: true, logos: { policy: 'remove' } };
    const result = change(revise('light grey', settings));
    expect(result.settings).toEqual({ ...settings, background: '#f2f2f2' });
    expect(result.changed).toEqual(['background']);
    expect(result.followsPhotos).toBe(false);
    expect(change(revise('original size', settings)).followsPhotos).toBe(true);
  });

  it('gives always-valid settings for any mix of phrasings (seeded property test)', () => {
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
    const pieces = [...CHANGES.map(([words]) => words), ...REFUSALS.map(([words]) => words), 'margin 999%', 'margin 0%', 'square 99999',
      '0 x 0', '#12345', 'lighter', 'a lot less room', 'darker grey'];
    const joins = [', ', ' and ', ' with ', '; ', ' then ', '. '];
    for (let run = 0; run < 400; run++) {
      const settings: HandBuiltMethodSettings = { ...base, margin: pick([0.05, 0.075, 0.29, 0.45]), background: pick(['#ffffff', '#f2f2f2', '#2f6fd6', '#000000']),
        shadow: pick(['keep', 'remove', 'add'] as const), size: pick([{ width: 1600, height: 1600 }, { width: 4000, height: 3000 }]) };
      const words = Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(pieces)).join(pick(joins));
      const first = revise(words, settings);
      expect(revise(words, settings)).toEqual(first);
      expect(first.reply.length).toBeGreaterThan(0);
      if (first.kind !== 'change') continue;
      expect(first.reply).not.toMatch(/Did not understand/);
      expect(first.understood.length).toBeGreaterThan(0);
      const out = first.settings;
      expect(validHandBuiltBackground(out.background)).toBe(true);
      expect(handBuiltSizeIssue(out.size!)).toBeNull();
      expect(out.margin).toBeGreaterThanOrEqual(HAND_BUILT_MIN_MARGIN);
      expect(out.margin).toBeLessThanOrEqual(HAND_BUILT_MAX_MARGIN);
      expect(['keep', 'remove', 'add']).toContain(out.shadow);
      expect(first.changed.length).toBeGreaterThan(0);
    }
  });
});

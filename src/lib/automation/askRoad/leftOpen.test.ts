import { expect, it } from 'vitest';

import type { ProgramBoxAnew, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { isSetAnew } from '@/lib/automation/programBox/kit/setAnew';

import { asksForItsOldPlace, leavesPlaceOpen, setAnewSaid } from './leftOpen';

/** Nothing is asked for but a plain new ground, with the words that name the thing. */
const OPEN: readonly (readonly [wish: string, named: string])[] = [
  ['Put it on a plain light ground.', ''], ['Put the mug on a plain white background, please.', 'the mug'], ['The shoe on a light pink background, #F3D9D8.', 'the shoe'], ['On white', ''], ['White background please', ''], ['The red shoe on light gray', 'the red shoe'],
  ['Could you give our lamp a clean beige background?', 'our lamp'], ['The jar on a clean cream backdrop, with a soft shadow below it.', 'the jar'], ['Put the jar on white for our shop', 'the jar'], ['Change the background to white.', ''], ['Cut out the shoe and put it on white', 'the shoe'], ['Plain sage ground instead of the wooden table, thanks!', ''],
  ['Stell die Tasse bitte auf einen schlichten weißen Hintergrund.', 'die tasse'], ['Die Lampe auf hellgrauem Grund', 'die lampe'], ['Weißer Hintergrund, bitte', ''], ['Kannst du den Stuhl auf einen cremefarbenen Hintergrund stellen?', 'den stuhl'], ['Der Becher auf Weiß, mit weichem Schatten', 'der becher'],
  ['Pon la taza sobre un fondo blanco liso, por favor.', 'la taza'], ['Fondo blanco', ''], ['¿Puedes poner el bolso sobre fondo beige?', 'el bolso'], ['Cambia el fondo a blanco', ''],
  ['Mets la tasse sur un fond blanc uni, s’il te plaît.', 'la tasse'], ['Fond gris clair', ''], ['La lampe sur fond crème avec une ombre douce', 'la lampe'], ['Pourriez-vous mettre le sac sur un fond blanc ?', 'le sac'],
];
/** As open as those, and held back all the same: two words are not known, and whether the second is of the name nobody can tell without knowing it. */
const DEAR = ['Put the coffee mug on white', 'Can you put our wide-brim hat on light gray?', 'The jar with its lid on a clean cream backdrop', 'Put the small jar on white', 'Put this #F2F2F0 behind the chair'];
/** Something more is asked for, or meant to hold. */
const STAYS = [
  'Put it on white, the same size.', 'White background, no other changes', 'White ground, nothing else.', 'On white with 80 px of padding', 'White background, product at 85 %', 'Only change the background to white', 'Just swap the background for white', 'Put the mug on white and keep it where it is',
  'Put the mug smaller on white', 'The mug centered on a white background', 'Put the mug on the left of a white background', 'White background, leave some room for a headline', 'White background, do not move it', "On white, don't touch the product", 'White background, 1200 x 1200', 'On sage, 4:5',
  'Put it on a wooden table', 'Put the cup beside the jar on white', 'On white, a bit brighter', 'White background and a red mug', 'White background with our name above it', 'Put it on white for an Instagram story', 'White background, airy', 'The bottle far away on a pale ground',
  'Put it on a plain white background, exactly as I shot it', 'A white background, and take the spoon away', 'White background. It should fill the picture.', 'The mug with more air around it on white', 'Put the mug on white\nkeep its size and place', 'Transparent background', 'Make the mug white', 'Blur the background', 'A touch brighter', 'Put the mug on white, rotated a little', 'White background but respect the composition', 'The product modest in scale on white',
  'Weißer Hintergrund, sonst alles so lassen', 'Tausche nur den Hintergrund gegen Weiß', 'Die Tasse etwas größer auf weißem Grund', 'Die Tasse mittig auf Weiß', 'Auf weißem Grund, gleiche Größe', 'Weißer Hintergrund mit viel Rand', 'Die Tasse auf weißem Hintergrund, nicht verschieben',
  'Fondo blanco, no lo muevas', 'Sobre fondo blanco, del mismo tamaño', 'Solo cambia el fondo a blanco', 'La taza más pequeña sobre fondo blanco', 'Fondo blanco, sin otros cambios', 'Fondo blanco con margen', 'La taza centrada en un fondo blanco',
  'Fond blanc, sans rien changer d’autre', 'Sur fond blanc, la même taille', 'Change seulement le fond en blanc', 'La tasse plus grande sur un fond blanc', 'Fond blanc, ne la bouge pas', 'Fond blanc avec de la place pour un titre', 'La tasse au centre sur fond blanc',
  'Is the background white?', 'The mug in white', 'Put the white mug on the table', 'A white background but the same framing', 'White background with flowers', 'Make the background whiter', 'Show our name on white', 'Weißer Hintergrund, Position beibehalten', 'Fondo blanco, la taza ocupa todo', 'Change uniquement le fond en blanc', 'Make it ready for Amazon: pure white background',
  'Witte achtergrond', '白い背景にしてください', '',
];

/** What the first state of this took for an open wish, when a reader tried it: it went by a list of words that hold a wish back. */
const MISREAD = [
  'White background, 20% breathing space all round', 'White background, I need some empty space for a headline', 'White background with lots of air around the bottle', 'White background, 80 px of padding', 'Amazon main image, pure white',
  'Make it ready for Amazon: pure white background', 'White background, product should take up 85% of the image', 'White background, product at 85 %', 'White background, pushed over to the east', 'White background, everything exactly how I shot it',
  'White background, respect the composition', 'White background, I like the composition', 'White background, no other changes', 'White background, no other edits please', 'White background and that is all',
  'White background, a third of the picture', 'White background, compact', 'Replace the background with white. Nothing more.', 'White background, airy, lots of negative space', 'White background, minimal look with the product far away',
  'White background for an Instagram post', 'Weißer Hintergrund, nicht verschieben', 'Weißer Hintergrund, mit viel Luft drumherum', 'Nur den Hintergrund weiß machen', 'Weißer Hintergrund, Produkt nicht verändern',
  'Weißer Hintergrund, Abstand 10 %', 'Solo cambia el fondo a blanco', 'Fondo blanco, no lo muevas', 'Fondo blanco, sin cambiar el producto', 'Fondo blanco con espacio para texto',
  'Change uniquement le fond en blanc', 'Fond blanc, ne bouge pas le produit', 'Fond blanc, ne change rien au produit', 'Fond blanc avec de la marge', 'Weißer Hintergrund, Farben nicht verändern',
  'Weißer Hintergrund, die Farben müssen stimmen', 'White background, the red must be true to life', 'White background, exact color please', 'White background, colours must match the fabric', 'White background, color accurate',
  'White background, do not retouch the product', 'White background, no color correction', 'White background, the cream must look cream',
];

/** What the second state took for an open wish: it let any word that it did not know pass as the name. */
const UNKNOWN = [
  'Preserve the original dimensions, white background', 'Maintain the dimensions, white background', 'Retain the layout, background white', 'Product unaltered, white background', 'Product intact, white background',
  'Nothing altered, white background', 'Alter nothing, white background', 'Preserve the mug, white background', 'Original dimensions, white background', 'Layout locked, white background', 'Put the mug unaltered on white',
  'Put the mug unmoved on white', 'Put the mug intact on white', 'Show the mug unscaled on white', 'Show the mug identically on white', 'Put the mug offset on white', 'Show the bag hanging on white',
  'Put the bottle lying on white', 'Show the sofa angled on white', 'Put the jacket folded on white', 'Put the mugs stacked on white', 'Show the lamp lit on white', 'Turn the chair on the white background',
  'Put the cup solo on white', 'Show the vase distant on white', 'Recolor the mug on a white background', 'Sharpen the mug on a white background', 'Polish the ring on a white background', 'Clean the mug on a white background',
  'Repair the mug on a white background', 'Retouch the mug, white background', 'Erwähne nichts, weißer Hintergrund', 'Die Tasse unverändert auf weißen Hintergrund', 'Produkt unverändert, Hintergrund weiß',
  'Maße beibehalten, weißer Hintergrund', 'Proportionen wahren, weißer Hintergrund', 'Ausschnitt beibehalten, weißer Hintergrund', 'Die Tasse liegend auf weißen Hintergrund', 'Nichts ändern, weißer Hintergrund',
  'Die Tasse original auf weißen Hintergrund', 'Stell die Tasse genauso auf weißen Grund', 'Die Tasse schräg auf weißen Hintergrund', 'Producto intacto, fondo blanco', 'Conserva el encuadre, fondo blanco',
  'Respeta las proporciones, fondo blanco', 'Conserva las medidas, fondo blanco', 'La taza intacta sobre fondo blanco', 'La taza tal cual sobre fondo blanco', 'La taza tumbada sobre fondo blanco', 'Nada cambia, fondo blanco',
  'Producto fijo, fondo blanco', 'Produit inchangé, fond blanc', 'Conserve le cadrage, fond blanc', 'Respecte les proportions, fond blanc', 'La tasse inchangée sur fond blanc', 'La tasse telle quelle sur fond blanc',
  'Produit intact, fond blanc', 'La tasse couchée sur fond blanc', 'Conserve les dimensions, fond blanc', 'Dimensions identiques, fond blanc',
  'Clean it on a white background', 'Turn it on the white background', 'Put the mug flat on white', 'Put it flat on white', 'Put the middle on white', 'Put the same on white', 'Untouched, white background',
];

/** Whether anything a program can say of it sets the thing anew: true, and every run of up to three words of the wish. */
function canBeSet(wish: string): boolean {
  const left = leavesPlaceOpen(wish) ?? undefined, all = wish.split(/[\s,.]+/u).filter(Boolean);
  return [true, ...all.flatMap((_, n) => [1, 2, 3].map((long) => all.slice(n, n + long).join(' ')))].some((open) => isSetAnew(left, open));
}

it('leaves size and place to the app only where a wish asks for a plain new ground and nothing more, in four languages, whatever the program says', () => {
  expect(UNKNOWN.length + STAYS.length + MISREAD.length).toBeGreaterThanOrEqual(150);
  expect([...STAYS, ...MISREAD, ...UNKNOWN, ...DEAR].filter((wish) => leavesPlaceOpen(wish) !== null || canBeSet(wish))).toEqual([]);
  expect(OPEN.map(([wish]) => [wish, leavesPlaceOpen(wish)?.join(' ')])).toEqual(OPEN);
});

it('sets a thing anew only where the program names it as the wish does, and never a person or an animal', () => {
  const set = (wish: string, ...said: readonly unknown[]): readonly boolean[] => said.map((open) => isSetAnew(leavesPlaceOpen(wish) ?? undefined, open));
  expect(set('Put the red shoe on white', 'shoe', 'red shoe', 'the red shoe', 'Shoe ')).toEqual([true, true, true, true]);
  expect(set('Put the red shoe on white', true, '', ' ', 'hoe', 'red', 'shoes', 'mug', 1, null, undefined, ['shoe'])).toEqual(Array.from({ length: 11 }, () => false));
  expect(set('Put it on white', true, 'mug', '', false)).toEqual([true, true, false, false]);
  expect([set('Put the woman on a plain gray background', 'woman', 'the woman', true), set('Stell den Hund auf Weiß', 'Hund'), set('Mets le chat sur un fond blanc', 'chat'), set('La niña sobre fondo blanco', 'niña'), set('Put it on white', 'the dog')].flat()).toEqual(Array.from({ length: 7 }, () => false));
  expect(isSetAnew(undefined, true)).toBe(false);
});

it('tells the person what was done, with words that bring the old size and place back', () => {
  const said = (anew?: ProgramBoxAnew): string | null => setAnewSaid([{ kind: 'picture', name: 'a.png', width: 10, height: 10, quality: null, bytes: new Uint8Array(400), laid: [{ left: 0, top: 0, right: 5, bottom: 5, ...(anew ? { anew } : {}) }] }] as ProgramBoxResult[]);
  const words = /“([^”]+)”/u.exec(said({ larger: 1.4, moved: 0.1 })!)![1]!;
  expect([said({ larger: 1.4, moved: 0.1 }), said({ larger: 1, moved: 0.1 }), said({ larger: 1.01, moved: 0.01 }), said()]).toEqual([expect.stringContaining('larger and in the middle'), expect.not.stringContaining('larger'), null, null]);
  expect([leavesPlaceOpen(`Put it on white.\n${words}`), asksForItsOldPlace(words)]).toEqual([null, true]);
  expect(['as large as before', 'put it back where it was', 'so groß wie vorher', 'a badge with 20 % off', 'make the ground cream'].map(asksForItsOldPlace)).toEqual([true, true, true, false, false]);
});

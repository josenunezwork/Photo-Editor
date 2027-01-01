import { expect, it } from 'vitest';

import type { ProgramBoxAnew, ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { asksForItsOldPlace, leavesPlaceOpen, setAnewSaid } from './leftOpen';

/** Nothing is asked for but a plain new ground. */
const OPEN = [
  'Put it on a plain light ground.', 'Put the mug on a plain white background, please.', 'The shoe on a light pink background, #F3D9D8.', 'On white', 'White background please', 'Can you put our wide-brim hat on light gray?',
  'Picture frame on white', 'The jar with its lid on a clean cream backdrop, with a soft shadow below.', 'Put the small jar on white for our shop', 'Change the background to white.', 'Show the left shoe on a dark blue background', 'Plain sage ground instead of the wooden table, thanks!',
  'Stell die Tasse bitte auf einen schlichten weißen Hintergrund.', 'Die Lampe auf hellgrauem Grund', 'Weißer Hintergrund, bitte', 'Kannst du den Stuhl auf einen cremefarbenen Hintergrund stellen?', 'Der kleine Becher auf Weiß, mit weichem Schatten',
  'Pon la taza sobre un fondo blanco liso, por favor.', 'Fondo blanco', 'La silla azul en un fondo gris claro', '¿Puedes poner el bolso sobre fondo beige?', 'Cambia el fondo a blanco',
  'Mets la tasse sur un fond blanc uni, s’il te plaît.', 'Fond gris clair', 'La lampe sur fond crème avec une ombre douce', 'Pourriez-vous mettre le sac sur un fond blanc ?',
];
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

it('leaves size and place to the app only where a wish asks for a plain new ground and nothing more, in four languages', () => {
  expect(OPEN.length + STAYS.length).toBeGreaterThanOrEqual(80);
  expect([...STAYS, ...MISREAD].filter(leavesPlaceOpen)).toEqual([]);
  expect(OPEN.filter((wish) => !leavesPlaceOpen(wish))).toEqual([]);
});

it('tells the person what was done, with words that bring the old size and place back', () => {
  const said = (anew?: ProgramBoxAnew): string | null => setAnewSaid([{ kind: 'picture', name: 'a.png', width: 10, height: 10, quality: null, bytes: new Uint8Array(400), laid: [{ left: 0, top: 0, right: 5, bottom: 5, ...(anew ? { anew } : {}) }] }] as ProgramBoxResult[]);
  const words = /“([^”]+)”/u.exec(said({ larger: 1.4, moved: 0.1 })!)![1]!;
  expect([said({ larger: 1.4, moved: 0.1 }), said({ larger: 1, moved: 0.1 }), said({ larger: 1.01, moved: 0.01 }), said()]).toEqual([expect.stringContaining('larger and in the middle'), expect.not.stringContaining('larger'), null, null]);
  expect([leavesPlaceOpen(`Put it on white.\n${words}`), asksForItsOldPlace(words)]).toEqual([false, true]);
  expect(['as large as before', 'put it back where it was', 'so groß wie vorher', 'a badge with 20 % off', 'make the ground cream'].map(asksForItsOldPlace)).toEqual([true, true, true, false, false]);
});

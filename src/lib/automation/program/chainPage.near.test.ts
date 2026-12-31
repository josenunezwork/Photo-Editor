/**
 * The guide for lines teaches how to build, and a trial shows whether it does: so no example of it may lie near a wish of a trial, or the trial would
 * only show that the answer was read. Near is: the same steps and like words, or nearly all of its words. A new trial adds its wishes here.
 */
import { expect, it } from 'vitest';

import { CHAIN_EXAMPLES, LAYER_EXAMPLES, MIXED_EXAMPLES, SEVERAL_EXAMPLES, type Example } from './chainPage';

/** What the person wrote, and the steps and commands that a program for it takes. */
const TRIED: readonly (readonly [wish: string, takes: string])[] = [
  ['We also have this backpack in burgundy (#7A2433). Same photo, only the bag changes, the leather zipper pulls stay brown.', 'color'],
  ['Put this pouch on a plain honey yellow ground (#F6C445), 1600 by 1600 pixels, whole and upright with a soft shadow, and put a round red label with NEW in white letters at its upper right.', 'ground print write'],
  ['Das Foto ist etwas dunkel, mach es bitte ein wenig heller.', 'light'],
  ['Take away the spoon and the crumbs. Everything else stays as it is.', 'away'],
  ['Show the cushion with our logo in the middle, like it was printed on the fabric.', 'print'],
  ['Put a 15% off badge on it', 'write'],
  ['Write on it that it won a design award.', 'write'],
  ['The three doors in the second row from the top in blue, #2F6B9A. The windows stay dark, and all else as it is.', 'color'],
  ['Boots on plain white instead of the pink, 1600 by 1600 pixels, with a soft shadow so they stand and don\'t float. Price in the upper right corner, in black: 289.00', 'ground write'],
  ['The blue stripe of the ring in gold, #C9A24B. The wood stays.', 'part color'],
  ['The sole comes in coral now, #E8735A, instead of light blue. The white upper and the box stay.', 'color part'],
  ['This photo hangs a little crooked. Straighten it.', 'turn'],
  ['The shoe on a light pink background, #F3D9D8.', 'ground'],
  ['Remove the power cord on the right side of the lamp.', 'away'],
  ['The golden cloth in dark green, #2F4F3A. The soap and the title stay.', 'color'],
  ['Put our logo on the bottle, small, near the top of the body.', 'print'],
  ['Our lunch menu changes: the title is Tomato soup week, and the first dish is Tomato soup with basil for $8, its photo is cat-bowl.jpg. Show the New badge, too. I need the Photoshop file and a JPG.', 'set'],
  ['Put city-rain.jpg into the big print in our mockup and call it City in the Rain. Everything else stays, I go on working on it in Photoshop.', 'set'],
  ['Mach daraus bitte die Karte für unsere Vase: Fluted Vase, Matte porcelain, 31 cm, 48 Dollar, ohne alten Preis. Das Foto ist ribbed-vase.jpg.', 'set say'],
  ['We need this ad for the coral shoe: Run softer. and under it The Coral Runner. 210 grams. The photo is coral-shoe.jpg. Square like now and as a story in 9:16, Photoshop files and JPGs.', 'set sizes'],
  ['Please put a soft gradient behind the ring instead of the white: light gray (#E9EAEC) on the left, slowly turning into dusty blue (#8FA6B8) on the right. The ring stays where it is, with a little shadow under it.', 'ground'],
  ['The flower comes in light blue now. Make the pink petals light blue (#8FB8DE), the gold and the little stone stay as they are.', 'color part'],
  ['The charcoal basket on a plain slate blue background (#5B6B7A), please. Between the wires one should see the blue too, and the coals keep glowing.', 'ground'],
  ['I can\'t decide how bright this photo should be. Make me one wide picture with it three times side by side: a touch brighter, clearly brighter and very bright, with 1, 2 and 3 below. And give me the one you find best as a picture of its own, too.', 'light save newFile add words'],
  ['The two little white brushes are not in the kit any more. Take them away, the printed cloth goes on there. All the rest stays.', 'away'],
  ['Pon el precio en la foto, arriba a la derecha: antes 24,00 €, ahora 18,00 €. El precio viejo tachado, y que no tape la tarjeta ni la caja.', 'write'],
  ['The concert had to be moved. Please put the new date on our poster.', ''],
  ['We have dyed this yarn in a new way: teal at the top, slowly turning into coral (#E8735A) at the bottom. Can you show the ball like that? One should still see every thread, and the background stays.', 'color'],
  ['The yarn in the middle now comes in petrol blue (#1F5F73). Only the middle one please. The two red ones beside it and all three paper bands stay as they are.', 'color'],
  ['The smooth ring in front should be yellow gold (#D4A33B). The hammered one behind it stays silver as it is.', 'color'],
  ['I want a background in two colors for this mug: the left half coral (#F0806A), the right half cream (#F6EBD9), with a straight line down the exact middle of the picture. The mug stands in front of it and stays white.', 'ground'],
  ['For the top of our web page, 2400 by 1000 pixels: the clay bull on the right, and to the left the gray wall and the table go on, so that I have room to write. Don\'t stretch the bull.', 'fit'],
  ['The photo came out violet. In truth the cloth under it is white. The beads are gray-blue and the crystal has a little pink, that should stay.', 'light'],
  ['Please print our logo on this bag, small, on the free cloth at the lower right, below the strap.', 'print'],
  ['We sell the Tide Candle in three sizes now: Small $18, Medium $26 and Large $34. Make a card for each from this one, with the size behind the name, like Tide Candle Small, and without the old price. I need the Photoshop file and a JPG of each.', 'set save'],
  ['Make the sofa and the room behind the cushion blurry, so that the cushion stands out.', 'blur'],
  ['A warmer, cozier light please, but the packet has to keep its real colors.', 'light without'],
  ['For our profile picture I need this as a circle: 800 by 800 pixels, the whole bandana inside, and everything outside the circle see-through.', 'fit only own save'],
  ['Make this photo look as if it was printed in an old newspaper: only black dots on cream paper, large enough that one sees them. One should still recognize the candle and the pumpkin.', 'own change'],
  ['Write JOY in large dark purple letters (#4B2E6B) on the white to the left of the candle, turned so that one reads it from bottom to top, almost as high as the candle.', 'words turn own add'],
  ['Put our round badge (mossgate-badge.png) on all four photos, small and equally large everywhere, each time in the corner where the least is going on. It must not cover any of the things.', 'print resize add save'],
  ['Make one picture of these three as a gift set, 2000 by 1600 pixels: the vase at the back in the middle, the mug at the front left, the candle on its plate at the front right, both a little in front of the vase. All on the same warm beige (#E9DFD2) with soft shadows.', 'newFile add ground cut'],
  ['Make this card for our speckled mug, the photo is cat-mug.jpg. On the card the wall behind the mug must not be blue but the same cream as the paper of the card, so that the mug seems to stand right on the card. Name Speckled Mug, price $28, no old price. I need the Photoshop file and a JPG.', 'set ground'],
  ['The backpack in this ad comes in forest green (#2F5D46) now. Recolor it right in the ad, the orange leather tabs and the zips stay as they are, and the headline gets the same green. I go on working in Photoshop, so keep the layers, and give me a JPG too.', 'set color part'],
  ['One wide picture with these five products side by side, sorted from the darkest product on the left to the lightest on the right. All about equally large on one light gray (#ECECEA) background, standing on one line, each with a soft shadow.', 'newFile add ground cut'],
  ['Put a strip below this photo with its five main colors as squares, and under each square its color code. The photo itself stays as it is. I want colors one really sees in it, not five kinds of brown.', 'newFile add fill words'],
  ['A double exposure for our city backpack: the shape of the backpack on a very light gray background, and inside the shape the rainy street with its lights, so that one still makes out the pockets and zips of the backpack. Nothing of the street outside of the shape.', 'own cut change'],
  ['Stand this vase on a black glossy table: below it one sees its mirror image, which gets weaker downwards until it is gone. The background is dark gray (#2A2B2E) going into black at the bottom. Leave enough room below for the reflection.', 'ground own newFile add cut'],
  ['Turn this photo into a paper-cut picture: six flat sheets of colored paper one behind the other, light in the distance and dark in front, each with a clean cut edge and a small soft shadow on the sheet behind it. No photo is to be seen any more, but one still knows the mountain, the trees and the lake.', 'own change'],
];
/** Words of every wish, and those that only name the step: the step itself is compared. */
const PLAIN = new Set('about all and are away back been below but can come comes does down for from give goes has have here how into its just keep large like make more much must new not now off one only our out over photo picture pixels please put should small stay stays take that the their them then there these they this those too two under want wants what which will with write your'.split(' '));
const wordsOf = (text: string): Set<string> => new Set((text.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((word) => !PLAIN.has(word)).map((word) => word.slice(0, 5)));
const stepsOf = (program: string): string[] => [...new Set([...program.matchAll(/\.?\b(color|part|ground|away|print|write|reword|turn|fit|blur|light|change|own|set|sizes|newFile|words)\(/gu)].map(([, name]) => name!))];
/** The wishes that this example comes near to. */
const nearTo = ([wish, line]: Example): string[] => {
  const words = wordsOf(wish), steps = stepsOf(line);
  return TRIED.filter(([tried, takes]) => {
    const there = wordsOf(tried), shared = [...words].filter((word) => there.has(word)).length, isSame = steps.length > 0 && steps.every((step) => takes.split(' ').includes(step));
    return shared > 1 && shared / words.size >= (isSame ? 0.5 : 0.75);
  }).map(([tried]) => tried);
};

it('no example of the guide comes near a wish of a trial', () => {
  for (const example of [...CHAIN_EXAMPLES, ...MIXED_EXAMPLES, ...SEVERAL_EXAMPLES, ...LAYER_EXAMPLES]) expect([example[0], nearTo(example)]).toEqual([example[0], []]);
});
it('the examples that lay near one were found so', () => {
  const were: readonly Example[] = [
    ['Dyed from teal at the top to coral at the bottom', "found[1].color((x, y) => mix('#2a7f86', '#e8735a', y))"], ['Our logo in the middle of the bag', "photo.print('logo.png', [], {on: 'cloth'})"],
    ['Three lights side by side to choose from', 'await photo.light(0.2); newFile({})'], ['A banner, 2400 by 1000, the cup on the right and the wall goes on to the left, for our words', 'found[1].fit([2400, 1000], {at: [0.8, 0.9]})'],
  ];
  expect(were.map((one) => nearTo(one).length > 0)).toEqual([true, true, true, true]);
});

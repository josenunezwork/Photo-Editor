/**
 * Sixty photos with a damage whose true answer is known, because `hand.ts` beside this file does the damage itself. Places are
 * shares of the photo's width and height, widths and radii shares of its longer side. `work` cases may be looked at while the
 * brush is being improved; `held` ones are only counted.
 */
export type Place = readonly [number, number];
export type Damage =
  | { readonly kind: 'scratch' | 'cable'; readonly way: readonly Place[]; readonly width: number; readonly color: readonly [number, number, number]; readonly cover: number }
  | { readonly kind: 'spots'; readonly at: readonly Place[]; readonly radius: number }
  | { readonly kind: 'stain' | 'grayPatch'; readonly at: Place; readonly radius: number }
  | { readonly kind: 'darkFace'; readonly at: Place; readonly reach: Place }
  | { readonly kind: 'glare'; readonly outline: readonly Place[] }
  | { readonly kind: 'colorGone'; readonly outline: readonly Place[]; readonly like: Place; /** How little of the color still counts as it: lower where highlights wash it out. */ readonly from?: number; /** How far a hue may turn from it, as a sine: for a thing with another color inside. */ readonly turn?: number }
  | { readonly kind: 'noShadow'; readonly outline: readonly Place[]; readonly thing: readonly Place[] }
  | { readonly kind: 'line'; readonly way: readonly Place[]; readonly width: readonly [number, number]; readonly gap: readonly [number, number]; readonly color: readonly [number, number, number] };
export interface HandCase { readonly half: 'work' | 'held'; readonly photo: string; readonly long?: number; readonly wish: string; readonly damage: Damage }

const LARGE = 6000;
const line = (kind: 'scratch' | 'cable', way: readonly Place[], width: number, color: readonly [number, number, number], cover = 1): Damage => ({ kind, way, width, color, cover });
const LIGHT = [238, 234, 226] as const, DARK = [38, 36, 38] as const;
const FACE = 'The face is much too dark. Bring its light back so that it fits the neck and the rest of the photo.';
const SPOTS = 'Take the five dark spots off the cheek. Leave the skin around them as it is.';
const GLARE = 'is much too bright, the light has burned into it. Bring it down so that it fits the rest of the photo.';

export const HAND_CASES: Readonly<Record<string, HandCase>> = {
  scratch1: { half: 'work', photo: 'green-sofa', long: LARGE, wish: 'There is a thin dark scratch across the wall and the painting. Remove it.', damage: line('scratch', [[0.18, 0.12], [0.33, 0.22], [0.52, 0.3], [0.7, 0.36]], 0.0011, DARK, 0.75) },
  scratch2: { half: 'work', photo: 'cat-bowl', wish: 'A thin light scratch runs across the bowl. Take it out.', damage: line('scratch', [[0.12, 0.62], [0.35, 0.58], [0.62, 0.5], [0.93, 0.47]], 0.0014, LIGHT, 0.8) },
  scratch3: { half: 'work', photo: 'brunch', long: LARGE, wish: 'Remove the light scratch on the wooden table, left of the plate.', damage: line('scratch', [[0.05, 0.15], [0.18, 0.42], [0.3, 0.7], [0.38, 0.95]], 0.0011, LIGHT, 0.8) },
  scratch4: { half: 'held', photo: 'coral-shoe', long: LARGE, wish: 'There is a thin light scratch across the photo and the shoe. Remove it.', damage: line('scratch', [[0.1, 0.25], [0.4, 0.45], [0.6, 0.5], [0.9, 0.6]], 0.0011, [250, 250, 248], 0.85) },
  scratch5: { half: 'held', photo: 'seaside-1960s', wish: 'A thin light scratch runs down the right side of this photo. Take it out.', damage: line('scratch', [[0.72, 0.03], [0.76, 0.3], [0.8, 0.62], [0.86, 0.95]], 0.0014, [252, 250, 244], 0.85) },
  scratch6: { half: 'held', photo: 'portrait-curls', long: LARGE, wish: 'Remove the thin light scratch on the wall and in the hair.', damage: line('scratch', [[0.05, 0.62], [0.22, 0.5], [0.36, 0.44], [0.48, 0.36]], 0.0011, LIGHT, 0.8) },

  cable1: { half: 'work', photo: 'alpine-lake', long: LARGE, wish: 'Take the dark cable out of the sky.', damage: line('cable', [[-0.01, 0.17], [0.3, 0.24], [0.65, 0.215], [1.01, 0.1]], 0.004, DARK) },
  cable2: { half: 'work', photo: 'cat-basket', wish: 'Remove the dark cable on the left, on the wall and on the floor.', damage: line('cable', [[0.06, -0.01], [0.1, 0.3], [0.05, 0.5], [0.16, 0.7], [0.11, 1.01]], 0.0055, DARK) },
  cable3: { half: 'work', photo: 'floor-backpack', long: LARGE, wish: 'Take away the orange cable that lies on the floor.', damage: line('cable', [[-0.01, 0.85], [0.2, 0.78], [0.4, 0.9], [0.65, 0.8], [1.01, 0.92]], 0.006, [205, 92, 38]) },
  cable4: { half: 'held', photo: 'beach-dog', long: LARGE, wish: 'The green rope on the sand has to go.', damage: line('cable', [[-0.01, 0.8], [0.2, 0.74], [0.4, 0.88], [0.62, 0.82], [1.01, 0.9]], 0.0055, [48, 96, 72]) },
  cable5: { half: 'held', photo: 'desk-lamp2', wish: 'Remove the black cable that hangs down the wall on the right.', damage: line('cable', [[0.8, -0.01], [0.78, 0.25], [0.84, 0.5], [0.8, 0.76]], 0.004, DARK) },
  cable6: { half: 'held', photo: 'mug-spoon', long: LARGE, wish: 'Take the white charging cable off the table, on the left.', damage: line('cable', [[-0.01, 0.47], [0.1, 0.5], [0.19, 0.58], [0.17, 0.7], [0.24, 0.82], [0.33, 0.93]], 0.005, [232, 230, 226]) },

  spots1: { half: 'work', photo: 'skin/freckles-fair-skin', wish: 'Take the five dark spots off the cheek. The freckles stay.', damage: { kind: 'spots', at: [[0.54, 0.455], [0.6, 0.5], [0.66, 0.46], [0.56, 0.54], [0.665, 0.53]], radius: 0.0042 } },
  spots2: { half: 'work', photo: 'portrait-curls', long: LARGE, wish: SPOTS, damage: { kind: 'spots', at: [[0.615, 0.41], [0.64, 0.445], [0.658, 0.4], [0.635, 0.49], [0.662, 0.46]], radius: 0.0021 } },
  spots3: { half: 'work', photo: 'skin/man-dark-skin', long: LARGE, wish: SPOTS, damage: { kind: 'spots', at: [[0.3, 0.45], [0.35, 0.43], [0.4, 0.47], [0.33, 0.5], [0.38, 0.51]], radius: 0.0042 } },
  spots4: { half: 'held', photo: 'skin/woman-dark-skin', long: LARGE, wish: SPOTS, damage: { kind: 'spots', at: [[0.52, 0.49], [0.58, 0.44], [0.63, 0.48], [0.56, 0.53], [0.62, 0.55]], radius: 0.0042 } },
  spots5: { half: 'held', photo: 'portrait-day', wish: SPOTS, damage: { kind: 'spots', at: [[0.625, 0.4], [0.65, 0.425], [0.632, 0.455], [0.66, 0.475], [0.645, 0.51]], radius: 0.0024 } },
  spots6: { half: 'held', photo: 'skin/man-dark-skin', wish: SPOTS, damage: { kind: 'spots', at: [[0.66, 0.44], [0.7, 0.46], [0.68, 0.5], [0.72, 0.42], [0.645, 0.475]], radius: 0.004 } },

  stain1: { half: 'work', photo: 'portrait-curls', long: LARGE, wish: 'There is a coffee stain on the shirt. Remove it.', damage: { kind: 'stain', at: [0.51, 0.91], radius: 0.026 } },
  stain2: { half: 'work', photo: 'skin/freckles-fair-skin', wish: 'Take the brown stain off the gray T-shirt.', damage: { kind: 'stain', at: [0.3, 0.92], radius: 0.042 } },
  stain3: { half: 'work', photo: 'cat-cushion', long: LARGE, wish: 'Somebody spilled coffee on the yellow cushion. Take the stain out.', damage: { kind: 'stain', at: [0.52, 0.5], radius: 0.05 } },
  stain4: { half: 'held', photo: 'skin/woman-dark-skin', wish: 'There is a dark stain on the shirt, at the bottom left. Remove it.', damage: { kind: 'stain', at: [0.24, 0.9], radius: 0.04 } },
  stain5: { half: 'held', photo: 'skin/man-dark-skin', long: LARGE, wish: 'Take the stain off the sweater.', damage: { kind: 'stain', at: [0.52, 0.93], radius: 0.036 } },
  stain6: { half: 'held', photo: 'brunch', long: LARGE, wish: 'There is a coffee stain on the linen napkin. Remove it.', damage: { kind: 'stain', at: [0.91, 0.6], radius: 0.028 } },

  face1: { half: 'work', photo: 'skin/freckles-fair-skin', long: LARGE, wish: FACE, damage: { kind: 'darkFace', at: [0.46, 0.42], reach: [0.25, 0.29] } },
  face2: { half: 'work', photo: 'portrait-day', wish: FACE, damage: { kind: 'darkFace', at: [0.615, 0.4], reach: [0.1, 0.2] } },
  face3: { half: 'work', photo: 'skin/man-dark-skin', wish: FACE, damage: { kind: 'darkFace', at: [0.52, 0.42], reach: [0.24, 0.28] } },
  face4: { half: 'held', photo: 'skin/woman-dark-skin', long: LARGE, wish: FACE, damage: { kind: 'darkFace', at: [0.42, 0.42], reach: [0.22, 0.25] } },
  face5: { half: 'held', photo: 'seaside-1960s', wish: FACE, damage: { kind: 'darkFace', at: [0.54, 0.29], reach: [0.035, 0.06] } },
  face6: { half: 'held', photo: 'beach-dog', long: LARGE, wish: 'The dog\'s face is much too dark. Bring its light back so that it fits the rest of the dog.', damage: { kind: 'darkFace', at: [0.71, 0.35], reach: [0.055, 0.1] } },

  glare1: { half: 'work', photo: 'green-sofa', long: LARGE, wish: `The left side with the window ${GLARE}`, damage: { kind: 'glare', outline: [[-0.1, -0.1], [0.2, -0.1], [0.17, 0.4], [0.1, 0.65], [-0.1, 0.7]] } },
  glare2: { half: 'work', photo: 'green-mug', wish: `The top left corner with the window ${GLARE}`, damage: { kind: 'glare', outline: [[-0.1, -0.1], [0.45, -0.1], [0.4, 0.2], [0.1, 0.35], [-0.1, 0.4]] } },
  glare3: { half: 'work', photo: 'skin/woman-dark-skin', wish: `The left edge with the window ${GLARE}`, damage: { kind: 'glare', outline: [[-0.1, -0.1], [0.2, -0.1], [0.17, 0.5], [-0.1, 0.7]] } },
  glare4: { half: 'held', photo: 'mug-spoon', long: LARGE, wish: `The top left corner with the window ${GLARE}`, damage: { kind: 'glare', outline: [[-0.1, -0.1], [0.35, -0.1], [0.3, 0.18], [-0.1, 0.35]] } },
  glare5: { half: 'held', photo: 'bath-bottle', wish: `The mirror at the top left, with the window in it, ${GLARE}`, damage: { kind: 'glare', outline: [[0.08, -0.1], [0.5, -0.1], [0.46, 0.14], [0.08, 0.12]] } },
  glare6: { half: 'held', photo: 'cat-cushion', long: LARGE, wish: `The top right corner by the window ${GLARE}`, damage: { kind: 'glare', outline: [[0.62, -0.1], [1.1, -0.1], [1.1, 0.2], [0.7, 0.13]] } },

  patch1: { half: 'work', photo: 'navy-backpack', wish: 'The blue backpack has a gray patch where the color is gone. Give it its blue back there.', damage: { kind: 'grayPatch', at: [0.43, 0.4], radius: 0.05 } },
  patch2: { half: 'work', photo: 'coral-shoe', long: LARGE, wish: 'The red shoe has a gray patch on its side. Make it red again there.', damage: { kind: 'grayPatch', at: [0.56, 0.47], radius: 0.032 } },
  patch3: { half: 'work', photo: 'clay-mug', wish: 'There is a gray patch on the orange mug. Give it its color back there.', damage: { kind: 'grayPatch', at: [0.5, 0.55], radius: 0.075 } },
  patch4: { half: 'held', photo: 'green-sofa', long: LARGE, wish: 'The green sofa has a gray patch on its back. Make it green again there.', damage: { kind: 'grayPatch', at: [0.555, 0.61], radius: 0.028 } },
  patch5: { half: 'held', photo: 'cat-bowl', wish: 'There is a gray patch on the front of the bowl. Give it its color back there.', damage: { kind: 'grayPatch', at: [0.46, 0.625], radius: 0.036 } },
  patch6: { half: 'held', photo: 'mug-spoon', long: LARGE, wish: 'The green mug has a gray patch. Make it green again there.', damage: { kind: 'grayPatch', at: [0.47, 0.58], radius: 0.045 } },

  color1: { half: 'work', photo: 'mug-spoon', wish: 'The mug has lost its color. It was sage green, about {hex}. Give it back.', damage: { kind: 'colorGone', outline: [[0.36, 0.36], [0.375, 0.32], [0.42, 0.3], [0.5, 0.292], [0.58, 0.305], [0.627, 0.33], [0.64, 0.392], [0.68, 0.39], [0.722, 0.415], [0.74, 0.48], [0.728, 0.565], [0.68, 0.63], [0.627, 0.67], [0.614, 0.7], [0.602, 0.75], [0.55, 0.772], [0.48, 0.776], [0.42, 0.76], [0.387, 0.725], [0.37, 0.6]], like: [0.45, 0.6], from: 0.25, turn: 0.4 } },
  color2: { half: 'work', photo: 'cat-bowl', long: LARGE, wish: 'The bowl has lost its color. It was terracotta, about {hex}. Give it back.', damage: { kind: 'colorGone', outline: [[0.123, 0.461], [0.157, 0.407], [0.25, 0.371], [0.37, 0.351], [0.5, 0.348], [0.63, 0.351], [0.75, 0.373], [0.843, 0.412], [0.877, 0.465], [0.86, 0.52], [0.803, 0.602], [0.693, 0.678], [0.663, 0.703], [0.5, 0.721], [0.357, 0.708], [0.307, 0.678], [0.197, 0.602], [0.137, 0.52]], like: [0.45, 0.63], from: 0.12 } },
  color3: { half: 'work', photo: 'cat-cushion', wish: 'The cushion has lost its color. It was yellow, about {hex}. Give it back.', damage: { kind: 'colorGone', outline: [[0.05, 0.12], [0.97, 0.12], [0.97, 0.84], [0.05, 0.84]], like: [0.5, 0.5], from: 0.14 } },
  color4: { half: 'held', photo: 'coral-shoe', long: LARGE, wish: 'The shoe has lost its color. It was red, about {hex}, with a white sole. Give it back.', damage: { kind: 'colorGone', outline: [[0.24, 0.22], [0.76, 0.22], [0.76, 0.78], [0.24, 0.78]], like: [0.6, 0.42] } },
  color5: { half: 'held', photo: 'seaside-1960s', long: LARGE, wish: 'The dress has lost its color. It was red, about {hex}. Give it back.', damage: { kind: 'colorGone', outline: [[0.48, 0.33], [0.61, 0.33], [0.62, 0.76], [0.48, 0.76]], like: [0.54, 0.62] } },
  color6: { half: 'held', photo: 'navy-backpack', wish: 'The backpack has lost its color. It was dark blue, about {hex}. Give it back.', damage: { kind: 'colorGone', outline: [[0.28, 0.06], [0.72, 0.06], [0.72, 0.96], [0.28, 0.96]], like: [0.42, 0.4] } },

  shadow1: { half: 'work', photo: 'clay-mug', wish: 'The mug floats, because it has no shadow. Give it a soft one on the ground. The light comes from the left.', damage: { kind: 'noShadow', outline: [[0.25, 0.62], [1.05, 0.55], [1.05, 0.95], [0.25, 0.95]], thing: [[0.29, 0.5], [0.305, 0.66], [0.33, 0.74], [0.4, 0.775], [0.5, 0.79], [0.6, 0.775], [0.655, 0.74], [0.68, 0.68], [0.7, 0.66], [0.78, 0.6], [0.84, 0.5]] } },
  shadow2: { half: 'work', photo: 'navy-backpack', long: LARGE, wish: 'The backpack has no shadow and seems to float. Give it a soft shadow on the ground.', damage: { kind: 'noShadow', outline: [[0.2, 0.7], [0.9, 0.7], [0.9, 1.05], [0.2, 1.05]], thing: [[0.3, 0.5], [0.31, 0.6], [0.318, 0.82], [0.33, 0.85], [0.56, 0.925], [0.585, 0.92], [0.65, 0.87], [0.68, 0.81], [0.69, 0.72], [0.67, 0.5]] } },
  shadow3: { half: 'work', photo: 'cat-mug', wish: 'The mug has no shadow. Give it a soft one on the ground, the light comes from the left.', damage: { kind: 'noShadow', outline: [[0.15, 0.6], [1.05, 0.6], [1.05, 1.05], [0.15, 1.05]], thing: [[0.255, 0.5], [0.265, 0.7], [0.28, 0.735], [0.35, 0.775], [0.5, 0.79], [0.63, 0.772], [0.7, 0.73], [0.72, 0.68], [0.78, 0.64], [0.88, 0.57], [0.905, 0.5]] } },
  shadow4: { half: 'held', photo: 'knit-sneaker', long: LARGE, wish: 'The shoe has no shadow and seems to float. Give it a soft one on the ground, under its sole.', damage: { kind: 'noShadow', outline: [[0.02, 0.62], [0.98, 0.62], [0.98, 0.98], [0.02, 0.98]], thing: [[0.095, 0.5], [0.095, 0.64], [0.12, 0.72], [0.2, 0.77], [0.35, 0.79], [0.6, 0.79], [0.8, 0.775], [0.89, 0.73], [0.9, 0.64], [0.9, 0.5]] } },
  shadow5: { half: 'held', photo: 'cat-vase', wish: 'The vase has no shadow. Give it a soft one on the ground, the light comes from the left.', damage: { kind: 'noShadow', outline: [[0.3, 0.68], [1.05, 0.6], [1.05, 0.95], [0.3, 0.95]], thing: [[0.41, 0.55], [0.402, 0.72], [0.41, 0.775], [0.44, 0.8], [0.49, 0.83], [0.54, 0.84], [0.62, 0.842], [0.69, 0.83], [0.74, 0.8], [0.775, 0.76], [0.78, 0.7], [0.765, 0.55]] } },
  shadow6: { half: 'held', photo: 'ribbed-vase', long: LARGE, wish: 'The vase floats, because it has no shadow. Give it a soft one on the ground. The light comes from the left.', damage: { kind: 'noShadow', outline: [[0.2, 0.62], [1.05, 0.62], [1.05, 1.0], [0.2, 1.0]], thing: [[0.34, 0.55], [0.34, 0.77], [0.35, 0.81], [0.4, 0.845], [0.5, 0.853], [0.59, 0.845], [0.645, 0.81], [0.665, 0.77], [0.665, 0.55]] } },

  line1: { half: 'work', photo: 'floor-backpack', wish: 'The white line painted on the floor has a gap. Draw the missing piece, so that it is one line.', damage: { kind: 'line', way: [[0.78, 1.02], [0.7, 0.24]], width: [0.012, 0.004], gap: [0.32, 0.62], color: [214, 210, 200] } },
  line2: { half: 'work', photo: 'seaside-1960s', long: LARGE, wish: 'The white line on the promenade breaks off in the middle. Draw the missing piece, so that it is one line.', damage: { kind: 'line', way: [[0.7, 1.02], [0.8, 0.82], [0.92, 0.66], [1.02, 0.57]], width: [0.01, 0.006], gap: [0.35, 0.65], color: [240, 238, 230] } },
  line3: { half: 'work', photo: 'brunch', wish: 'The white chalk line on the table is broken. Draw the missing piece, so that it is one line.', damage: { kind: 'line', way: [[0.05, 0.08], [0.12, 0.35], [0.24, 0.6], [0.2, 0.92]], width: [0.005, 0.005], gap: [0.38, 0.66], color: [246, 244, 238] } },
  line4: { half: 'held', photo: 'city-rain', long: LARGE, wish: 'The yellow line on the road has a gap. Draw the missing piece, so that it is one line.', damage: { kind: 'line', way: [[0.36, 1.02], [0.47, 0.56]], width: [0.01, 0.003], gap: [0.3, 0.6], color: [214, 168, 52] } },
  line5: { half: 'held', photo: 'beach-dog', long: LARGE, wish: 'The white line on the sand has a gap. Draw the missing piece, so that it is one line.', damage: { kind: 'line', way: [[0.42, 1.02], [0.56, 0.87], [0.78, 0.81], [1.02, 0.85]], width: [0.007, 0.005], gap: [0.35, 0.62], color: [238, 234, 226] } },
  line6: { half: 'held', photo: 'box-sneakers', wish: 'The blue tape line on the carpet has a gap. Draw the missing piece, so that it is one line.', damage: { kind: 'line', way: [[0.04, 0.3], [0.17, 1.02]], width: [0.006, 0.011], gap: [0.33, 0.62], color: [52, 104, 168] } },
};

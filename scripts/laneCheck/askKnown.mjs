// Sequences that broke Ask before. They run first, every time; add the shortened sequence of each new fault.
export const KNOWN = [
  // 2026-12-15: crop after a look on a plain background was refused, and so was every look after a kept crop.
  'plain: brighten it > Keep > crop to square > Keep > make it warmer > Keep',
  'plain: brighten it > crop to square > Keep',
  // Keep said no although the edit had landed, then autosave failed on the missing mask.
  'plain: brighten it > reduce noise > Keep',
  // The second Undo, and Redo after it, were blocked once a crop had been undone.
  'plain: brighten it > Keep > Crop > Undo > Undo > Redo > Redo',
  // The old look stayed under the new one.
  'plain: brighten it > Keep > crop to square and brighten it > Keep',
  // Once the crop left only the product in the frame, a draft was shown that Keep always refused.
  'plain: brighten it > crop tighter > crop tighter > crop tighter > Keep',
  'plain: brighten it > Keep > crop tighter > Keep > crop tighter > Keep > crop tighter > Keep',
  'masked: make it warmer > Keep > Rotate > Reload > brighten it > Keep > Reopen',
  'textured: brighten it > Keep while opacity at 0',
  'plain: brighten it > reduce noise > Keep while opacity at 30',
  // Redo all the way forward stopped at the last of several kept crops over a look.
  'plain: brighten it > crop tighter > crop tighter > Keep > crop tighter > Keep',
  // Redo after two plain edits. Only a photo under one megapixel shows it.
  'transparent: Rotate > Rotate > Undo > Undo > Redo > Redo',
  // Ask took no more requests after the photo was edited during Keep.
  'plain: cinematic > crop to 4:5 > Keep while opacity at 30 > brighten it',
  'tilted: straighten it > brighten it > Strength 0 > Keep',
  // 2026-12-16: the kept photo is not the draft; the look is applied twice.
  'plain: crop tighter > a bit more > Keep > reduce noise > make it cooler > Keep',
  'transparent: add a soft floor shadow > sharpen it > Keep > crop to square > sharpen it > Keep',
  // 2026-12-16: the opposite of a look kept with a crop showed a draft that Keep called no change.
  'plain: brighten it and crop to square > Keep > darken it > Keep',
  'plain: make it warmer and crop to square > Keep > make it cooler > Keep',
  // Going back from a stronger kept look took the kept look off as well.
  'plain: sharpen it > crop to square > Keep > sharpen it > undo that > Keep',
  'plain: brighten it > crop to square > Keep > brighten it > Strength 0 > Keep',
  // 2026-12-16: the opposite of a look kept on its own was "nothing to keep".
  'tilted: make it warmer > Keep > make it cooler > Keep',
  // Keep stayed on for looks taken back in an area of their own, and added a step nobody could see.
  'plain: brighten it and crop to square > Keep > brighten it and make it warmer > undo that > Keep',
  // "Checking…" never ended: the same words sent again at once, and a drag past the strongest the look can go.
  'tilted: brighten it > Twice remove the background > Keep',
  'plain: reduce noise > sharpen it > sharpen it > sharpen it > Strength 150 > Keep',
  // 2026-12-16: a photo reopened with a look or a removed background on it could not be cropped or turned.
  'masked: crop tighter > Keep > crop to 4:5 > Keep > Undo > Undo > Redo > Redo > Reload',
  'masked: Mask off > crop to square > Keep > Reload',
  'masked: crop to 4:5 > Keep while opacity at 30 > Undo > Redo',
  'plain: remove the background > Keep > Reload > crop tighter > Keep > Undo > Redo > Reload',
  'large: brighten it > Keep > Reload > crop to 4:5 > Keep > Undo > Redo > Reload',
  'tilted: crop to 4:5 > Keep > make it warmer > Keep > Reload > rotate it 3 degrees > Keep > Undo > Redo > Reload',
  // 2026-12-16: a photo with a masked look on it could not be turned, in Ask or with the crop tool.
  'masked: rotate it 3 degrees > Keep > Undo > Redo > Reload',
  'masked: Mask off > rotate it 3 degrees > Keep > Reload',
  'plain: remove the background > Keep > Reload > rotate it 3 degrees > make it warmer > Keep > Undo > Redo > Reload',
  'large: brighten it > Keep > Reload > rotate it 3 degrees > Keep > Undo > Redo > Reload',
  'large: brighten it > Keep > Reload > rotate it 3 degrees > Keep while opacity at 30 > Undo > Redo',
  // 2026-12-16: a photo with its own mask was refused after it was reopened, undone or edited.
  'plain: Mask add > brighten it > Keep > Undo > Redo > Reload > make it warmer > Keep',
  'plain: Mask add > Mask off > brighten it > Keep > Undo > Redo > Reload > make it warmer > Keep',
  'plain: Mask add > Mask feather 8 > Mask density 60 > brighten it > Keep > Undo > Redo > Reload > sharpen it > Keep',
  'plain: Mask add > Mask paint > Mask off > brighten it > Keep > Undo > Redo > Reload',
  'textured: Mask add > crop to square > Keep > make it warmer > Keep > Undo > Undo > Redo > Redo > Reopen',
  'large: Mask add > brighten it > Strength 50 > Keep > Opacity 60 > Undo > Reload',
  'plain: brighten it > Keep > Mask add > make it warmer > Keep > Undo > Redo',
  'plain: Mask add > Mask invert > Mask off > brighten it > Keep > Undo > Redo > Reload',
  'tilted: Mask add > rotate it 3 degrees > Keep > Undo > Redo > Reload',
  // 2026-12-16: a photo whose own mask hides part of it was refused.
  'plain: Mask add > Mask paint > brighten it > Keep > Undo > Redo > Reload > make it warmer > Keep',
  'plain: Mask add > Mask paint > Mask invert > sharpen it > Keep > Undo > Redo > Reload',
  'transparent: Mask add > brighten it > Keep > Undo > Redo > Reload',
  'large: Mask add > Mask paint > make it warmer > Strength 50 > Keep > Undo > Redo > Reload > brighten it > Keep',
  'textured: Mask add > Mask paint > crop to square > Keep > brighten it > Keep > Undo > Undo > Redo > Redo > Reload',
  'tilted: Mask add > Mask paint > rotate it 3 degrees > Keep > Undo > Redo > Reload',
  // 2026-12-16: a look asked for on an open crop or turn, or a crop or turn on an open look, was refused.
  'masked: rotate it 3 degrees > add a vignette > Keep > Undo > Redo > Reload',
  'masked: rotate it 3 degrees > brighten it > Keep > Undo > Redo',
  'masked: brighten it > crop to square > Keep > Undo > Redo',
  'plain: brighten it > rotate it 3 degrees > Keep > Undo > Redo',
  'plain: remove the background > Keep > Reload > crop to square > add a vignette > Keep > Undo > Redo',
  'plain: remove the background > Keep > Reload > rotate it 3 degrees and add a vignette > Keep',
  // 2026-12-16: a look kept to the product spread over a white background once a turn joined it, and the draft showed
  // the mask of an earlier look in the wrong place.
  'white: make it warmer > rotate it 3 degrees > Keep > Undo > Redo',
  'white: darken it > rotate it 3 degrees > Keep',
  'white: make it warmer > Keep > rotate it 3 degrees > Keep > Undo > Redo',
  'white: rotate it 3 degrees and make it warmer > Keep > Undo > Redo',
  'white: rotate it 3 degrees > brighten it > Keep',
  'white: make it warmer > crop to square > Keep',
  'masked: crop to square > add a vignette > Keep > Undo > Redo',
  'masked: rotate it 3 degrees > add a vignette > Keep',
  // 2026-12-17: a crop and a look said in one message showed the whole photo with no crop frame, yet Keep cropped it.
  'white: make it warmer and crop to square > Keep > Undo > Redo',
  'white: crop to square and make it warmer > Keep',
  'white: rotate it 3 degrees, crop to square and make it warmer > Keep',
  'white: crop to square > make it warmer > Keep',
  'white: make it warmer > Keep > crop to square > Keep',
  'plain: make it warmer and crop to square > Keep',
  'large: make it warmer and crop to square > Keep',
  // 2026-12-16: a look on a white product changed only the faces its mask held, with hard steps between them.
  'cabinet: darken it > Keep > Undo > Redo',
  'cabinet: make it warmer > Keep',
  'cabinet: darken it and crop to square > Keep',
  'cabinet: crop to square > brighten it > Keep',
];

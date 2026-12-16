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
];

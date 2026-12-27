/**
 * The app's own tools that a stroke may use by name: each finds its things by itself, all over the photo, and mends them.
 * The list is closed (`draft-handroute`). A stroke says which one, where, and at most how readily a mark counts: no more
 * than a person sets when the tool is open. Cables and stains are not in it: there strokes do as well or better.
 */
export const EXACT_USES = {
  specks: { name: 'Specks', job: 'dust and small marks all over a scanned print or a plain background, many too small for you to see; on carpet or cloth it finds few', amount: true },
  folds: { name: 'Scratches and folds', job: 'the scratches, creases and folds of an old print', amount: false },
  skin: { name: 'Skin spots', job: 'red spots on skin; moles and freckles stay', amount: false },
} as const satisfies Readonly<Record<string, { readonly name: string; readonly job: string; readonly amount: boolean }>>;
export type ExactUse = keyof typeof EXACT_USES;
export const EXACT_NAMES = Object.keys(EXACT_USES) as readonly ExactUse[];

import type { JudgeInput } from './judge';
import { checkType } from './labelPack';
import type { EvalCropBox, EvalTaskDefinition } from './types';

export const CLARIFIED_RUBRIC_VERSION = 'clarified-rubric-v1';
export const RETAINED_RUBRIC_VERSION = 'clarified-rubric-retained-v1';
export const CLARIFIED_RUBRIC_VERSIONS = [CLARIFIED_RUBRIC_VERSION, RETAINED_RUBRIC_VERSION] as const;
export type ClarifiedRubricVersion = typeof CLARIFIED_RUBRIC_VERSIONS[number];

const criteria: Readonly<Record<string, string>> = {
  'cleanup quality': 'Use the native views of the repaired area and its join to the surrounding surface. Pass if the texture, edges and shading continue across the repair. Fail for a visible repair-shaped seam, halo, smudge, patch, or clipped edge. If the area is obscured or missing from the evidence, mark uncertain.',
  'color change': 'Compare the requested surface in the full frames and the paint in the native views. Pass if the surface reads as the requested color while highlights and shadows still follow its shape. Fail if the surface reads as the wrong hue or tone, or the paint is visibly flattened. Evaluate coverage separately when another check asks for it.',
  'color coverage': 'Scan the requested surface in the full result and inspect the supplied native views of its panels, edges and recesses. Pass if no distinct patch of original paint remains inside the requested painted area. Fail if an identifiable old-color patch follows a missed piece of painted surface. Lighting variation and naturally unpainted details do not count as missed paint.',
  'hardware detail': 'Compare the same hardware or lettering in the native views. Pass if visible shapes, counts, edges and text remain recognizable at the source level of detail. Fail for a changed or missing part, invented detail, clearer source text becoming garbled, or loss of a visible edge. Do not require detail the source never resolved.',
  'outside preservation': 'Compare areas outside the requested edit in the full frames, then inspect any supplied protected details at native resolution. Pass if their content, geometry and appearance are visibly preserved. Fail for a localized blur, erase, recolor, deformation or added detail outside the edit. If the views cannot establish whether a protected detail changed, mark uncertain.',
  'text removal': 'Locate the requested text in the source, scan the whole result, then inspect the same area at native resolution. Pass when no recognizable stroke, letter-shaped trace or associated shadow remains. Fail if any of those survive. Do not count unrelated lettering or ordinary surface texture as residue.',
  'tone change': 'Compare the named surface in the full frames and in the matching native views. Pass for a visible change in the requested direction and of the requested magnitude, with texture and shadows still distinguishable. Fail for no visible adjustment, the opposite adjustment, or clipped highlights or crushed shadows that erase detail. If exposure cannot be compared from the evidence, mark uncertain.',
};

const trialTypes = Object.keys(criteria).sort();
// The replay report records which trial changes met the development agreement and pass-rate criteria.
const retainedTypes = ['cleanup quality', 'color change', 'color coverage', 'outside preservation', 'tone change'];

export function clarifiedCheckTypes(version: ClarifiedRubricVersion): readonly string[] {
  return version === RETAINED_RUBRIC_VERSION ? retainedTypes : trialTypes;
}

export function hasClarifiedCheck(task: EvalTaskDefinition, version: ClarifiedRubricVersion): boolean {
  const types = clarifiedCheckTypes(version);
  return task.rubric.some(check => types.includes(checkType(task, check.id)));
}

function nativeReviewBoxes(input: JudgeInput, types: readonly string[]): readonly EvalCropBox[] {
  const { task, source } = input;
  // Source coordinates transfer through resizing. Reframing can move the subject to a different place.
  if (['catalogue', 'framing', 'straighten'].includes(task.category)) return [];
  const preservation = task.preservationCrops ?? [];
  const editFirst = task.rubric.some(check => {
    const type = checkType(task, check.id);
    return types.includes(type) && ['cleanup quality', 'color change', 'color coverage', 'text removal', 'tone change'].includes(type);
  });
  const boxes = editFirst ? [...task.cropBoxes, ...preservation] : [...preservation, ...task.cropBoxes];
  const unique = new Map<string, EvalCropBox>();
  for (const box of boxes) {
    if (box.x + box.width > source.width || box.y + box.height > source.height) continue;
    const key = [box.x, box.y, box.width, box.height].join('/');
    if (!unique.has(key)) unique.set(key, box);
  }
  return [...unique.values()].slice(0, 5);
}

export function clarifiedJudgeInput(input: JudgeInput, version: ClarifiedRubricVersion): JudgeInput {
  if (!hasClarifiedCheck(input.task, version)) return input;
  const types = clarifiedCheckTypes(version);
  const task = {
    ...input.task,
    preservationCrops: nativeReviewBoxes(input, types),
    rubric: input.task.rubric.map(check => {
      const type = checkType(input.task, check.id);
      const clarification = types.includes(type) ? criteria[type] : undefined;
      return clarification ? { ...check, check: `${check.check} Decision criteria: ${clarification}` } : check;
    }),
  };
  return { ...input, task };
}

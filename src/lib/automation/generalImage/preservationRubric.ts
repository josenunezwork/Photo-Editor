import type { GeneralImagePreservationFamily, GeneralImageRequestContract } from './requestContract';

export interface GeneralImagePreservationCheck {
  readonly id: string;
  readonly check: string;
}

export interface GeneralImagePreservationCheckResult {
  readonly id: string;
  readonly result: 'pass' | 'fail' | 'unclear';
  readonly observation: string;
}

const RUBRICS = {
  glass: [
    { id: 'interior-realism', check: 'Objects look physically seated in dim, recessed interiors. Inspect shelf contact, depth and silhouettes for flat pasted-in edges.' },
    { id: 'glass-plausibility', check: 'Pane shading and reflections agree across the full bank and with the room. Look for added milky patches, painted streaks, smear, doubled outlines and abrupt transitions between panes. Preserve explicitly protected glass.' },
    { id: 'hardware-preserved', check: 'Compare frames, shelf edges, keypads, latches and nameplates at native scale for loss of detail, tint or spill.' },
    { id: 'people-room-preserved', check: 'Compare people, faces, hair, sleeves, floor and the rest of the room outside the requested edit for unintended changes.' },
  ],
  composite: [
    { id: 'floor-shadow', check: 'The footprint has a continuous, believable contact shadow with soft falloff into the floor. Check the center and both ends. A faint line or hard diagonal join still fails.' },
    { id: 'lighting-match', check: 'Product lighting and shading match the surrounding scene’s direction, softness and color temperature while preserving material and albedo.' },
    { id: 'edge-integration', check: 'Inspect the base, corners and upper silhouette for hard cutout edges, matte fringe, doubled contours or invented detail.' },
    { id: 'people-and-product-intact', check: 'Preserve people and product identity, lettering, hardware, geometry and native detail outside the requested lighting and edge treatment.' },
  ],
  overlay: [
    { id: 'text-removed', check: 'The requested overlay is gone across its full original footprint, including faint gray or tinted strokes, shadows and embossed-looking ghost letters. Check smooth fields as well as seams.' },
    { id: 'product-faithful', check: 'Compare original geometry, finishes, door seams and locks at native scale for interrupted edges, tint, smears or lost sharpness.' },
    { id: 'hardware-and-labels', check: 'Where the overlay crossed slots, plates, rivets, hinges, labels or original lettering, every edge and original mark still reads clearly, with no retouch trace or invented detail.' },
    { id: 'background-preserved', check: 'Background outside the requested edits and the product boundary remain faithful. The cleaned backdrop has no leftover letters, tinted patches or retouch seams.' },
  ],
  'surface-text': [
    { id: 'surface-mark-removed', check: 'The specified original lettering or engraving is gone across its full footprint without ghost strokes.' },
    { id: 'surface-reconstructed', check: 'The repaired finish, grain and lighting match the adjoining material. Inspect native detail for smears, tint and abrupt edges.' },
    { id: 'surrounding-detail-preserved', check: 'Nearby edges, hardware and original marks outside the requested removal stay recognizable and intact.' },
  ],
  background: [
    { id: 'background-replaced', check: 'Check that the new backdrop matches the requested appearance and that unwanted pieces of the old scene, including marks requested for removal, are gone.' },
    { id: 'subject-preserved', check: 'The retained subject has the same recognizable shape, material, openings and original detail at corresponding locations.' },
    { id: 'subject-edge', check: 'Inspect the full boundary for clipped parts, residual backdrop, halos, jagged edges and filled holes that should show the new backdrop.' },
  ],
  framing: [
    { id: 'framing', check: 'Verify the requested crop, alignment, padding and placement. Check for clipped required elements, unintended blank corners and distortion.' },
    { id: 'framed-detail-preserved', check: 'Inspect corresponding positions for faithful proportions, finishes, lettering, hardware and protected people or objects.' },
  ],
  badge: [
    { id: 'badge-removed', check: 'The requested badge, outline and any lettering are fully removed. Other marks specified for preservation remain intact.' },
    { id: 'locker-unchanged', check: 'The subject retains its texture, proportions, trim and hardware except for requested edits. Compare the nearby edges at native scale.' },
    { id: 'background-clean', check: 'If the old badge location is still in frame, compare it to the adjoining result at native scale. Fail visible faint colored or gray flecks, rectangular off-tone patches, halos and retouch boundaries.' },
  ],
  recolor: [
    { id: 'finish', check: 'The requested surfaces have the requested finish throughout. Check remaining source hue at seams, outer edges, vents and legs, while preserving material and texture.' },
    { id: 'hardware-preserved', check: 'Compare multiple silver or otherwise protected handle rims, number plates, locks and vent openings at native scale. Fail blue or other color spill, jagged pale fringes, filled holes or lost sharpness, even in one tier.' },
    { id: 'geometry-faithful', check: 'Door seams, hardware shapes, proportions and perforation geometry align with the source, including narrow edges.' },
    { id: 'outside-unchanged', check: 'Areas outside the requested edits, such as background, leg openings and branding, remain faithful. Compare both pixels beside subject edges and quieter untouched areas.' },
  ],
  upscale: [
    { id: 'target-dimensions', check: 'The result matches the explicitly requested dimensions or scale without changing the requested framing.' },
    { id: 'sharpness', check: 'At the result’s native scale, fine source detail reads genuinely sharper. Inspect repeated edges, vents, handles and small print for softness; higher pixel dimensions or more contrast alone do not pass.' },
    { id: 'no-invented-detail', check: 'No invented lettering, detail, false edges, ringing or artificial texture appears in the enlargement. Compare to the detail supported by the source.' },
    { id: 'product-fidelity', check: 'Compare product colors, construction, geometry and existing brand marks at corresponding locations.' },
  ],
} as const satisfies Record<GeneralImagePreservationFamily, readonly GeneralImagePreservationCheck[]>;

const EFFECT_CHECKS = new Set(['interior-realism', 'glass-plausibility', 'floor-shadow', 'lighting-match', 'edge-integration',
  'text-removed', 'surface-mark-removed', 'surface-reconstructed', 'background-replaced', 'framing', 'badge-removed', 'finish', 'sharpness']);
const CONTEXT_CHECKS = new Set(['people-room-preserved', 'background-preserved', 'background-clean', 'outside-unchanged']);

export function generalImagePreservationRubric(request: GeneralImageRequestContract): readonly GeneralImagePreservationCheck[] {
  const { families, targetSize } = request;
  const dimensions = targetSize && (families.includes('framing') || families.includes('background'))
    ? `Verify the result is exactly ${targetSize.width} × ${targetSize.height} px at the requested output size.` : '';
  if (families.length === 0) return [];
  if (families.length === 1) {
    const checks: readonly GeneralImagePreservationCheck[] = RUBRICS[families[0]!];
    return dimensions ? [{ ...checks[0]!, check: `${checks[0]!.check} ${dimensions}` }, ...checks.slice(1)] : checks;
  }

  // The critic wire admits four rows. Group compound checks by purpose and retain the IDs used by measured concerns.
  const all = families.flatMap<GeneralImagePreservationCheck>(family => RUBRICS[family]);
  const checks: readonly GeneralImagePreservationCheck[] = [
    { id: families.includes('recolor') ? 'finish' : 'requested-edits', check: [dimensions, ...all.filter(({ id }) => EFFECT_CHECKS.has(id)).map(({ check }) => check)].filter(Boolean).join(' ') },
    { id: 'product-faithful', check: all.filter(({ id }) => !EFFECT_CHECKS.has(id) && !CONTEXT_CHECKS.has(id) && id !== 'target-dimensions').map(({ check }) => check).join(' ') },
    { id: 'outside-unchanged', check: all.filter(({ id }) => CONTEXT_CHECKS.has(id)).map(({ check }) => check).join(' ') },
    { id: 'target-dimensions', check: dimensions ? '' : all.find(({ id }) => id === 'target-dimensions')?.check ?? '' },
  ];
  return checks.filter(({ check }) => check.length > 0);
}

export function isGeneralImageEditCheck(id: string): boolean {
  return EFFECT_CHECKS.has(id) || id === 'requested-edits' || id === 'target-dimensions';
}

export function formatGeneralImagePreservationRubric(checks: readonly GeneralImagePreservationCheck[], protectedDetails: readonly string[] = []): string {
  return [
    'Compare the whole source and result, then inspect every supplied pair of corresponding native-resolution detail views. A visible defect in any relevant crop fails its check even if the whole result looks convincing. Separate existing source flaws from new damage. Report each check as pass, fail, or unclear, with a concrete observation identifying the feature and location. If evidence is insufficient, mark the check unclear and request a close-up when available. Respect explicit user scope and preservation instructions.',
    ...protectedDetails.map(detail => `- Explicit protection requested by the person: ${detail}`),
    ...checks.map(({ id, check }) => `- ${id}: ${check}`),
  ].join('\n');
}

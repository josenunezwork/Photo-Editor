import { isCompositeGroundingGoal } from './findingScopedFootprint';
import { isGeneralImageGlassContentsIntent } from './glassContentsIntent';
import { isOverlayTextRemovalIntent } from './overlayTextGuard';

export interface GeneralImagePreservationCheck {
  readonly id: string;
  readonly check: string;
}

export interface GeneralImagePreservationCheckResult {
  readonly id: string;
  readonly result: 'pass' | 'fail' | 'unclear';
  readonly observation: string;
}

export const GENERAL_IMAGE_RECOLOR_INTENT_RE = /\b(?:recolou?r|change\s+(?:the\s+)?colou?r|repaint)\b|\bmake\s+(?:this|the)\s+(?:[\w-]+\s+){1,4}(?:dark\s+|light\s+|deep\s+|bright\s+|matte\s+|glossy\s+|navy\s+|royal\s+|forest\s+|hunter\s+|slate\s+|charcoal\s+)?(?:red|blue|green|yellow|orange|purple|violet|pink|black|white|grey|gray|tan|beige|brown|bronze|silver|gold|navy|teal|maroon|burgundy|olive|cream|ivory)\b/i;

const REMOVE_BADGE = /\b(?:remove|erase|delete|strip|wipe|clear)\b[^.!?\n]{0,80}\b(?:logo|badge|seal|sticker|emblem|brand\s+mark)\b/i;
const UPSCALE = /\b(?:upscal\w*|enlarg\w*|super[- ]?resolution)\b|\b\d{3,5}\s*[×x]\s*\d{3,5}\b/i;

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
    { id: 'background-preserved', check: 'Background and product/background boundary remain faithful. The cleaned backdrop has no leftover letters, tinted patches or retouch seams.' },
  ],
  badge: [
    { id: 'badge-removed', check: 'The requested badge, outline and any lettering are fully removed. Other marks specified for preservation remain intact.' },
    { id: 'locker-unchanged', check: 'The subject keeps its original texture, geometry, plinth, trim and hardware. Compare the nearby edges at native scale.' },
    { id: 'background-clean', check: 'Compare the old badge location to adjacent background at native scale. Fail visible faint colored or gray flecks, rectangular off-tone patches, halos and retouch boundaries.' },
  ],
  recolor: [
    { id: 'finish', check: 'The requested surfaces have the requested finish throughout. Check remaining source hue at seams, outer edges, vents and legs, while preserving material and texture.' },
    { id: 'hardware-preserved', check: 'Compare multiple silver or otherwise protected handle rims, number plates, locks and vent openings at native scale. Fail blue or other color spill, jagged pale fringes, filled holes or lost sharpness, even in one tier.' },
    { id: 'geometry-faithful', check: 'Door seams, hardware shapes, proportions and perforation geometry align with the source, including narrow edges.' },
    { id: 'outside-unchanged', check: 'Background, leg openings and branding outside the intended recolor remain faithful. Compare both pixels beside subject edges and quieter untouched areas.' },
  ],
  upscale: [
    { id: 'target-dimensions', check: 'The result matches the explicitly requested dimensions or scale without changing the requested framing.' },
    { id: 'sharpness', check: 'At the result’s native scale, fine source detail reads genuinely sharper. Inspect repeated edges, vents, handles and small print for softness; higher pixel dimensions or more contrast alone do not pass.' },
    { id: 'no-invented-detail', check: 'No invented lettering, detail, false edges, ringing or artificial texture appears in the enlargement. Compare to the detail supported by the source.' },
    { id: 'product-fidelity', check: 'Compare product colors, construction, geometry and existing brand marks at corresponding locations.' },
  ],
} as const satisfies Record<string, readonly GeneralImagePreservationCheck[]>;

export type GeneralImagePreservationFamily = keyof typeof RUBRICS;

function preservationFamily(text: string): GeneralImagePreservationFamily | null {
  if (isGeneralImageGlassContentsIntent(text)) return 'glass';
  if (isCompositeGroundingGoal(text)) return 'composite';
  if (REMOVE_BADGE.test(text)) return 'badge';
  if (isOverlayTextRemovalIntent([text])) return 'overlay';
  if (UPSCALE.test(text)) return 'upscale';
  if (GENERAL_IMAGE_RECOLOR_INTENT_RE.test(text)) return 'recolor';
  return null;
}

export function generalImagePreservationRubric(goal: string, directions: readonly string[] = []) {
  // Carry the goal's checklist across follow-ups that specify a detail of the same edit.
  for (const text of [...directions].reverse().concat(goal)) {
    const family = preservationFamily(text);
    if (family) return { family, checks: RUBRICS[family] };
  }
  return null;
}

export function formatGeneralImagePreservationRubric(checks: readonly GeneralImagePreservationCheck[]): string {
  return [
    'Compare the whole source and result, then inspect every supplied pair of corresponding native-resolution detail views. A visible defect in any relevant crop fails its check even if the whole result looks convincing. Separate existing source flaws from new damage. Report each check as pass, fail, or unclear, with a concrete observation identifying the feature and location. If evidence is insufficient, mark the check unclear and request a close-up when available. Respect explicit user scope and preservation instructions.',
    ...checks.map(({ id, check }) => `- ${id}: ${check}`),
  ].join('\n');
}

/**
 * The developer handoff package (DT7): tokens as JSON, the type scale as CSS
 * custom properties, and per-element geometry in device pixels.
 *
 * This is the artifact a developer is actually given. A PNG of a hero banner
 * tells them nothing they can implement; `--type-headline-size: 96px` and a list
 * of frames does.
 *
 * Everything here is read off the compiled materialization plan, which is the
 * only place the values exist as literals. Reading the SPEC instead would be
 * wrong twice over: a spec names sources rather than values (that is ADR 0040's
 * whole design), and the plan's numbers are the ones actually rendered, so a
 * handoff derived from anything else could disagree with the picture beside it.
 *
 * Both writers are pure and deterministic: same plan, byte-identical output. That
 * is what lets the package carry a digest that means something.
 */
import type {
  DesignMaterializationPlanV2,
  DesignPlanElementV2,
} from '@/lib/automation/studio/candidates/v2/compilerV2';
import type { DesignPaletteTokenIdV2, DesignTypeStepIdV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import { APP_NAME } from '@/lib/brand';
import { DELIVERY_COLOR_PROFILE_CLAIM_V1 } from './deliverableCatalogue';

export const DELIVERY_HANDOFF_V1 = 'delivery-handoff-v1' as const;

export interface DeliveryColorTokenV1 {
  readonly id: DesignPaletteTokenIdV2;
  /** `#rrggbb`; the alpha is carried separately so a consumer can choose its form. */
  readonly hex: string;
  readonly alphaBp: number;
  /** `#rrggbb` or `#rrggbbaa` — the exact literal the renderer used. */
  readonly css: string;
}

export interface DeliveryTypeTokenV1 {
  readonly id: DesignTypeStepIdV2;
  readonly fontSizePx: number;
  /** Unitless CSS `line-height`, the same number the renderer multiplied by. */
  readonly lineHeight: number;
  readonly letterSpacingPx: number;
  readonly fontWeight: number;
  readonly fontFamily: string;
}

export interface DeliveryElementGeometryV1 {
  readonly id: string;
  readonly kind: DesignPlanElementV2['kind'];
  readonly xPx: number;
  readonly yPx: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly opacity: number;
}

export interface DeliveryHandoffPackageV1 {
  readonly version: typeof DELIVERY_HANDOFF_V1;
  readonly kind: 'delivery-handoff-v1';
  readonly specDigest: string;
  readonly resolutionDigest: string;
  readonly canvasWidthPx: number;
  readonly canvasHeightPx: number;
  readonly colorProfile: typeof DELIVERY_COLOR_PROFILE_CLAIM_V1;
  readonly colors: readonly DeliveryColorTokenV1[];
  readonly type: readonly DeliveryTypeTokenV1[];
  readonly grid: Readonly<{
    readonly columns: number;
    readonly gutterPx: number;
    readonly marginXPx: number;
    readonly marginYPx: number;
  }> | null;
  readonly elements: readonly DeliveryElementGeometryV1[];
}

function hexWithAlpha(hex: string, alphaBp: number): string {
  if (alphaBp >= 10_000) return hex;
  const byte = Math.round((Math.max(0, alphaBp) * 255) / 10_000);
  return hex + byte.toString(16).padStart(2, '0');
}

/**
 * The type step a run inherits when it does not override — the plan carries
 * resolved values per run, so the step-level record is reconstructed from the
 * FIRST run that used the step. Runs of one step share size, family and tracking
 * by construction (the compiler resolves them from the step), so the first is
 * representative rather than arbitrary for those three.
 *
 * `fontWeight` is the exception and is stated plainly rather than glossed. The
 * compiler stores `step.weight + run.weightDelta` and does NOT keep the step's
 * base weight anywhere on the plan, so what lands in the token is the first
 * run's RESOLVED weight. Where that run carries a delta, the exported token is
 * the step's weight plus that delta — not the weight the type scale declares.
 *
 * That is a limitation of reading a design system back out of a resolved plan,
 * and the alternative (threading the specification in beside the plan) would put
 * two sources of the same fact in one writer. It is recorded here, pinned by a
 * test against the fixture's declared step weight so a run reorder cannot move a
 * shipped token silently, and left as the deferred fix.
 */
function typeTokens(plan: DesignMaterializationPlanV2): readonly DeliveryTypeTokenV1[] {
  const seen = new Map<DesignTypeStepIdV2, DeliveryTypeTokenV1>();
  for (const element of plan.elements) {
    if (element.kind !== 'text') continue;
    for (const run of element.runs) {
      if (seen.has(run.step)) continue;
      seen.set(run.step, Object.freeze({
        id: run.step,
        fontSizePx: run.fontSizePx,
        // Leading is a paragraph property (ADR 0039), so it lives on the element
        // rather than the run; the element that first used this step carries it.
        lineHeight: element.lineHeight,
        letterSpacingPx: run.letterSpacingPx,
        fontWeight: run.fontWeight,
        fontFamily: run.fontFamily,
      }));
    }
  }
  return Object.freeze([...seen.values()]);
}

function elementGeometry(plan: DesignMaterializationPlanV2): readonly DeliveryElementGeometryV1[] {
  const rows: DeliveryElementGeometryV1[] = [];
  for (const element of plan.elements) {
    if (element.kind === 'treatment') {
      // Document-wide and frameless. Reporting 0,0,0,0 for it would be a
      // geometry a consumer could lay out against; omitting it says there is none.
      continue;
    }
    rows.push(Object.freeze({
      id: element.id,
      kind: element.kind,
      xPx: element.frame.x,
      yPx: element.frame.y,
      widthPx: element.frame.width,
      heightPx: element.frame.height,
      opacity: element.opacity,
    }));
  }
  return Object.freeze(rows);
}

export function buildDeliveryHandoffPackageV1(plan: DesignMaterializationPlanV2): DeliveryHandoffPackageV1 {
  return Object.freeze({
    version: DELIVERY_HANDOFF_V1,
    kind: DELIVERY_HANDOFF_V1 as 'delivery-handoff-v1',
    specDigest: plan.specDigest,
    resolutionDigest: plan.resolutionDigest,
    canvasWidthPx: plan.canvasWidth,
    canvasHeightPx: plan.canvasHeight,
    colorProfile: DELIVERY_COLOR_PROFILE_CLAIM_V1,
    colors: Object.freeze(plan.palette.map((token) => Object.freeze({
      id: token.id,
      hex: token.color.hex,
      alphaBp: token.color.alphaBp,
      css: hexWithAlpha(token.color.hex, token.color.alphaBp),
    }))),
    type: typeTokens(plan),
    grid: plan.grid ? Object.freeze({
      columns: plan.grid.columns,
      gutterPx: plan.grid.gutterPx,
      marginXPx: plan.grid.marginXPx,
      marginYPx: plan.grid.marginYPx,
    }) : null,
    elements: elementGeometry(plan),
  });
}

/** Stable, pretty-printed JSON. Two spaces, key order as authored above. */
export function writeDeliveryTokensJsonV1(handoff: DeliveryHandoffPackageV1): string {
  return `${JSON.stringify(handoff, null, 2)}\n`;
}

/**
 * The same package as CSS custom properties on `:root`.
 *
 * Font families are quoted exactly as the plan resolved them, because a resolved
 * family is already a font STACK (`"Inter", system-ui, sans-serif`) and requoting
 * its parts would break the fallback chain.
 */
export function writeDeliveryTokensCssV1(handoff: DeliveryHandoffPackageV1): string {
  const lines: string[] = [
    `/* Generated by ${APP_NAME} delivery handoff. Do not edit by hand. */`,
    `/* spec ${handoff.specDigest} */`,
    `/* resolution ${handoff.resolutionDigest} */`,
    `/* colour: ${handoff.colorProfile} */`,
    ':root {',
    `  --canvas-width: ${handoff.canvasWidthPx.toString()}px;`,
    `  --canvas-height: ${handoff.canvasHeightPx.toString()}px;`,
  ];
  for (const color of handoff.colors) lines.push(`  --color-${color.id}: ${color.css};`);
  for (const step of handoff.type) {
    lines.push(`  --type-${step.id}-family: ${step.fontFamily};`);
    lines.push(`  --type-${step.id}-size: ${step.fontSizePx.toString()}px;`);
    lines.push(`  --type-${step.id}-line-height: ${step.lineHeight.toString()};`);
    lines.push(`  --type-${step.id}-letter-spacing: ${step.letterSpacingPx.toString()}px;`);
    lines.push(`  --type-${step.id}-weight: ${step.fontWeight.toString()};`);
  }
  if (handoff.grid) {
    lines.push(`  --grid-columns: ${handoff.grid.columns.toString()};`);
    lines.push(`  --grid-gutter: ${handoff.grid.gutterPx.toString()}px;`);
    lines.push(`  --grid-margin-x: ${handoff.grid.marginXPx.toString()}px;`);
    lines.push(`  --grid-margin-y: ${handoff.grid.marginYPx.toString()}px;`);
  }
  lines.push('}', '');
  return lines.join('\n');
}

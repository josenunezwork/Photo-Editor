/**
 * Shared humanization rules for validated agent-proposal parameters.
 *
 * One rule set renders machine parameter keys and validated scalar values as
 * local display text for the proposal review card, the diff-viewer captions,
 * and the run-history status lines. Everything humanized here is validated
 * local data — never model-authored prose. The proposal review card's
 * behavior is canonical: in particular, `content` strings render quoted in
 * every consumer.
 */

/** Machine code → display text: `gimpshop.` prefix and `_`/`-` separators dropped. */
export function humanizeAgentCode(value: string): string {
  return value.replace(/^gimpshop\./, "").replace(/[_-]/g, " ");
}

/**
 * Targeting keys identify what a proposal acts on rather than describing a
 * value change; review summaries and caption deltas omit them.
 */
export const PROPOSAL_TARGETING_KEYS: ReadonlySet<string> = new Set([
  "layer",
  "target",
  "action",
  "operation",
  "op",
]);

/** Parameter keys whose numeric values are pixel measurements. */
const PIXEL_VALUE_KEYS: ReadonlySet<string> = new Set([
  "radius",
  "width",
  "height",
  "fontSize",
  "x",
  "y",
]);

/** Validated scalar parameter values only — no objects, no model prose. */
export type AgentProposalScalar = string | number | boolean | null;

/** Parameter label rule (`opacityBps` → Opacity; everything else humanized). */
export function agentProposalParameterLabel(parameter: string): string {
  return parameter === "opacityBps" ? "Opacity" : humanizeAgentCode(parameter);
}

/**
 * Scalar value rule: `opacityBps` → %, `milliDegrees` → degrees, pixel-valued
 * keys → px, `lineHeight` → ×, quoted text `content`; other scalars render
 * as-is (`null` reads as "none").
 */
export function agentProposalScalarValue(
  parameter: string,
  value: AgentProposalScalar,
): string {
  if (value === null) return "none";
  if (parameter === "opacityBps" && typeof value === "number")
    return `${value / 100}%`;
  if (parameter === "milliDegrees" && typeof value === "number")
    return `${value / 1000}°`;
  if (PIXEL_VALUE_KEYS.has(parameter) && typeof value === "number")
    return `${value} px`;
  if (parameter === "lineHeight" && typeof value === "number")
    return `${value}×`;
  if (parameter === "content" && typeof value === "string") return `“${value}”`;
  if (typeof value === "string") return value;
  return String(value);
}

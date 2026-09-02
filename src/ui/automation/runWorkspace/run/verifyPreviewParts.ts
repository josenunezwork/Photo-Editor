/**
 * ADR 0033 — assembly of a multi-part verify observation.
 *
 * After a mutation, the next consented observation may carry up to three
 * labeled image parts beside the fresh capture: the retained pre-mutation
 * preview (`before`), the locally computed amplified diff heatmap (`diff`),
 * and an optional 1:1 close-up (`crop`) of a document rect the model asked to
 * examine. The manifest states, in order, exactly which parts ride and the
 * document-space coordinate mapping. Sequential labeled parts, never a
 * collage.
 *
 * Budget decision (ADR 0033 §Consent semantics, pinned by test): a multi-part
 * observation is ONE consented visual observation. The parts are one consented
 * generation of the same document pixels — they consume a single
 * visual-observation budget unit and a single consent, never one per part.
 *
 * Everything here is validated against the same ceilings as the primary
 * preview (≤1024 px edge, ≤1 MiB PNG) and the assembled manifest is re-parsed
 * through the strict wire parser before anything is staged: an assembly the
 * wire would refuse returns null instead.
 */
import {
  MAX_AGENT_PREVIEW_EDGE_V1,
  parseAgentPreviewManifestV1,
  type AgentPreviewManifestV1,
  type AgentPreviewPartImageV1,
  type AgentPreviewPartRoleV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  selectAgentPreviewPartsForWireBudgetV1,
  type AgentPreviewWireOmissionReasonV1,
} from '@/lib/automation/core/agentTurnWireBudget';

const MAX_PART_BYTES = 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

/** One retained/captured PNG part in the exact preview-snapshot field shape. */
export interface AgentVerifyPreviewPartInputV1 {
  readonly dataUrl: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly width: number;
  readonly height: number;
}

export interface AgentVerifyPreviewAssemblyV1 {
  /** Rides as `observation.previewManifest`, bound into the observation digest. */
  readonly manifest: AgentPreviewManifestV1;
  /** Rides as the turn request's `previewParts` (everything but the primary preview slot). */
  readonly previewParts: readonly AgentPreviewPartImageV1[];
  /** Explicit, transmitted reason for any valid part omitted by the wire budget. */
  readonly omittedParts: readonly Readonly<{ role: AgentPreviewPartRoleV1; reason: AgentPreviewWireOmissionReasonV1 }>[];
}

export interface AgentVerifyPreviewAssemblyInputV1 {
  readonly document: Readonly<{ width: number; height: number }>;
  /** The fresh post-mutation capture; it rides the primary `observation.preview` slot. */
  readonly after: AgentVerifyPreviewPartInputV1;
  readonly before?: AgentVerifyPreviewPartInputV1 | null;
  readonly diff?: AgentVerifyPreviewPartInputV1 | null;
  readonly crop?: Readonly<{
    image: AgentVerifyPreviewPartInputV1;
    rect: Readonly<{ x: number; y: number; width: number; height: number }>;
  }> | null;
}

function validPart(part: AgentVerifyPreviewPartInputV1): boolean {
  return (
    typeof part.dataUrl === 'string' &&
    part.dataUrl.startsWith(PNG_DATA_URL_PREFIX) &&
    SHA256.test(part.sha256) &&
    Number.isSafeInteger(part.byteLength) &&
    part.byteLength >= 1 &&
    part.byteLength <= MAX_PART_BYTES &&
    Number.isSafeInteger(part.width) &&
    Number.isSafeInteger(part.height) &&
    part.width >= 1 &&
    part.width <= MAX_AGENT_PREVIEW_EDGE_V1 &&
    part.height >= 1 &&
    part.height <= MAX_AGENT_PREVIEW_EDGE_V1
  );
}

function image(
  role: AgentPreviewPartRoleV1,
  part: AgentVerifyPreviewPartInputV1,
): AgentPreviewPartImageV1 {
  return Object.freeze({
    role,
    dataUrl: part.dataUrl,
    sha256: part.sha256,
    byteLength: part.byteLength,
    width: part.width,
    height: part.height,
  });
}

/**
 * Assembles the manifest and the extra part images for one verify turn, or
 * null when nothing beyond the primary preview would ride or when any part or
 * the manifest fails validation. Part order is pinned: before, after, diff,
 * crop (research principle 5: sequential labeled images).
 */
export function assembleAgentVerifyPreviewPartsV1(
  input: AgentVerifyPreviewAssemblyInputV1,
): AgentVerifyPreviewAssemblyV1 | null {
  const before = input.before ?? null;
  const diff = input.diff ?? null;
  const crop = input.crop ?? null;
  if (!before && !diff && !crop) return null;
  if ((before && !validPart(before)) || (diff && !validPart(diff)) || (crop && !validPart(crop.image))) return null;
  if (!validPart(input.after)) return null;
  const candidates = [
    ...(before ? [Object.freeze({ role: 'before' as const, part: before, dataUrl: before.dataUrl })] : []),
    ...(diff ? [Object.freeze({ role: 'diff' as const, part: diff, dataUrl: diff.dataUrl })] : []),
    ...(crop ? [Object.freeze({ role: 'crop' as const, part: crop.image, dataUrl: crop.image.dataUrl })] : []),
  ];
  const selection = selectAgentPreviewPartsForWireBudgetV1(input.after.dataUrl, candidates);
  if (!selection) return null;
  const sent = new Map(selection.included.map((candidate) => [candidate.role, candidate.part]));
  const manifestParts: { role: AgentPreviewPartRoleV1; width: number; height: number }[] = [];
  const previewParts: AgentPreviewPartImageV1[] = [];
  const sentBefore = sent.get('before');
  const sentDiff = sent.get('diff');
  const sentCrop = sent.get('crop');
  if (sentBefore) {
    manifestParts.push({ role: 'before', width: sentBefore.width, height: sentBefore.height });
    previewParts.push(image('before', sentBefore));
  }
  // The primary preview is labeled `after` only when a transition part rides
  // beside it; a crop-only observation honestly labels it `current`.
  manifestParts.push({ role: sentBefore || sentDiff ? 'after' : 'current', width: input.after.width, height: input.after.height });
  if (sentDiff) {
    manifestParts.push({ role: 'diff', width: sentDiff.width, height: sentDiff.height });
    previewParts.push(image('diff', sentDiff));
  }
  if (sentCrop) {
    manifestParts.push({ role: 'crop', width: sentCrop.width, height: sentCrop.height });
    previewParts.push(image('crop', sentCrop));
  }
  const manifest = parseAgentPreviewManifestV1({
    parts: manifestParts,
    document: { width: input.document.width, height: input.document.height },
    ...(sentCrop && crop ? { cropRect: { ...crop.rect } } : {}),
  });
  if (!manifest) return null;
  // Omission evidence remains local-only for V1 deployment compatibility:
  // older hosted companions reject unknown manifest fields. The sent manifest
  // states only bytes that actually left the browser.
  return Object.freeze({ manifest, previewParts: Object.freeze(previewParts), omittedParts: selection.omitted });
}

/**
 * Decodes a base64 PNG data URL and returns its byte length and SHA-256, or
 * null for anything that is not a bounded base64 PNG data URL. Used to retain
 * the locally computed diff heatmap as a provider-shareable part.
 */
export async function sha256OfPngDataUrlV1(
  dataUrl: string,
): Promise<Readonly<{ sha256: string; byteLength: number }> | null> {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_DATA_URL_PREFIX)) return null;
  const payload = dataUrl.slice(PNG_DATA_URL_PREFIX.length);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(payload) || payload.length % 4 !== 0) return null;
  let decoded = '';
  try {
    decoded = atob(payload);
  } catch {
    return null;
  }
  if (decoded.length < 1 || decoded.length > MAX_PART_BYTES) return null;
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index += 1) bytes[index] = decoded.charCodeAt(index);
  if (!globalThis.crypto?.subtle) return null;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return Object.freeze({ sha256, byteLength: bytes.byteLength });
}

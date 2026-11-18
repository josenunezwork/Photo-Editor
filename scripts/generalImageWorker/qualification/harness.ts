import { isRecord } from '@/lib/guards';
import { createHash } from 'node:crypto';

import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImagePixels, GeneralImagePublication, GeneralImageProposal, GeneralImageSourceBinding } from '@/lib/automation/generalImage/types';

import type { GeneralImageCompoundQualificationFixture, GeneralImageQualificationFixture, QualificationRgba } from './fixtures';
import { evaluateGeneralImageQualificationFixture, type GeneralImageQualificationOracle } from './oracles';

export const GENERAL_IMAGE_QUALIFICATION_MODEL_IDS = Object.freeze(['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6.2-sol']);

type QualificationCritique = Extract<GeneralImageProposal, { kind: 'critique' }> & {
  readonly metRequirementIds: readonly string[];
  readonly unmetRequirementIds: readonly string[];
};

/** Synthetic comparisons exercise provider admission; the independent byte oracle still judges fixture output. */
export function qualificationCritiqueProposal(requirements: readonly Readonly<{ id: string; text: string }>[], critique: QualificationCritique) {
  const ids = new Set(requirements.map(requirement => requirement.id));
  const claimed = [...critique.metRequirementIds, ...critique.unmetRequirementIds];
  if (ids.size !== requirements.length || claimed.length !== requirements.length || new Set(claimed).size !== claimed.length || claimed.some(id => !ids.has(id))) {
    throw new Error('Qualification critique must classify each request requirement exactly once.');
  }
  return {
    ...critique,
    sourceComparison: {
      revision: 'source-comparison-v2' as const,
      reviewScope: 'individual-item' as const,
      edgeEvidence: 'sufficient' as const,
      requirements: requirements.map(requirement => ({
        requirementId: requirement.id,
        sourceObservation: `Frozen source fixture for: ${requirement.text}`.slice(0, 400),
        candidateObservation: critique.metRequirementIds.includes(requirement.id)
          ? 'The deterministic mock candidate satisfies this fixture requirement.'
          : 'The deterministic mock candidate leaves this fixture requirement unmet.',
        result: critique.metRequirementIds.includes(requirement.id) ? 'met' as const : 'unmet' as const,
      })),
      preservation: {
        sourceLandmarks: ['The frozen fixture has fixed dimensions and a known protected-pixel set.'],
        candidateDifferences: ['Requested fixture changes only; independent byte and protection oracles run after publication.'],
        result: 'preserved' as const,
      },
    },
  };
}

export interface QualificationPublicationStub {
  readonly port: GeneralImageCanvasPort;
  readonly publications: readonly Readonly<{ pixels: GeneralImagePixels; historyEntryId: string; form: 'overlay' | 'replacement' }> [];
  readonly captures: readonly GeneralImagePixels[];
}
export interface QualificationFixtureReceipt {
  readonly fixtureId: string;
  readonly sourceDigest: string;
  readonly referenceDigest: string | null;
  readonly maskDigest: string | null;
  readonly oracle: GeneralImageQualificationOracle;
}

function digest(value: QualificationRgba): string { return createHash('sha256').update(`${value.width}x${value.height}\0`).update(value.rgba).digest('hex'); }
export function qualificationPixelsDigest(value: QualificationRgba): string { return digest(value); }
function asset(id: string, name: string, role: GeneralImageAsset['role'], value: QualificationRgba): GeneralImageAsset {
  const encoded = encodeGeneralImagePixels(value.width, value.height, value.rgba);
  if (encoded === null) throw new Error('Qualification fixture bytes are malformed.');
  return Object.freeze({ id, name, role, ...encoded });
}

export function qualificationFixtureAssets(fixture: GeneralImageQualificationFixture): readonly GeneralImageAsset[] {
  return Object.freeze([
    asset('source', 'Frozen source', 'source', fixture.source),
    ...(fixture.reference === null ? [] : [asset('reference', 'Frozen artwork', 'reference', fixture.reference)]),
    ...(fixture.mask === null ? [] : [asset('mask', 'Frozen edit mask', 'mask', fixture.mask)]),
  ]);
}

export function expectedFixtureProgram(fixture: GeneralImageQualificationFixture): string {
  const required = fixture.reference === null ? 'images["mask"]' : 'images["reference"]';
  return [
    'def edit(images, context):',
    `    _admitted = ${required}.shape`,
    `    out = np.array(${JSON.stringify(Array.from(fixture.expected.rgba))}, dtype=np.uint8).reshape((${fixture.expected.height}, ${fixture.expected.width}, 4))`,
    `    return {"pixels": out, "summary": "Frozen ${fixture.id} candidate", "measurements": {"fixture pixels": ${fixture.expected.width * fixture.expected.height}}}`,
  ].join('\n');
}

export function expectedCompoundFixtureProgram(fixture: GeneralImageCompoundQualificationFixture, step: 1 | 2): string {
  if (step === 1) {
    return [
      'def edit(images, context):',
      '    out = images["source"].copy()',
      '    artwork = images["reference"]',
      '    out[4:7, 6:10] = artwork',
      '    return {"pixels": out, "summary": "Placed the admitted artwork.", "measurements": {"placed pixels": 12}}',
    ].join('\n');
  }
  return [
    'def edit(images, context):',
    '    out = images["source"].copy()',
    '    mask = images["mask"][:, :, 3] > 0',
    '    ys, xs = np.indices(mask.shape)',
    '    selected = mask & (ys < 6)',
    '    out[:, :, 0][selected] = 38 + xs[selected] * 7',
    '    out[:, :, 1][selected] = 190 - ys[selected] * 11',
    '    out[:, :, 2][selected] = 62 + xs[selected] * 9',
    '    out[:, :, 3][selected] = 180',
    '    return {"pixels": out, "summary": "Recoloured the admitted masked band.", "measurements": {"recoloured pixels": int(selected.sum())}}',
  ].join('\n');
}

export function observationProgram(): string {
  return 'def edit(images, context):\n    return {"kind": "observation", "summary": "Located the bounded repair area.", "measurements": {"target x": 3, "target y": 2}}';
}
export function syntaxFailureProgram(): string { return 'def edit(images, context)\n    return {}'; }
export function endlessProgram(): string { return 'def edit(images, context):\n    while True:\n        pass'; }

export function fixtureReceipt(fixture: GeneralImageQualificationFixture, candidate: QualificationRgba): QualificationFixtureReceipt {
  return Object.freeze({ fixtureId: fixture.id, sourceDigest: digest(fixture.source), referenceDigest: fixture.reference === null ? null : digest(fixture.reference), maskDigest: fixture.mask === null ? null : digest(fixture.mask), oracle: evaluateGeneralImageQualificationFixture(fixture, candidate) });
}

function sameBinding(left: GeneralImageSourceBinding, right: GeneralImageSourceBinding): boolean {
  return left.documentId === right.documentId && left.revision === right.revision && left.generation === right.generation;
}

function overlay(source: GeneralImagePixels, candidate: GeneralImagePixels): GeneralImagePixels | null {
  if (source.width !== candidate.width || source.height !== candidate.height) return null;
  const before = decodeGeneralImagePixels(source);
  const top = decodeGeneralImagePixels(candidate);
  if (before === null || top === null) return null;
  const result = new Uint8Array(before);
  for (let offset = 0; offset < result.length; offset += 4) {
    if (top[offset + 3] === 0) continue;
    if (top[offset + 3] !== 255) return null;
    result.set(top.subarray(offset, offset + 4), offset);
  }
  return encodeGeneralImagePixels(source.width, source.height, result);
}

/** This native-proof stub captures each committed composite and admits one publication per source revision. */
export function createQualificationCanvasStub(initial: GeneralImageAsset | null = null): QualificationPublicationStub {
  const published: Array<Readonly<{ pixels: GeneralImagePixels; historyEntryId: string; form: 'overlay' | 'replacement' }>> = [];
  const captures: GeneralImagePixels[] = [];
  let source: GeneralImagePixels | null = initial;
  let binding: GeneralImageSourceBinding = { documentId: 'qualification-document', revision: 1, generation: 1 };
  let sourceKey = 'qualification-source-1';
  const usedRevisions = new Set<string>();
  return Object.freeze({
    get publications() { return Object.freeze([...published]); },
    get captures() { return Object.freeze([...captures]); },
    port: {
      async capture(signal: AbortSignal) {
        if (signal.aborted || source === null) return null;
        captures.push(source);
        return { binding, asset: Object.freeze({ id: 'source', name: 'Captured qualification composite', role: 'source', ...source }), sourceKey };
      },
      async publish(input: Parameters<GeneralImageCanvasPort['publish']>[0]): Promise<GeneralImagePublication> {
        const revisionKey = `${input.binding.documentId}:${input.binding.revision}:${input.binding.generation}`;
        if (input.signal.aborted || !sameBinding(input.binding, binding) || usedRevisions.has(revisionKey)) return { status: 'invalid' };
        const next = input.form === 'overlay'
          ? source === null ? null : overlay(source, input.pixels)
          : decodeGeneralImagePixels(input.pixels) === null ? null : input.pixels;
        if (next === null) return { status: 'invalid' };
        const count = published.length + 1;
        const historyEntryId = `qualification-history-${count}`;
        published.push(Object.freeze({ pixels: next, historyEntryId, form: input.form }));
        usedRevisions.add(revisionKey);
        source = next;
        binding = { ...binding, revision: binding.revision + 1 };
        sourceKey = `qualification-source-${binding.revision}`;
        return { status: 'published', historyEntryId, layerId: `qualification-layer-${count}`, form: input.form, binding: input.binding, sourceKey };
      },
    },
  });
}

/** Only allowlisted API identifiers enter receipts; provider messages can echo credentials or task input. */
export function qualificationProviderResponse(status: number, payload: unknown): Readonly<{ status: number; errorCode: string | null }> {
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : null;
  const allowed = ['invalid_api_key', 'insufficient_quota', 'rate_limit_exceeded', 'model_not_found', 'invalid_json_schema', 'unsupported_parameter', 'invalid_request_error'];
  const code = error?.code;
  return Object.freeze({ status, errorCode: error === null ? null : typeof code === 'string' && allowed.includes(code) ? code : 'other' });
}

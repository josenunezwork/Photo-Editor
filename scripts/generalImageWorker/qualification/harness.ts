import { isRecord } from '@/lib/guards';
import { createHash } from 'node:crypto';

import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImagePixels, GeneralImagePublication } from '@/lib/automation/generalImage/types';

import type { GeneralImageQualificationFixture, QualificationRgba } from './fixtures';
import { evaluateGeneralImageQualificationFixture, type GeneralImageQualificationOracle } from './oracles';

export interface QualificationPublicationStub {
  readonly port: GeneralImageCanvasPort;
  readonly publications: readonly Readonly<{ pixels: GeneralImagePixels; historyEntryId: string }> [];
}
export interface QualificationFixtureReceipt {
  readonly fixtureId: string;
  readonly sourceDigest: string;
  readonly referenceDigest: string | null;
  readonly maskDigest: string | null;
  readonly oracle: GeneralImageQualificationOracle;
}

function digest(value: QualificationRgba): string { return createHash('sha256').update(`${value.width}x${value.height}\0`).update(value.rgba).digest('hex'); }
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

export function observationProgram(): string {
  return 'def edit(images, context):\n    return {"kind": "observation", "summary": "Located the bounded repair area.", "measurements": {"target x": 3, "target y": 2}}';
}
export function syntaxFailureProgram(): string { return 'def edit(images, context)\n    return {}'; }
export function endlessProgram(): string { return 'def edit(images, context):\n    while True:\n        pass'; }

export function fixtureReceipt(fixture: GeneralImageQualificationFixture, candidate: QualificationRgba): QualificationFixtureReceipt {
  return Object.freeze({ fixtureId: fixture.id, sourceDigest: digest(fixture.source), referenceDigest: fixture.reference === null ? null : digest(fixture.reference), maskDigest: fixture.mask === null ? null : digest(fixture.mask), oracle: evaluateGeneralImageQualificationFixture(fixture, candidate) });
}

/** The stub proves controller admission and one explicit publication only; browser/GPU rendering remains a separate proof. */
export function createQualificationCanvasStub(): QualificationPublicationStub {
  const published: Array<Readonly<{ pixels: GeneralImagePixels; historyEntryId: string }>> = [];
  return Object.freeze({
    get publications() { return Object.freeze([...published]); },
    port: {
      async capture() { return null; },
      async publish(input: Parameters<GeneralImageCanvasPort['publish']>[0]): Promise<GeneralImagePublication> {
        if (published.length !== 0 || input.binding.documentId !== 'qualification-document' || input.binding.revision !== 1 || input.binding.generation !== 1) return { status: 'invalid' };
        published.push(Object.freeze({ pixels: input.pixels, historyEntryId: 'qualification-history-1' }));
        return { status: 'published', historyEntryId: 'qualification-history-1', layerId: 'qualification-layer-1', form: input.form, binding: input.binding, sourceKey: null };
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

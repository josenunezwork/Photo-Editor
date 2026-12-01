import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { describe, expect, it } from 'vitest';
import { parseGeneralImageDeliveryGateStatus as status, parseGeneralImageDeliveryGatePrepareRequest as prepare, parseGeneralImageDeliveryGatePrepareResult as prepared, parseGeneralImageDeliveryGateEvaluateRequest as evaluate, parseGeneralImageDeliveryGateEvaluateResult as evaluated } from './deliveryGateProtocol';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as version2 } from './deliveryGateTypes';

const pixels = { width: 1, height: 1, rgbaBase64: 'AQID/w==' };
const hashes = { sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64) };
const instance = { id: 'product-0', kind: 'product', areaFraction: 0.5, score: 0.9 };
const prep = { version, taskId: 'task-1', source: pixels, productPrompts: ['hat'] };
const result = { version, gateVersion: 1, pass: true, failures: [], measured: ['product-hue'], unmeasured: { 'person-identity': 'No person mask.' }, targetInstanceIds: ['product-0'], products: { dePixelP95: 0, ssim: 1, edgeF1: null }, people: null };
const request = { version, taskId: 'task-1', ...hashes, candidate: pixels, targetAlpha8Base64: '/w==' };
const parsers: readonly [string, (value: unknown) => unknown, Record<string, unknown>][] = [
  ['status', status, { version, ready: true, segmentation: 'sam3.1-multiplex', gateVersion: 1 }],
  ['prepare', prepare, prep], ['prepared', prepared, { version, ...hashes, instances: [instance] }], ['evaluate', evaluate, request], ['evaluated', evaluated, result],
];

describe('delivery gate exact wire protocol', () => {
  it.each(parsers)('%s accepts a valid shape and rejects unknown keys, versions, accessors and missing fields', (_name, parse, shape) => {
    expect(parse(shape)).toEqual(shape);
    expect(parse({ ...shape, unexpected: true })).toBeNull();
    expect(parse({ ...shape, version: 'wrong' })).toBeNull();
    const missing = { ...shape }; delete missing.version; expect(parse(missing)).toBeNull();
    expect(parse(Object.defineProperty({ ...shape }, 'version', { enumerable: true, get: () => { throw Error('getter must not run'); } }))).toBeNull();
  });
  it.each(['', 'with space', '../task', 'a'.repeat(81)])('rejects bad task id %s', taskId => {
    expect(prepare({ ...prep, taskId })).toBeNull(); expect(evaluate({ ...request, taskId })).toBeNull();
  });
  it('projects worker extensions out of v1 prepare while validating all known fields', () => {
    const worker = { ignoreUnknownKeys: true };
    const future = { ...prep, futureBatch: { new: 'option' }, layerProgram: true };
    expect(prepare(future, worker)).toEqual({ ...prep, layerProgram: true });
    expect(prepare({ ...future, version: version2 }, worker)).toBeNull();
    expect(prepare({ ...future, source: { ...pixels, extra: true } }, worker)).toBeNull();
    expect(prepare({ ...future, layerProgram: false }, worker)).toBeNull();
    expect(prepare(Object.defineProperty({ ...prep }, 'futureBatch', {
      enumerable: true, get: () => { throw Error('getter must not run'); },
    }), worker)).toBeNull();
  });
  it.each([Array.from({ length: 13 }, (_, i) => `p${i}`), [''], ['  '], [' hat'], ['hat '], ['hat', 'hat'], ['x'.repeat(121)], new Array(1)])('rejects invalid prompts %j', productPrompts => expect(prepare({ ...prep, productPrompts })).toBeNull());
  it('accepts empty prompts, null target, and rejects malformed rasters or alpha', () => {
    expect(prepare({ ...prep, productPrompts: [] })).not.toBeNull();
    expect(evaluate({ ...request, targetAlpha8Base64: null })).not.toBeNull();
    for (const targetAlpha8Base64 of ['', 'AAA=', '/x==', 3]) expect(evaluate({ ...request, targetAlpha8Base64 })).toBeNull();
    expect(prepare({ ...prep, source: { ...pixels, width: 2 } })).toBeNull();
    expect(evaluate({ ...request, candidate: { ...pixels, extra: true } })).toBeNull();
  });
  it('rejects invalid hashes on both sides', () => {
    for (const key of ['sourceSha256', 'promptsSha256']) {
      expect(prepared({ version, ...hashes, instances: [], [key]: 'x'.repeat(64) })).toBeNull();
      expect(evaluate({ ...request, [key]: 'a'.repeat(63) })).toBeNull();
    }
  });
  it('rejects overlarge, duplicate, sparse and invalid instances', () => {
    const parse = (instances: unknown) => prepared({ version, ...hashes, instances });
    expect(parse(Array.from({ length: 17 }, (_, i) => ({ ...instance, id: `product-${i}` })))).toBeNull();
    expect(parse([instance, instance])).toBeNull(); expect(parse(new Array(1))).toBeNull();
    for (const change of [{ id: 'product-100' }, { kind: 'person' }, { score: Infinity }, { score: -1 }, { score: 1.1 }, { areaFraction: 0 }, { areaFraction: 1.1 }, { unknown: 1 }]) expect(parse([{ ...instance, ...change }])).toBeNull();
  });
  it('rejects contradictory pass, duplicate checks and collateral or unknown failures', () => {
    for (const failures of [['product-hue'], ['collateral-strong'], ['unknown'], ['dimensions', 'dimensions']]) expect(evaluated({ ...result, failures })).toBeNull();
    expect(evaluated({ ...result, pass: false })).toBeNull();
    expect(evaluated({ ...result, measured: ['product-hue', 'product-hue'] })).toBeNull();
    expect(evaluated({ ...result, measured: ['collateral-strong'] })).toBeNull();
    expect(evaluated({ ...result, unmeasured: { 'collateral-strong': 'No collateral.' } })).toBeNull();
    expect(evaluated({ ...result, unmeasured: { 'person-identity': 'x'.repeat(201) } })).toBeNull();
    expect(evaluated({ ...result, targetInstanceIds: ['product-0', 'product-0'] })).toBeNull();
    expect(evaluated({ ...result, pass: false, failures: ['dimensions'] })).not.toBeNull();
    // Strict v1 never carries failureReasons or notes (older v1 readers use exact-key parsing and would reject them); v2 carries both.
    expect(evaluated({ ...result, pass: false, failures: ['person-identity'], failureReasons: ['person colour tone shifted'] })).toBeNull();
    expect(evaluated({ ...result, pass: true, notes: ['people in the edited area were changed with it'] })).toBeNull();
    expect(evaluate({ ...request, version: version2 })).toMatchObject({ version: version2 });
    const v2Fail = evaluated({ ...result, version: version2, pass: false, failures: ['person-identity'], failureReasons: ['person colour tone shifted', 'edges smeared into the subject'] });
    expect(v2Fail).toMatchObject({ version: version2, pass: false, failureReasons: ['person colour tone shifted', 'edges smeared into the subject'] });
    const v2PassWithNotes = evaluated({ ...result, version: version2, pass: true, notes: ['people in the edited area were changed with it'] });
    expect(v2PassWithNotes).toMatchObject({ version: version2, pass: true, notes: ['people in the edited area were changed with it'] });
    expect(evaluated({ ...result, version: version2, pass: true, notes: [''] })).toBeNull();
    expect(evaluated({ ...result, version: version2, pass: true, notes: ['dup', 'dup'] })).toBeNull();
    expect(evaluated({ ...result, version: version2, pass: true, failureReasons: ['person colour tone shifted'] })).toBeNull();
    expect(evaluated({ ...result, version: version2, pass: false, failures: ['person-identity'], failureReasons: [''] })).toBeNull();
    // Prove an older strict v1 reader accepts the v1 failure payload verbatim.
    const v1Fail = evaluated({ ...result, pass: false, failures: ['person-identity'] });
    expect(v1Fail).not.toBeNull();
    expect(readExactDataRecord(v1Fail, { required: ['version', 'gateVersion', 'pass', 'failures', 'measured', 'unmeasured', 'targetInstanceIds', 'products', 'people'] })).not.toBeNull();
  });
  it.each([NaN, Infinity, -Infinity])('rejects non-finite metrics %s', value => {
    for (const key of ['dePixelP95', 'ssim', 'edgeF1']) expect(evaluated({ ...result, products: { ...result.products, [key]: value } })).toBeNull();
    expect(evaluated({ ...result, people: { dePixelP95: value, ssim: 1 } })).toBeNull();
    expect(evaluated({ ...result, gateVersion: value })).toBeNull();
  });
  it('binds status readiness to the segmenter and rejects nested unknown keys', () => {
    expect(status({ version, ready: false, segmentation: null, gateVersion: 1 })).not.toBeNull();
    expect(status({ version, ready: true, segmentation: null, gateVersion: 1 })).toBeNull();
    expect(evaluated({ ...result, products: { ...result.products, threshold: 100 } })).toBeNull();
  });
});

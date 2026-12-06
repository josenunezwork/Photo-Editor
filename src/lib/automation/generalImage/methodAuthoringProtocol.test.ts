import { describe, expect, it } from 'vitest';
import { PROJECT_CAPABILITY_AUTHORING_RECIPIENT_NAMES } from './capabilityAuthoringLimits';
import {
  parseProjectMethodAuthoringRequest, parseProjectMethodAuthoringStatus, PROJECT_METHOD_AUTHORING, PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES,
  PROJECT_METHOD_AUTHORING_RECIPIENTS, projectMethodAuthoringReserveMicros,
} from './methodAuthoringProtocol';

const sample = (index: number, overrides: Record<string, unknown> = {}) => ({ id: `sample-${index}`, role: 'sample', width: 2, height: 2, dataUrl: 'data:image/jpeg;base64,AAAA', ...overrides });
const request = (overrides: Record<string, unknown> = {}) => ({ version: PROJECT_METHOD_AUTHORING.version, runId: '00000001-0000-4000-8000-000000000000',
  request: 'Centre the products', recipient: 'openai', capMicros: PROJECT_METHOD_AUTHORING.capMicros, confirmed: true, samples: [1, 2, 3].map(index => sample(index)), ...overrides });

describe('look authoring recipients', () => {
  it('keeps the limits every recipient shares', () => {
    expect(PROJECT_METHOD_AUTHORING).toMatchObject({ recipient: 'openai', calls: 4, reserveMicros: 500_000, capMicros: 2_000_000, milliseconds: 1_200_000,
      previewEdge: 1024, previewBytes: 2 * 1024 * 1024, wireBytes: 11 * 1024 * 1024 });
    expect(PROJECT_METHOD_AUTHORING.recipients).toEqual(['openai', 'codex-cli', 'agy-cli']);
  });

  it('names each recipient in the words capability authoring uses', () => {
    for (const recipient of PROJECT_METHOD_AUTHORING_RECIPIENTS) {
      expect(PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES[recipient]).toBe(PROJECT_CAPABILITY_AUTHORING_RECIPIENT_NAMES[recipient]);
      expect(PROJECT_METHOD_AUTHORING.recipientNames[recipient]).toBe(PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES[recipient]);
    }
    expect(PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES['agy-cli']).toBe('Google via Antigravity');
  });

  it('keeps the OpenAI reservation and holds a nominal one for a signed-in CLI', () => {
    expect(projectMethodAuthoringReserveMicros('openai')).toBe(500_000);
    expect(projectMethodAuthoringReserveMicros('codex-cli')).toBe(1_000);
    expect(projectMethodAuthoringReserveMicros('agy-cli')).toBe(1_000);
  });

  it.each(PROJECT_METHOD_AUTHORING_RECIPIENTS)('keeps the confirmed recipient %s on the parsed request', recipient => {
    expect(parseProjectMethodAuthoringRequest(request({ recipient }))).toEqual(request({ recipient }));
  });

  it.each(['gemini', 'claude-cli', 'OpenAI', '', null, undefined, ['openai']])('refuses a request for the recipient %j', recipient => {
    expect(parseProjectMethodAuthoringRequest(request({ recipient }))).toBeNull();
  });

  it.each(PROJECT_METHOD_AUTHORING_RECIPIENTS)('applies the same sample, preview and cap limits for %s', recipient => {
    const edge = PROJECT_METHOD_AUTHORING.previewEdge;
    expect(parseProjectMethodAuthoringRequest(request({ recipient, samples: [1, 2, 3].map(index => sample(index, { width: edge, height: edge })) }))).not.toBeNull();
    const oversized = `data:image/jpeg;base64,${'A'.repeat(PROJECT_METHOD_AUTHORING.previewBytes)}`;
    for (const refused of [
      { samples: [1, 2, 3].map(index => sample(index, { width: edge + 1 })) },
      { samples: [1, 2, 3].map(index => sample(index, { height: edge + 1 })) },
      { samples: [1, 2, 3].map(index => sample(index, { dataUrl: oversized })) },
      { samples: [1, 2, 3].map(index => sample(index, { dataUrl: 'data:image/png;base64,AAAA' })) },
      { samples: [1, 2].map(index => sample(index)) },
      { samples: [1, 2, 3, 4, 5, 6].map(index => sample(index)) },
      { capMicros: PROJECT_METHOD_AUTHORING.capMicros + 1 },
      { capMicros: 0 },
      { confirmed: false },
      { request: 'x'.repeat(501) },
    ]) expect(parseProjectMethodAuthoringRequest(request({ recipient, ...refused }))).toBeNull();
  });
});

describe('look authoring status', () => {
  const version = PROJECT_METHOD_AUTHORING.version;
  it('reads a status without a recipient as OpenAI, as older engines report it', () => {
    expect(parseProjectMethodAuthoringStatus({ version, ready: true })).toEqual({ ready: true, recipient: 'openai' });
    expect(parseProjectMethodAuthoringStatus({ version, ready: false })).toEqual({ ready: false, recipient: 'openai' });
  });
  it('reads the recipient a newer engine names', () => {
    expect(parseProjectMethodAuthoringStatus({ version, ready: true, recipient: 'agy-cli' })).toEqual({ ready: true, recipient: 'agy-cli' });
  });
  it.each([
    { version, ready: true, recipient: 'gemini' }, { version, ready: 'yes' }, { version: 'other', ready: true }, { version, ready: true, extra: 1 }, null,
  ])('refuses the status %j', status => {
    expect(parseProjectMethodAuthoringStatus(status)).toBeNull();
  });
});

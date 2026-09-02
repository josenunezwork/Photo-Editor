import { describe, expect, it, vi } from 'vitest';

import * as exportAuthority from './trust/agentExportAuthority';
import { classifyAgentExecutionCall } from './agentExecutionPolicy';
import { parseAgentExportRequestV1 } from './agentExportRequest';
import { parseAgentProposalV1, proposalConsumesMutationV1, proposalSideEffectV1 } from './agentRunProtocol';

const valid = { background: 'transparent', count: 1, filenamePattern: 'final-{index}.{format}', filenamePrefix: 'final-', format: 'png', maxBytes: 1_000_000, maxPixels: 1_000_000, quality: 0.92, scale: 1, scope: 'document' };

describe('agent export request', () => {
  it.each([['extra key', { ...valid, extra: true }], ['prototype pollution', Object.assign(Object.create({ polluted: true }), valid)], ['batch count', { ...valid, count: 2 }], ['traversal', { ...valid, filenamePrefix: '../out', filenamePattern: '../out-{index}.{format}' }], ['control stem', { ...valid, filenamePrefix: 'bad\u0000', filenamePattern: 'bad\u0000-{index}.{format}' }], ['invisible stem', { ...valid, filenamePrefix: 'bad\u200b', filenamePattern: 'bad\u200b-{index}.{format}' }], ['missing index', { ...valid, filenamePattern: 'final.{format}' }], ['missing format', { ...valid, filenamePattern: 'final-{index}.png' }], ['scale', { ...valid, scale: 9 }], ['quality', { ...valid, quality: 2 }], ['max bytes', { ...valid, maxBytes: 1_073_741_825 }], ['max pixels', { ...valid, maxPixels: 268_435_457 }]])('rejects %s', (_label, input) => expect(parseAgentExportRequestV1(input)).toBeNull());

  it('is a declaration-only proposal that never mints or consumes an export grant', () => {
    const mint = vi.spyOn(exportAuthority, 'mintAgentExportGrantV1');
    const consume = vi.spyOn(exportAuthority, 'consumeAgentExportGrantV1');
    const proposal = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.request_export', args: valid });
    expect(proposal).toMatchObject({ kind: 'tool-call', tool: 'gimpshop.request_export' });
    expect(proposal && proposalSideEffectV1(proposal)).toBe('none');
    expect(proposal && proposalConsumesMutationV1(proposal)).toBe(false);
    const status = { document: { id: 'doc', revision: 1 } } as never;
    expect(classifyAgentExecutionCall({ name: 'gimpshop.request_export', arguments: valid }, { basedOnStatus: status, status })).toMatchObject({ disposition: 'read-only-auto-executable', code: 'allowed_export_request' });
    expect(mint).not.toHaveBeenCalled(); expect(consume).not.toHaveBeenCalled();
  });
});

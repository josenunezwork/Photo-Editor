import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { GRAPHIC_PRINT_NOT_SENT, graphicPrintReferenceToSend } from './graphicPrintDispatch';

const asset = (id: string, role: GeneralImageAsset['role'], value: number): GeneralImageAsset =>
  ({ ...encodeGeneralImagePixels(2, 1, new Uint8Array(8).fill(value))!, id, role, name: `${id}.png` });
const photo = asset('source', 'source', 10), logo = asset('reference-1', 'reference', 200), other = asset('reference-2', 'reference', 90);
const approve = (of: GeneralImageAsset) => ({ asset: of, purpose: 'Use this graphic', disclosed: true as const, pixelSha256: 'a'.repeat(64) });
const request = { refs: ['reference-1'], cropOnly: true as const, patchKind: 'add-integrate', softZone: {} };
const input = { request, assets: [photo, logo, other], approvedReferences: [approve(logo)], supported: true, framed: false };

describe('graphic print dispatch', () => {
  it('sends the placed graphic when the person approved it', () => {
    expect(graphicPrintReferenceToSend(input).asset.id).toBe('reference-1');
    expect(graphicPrintReferenceToSend({ ...input, request: { ...request, refs: ['reference-1.png'] } }).asset.id).toBe('reference-1');
    expect(graphicPrintReferenceToSend({ ...input, assets: [photo, logo], request: { ...request, refs: ['logo'] } }).asset.id).toBe('reference-1');
  });

  it('never sends a graphic the person did not approve, or another approved one in its place', () => {
    const refused = (change: Partial<typeof input>) => {
      let caught: unknown = null;
      try { graphicPrintReferenceToSend({ ...input, ...change }); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(SourceUnavailableError);
      expect((caught as Error).message).toContain(GRAPHIC_PRINT_NOT_SENT);
    };
    refused({ approvedReferences: [] });
    refused({ approvedReferences: [approve(other)] });
    // Same id, different pixels: the approval was for another image.
    refused({ approvedReferences: [approve({ ...logo, rgbaBase64: other.rgbaBase64 })] });
    refused({ request: { ...request, refs: ['reference-1', 'reference-2'] } });
    refused({ request: { ...request, refs: ['missing'] } });
    refused({ supported: false });
    refused({ framed: true });
    refused({ request: { ...request, patchKind: 'remove' } });
    refused({ request: { ...request, softZone: undefined as never } });
  });
});

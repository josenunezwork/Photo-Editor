import { describe, expect, it } from 'vitest';

import { AGENT_TEXT_FONT_FAMILIES_V1, agentResizeCanvasFitsBudgetV1, parseAgentAddTextLayerV1, parseAgentApplyPortableLookV1, parseAgentResizeCanvasV1 } from './agentRecipeActions';

describe('closed Agent recipe action DTOs', () => {
  it('accepts only the three flat bounded action shapes', () => {
    expect(parseAgentResizeCanvasV1({ width: 800, height: 600, anchor: 'center' })).toEqual({ width: 800, height: 600, anchor: 'center' });
    expect(parseAgentResizeCanvasV1({ operation: 'rotate-90-cw' })).toEqual({ operation: 'rotate-90-cw' });
    expect(parseAgentApplyPortableLookV1({ layer: 'layer-2', presetId: 'sepia' })).toEqual({ layer: 'layer-2', presetId: 'sepia' });
    expect(parseAgentAddTextLayerV1({ content: 'Exact\ncopy', align: 'center', bold: false, italic: true, color: '#AAbb00', fontSize: 32 })).toEqual({ content: 'Exact\ncopy', align: 'center', bold: false, italic: true, color: '#aabb00', fontSize: 32 });
  });

  it('accepts only bundled font stacks and canonical store-bounded typography', () => {
    const fontFamily = AGENT_TEXT_FONT_FAMILIES_V1[2]!;
    expect(parseAgentAddTextLayerV1({
      content: 'Monospaced label', fontFamily, fontWeight: 1_000, fontStretch: 200,
      letterSpacing: -20, lineHeight: 3, fontSize: 400,
    })).toEqual({
      content: 'Monospaced label', fontFamily, fontWeight: 1_000, fontStretch: 200,
      letterSpacing: -20, lineHeight: 3, fontSize: 400,
    });
    expect(parseAgentAddTextLayerV1({ content: 'Safe', fontFamily: 'Papyrus, fantasy' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', fontFamily: 'Inter, system-ui, sans-serif; color: red' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', fontSize: 401 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', fontWeight: 0 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', bold: true, fontWeight: 700 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', fontStretch: 201 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', letterSpacing: 80.01 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', letterSpacing: 0.05 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', lineHeight: 0.49 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'Safe', lineHeight: 1.234 })).toBeNull();
  });

  it('rejects generic recipes, coordinates, identifiers, getters, unsafe text, and budget overages', () => {
    expect(parseAgentResizeCanvasV1({ width: 10, height: 10, anchor: 'center', steps: [] })).toBeNull();
    expect(parseAgentResizeCanvasV1({ operation: 'resample' })).toBeNull();
    expect(parseAgentResizeCanvasV1({ operation: 'flip-horizontal', width: 10 })).toBeNull();
    expect(parseAgentResizeCanvasV1({ width: 16_384, height: 16_384, anchor: 'center' })).toBeNull();
    expect(agentResizeCanvasFitsBudgetV1(16_384, 16_384)).toBe(false);
    expect(parseAgentApplyPortableLookV1({ layer: 'private-id', presetId: 'vivid' })).toBeNull();
    expect(parseAgentApplyPortableLookV1({ layer: 'layer-1', presetId: 'custom' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'x', x: 4 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'x\u202e' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'x', fontSize: 513 })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'x', fontWeight: Infinity })).toBeNull();
    let reads = 0;
    const hostile = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hostile, 'content', { enumerable: true, get: () => { reads += 1; return 'boom'; } });
    expect(parseAgentAddTextLayerV1(hostile)).toBeNull();
    expect(reads).toBe(0);
  });

  it('accepts only exact, visible, NFKC-canonical text that cannot fall back to the editor default', () => {
    const canonical = '  Caf\u00e9\r\nSale  ';
    expect(parseAgentAddTextLayerV1({ content: canonical })).toEqual({ content: canonical });

    // Whitespace-only input would be replaced with the editor's local default.
    expect(parseAgentAddTextLayerV1({ content: ' \t\r\n ' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: '\u00a0' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: '\u1680' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'A\u00a0B' })).toBeNull();

    // Invisible/format controls must not be able to disguise a different
    // reviewed string, including zero-width and bidi characters.
    expect(parseAgentAddTextLayerV1({ content: 'A\u200bB' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'A\u200dB' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: 'A\u202eB' })).toBeNull();

    // The model must send the same canonical Unicode string that appears in
    // the human's quoted goal; no later normalization is permitted.
    expect(parseAgentAddTextLayerV1({ content: 'Cafe\u0301' })).toBeNull();
    expect(parseAgentAddTextLayerV1({ content: '\uff23\uff41\uff46\uff45\u0301' })).toBeNull();

    const maximum = 'x'.repeat(1_024);
    expect(parseAgentAddTextLayerV1({ content: maximum })).toEqual({ content: maximum });
    expect(parseAgentAddTextLayerV1({ content: maximum + 'x' })).toBeNull();
  });
});

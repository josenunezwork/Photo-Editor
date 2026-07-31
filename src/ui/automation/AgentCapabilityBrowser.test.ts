import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { AGENT_CAPABILITY_CATALOG_V1, searchAgentCapabilitiesV1 } from '@/lib/automation/agent/agentCapabilityCatalog';

import {
  AgentCapabilityBrowserContents,
  agentCapabilityExample,
  agentCapabilityPresentation,
  agentCapabilityUnavailableReason,
} from './AgentCapabilityBrowser';

describe('AgentCapabilityBrowser', () => {
  it('makes the catalog searchable with public capability wording', () => {
    expect(searchAgentCapabilitiesV1({ query: 'blur' }).map((item) => item.id)).toContain('non-destructive-effects');
    expect(searchAgentCapabilitiesV1({ query: 'not-a-capability' })).toHaveLength(0);
  });

  it('renders availability and authority as separate labels without implying provider control', () => {
    const callable = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'non-destructive-effects')!;
    const checked = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'raster-layer-flip')!;
    const reviewed = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'paint-and-fill')!;
    const manual = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'open-save-export')!;
    expect(agentCapabilityPresentation(callable)).toMatchObject({ availabilityBadge: 'Ready in Agent Run', authorityBadge: 'One Edit + Review' });
    expect(agentCapabilityPresentation(checked)).toMatchObject({ availabilityBadge: 'Ready in Agent Run', authorityBadge: 'Checked Locally' });
    expect(agentCapabilityPresentation(reviewed)).toMatchObject({ availabilityBadge: 'Local Review Required', authorityBadge: 'Human Target + Review' });
    expect(agentCapabilityPresentation(manual)).toMatchObject({ availabilityBadge: 'Manual Only', authorityBadge: 'Human Gesture Required' });
  });

  it('explains unavailable Agent Run capabilities from the current editor context', () => {
    const effect = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'non-destructive-effects')!;
    const canvasSize = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'canvas-size')!;
    const text = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'text-creation')!;
    const photo = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'photo-actions')!;
    const flip = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'raster-layer-flip')!;
    expect(agentCapabilityUnavailableReason(effect, { hasDocument: false })).toBe('Open or create a document before using this Agent Run capability.');
    expect(agentCapabilityUnavailableReason(effect, { hasDocument: true, hasEditableLayer: false })).toBe('Select a compatible editable layer before using this capability.');
    expect(agentCapabilityUnavailableReason(effect, { hasDocument: true, hasEditableLayer: true })).toBeNull();
    expect(agentCapabilityUnavailableReason(canvasSize, { hasDocument: true, hasEditableLayer: false })).toBeNull();
    expect(agentCapabilityUnavailableReason(text, { hasDocument: true, hasTextCreationAnchor: true })).toBeNull(); // unlocked raster
    for (const context of [
      { hasDocument: true, hasTextCreationAnchor: false }, // locked raster
      { hasDocument: true, hasTextCreationAnchor: false }, // text layer
      { hasDocument: true, hasTextCreationAnchor: false }, // group layer
      { hasDocument: false }, // no document
    ]) {
      expect(agentCapabilityUnavailableReason(text, context)).toBe(context.hasDocument === false
        ? 'Open or create a document before using this Agent Run capability.'
        : 'Select an unlocked raster layer before adding text.');
    }
    expect(agentCapabilityUnavailableReason(photo, { hasDocument: true, hasSingleRasterWholeImage: false })).toBe('Use a document with one active unlocked raster layer before applying a whole-image photo action.');
    expect(agentCapabilityUnavailableReason(flip, { hasDocument: true, hasEditableRasterLayer: true, hasActiveSelection: true })).toBe('Clear the active selection before flipping a whole raster layer.');
    expect(agentCapabilityUnavailableReason(flip, { hasDocument: true, hasEditableRasterLayer: true, hasActiveSelection: false, canCaptureExactRasterSnapshots: false })).toBe('Wait for the current Canvas renderer to support exact raster snapshots before flipping this layer.');
    expect(agentCapabilityUnavailableReason(effect, { hasDocument: true, hasEditableLayer: true, isAgentRunReady: false })).toBe('Agent Run is not ready. Recheck the local connection and wait for the editor before using this capability.');
  });

  it('uses capability-specific examples that satisfy bounded policy wording', () => {
    const byId = (id: string) => AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === id)!;
    expect(agentCapabilityExample(byId('non-destructive-effects'))).toBe('“Add a Brightness-Contrast effect to the active layer with brightness 0.08 and contrast 0.12.”');
    expect(agentCapabilityExample(byId('portable-looks'))).toBe('“Apply the Vivid look to the active layer.”');
    expect(agentCapabilityExample(byId('photo-actions'))).toBe('“Denoise the whole image.”');
    expect(agentCapabilityExample(byId('layer-stack'))).toBe('“Rename the active layer to “Hero”.”');
    expect(agentCapabilityExample(byId('canvas-size'))).toBe('“Resize the canvas to 1600 × 900 pixels with a center anchor.”');
    expect(agentCapabilityExample(byId('text-creation'))).toBe('“Add a text layer “Fresh” in white at font size 48.”');
  });

  it('renders an accessible dialog body with search, grouped cards, and examples', () => {
    const html = renderToStaticMarkup(createElement(AgentCapabilityBrowserContents, { context: { hasDocument: false }, onQueryChange: () => undefined, query: '' }));
    expect(html).toContain('Search agent capabilities');
    expect(html).toContain('Unavailable in This Context');
    expect(html).toContain('Checked Locally');
    expect(html).toContain('Human Target + Review');
    expect(html).toContain('Human Gesture Required');
    expect(html).toContain('Open or create a document before using this Agent Run capability.');
    expect(html).toContain('Example:');
    expect(html).toContain('After preview-transfer consent and Run, one reversible local edit may apply, then you review the result.');
    expect(html).toContain('There is no separate proposal-approval screen.');
    expect((html.match(/aria-live=/g) ?? [])).toHaveLength(1);
    expect(html).not.toContain('role="status"');
    expect(html).toContain('aria-describedby="agent-capability-non-destructive-effects-description agent-capability-non-destructive-effects-unavailable"');
  });

  it('keeps unsafe authority and raw operation identifiers out of the surface', () => {
    const html = renderToStaticMarkup(createElement(AgentCapabilityBrowserContents, { onQueryChange: () => undefined, query: '' }));
    const visibleText = html.replace(/<[^>]+>/g, ' ');
    expect(visibleText).not.toMatch(/layer-[0-9]|\bpath\b|\bcoordinates?\b|\bseed\b/i);
    expect(html).not.toContain('gimpshop.manage_effect');
  });
});

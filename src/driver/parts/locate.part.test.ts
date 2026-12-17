// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { DRIVER_ANCHORS } from '@/driver/driverAnchors';
import type { DriverContext } from '@/driver/driverApi';
import part from './locate.part';

const ctx: DriverContext = { window, document, build: { mode: 'dev', agentic: false, sha: null } };

afterEach(() => { document.body.innerHTML = ''; });

describe('locate part', () => {
  const driver = part.install(ctx);

  it('provides exactly locate, rect and anchors', () => {
    expect(Object.keys(driver).sort()).toEqual(['anchors', 'locate', 'rect']);
  });

  it('lists every catalogued anchor name', () => {
    expect(driver.anchors?.()).toEqual(Object.keys(DRIVER_ANCHORS));
  });

  it('finds the first element for an anchor and null when it is absent', () => {
    expect(driver.locate?.('ask-send')).toBeNull();
    document.body.innerHTML = '<form><button data-testid="drive-ask-send" id="a"></button><button data-testid="drive-ask-send" id="b"></button></form>';
    expect(driver.locate?.('ask-send')?.id).toBe('a');
  });

  it('resolves attribute selectors with values', () => {
    document.body.innerHTML = '<textarea data-ask-composer="true"></textarea><button data-ask-area-tool="brush"></button>';
    expect(driver.locate?.('ask-composer')?.tagName).toBe('TEXTAREA');
    expect(driver.locate?.('ask-brush-tool')).not.toBeNull();
    expect(driver.locate?.('ask-point-tool')).toBeNull();
  });

  it('returns null for an unknown name instead of throwing', () => {
    expect(driver.locate?.('not-an-anchor')).toBeNull();
    expect(driver.locate?.('constructor')).toBeNull();
    expect(driver.rect?.('not-an-anchor')).toBeNull();
  });

  it('returns the element rect, null when absent', () => {
    expect(driver.rect?.('project-grid')).toBeNull();
    document.body.innerHTML = '<div data-project-grid="true"></div>';
    const rect = driver.rect?.('project-grid');
    expect(rect).not.toBeNull();
    expect(rect?.width).toBe(0);
  });

  it('never throws on any catalogued selector', () => {
    for (const id of driver.anchors?.() ?? []) expect(() => driver.locate?.(id)).not.toThrow();
  });
});

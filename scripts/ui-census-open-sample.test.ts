import type { Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import { openSampleAndWaitForEditor } from './ui-census-open-sample.mjs';

function pageWithPendingHub(width: number) {
  const events: string[] = [];
  let releaseHub!: () => void;
  const hubLeft = new Promise<void>((resolve) => { releaseHub = resolve; });
  let automationReads = 0;
  const page = {
    viewportSize: () => ({ width, height: 800 }),
    waitForFunction: async () => { events.push(++automationReads === 1 ? 'automation-ready' : 'seven-layers-ready'); },
    getByRole: (_role: string, options: { name: string }) => {
      if (options.name === 'Open the layered sample document') {
        return { click: async () => { events.push('sample-clicked'); } };
      }
      return { first: () => ({ waitFor: async ({ state }: { state: string }) => { events.push(`edit-${state}`); } }) };
    },
    locator: (selector: string) => {
      const located = {
        waitFor: async ({ state }: { state: string }) => {
          events.push(`${selector}:${state}`);
          if (selector === '#project-hub') await hubLeft;
        },
        first: () => located,
      };
      return located;
    },
  } as unknown as Page;
  const settle = async () => { events.push('settled'); };
  return { page, settle, events, releaseHub };
}

describe('ui-census sample readiness', () => {
  it('keeps waiting when the seven-layer data signal wins the race with Hub exit', async () => {
    const { page, settle, events, releaseHub } = pageWithPendingHub(1440);
    let finished = false;
    const opened = openSampleAndWaitForEditor(page, settle).then((duration) => {
      finished = true;
      return duration;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(events).toEqual([
      'automation-ready', 'sample-clicked', 'seven-layers-ready', '#project-hub:detached',
    ]);
    expect(finished).toBe(false);

    releaseHub();
    expect(await opened).toBeGreaterThanOrEqual(0);
    expect(events.slice(4)).toEqual([
      '#editor-tool-rail:visible',
      '#editor-panel-dock [role="tablist"] [role="tab"]:visible',
      'edit-visible', 'settled',
    ]);
  });

  it('waits for the phone inspector trigger without requiring desktop-only chrome', async () => {
    const { page, settle, events, releaseHub } = pageWithPendingHub(375);
    const opened = openSampleAndWaitForEditor(page, settle);
    releaseHub();
    await opened;
    expect(events).toContain('[data-narrow-panel-sheet-trigger="true"]:visible');
    expect(events).not.toContain('edit-visible');
    expect(events).not.toContain('#editor-panel-dock [role="tablist"] [role="tab"]:visible');
    expect(events.at(-1)).toBe('settled');
  });
});

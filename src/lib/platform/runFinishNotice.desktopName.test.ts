import { describe, expect, it, vi } from 'vitest';
import type { PlatformNotifySection } from './host/platformHost';
import {
  createRunFinishNotifier,
  DESKTOP_APP_NAME,
  desktopRunFinishEnvironment,
  RUN_FINISH_NOTICE_COPY,
  runFinishNoticeContent,
  type RunFinishEnding,
} from './runFinishNotice';
import { SCHEDULED_RUN_NOTICE_COPY } from './scheduledRunNotice';

const BODY_ENDINGS: readonly [RunFinishEnding, string][] = [
  [{ kind: 'finished', ready: 0, needsCheck: 0 }, 'Return to GIMPshop to see the results.'],
  [{ kind: 'stopped', ready: 0, needsCheck: 0 }, 'Return to GIMPshop to see what happened.'],
  [{ kind: 'stopped', ready: 12, needsCheck: 0 }, '12 ready. Return to GIMPshop to see what happened.'],
  [{ kind: 'paused', reason: 'storage-full', ready: 4, needsCheck: 1 }, 'Free up space, then resume it in GIMPshop.'],
  [{ kind: 'paused', reason: 'needs-you', ready: 4, needsCheck: 1 }, 'Return to GIMPshop to resume it.'],
  [{ kind: 'export', outcome: 'completed', exported: 0, toCheck: 0 }, 'Return to GIMPshop to see the export.'],
  [{ kind: 'export', outcome: 'stopped', exported: 0, toCheck: 0 }, 'Return to GIMPshop to see what was saved.'],
  [{ kind: 'export', outcome: 'stopped', exported: 40, toCheck: 0 }, '40 photos exported. Return to GIMPshop to see what was saved.'],
  [{ kind: 'export', outcome: 'unconfirmed', exported: 3, toCheck: 1 }, 'Return to GIMPshop to check what was saved.'],
];

describe('desktop app name in system notices', () => {
  it('swaps GIMPshop Web for DESKTOP_APP_NAME in runFinishNoticeContent when passed', () => {
    expect(DESKTOP_APP_NAME).toBe('GIMPshop');
    expect(
      runFinishNoticeContent('r', { kind: 'finished', ready: 0, needsCheck: 0 }, null, DESKTOP_APP_NAME).body,
    ).toBe('Return to GIMPshop to see the results.');
    for (const [ending, expectedBody] of BODY_ENDINGS) {
      const content = runFinishNoticeContent('r', ending, null, DESKTOP_APP_NAME);
      expect(content.body).toBe(expectedBody);
      expect(content.body).not.toContain('GIMPshop Web');
    }
  });

  it('keeps web wording by default and leaves RUN_FINISH_NOTICE_COPY unchanged', () => {
    expect(RUN_FINISH_NOTICE_COPY.noCounts).toBe('Return to GIMPshop Web to see the results.');
    expect(RUN_FINISH_NOTICE_COPY.pausedStorageBody).toBe('Free up space, then resume it in GIMPshop Web.');
    expect(RUN_FINISH_NOTICE_COPY.exportNoCounts).toBe('Return to GIMPshop Web to see the export.');
    expect(runFinishNoticeContent('r', { kind: 'finished', ready: 0, needsCheck: 0 }).body).toBe(RUN_FINISH_NOTICE_COPY.noCounts);
    // Title is not rewritten even if a web project name happens to contain GIMPshop Web.
    expect(runFinishNoticeContent('r', { kind: 'finished', ready: 0, needsCheck: 0 }, 'GIMPshop Web shots', DESKTOP_APP_NAME).title)
      .toBe('“GIMPshop Web shots” finished');
  });

  it('sends desktop finish notices without GIMPshop Web when built on desktopRunFinishEnvironment', () => {
    const shown: Array<{ title: string; body: string; tag: string }> = [];
    const notify = {
      show: vi.fn(async (value: { title: string; body: string; tag: string }) => {
        shown.push(value);
        return { ok: true as const, value: null };
      }),
      progress: vi.fn(),
      onClicked: vi.fn(() => () => undefined),
    } as unknown as PlatformNotifySection;

    vi.stubGlobal('document', {
      hidden: true,
      title: 'GIMPshop',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    try {
      const notifier = createRunFinishNotifier({ ...desktopRunFinishEnvironment(notify), focusWindow: vi.fn() });
      for (let i = 0; i < BODY_ENDINGS.length; i++) {
        const [ending, expectedBody] = BODY_ENDINGS[i]!;
        expect(notifier.notify(`r-${i}`, ending, 'Secret Shop')).toBe(true);
        expect(shown[i]?.body).toBe(expectedBody);
        expect(shown[i]?.body).not.toContain('GIMPshop Web');
        expect(shown[i]?.title).not.toContain('Secret Shop');
      }
      expect(shown).toHaveLength(BODY_ENDINGS.length);
      notifier.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the desktop app name in scheduled run notice copy', () => {
    expect(SCHEDULED_RUN_NOTICE_COPY.startedBody).toBe('Return to GIMPshop to follow it.');
    for (const copy of Object.values(SCHEDULED_RUN_NOTICE_COPY)) {
      expect(copy).not.toContain('GIMPshop Web');
    }
  });
});

import { describe, expect, it } from 'vitest';

import { AGENT_RUN_TERMINAL_TONES } from '@/lib/automation/agent/run/agentRunInsights';

import {
  TONE_CHART_TEXT_CLASSES,
  TONE_HEADINGS,
  TONE_ROW_CLASSES,
} from './runHistoryTone';

describe('runHistoryTone', () => {
  it('covers every terminal tone in each presentation map', () => {
    for (const tone of AGENT_RUN_TERMINAL_TONES) {
      expect(TONE_HEADINGS[tone]).toBeTruthy();
      expect(TONE_ROW_CLASSES[tone]).toBeTruthy();
      expect(TONE_CHART_TEXT_CLASSES[tone]).toBeTruthy();
    }
  });

  /**
   * IMP30 R0-P4 moved this map out of `AgentRunInsightsPanel.tsx` unchanged.
   * The strings stay pinned so an edit here is always deliberate: the insights
   * charts fill with `currentColor`, so any change repaints them.
   *
   * `stopped` moved off `text-yellow-300` in IMP31. That literal was one fixed
   * tint for both themes and measured 1.19:1 against the light panel, so the
   * stopped series was effectively invisible there; `--warn` is theme-aware and
   * clears 4.5:1 on every surface of both themes.
   */
  it('keeps the chart colour token the insights panel shipped with', () => {
    expect(TONE_CHART_TEXT_CLASSES).toEqual({
      completed: 'text-accent',
      stopped: 'text-warn',
      attention: 'text-danger',
      update: 'text-muted',
    });
  });

  /**
   * The chart map is single-token by necessity and the row map is a
   * border/background/text triple; they are not interchangeable, and the row
   * map deliberately renders `completed` and `update` as the same neutral
   * chrome while the chart map must keep every tone distinct.
   */
  it('keeps row chrome and chart colour as separate maps', () => {
    expect(TONE_ROW_CLASSES.completed).toBe(TONE_ROW_CLASSES.update);
    expect(TONE_CHART_TEXT_CLASSES.completed).not.toBe(
      TONE_CHART_TEXT_CLASSES.update,
    );
    expect(new Set(Object.values(TONE_CHART_TEXT_CLASSES)).size).toBe(
      AGENT_RUN_TERMINAL_TONES.length,
    );
  });
});

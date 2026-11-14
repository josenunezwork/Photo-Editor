import { askOnDeviceGraphV1 } from './askOnDevice';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AskStartingPoints, askStarterAvailableInArea } from './AskStartingPoints';
import { ASK_COPY, ASK_ENGINE_STARTERS, ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from './askCopy';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';

afterEach(cleanup);
const button = (starter: AskStarter) => <button key={starter.id} type="button">{starter.label}</button>;

describe('Ask starting point groups', () => {
  it('starts with Enhance, shows three compact groups, and reveals the remaining moods only by disclosure', () => {
    render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} />);
    expect(screen.getAllByRole('button')[0]!.textContent).toBe(ASK_STARTERS[0]!.label);
    for (const group of [ASK_COPY.fixes, ASK_COPY.moods, ASK_COPY.finishing]) expect(screen.getByRole('group', { name: group })).toBeTruthy();
    const disclosure = screen.getByText(ASK_COPY.moreMoods).closest('details')!;
    expect(disclosure.open).toBe(false);
    fireEvent.click(screen.getByText(ASK_COPY.moreMoods));
    expect(disclosure.open).toBe(true);
    for (const starter of ASK_MORE_MOODS) expect(screen.getByRole('button', { name: starter.label })).toBeTruthy();
  });

  it('asks the planner table which operations fit a region and omits whole-photo and engine suggestions there', () => {
    const mounted = render(<AskStartingPoints area engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} />);
    expect(screen.getByText(ASK_COPY.areaStarters)).toBeTruthy();
    for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
      const expected = !!starter.property && CREATIVE_ASSIGNMENT_STEPS_V1[starter.property].steps.every(([kind]) =>
        (CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 as readonly string[]).includes(kind));
      expect(askStarterAvailableInArea(starter), starter.id).toBe(expected);
      expect(screen.queryByRole('button', { name: starter.label, hidden: true }) !== null, starter.id).toBe(expected);
    }
    expect(screen.queryByRole('button', { name: ASK_ENGINE_STARTERS[0]!.label })).toBeNull();
    expect(askStarterAvailableInArea({ id: 'unknown', label: 'Unknown', text: 'unknown' })).toBe(false);
    mounted.rerender(<AskStartingPoints area={false} engineStarters={ASK_ENGINE_STARTERS} renderStarter={button} />);
    expect(screen.queryByText(ASK_COPY.areaStarters)).toBeNull();
    for (const starter of [...ASK_STARTERS, ...ASK_ENGINE_STARTERS]) expect(screen.getByRole('button', { name: starter.label })).toBeTruthy();
  });
});

it('offers Enhance for a measured regional correction, and hides unsupported or missing corrections', () => {
  const pixels = new Uint8Array(400).fill(45);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const graph = askOnDeviceGraphV1('enhance', { documentId: 'photo', width: 10, height: 10 }, analysePhotoStatistics(pixels))!;
  const mounted = render(<AskStartingPoints area engineStarters={[]} renderStarter={button} measuredEnhance={graph} />);
  expect(screen.getByRole('button', { name: ASK_STARTERS[0]!.label })).toBeTruthy();
  const unsupported = { ...graph, operations: [{ kind: 'vignette' as const, vignettePermille: -100, instanceId: 'vignette', scope: { kind: 'whole-photo' as const } }] };
  mounted.rerender(<AskStartingPoints area engineStarters={[]} renderStarter={button} measuredEnhance={unsupported} />);
  expect(screen.queryByRole('button', { name: ASK_STARTERS[0]!.label })).toBeNull();
  mounted.rerender(<AskStartingPoints area engineStarters={[]} renderStarter={button} />);
  expect(screen.queryByRole('button', { name: ASK_STARTERS[0]!.label })).toBeNull();
});

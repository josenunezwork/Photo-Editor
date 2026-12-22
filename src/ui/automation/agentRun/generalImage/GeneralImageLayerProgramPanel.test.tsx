// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import type { Doubt, LayerProgram, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { GeneralImageLayerProgramPanel } from './GeneralImageLayerProgramPanel';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as FAILURE_COPY } from './generalImageFailureCardCopy';
import { GENERAL_IMAGE_CHECK_BUDGET_COPY as CHECK_COPY } from './generalImagePlainNotes';

afterEach(cleanup);

const sampleProgram: LayerProgram = {
  programId: 'prog-ui-1',
  sourceSha256: 'a'.repeat(64),
  steerEpoch: 0,
  intent: [
    { id: 'i-1', say: 'Remove the corner badge cleanly.', layerId: 'l-badge' },
    { id: 'i-2', say: 'Center the locker in a square frame.', layerId: 'reframe' },
  ],
  queries: [],
  pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
  reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] },
  post: [],
  attempts: [],
};

describe('GeneralImageLayerProgramPanel', () => {
  it('renders plain-language intent statements and a Ready badge for a clean verdict', () => {
    const verdict: Verdict = { state: 'clean', doubts: [] };
    render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={verdict} />);

    // The verdict is in, so the heading is in the past tense like its Done rows.
    expect(screen.getByRole('heading', { name: COPY.planTitleDone })).toBeTruthy();
    expect(screen.queryByText(COPY.planTitle)).toBeNull();
    expect(screen.getByText(COPY.verdictClean)).toBeTruthy();
    cleanup();
    render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={null} checking />);
    expect(screen.getByRole('heading', { name: COPY.planTitle })).toBeTruthy();
    cleanup();
    render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={verdict} />);
    expect(screen.getByText('Remove the corner badge cleanly.')).toBeTruthy();
    expect(screen.getByText('Center the locker in a square frame.')).toBeTruthy();
    expect(screen.queryByText(COPY.doubtsHeading)).toBeNull();
  });

  it('renders pinned doubts with keyboard-accessible area focus buttons for a look verdict', () => {
    const doubt: Doubt = {
      layerId: 'l-badge',
      primitive: 'seam',
      about: 'what',
      box: { left: 7800, top: 8200, right: 9400, bottom: 9600 },
      from: 'review',
      gating: false,
      note: 'A faint shadow remains near the right edge.',
    };
    const verdict: Verdict = { state: 'look', doubts: [doubt] };
    const onFocus = vi.fn();
    const onRepair = vi.fn();

    render(
      <GeneralImageLayerProgramPanel
        program={sampleProgram}
        verdict={verdict}
        onFocusDoubtBox={onFocus}
        onRepairDoubt={onRepair}
      />,
    );

    expect(screen.getByText(COPY.verdictLook)).toBeTruthy();
    expect(screen.getByText(COPY.lookExplanation)).toBeTruthy();
    expect(screen.getByText(COPY.doubtsHeading)).toBeTruthy();
    expect(screen.getByText(doubt.note)).toBeTruthy();

    const focusBtn = screen.getByRole('button', { name: `${COPY.doubtLocationCue(1)}: ${doubt.note}` });
    fireEvent.click(focusBtn);
    expect(onFocus).toHaveBeenCalledWith(doubt.box, doubt);

    const repairBtn = screen.getByRole('button', { name: `${COPY.repairDoubtAction}: ${doubt.note}` });
    fireEvent.click(repairBtn);
    expect(onRepair).toHaveBeenCalledWith(doubt);
  });

  it('gives a finding its own full-width row with its actions beneath, so the narrow Ask column cannot squeeze it', () => {
    const doubt: Doubt = {
      layerId: 'l-badge', primitive: 'seam', about: 'what', box: { left: 7800, top: 8200, right: 9400, bottom: 9600 },
      from: 'review', gating: false, note: 'Visible rounded-rectangle seam remains around the patch perimeter.',
      suggestedFix: { label: 'Expand edge coverage slightly', description: 'Grow the repaired area a little.' },
    } as Doubt;
    const { container } = render(
      <GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'look', doubts: [doubt] }} onFocusDoubtBox={vi.fn()} onRepairDoubt={vi.fn()} />,
    );
    const item = container.querySelector('[data-general-image-doubt-item]')!;
    const note = item.querySelector('[data-general-image-doubt-note]')!;
    const actions = item.querySelector('[data-general-image-doubt-actions]')!;
    expect(note.textContent).toBe(doubt.note);
    // A row-flex item shares its line with the unshrinkable actions; the stacked grid gives the sentence the full width.
    expect(item.className.split(/\s+/)).toContain('grid');
    expect(item.className.split(/\s+/)).not.toContain('flex');
    expect(note.className.split(/\s+/)).not.toContain('flex-1');
    expect(note.nextElementSibling).toBe(actions);
    expect(actions.querySelectorAll('button')).toHaveLength(2);
  });

  it('displays a device concern on an accepted draft as text without a repair action', () => {
    const note = 'Measured a change in hardware tint.';
    const verdict = { state: 'clean', doubts: [], productConcerns: [note] } as const;
    render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={verdict} onRepairDoubt={vi.fn()} />);

    expect(screen.getByText(COPY.verdictLook)).toBeTruthy();
    expect(screen.getByText(note)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('locates a missed mark without offering a whole-layer retry', () => {
    const doubt: Doubt = {
      layerId: 'l-badge', groundedMarkTargetId: 'badge-2', primitive: 'edit-effect', about: 'what',
      box: { left: 7800, top: 8200, right: 9400, bottom: 9600 },
      from: 'measured', gating: false, note: COPY.groundedMarkUnedited,
    };
    const onFocus = vi.fn();
    render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'look', doubts: [doubt] }}
      onFocusDoubtBox={onFocus} onRepairDoubt={vi.fn()} />);
    expect(screen.queryByText(COPY.lookExplanation)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `${COPY.doubtLocationCue(1)}: ${doubt.note}` }));
    expect(onFocus).toHaveBeenCalledWith(doubt.box, doubt);
    expect(screen.queryByRole('button', { name: `${COPY.repairDoubtAction}: ${doubt.note}` })).toBeNull();
  });

  it('renders zero-token steering controls and dispatches ProgramSteerEdit on slider changes', () => {
    const adjustProgram: LayerProgram = {
      ...sampleProgram,
      pre: [
        { id: 'l-exp', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { blackLevel: 0, exposure: 0.5 }, opacity: 0.8 } },
      ],
    };
    const onSteer = vi.fn();
    render(<GeneralImageLayerProgramPanel program={adjustProgram} verdict={{ state: 'clean', doubts: [] }} onSteer={onSteer} />);

    expect(screen.getByText(COPY.steerHeading)).toBeTruthy();
    const marginSlider = screen.getByRole('slider', { name: 'Margin' });
    fireEvent.keyDown(marginSlider, { key: 'End' });
    expect(onSteer).toHaveBeenCalledWith({ kind: 'reframe-margin', margin: Number(marginSlider.getAttribute('aria-valuemax')) });

    const strengthSlider = screen.getByRole('slider', { name: 'Strength' });
    fireEvent.keyDown(strengthSlider, { key: 'Home' });
    expect(onSteer).toHaveBeenCalledWith({ kind: 'adjust-opacity', layerId: 'l-exp', opacity: 0 });
  });

  it('steers a placed graphic one request at a time, landing on the newest value, and says when it cannot fit', async () => {
    const assetProgram: LayerProgram = {
      ...sampleProgram,
      reframe: null,
      pre: [
        { id: 'l-logo', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark' }, detail: 'none' },
        { id: 'l-corner', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'corner-inset' }, detail: 'none' },
      ],
    };
    const resolvers: ((value: boolean) => void)[] = [];
    const onSteer = vi.fn(() => new Promise<boolean>(resolve => { resolvers.push(resolve); }));
    const { container } = render(<GeneralImageLayerProgramPanel program={assetProgram} verdict={{ state: 'clean', doubts: [] }}
      onSteer={onSteer} assetPlacements={{ 'l-logo': { left: 2000, top: 3000, right: 4000, bottom: 4000 } }} />);

    // The box-less mark shows where its draft placed it; the corner inset has no controls.
    const size = screen.getByRole('slider', { name: COPY.steerAssetSize });
    const across = () => screen.getByRole('slider', { name: COPY.steerAssetAcross });
    const nudge = (times: number) => { for (let index = 0; index < times; index += 1) fireEvent.keyDown(across(), { key: 'ArrowRight' }); };
    expect(size.getAttribute('aria-valuenow')).toBe('0.2');
    expect(across().getAttribute('aria-valuenow')).toBe('0.3');
    expect(screen.getByRole('slider', { name: COPY.steerAssetDown })).toBeTruthy();
    expect(container.querySelectorAll('[data-general-image-steer-slider^="l-corner"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-general-image-steer-asset-finish]')).toHaveLength(1);

    nudge(1);
    expect(onSteer).toHaveBeenCalledTimes(1);
    expect(onSteer).toHaveBeenLastCalledWith({ kind: 'asset-offset-x', layerId: 'l-logo', centerX: 0.305 });
    nudge(39);
    expect(onSteer).toHaveBeenCalledTimes(1);
    expect(across().getAttribute('aria-valuenow')).toBe('0.5');
    await act(async () => { resolvers[0]!(true); });
    expect(onSteer).toHaveBeenCalledTimes(2);
    expect(onSteer).toHaveBeenLastCalledWith({ kind: 'asset-offset-x', layerId: 'l-logo', centerX: 0.5 });
    expect(screen.queryByText(COPY.steerAssetRefused)).toBeNull();

    await act(async () => { resolvers[1]!(false); });
    expect(screen.getByRole('status').textContent).toBe(COPY.steerAssetRefused);
    // The refused value snaps back to the kept placement.
    expect(across().getAttribute('aria-valuenow')).toBe('0.3');

    chooseSelectOption(screen.getByRole('combobox', { name: COPY.steerAssetFinish }), COPY.steerAssetFinishDecal);
    expect(onSteer).toHaveBeenLastCalledWith({ kind: 'asset-finish', layerId: 'l-logo', finish: 'decal' });
    expect(screen.queryByText(COPY.steerAssetRefused)).toBeNull();
  });

  it('offers only the finish for a box-less mark whose draft reported no placement', () => {
    const assetProgram: LayerProgram = {
      ...sampleProgram,
      reframe: null,
      pre: [{ id: 'l-logo', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark' }, detail: 'none' }],
    };
    render(<GeneralImageLayerProgramPanel program={assetProgram} verdict={{ state: 'clean', doubts: [] }} onSteer={vi.fn()} />);
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.getByRole('combobox', { name: COPY.steerAssetFinish })).toBeTruthy();
  });

  it('shows the grounding reason without draft controls when no edit could run', () => {
    const doubt: Doubt = {
      layerId: 'l-badge', primitive: 'edit-effect', about: 'where', box: null,
      from: 'measured', gating: true, note: 'Several parts match this edit.',
    };
    const { container } = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'partial', doubts: [doubt] }}
      hasDraft={false} onRepairDoubt={vi.fn()} onSteer={vi.fn()} />);

    expect(container.querySelector('[data-general-image-verdict-badge="partial"]')?.textContent).toBe(COPY.verdictNoDraft);
    expect(screen.getByText(doubt.note)).toBeTruthy();
    expect(screen.queryByText(COPY.verdictPartial)).toBeNull();
    expect(screen.queryByRole('button', { name: new RegExp(COPY.repairDoubtAction) })).toBeNull();
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('says a draft is being made, not checked, while no draft exists yet', () => {
    const { container, rerender } = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={null} checking hasDraft={false} />);
    expect(container.querySelector('[data-general-image-verdict-badge="drafting"]')?.textContent).toBe(COPY.verdictDrafting);
    expect(screen.queryByText(COPY.verdictChecking)).toBeNull();
    expect(screen.getAllByText(COPY.intentDrafting)).toHaveLength(sampleProgram.intent.length);
    expect(screen.queryByText(COPY.intentChecking)).toBeNull();

    rerender(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={null} checking hasDraft />);
    expect(container.querySelector('[data-general-image-verdict-badge="checking"]')?.textContent).toBe(COPY.verdictChecking);
    // The draft exists and only its review is out: each step is done, with a quiet checking line.
    expect(container.querySelectorAll('[data-general-image-intent-status="done-checking"]')).toHaveLength(sampleProgram.intent.length);
  });

  describe('the two-item check budget shared with the result notes', () => {
    const doubtAt = (n: number): Doubt => ({ layerId: 'l-badge', primitive: 'seam', about: 'what', from: 'review', gating: false,
      box: { left: n * 1000, top: 1000, right: n * 1000 + 500, bottom: 2000 }, note: `Finding ${String(n)}.` });
    const doubts = [doubtAt(1), doubtAt(2), doubtAt(3), doubtAt(4)];
    const shown = (container: HTMLElement) => [...container.querySelectorAll('[data-general-image-doubt-item]')]
      .filter(item => !item.closest('[data-general-image-more-checks]')).map(item => item.querySelector('[data-general-image-doubt-note]')!.textContent);
    const more = (container: HTMLElement) => container.querySelector<HTMLDetailsElement>('[data-general-image-more-checks="true"]');

    it('shows two findings and puts the rest behind a closed More disclosure, numbered as before', () => {
      const { container } = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'look', doubts }} onFocusDoubtBox={vi.fn()} />);
      expect(shown(container)).toEqual(['Finding 1.', 'Finding 2.']);
      const disclosure = more(container)!;
      expect(disclosure.open).toBe(false);
      expect(disclosure.querySelector('summary')!.textContent).toBe(CHECK_COPY.moreToCheck(2));
      expect([...disclosure.querySelectorAll('[data-general-image-doubt-note]')].map(note => note.textContent)).toEqual(['Finding 3.', 'Finding 4.']);
      expect(disclosure.querySelector('[data-general-image-doubt-box-button]')!.textContent).toBe(COPY.doubtLocationCue(3));
      const lastShown = [...container.querySelectorAll('[data-general-image-doubt-item]')][1]!;
      expect(lastShown.compareDocumentPosition(disclosure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('has no disclosure when everything fits', () => {
      const { container } = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'look', doubts: doubts.slice(0, 2) }} />);
      expect(shown(container)).toHaveLength(2);
      expect(more(container)).toBeNull();
    });

    it('spends the budget on notes shown above it and on product concerns before findings', () => {
      const one = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'look', doubts }} checkBudget={1} />);
      expect(shown(one.container)).toEqual(['Finding 1.']);
      expect(more(one.container)!.querySelector('summary')!.textContent).toBe(CHECK_COPY.moreToCheck(3));
      one.unmount();
      const none = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'look', doubts }} checkBudget={0} />);
      expect(shown(none.container)).toEqual([]);
      expect(more(none.container)!.querySelectorAll('[data-general-image-doubt-item]')).toHaveLength(4);
      none.unmount();
      const concerns = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'look', doubts, productConcerns: ['Concern A.', 'Concern B.', 'Concern C.'] }} />);
      const outside = [...concerns.container.querySelectorAll('[data-general-image-product-concern]')].filter(item => !item.closest('[data-general-image-more-checks]'));
      expect(outside.map(item => item.textContent)).toEqual(['Concern A.', 'Concern B.']);
      expect(shown(concerns.container)).toEqual([]);
      expect(more(concerns.container)!.querySelector('summary')!.textContent).toBe(CHECK_COPY.moreToCheck(5));
    });

    it('opens the disclosure while the area in focus belongs to a finding inside it', () => {
      const { container } = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'look', doubts }} onFocusDoubtBox={vi.fn()} focusedDoubtBox={doubts[3]!.box} />);
      expect(more(container)!.open).toBe(true);
    });
  });

  it('renders nothing when no program is active', () => {
    const { container } = render(<GeneralImageLayerProgramPanel program={null} verdict={null} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('GeneralImageLayerProgramPanel review states for a shown draft', () => {
  const oneStep: LayerProgram = { ...sampleProgram, intent: [sampleProgram.intent[0]!], reframe: null };
  const status = () => document.querySelector('[data-general-image-intent-id="i-1"]')!;

  it('review running: the step is done with a quiet "Checking the result" line, never Queued', () => {
    render(<GeneralImageLayerProgramPanel program={oneStep} verdict={null} checking hasDraft />);
    expect(status().getAttribute('data-general-image-intent-status')).toBe('done-checking');
    expect(status().textContent).toContain('Checking the result');
    expect(status().textContent).not.toContain(COPY.intentPending);
  });

  it('review passed: the step is Done with no checking line', () => {
    render(<GeneralImageLayerProgramPanel program={oneStep} verdict={{ state: 'clean', doubts: [] }} hasDraft />);
    expect(status().getAttribute('data-general-image-intent-status')).toBe('done');
    expect(status().textContent).not.toContain('Checking the result');
  });

  it.each([
    ['held or unfinished review (partial verdict, no findings)', { state: 'partial', doubts: [] } as Verdict, true],
    ['review that ended with no verdict', null, false],
  ])('%s: never shown as done', (_name, verdict, checking) => {
    render(<GeneralImageLayerProgramPanel program={oneStep} verdict={verdict} checking={checking} hasDraft />);
    expect(status().getAttribute('data-general-image-intent-status')).toBe('unchecked');
    expect(status().textContent).not.toContain(COPY.intentDone);
  });

  it('an unfinished review marks only the steps it did not cover as Not checked', () => {
    const two = sampleProgram;
    const measured: Doubt = { layerId: 'l-badge', primitive: 'seam', about: 'what', from: 'measured', gating: false, box: { left: 1000, top: 1000, right: 2000, bottom: 2000 }, note: 'Edge halo.' };
    render(<GeneralImageLayerProgramPanel program={two} verdict={{ state: 'look', doubts: [measured], reviewIncomplete: true }} hasDraft />);
    const rows = [...document.querySelectorAll('[data-general-image-intent-id]')];
    expect(rows[0]!.getAttribute('data-general-image-intent-status')).toBe('look');
    expect(rows[1]!.getAttribute('data-general-image-intent-status')).toBe('unchecked');
    expect(rows[1]!.textContent).not.toContain(COPY.intentDone);
  });

  it('a partial verdict with findings only on another step marks this step Not checked, not Done', () => {
    const measured: Doubt = { layerId: 'l-badge', primitive: 'seam', about: 'what', from: 'measured', gating: true, box: { left: 1000, top: 1000, right: 2000, bottom: 2000 }, note: 'Edge halo.' };
    render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'partial', doubts: [measured] }} hasDraft />);
    const rows = [...document.querySelectorAll('[data-general-image-intent-id]')];
    expect(rows[0]!.getAttribute('data-general-image-intent-status')).toBe('cannot-meet');
    expect(rows[1]!.getAttribute('data-general-image-intent-status')).toBe('unchecked');
  });

  it.each([
    ['explicit checking=false (terminal or awaiting-keep with no critic)', false],
    ['omitted checking prop', undefined],
  ])('on-device draft with no verdict and no review running (%s): header reads Done · not checked, never Checking', (_name, checking) => {
    const { container } = render(
      <GeneralImageLayerProgramPanel program={oneStep} verdict={null} checking={checking} hasDraft />,
    );
    expect(container.querySelector('[data-general-image-verdict-badge="unchecked"]')?.textContent).toBe('Done · not checked');
    expect(container.querySelector('[data-general-image-verdict-state]')?.getAttribute('data-general-image-verdict-state')).toBe('unchecked');
    expect(screen.queryByText(COPY.verdictChecking)).toBeNull();
    expect(status().getAttribute('data-general-image-intent-status')).toBe('unchecked');
    expect(status().textContent).toContain(FAILURE_COPY.notChecked);
  });

  it('a draft measured short of the request reads Partly done with the reason, never Done', () => {
    const missed = 'The margins are wider than you asked.';
    const { container } = render(
      <GeneralImageLayerProgramPanel program={oneStep} verdict={null} checking={false} hasDraft missed={missed} />,
    );
    expect(container.querySelector('[data-general-image-verdict-badge]')?.textContent).toBe('Partly done');
    expect(status().getAttribute('data-general-image-intent-status')).toBe('missed');
    expect(status().textContent).toContain(missed);
    expect(container.textContent).not.toContain('Done · not checked');
  });

  it('no draft, no verdict, and no review running: drops the activity badge instead of claiming Checking or Done', () => {
    const { container } = render(
      <GeneralImageLayerProgramPanel program={oneStep} verdict={null} checking={false} hasDraft={false} />,
    );
    expect(container.querySelector('[data-general-image-verdict-badge]')).toBeNull();
    expect(container.querySelector('[data-general-image-verdict-state]')?.getAttribute('data-general-image-verdict-state')).toBe('pending');
    expect(screen.queryByText(COPY.verdictChecking)).toBeNull();
    expect(screen.queryByText('Done · not checked')).toBeNull();
    expect(status().getAttribute('data-general-image-intent-status')).toBe('pending');
  });

  it('clean verdict marked reviewIncomplete never claims Ready to keep or Checking', () => {
    const { container } = render(
      <GeneralImageLayerProgramPanel program={oneStep} verdict={{ state: 'clean', doubts: [], reviewIncomplete: true }} checking={false} hasDraft />,
    );
    expect(container.querySelector('[data-general-image-verdict-badge="unchecked"]')?.textContent).toBe('Done · not checked');
    expect(screen.queryByText(COPY.verdictClean)).toBeNull();
    expect(screen.queryByText(COPY.verdictChecking)).toBeNull();
  });

  it.each([
    ['hasDraft=true', true],
    ['hasDraft=false', false],
  ])('clean reviewIncomplete verdict with measured productConcerns keeps the Have a look before keeping warning badge (%s)', (_label, hasDraft) => {
    const concern = 'Measured a change in hardware tint.';
    const { container } = render(
      <GeneralImageLayerProgramPanel
        program={oneStep}
        verdict={{ state: 'clean', doubts: [], reviewIncomplete: true, productConcerns: [concern] }}
        checking={false}
        hasDraft={hasDraft}
      />,
    );
    expect(screen.getByText(concern)).toBeTruthy();
    expect(screen.getByText(COPY.verdictLook)).toBeTruthy();
    const badge = container.querySelector('[data-general-image-verdict-badge]');
    expect(badge?.getAttribute('data-general-image-verdict-badge')).toBe('clean');
    expect(badge?.className).toContain('text-warn');
    expect(screen.queryByText('Done · not checked')).toBeNull();
  });
});

describe('GeneralImageLayerProgramPanel custom steering controls', () => {
  const program: LayerProgram = {
    ...sampleProgram,
    pre: [{ id: 'l-blur', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'unsharp-mask', params: { stdDev: 3, scale: 0.5 }, opacity: 0.8 } }],
  };
  it('draws opacity as a fill bar and a radius as the radius glyph, each keeping role, name and steer', () => {
    const onSteer = vi.fn();
    const { container } = render(<GeneralImageLayerProgramPanel program={program} verdict={{ state: 'clean', doubts: [] }} onSteer={onSteer} />);
    expect(container.querySelector('[data-fill-bar]')).not.toBeNull();
    expect(container.querySelectorAll('[data-radix-collection-item]')).toHaveLength(0);
    const glyph = container.querySelector('[data-radius-glyph]');
    expect(glyph).not.toBeNull();
    const radius = glyph!.querySelector('[role="slider"]') as HTMLElement;
    expect(radius.getAttribute('aria-label')).toBe('Radius');
    fireEvent.keyDown(radius, { key: 'End' });
    expect(onSteer).toHaveBeenCalledWith({ kind: 'adjust-param', layerId: 'l-blur', paramName: 'stdDev', value: Number(radius.getAttribute('aria-valuemax')) });
    const opacity = screen.getByRole('slider', { name: 'Strength' });
    expect(opacity.closest('[data-fill-bar]')).not.toBeNull();
    expect(opacity.getAttribute('aria-valuetext')).toBe('80%');
    fireEvent.keyDown(opacity, { key: 'Home' });
    expect(onSteer).toHaveBeenLastCalledWith({ kind: 'adjust-opacity', layerId: 'l-blur', opacity: 0 });
  });

  it('shows a ticked ring when clean and a half-dashed ring when a draft is unchecked', () => {
    const { container, rerender } = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={{ state: 'clean', doubts: [] }} />);
    expect(container.querySelector('[data-general-image-verdict-badge] [data-ask-status-glyph="met"]')).not.toBeNull();
    rerender(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={null} hasDraft />);
    expect(container.querySelector('[data-general-image-verdict-badge] [data-ask-status-glyph="review"]')).not.toBeNull();
    expect(container.querySelector('[data-ask-status-glyph="pending"]')).toBeNull();
  });

  it('draws drafting as a pending ring, not the same glyph as an unchecked row', () => {
    const { container } = render(<GeneralImageLayerProgramPanel program={sampleProgram} verdict={null} checking />);
    expect(container.querySelector('[data-ask-status-glyph="pending"]')).not.toBeNull();
    expect(container.querySelector('[data-ask-status-glyph="review"]')).toBeNull();
  });

  it('imports no lucide status icons in the panel or the ledger', () => {
    for (const file of ['GeneralImageLayerProgramPanel.tsx', 'GeneralImageAssignmentLedger.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(/\b(Clock3|CircleDashed|CheckCircle2|AlertTriangle|AlertCircle)\b/);
      expect(source).not.toMatch(/import \{[^}]*\bCircle\b[^}]*\} from 'lucide-react'/);
    }
  });
});

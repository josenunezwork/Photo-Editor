// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP } from '@/lib/automation/agent/agentGoalPreflight';
import { createDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { AgentRegionBriefPicker } from './AgentRegionBriefPicker';

/**
 * AX14 — the picker appends the canonical ordinal sentence and nothing else.
 * The stored entry's name renders in the picker's own DOM and never enters
 * the goal; the one durable-write control opens the human Save Selection
 * dialog rather than writing anything itself.
 */

const DOCUMENT_ID = 'region-brief-picker-document';

function park(name: string, offset: number) {
  const store = useEditorStore.getState();
  const document = store.document!;
  const data = new Float32Array(4 * 3);
  data[offset] = 1;
  data[offset + 1] = 1;
  store.setDocument({
    ...document,
    selection: createSelectionFromMask(4, 3, data),
  });
  expect(useEditorStore.getState().saveActiveSelection(name)).toBe('saved');
}

beforeEach(() => {
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore
    .getState()
    .setDocument(
      createDocument({ height: 3, id: DOCUMENT_ID, name: 'Photo', width: 4 }),
    );
  park('Sky', 0);
  park('Face', 4);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().openSavedSelectionDialog(null);
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
});

function Harness({
  initialValue,
  readOnly = false,
}: {
  readonly initialValue: string;
  readonly readOnly?: boolean;
}) {
  const [value, setValue] = useState(initialValue);
  return (
    <>
      <output data-testid="goal-value">{value}</output>
      <AgentRegionBriefPicker
        onChange={setValue}
        readOnly={readOnly}
        value={value}
      />
    </>
  );
}

function goalValue(): string {
  return screen.getByTestId('goal-value').textContent ?? '';
}

function slotButton(slot: number): HTMLButtonElement {
  return screen.getByTestId(
    `agent-run-region-brief-slot-${slot.toString()}`,
  ) as HTMLButtonElement;
}

describe('AgentRegionBriefPicker rows', () => {
  it('labels each stored selection with the ordinal the run policy addresses', () => {
    render(<Harness initialValue="" />);
    expect(slotButton(1).textContent).toMatch(/^Slot 1 · Sky — /u);
    expect(slotButton(2).textContent).toMatch(/^Slot 2 · Face — /u);
    expect(slotButton(2).textContent).toContain(
      'Appends “Load saved selection 2.”',
    );
  });

  it('appends the canonical sentence to existing text, never replacing it', () => {
    // The mutation audit's M6: an overwrite here would leave only the phrase.
    render(<Harness initialValue="Brighten the sky." />);
    fireEvent.click(slotButton(2));
    expect(goalValue()).toBe('Brighten the sky. Load saved selection 2.');
  });

  it('inserts the sentence boundary the policy clause-start check needs', () => {
    // The mutation audit's M7: joined with a bare space, the composed goal
    // would read `Brighten the sky Load saved selection 2.` — refused.
    render(<Harness initialValue="Brighten the sky" />);
    fireEvent.click(slotButton(2));
    expect(goalValue()).toBe('Brighten the sky. Load saved selection 2.');
  });

  it('fills an empty goal with the phrase alone', () => {
    render(<Harness initialValue="" />);
    fireEvent.click(slotButton(1));
    expect(goalValue()).toBe('Load saved selection 1.');
  });

  it('never writes the stored entry’s name into the goal', () => {
    // The row the person clicks is labeled “Sky”, and that name must stay in
    // the picker's own DOM: only the ordinal enters the goal text.
    render(<Harness initialValue="Brighten it." />);
    fireEvent.click(slotButton(1));
    expect(goalValue()).toBe('Brighten it. Load saved selection 1.');
    expect(goalValue()).not.toContain('Sky');
  });

  it('disables a slot the goal already binds instead of stacking a second clause', () => {
    render(<Harness initialValue="Load saved selection 2." />);
    expect(slotButton(2).disabled).toBe(true);
    expect(slotButton(2).getAttribute('data-slot-already-bound')).toBe('true');
    expect(slotButton(1).disabled).toBe(false);
    expect(
      screen.getByText(/Slots this goal already names are disabled\./u),
    ).toBeTruthy();
  });

  it('disables a row whose append would cross the goal cap, and says so', () => {
    render(
      <Harness
        initialValue={'x'.repeat(AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP - 5)}
      />,
    );
    expect(slotButton(1).disabled).toBe(true);
    expect(slotButton(1).getAttribute('data-slot-crosses-cap')).toBe('true');
    fireEvent.click(slotButton(1));
    expect(goalValue()).toHaveLength(AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP - 5);
    expect(screen.getByText(/shorten the goal to add them\./u)).toBeTruthy();
  });

  it('disables every row while the run holds the goal read-only', () => {
    render(<Harness initialValue="" readOnly />);
    expect(slotButton(1).disabled).toBe(true);
    expect(slotButton(2).disabled).toBe(true);
  });
});

describe('AgentRegionBriefPicker durable-write boundary', () => {
  it('opens the human Save Selection dialog and stores nothing itself', () => {
    // The mutation audit's M4: rewiring this control to `saveActiveSelection`
    // would grow the lane a durable write. The only effect of the click is
    // the dialog-open flag; the stored list is untouched.
    render(<Harness initialValue="" />);
    const before = useEditorStore.getState().savedSelectionsForDocument(
      DOCUMENT_ID,
    ).length;
    fireEvent.click(screen.getByTestId('agent-run-region-brief-save'));
    expect(useEditorStore.getState().savedSelectionDialog).toBe('save');
    expect(
      useEditorStore.getState().savedSelectionsForDocument(DOCUMENT_ID),
    ).toHaveLength(before);
  });
});

describe('AgentRegionBriefPicker honesty copy', () => {
  it('states the renumbering hazard beside the slot numbers', () => {
    // The mutation audit's M5: this sentence is non-optional. Slots are
    // positions, and the empty-slot refusal cannot catch an occupied-but-
    // wrong slot, so the caveat must name both the position and the name.
    render(<Harness initialValue="" />);
    const caveat = screen.getByTestId('agent-run-region-brief-caveat');
    expect(caveat.textContent).toMatch(/renumber/iu);
    expect(caveat.textContent).toMatch(/name/iu);
  });

  it('shows an empty state when the document stores no selections', () => {
    useEditorStore.setState({ savedSelections: {} });
    render(<Harness initialValue="" />);
    expect(
      screen.getByText(/No selections are stored for this document yet\./u),
    ).toBeTruthy();
    expect(
      (screen.getByTestId('agent-run-region-brief-save') as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it('explains the document precondition and disables saving without one', () => {
    useEditorStore.getState().setDocument(null);
    render(<Harness initialValue="" />);
    expect(
      screen.getByText(
        /Open or create a document to point the goal at a stored selection\./u,
      ),
    ).toBeTruthy();
    expect(
      (screen.getByTestId('agent-run-region-brief-save') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

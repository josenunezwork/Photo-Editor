// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import type { AgentRunWorkspaceHistoryStore } from '../AgentRunWorkspace';
import {
  addAgentBriefAttachmentV1,
  bindAgentBriefAttachmentsToDocumentV1,
  clearAgentBriefAttachmentsV1,
  describeAgentBriefAttachmentV1,
  getAgentBriefAttachmentsSnapshotV1,
  type AgentBriefAttachmentV1,
} from './agentBriefAttachment';
import { AgentBriefAttachmentStrip } from './AgentBriefAttachmentStrip';

const DOCUMENT_ID = 'agent-brief-attachment-document';
const PROVIDER_LABEL = ['Open', 'AI'].join('');
const EMPTY_HISTORY_STORE = {
  list: async () => ({
    status: 'listed' as const,
    entries: Object.freeze([]),
    corruptCount: 0,
  }),
} as unknown as AgentRunWorkspaceHistoryStore;

function attachment(
  overrides: Partial<AgentBriefAttachmentV1> = {},
): AgentBriefAttachmentV1 {
  return {
    id: 'attachment-0123456789abcdef',
    briefRef: {
      kind: 'reference-image',
      ref: 'attachment-0123456789abcdef',
    },
    source: 'file-drop',
    role: 'style-reference',
    caption: '',
    width: 640,
    height: 480,
    sourceByteLength: 128,
    decodedByteLength: 640 * 480 * 4,
    digest: '0'.repeat(64),
    factsText: 'size=640x480 | contrast=medium | units: Bp values use 10000 as one full unit',
    previewUrl: null,
    ownsPreviewUrl: false,
    ...overrides,
  };
}

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function Harness({
  initialGoal,
  readOnly = false,
}: {
  readonly initialGoal: string;
  readonly readOnly?: boolean;
}) {
  const [goal, setGoal] = useState(initialGoal);
  return (
    <>
      <output data-testid="goal-value">{goal}</output>
      <AgentBriefAttachmentStrip
        goal={goal}
        historyStore={EMPTY_HISTORY_STORE}
        onGoalChange={setGoal}
        readOnly={readOnly}
        recipientLabel={PROVIDER_LABEL}
        renderedPreview={null}
      />
    </>
  );
}

function goalValue(): string {
  return screen.getByTestId('goal-value').textContent ?? '';
}

beforeEach(() => {
  clearAgentBriefAttachmentsV1();
  useLibraryStore.setState({ projects: [] });
  useEditorStore.getState().setDocument(
    createDocument({
      height: 48,
      id: DOCUMENT_ID,
      name: 'Attachment test',
      width: 64,
    }),
  );
  bindAgentBriefAttachmentsToDocumentV1(DOCUMENT_ID);
});

afterEach(() => {
  cleanup();
  clearAgentBriefAttachmentsV1();
  useLibraryStore.setState({ projects: [] });
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
});

describe('AgentBriefAttachmentStrip goal insertion', () => {
  it('appends while preserving every prior goal byte', () => {
    const candidate = attachment();
    expect(addAgentBriefAttachmentV1(candidate).status).toBe('accepted');
    const prior = 'Keep every prior byte.  ';
    render(<Harness initialGoal={prior} />);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Add This Description to My Goal',
      }),
    );

    expect(goalValue()).toBe(
      `${prior}\n\n${describeAgentBriefAttachmentV1(candidate, 1)}`,
    );
  });

  it('makes a repeated insertion a no-op', () => {
    const candidate = attachment();
    expect(addAgentBriefAttachmentV1(candidate).status).toBe('accepted');
    render(<Harness initialGoal="Keep this." />);
    const insert = screen.getByRole('button', {
      name: 'Add This Description to My Goal',
    });
    fireEvent.click(insert);
    const once = goalValue();

    fireEvent.click(insert);

    expect(goalValue()).toBe(once);
    expect(
      screen.getByTestId('agent-brief-attachment-status').textContent,
    ).toContain('already in your goal');
  });

  it('refuses an over-cap insertion without truncating or changing the goal', () => {
    expect(addAgentBriefAttachmentV1(attachment()).status).toBe('accepted');
    const prior = 'x'.repeat(1_990);
    render(<Harness initialGoal={prior} />);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Add This Description to My Goal',
      }),
    );

    expect(goalValue()).toBe(prior);
    expect(screen.getByTestId('agent-brief-attachment-status').textContent).toContain(
      'nothing was inserted or truncated',
    );
  });

  it('leaves an inserted description in the goal and disclosure after remove', () => {
    expect(addAgentBriefAttachmentV1(attachment()).status).toBe('accepted');
    render(<Harness initialGoal="Keep this." />);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Add This Description to My Goal',
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove local reference 1' }),
    );

    expect(goalValue()).toContain('Style reference 1');
    const disclosure = screen.getByTestId('agent-brief-attachment-disclosure');
    expect(disclosure.textContent).toContain(
      'This brief has 0 local reference attachments',
    );
    expect(disclosure.textContent).toContain(
      `1 local description currently in your goal is sent to ${PROVIDER_LABEL}`,
    );
  });
});

describe('AgentBriefAttachmentStrip local admission', () => {
  it('refuses a 20,000 px header before any browser decode', async () => {
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    render(<Harness initialGoal="Describe the look." />);
    const header = pngHeader(20_000, 20);
    const file = new File([header.buffer as ArrayBuffer], 'oversized.png', {
      type: 'image/png',
    });
    Object.defineProperty(file, 'slice', {
      configurable: true,
      value: () => ({ arrayBuffer: async () => header.buffer }),
    });

    fireEvent.change(screen.getByTestId('agent-brief-file-input'), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(
        screen.getByTestId('agent-brief-attachment-status').textContent,
      ).toContain('16,384 pixels');
    });
    expect(decode).not.toHaveBeenCalled();
    expect(getAgentBriefAttachmentsSnapshotV1()).toHaveLength(0);
  });

  it('disables every attachment mutation while the goal is read-only', () => {
    expect(addAgentBriefAttachmentV1(attachment()).status).toBe('accepted');
    render(<Harness initialGoal="Locked." readOnly />);

    expect(
      (
        screen.getByRole('button', {
          name: 'Remove local reference 1',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole('button', {
          name: 'Add This Description to My Goal',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('agent-brief-file-input') as HTMLInputElement)
        .disabled,
    ).toBe(true);
  });
});

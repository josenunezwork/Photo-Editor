// @vitest-environment jsdom
import {
  act,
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

import type { AgentRunWorkspaceHistoryStore } from '@/ui/automation/agentRun/AgentRunWorkspace';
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
    factsText: 'size=640 × 480 | contrast=medium | units: Bp values use 10000 as one full unit',
    summaryText: 'landscape; medium contrast; balanced warmth; muted colour',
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
  historyStore = EMPTY_HISTORY_STORE,
  initialGoal,
  readOnly = false,
}: {
  readonly historyStore?: AgentRunWorkspaceHistoryStore;
  readonly initialGoal: string;
  readonly readOnly?: boolean;
}) {
  const [goal, setGoal] = useState(initialGoal);
  return (
    <>
      <output data-testid="goal-value">{goal}</output>
      <button
        data-testid="edit-goal-byte"
        onClick={() =>
          setGoal((current) => current.replace('contrast=medium', 'contrast=mediuM'))
        }
        type="button"
      >
        Edit goal byte
      </button>
      <AgentBriefAttachmentStrip
        goal={goal}
        historyStore={historyStore}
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AgentBriefAttachmentStrip weight (OAS M6)', () => {
  it('reads one visual weight below the seat: a 12 px secondary summary, never primary', () => {
    render(<Harness initialGoal="" />);
    const summary = screen.getByTestId('agent-brief-attachment-strip').querySelector('summary');
    expect(summary?.className).toContain('text-[12px]');
    expect(summary?.className).toContain('text-secondary');
    // Anchored on whitespace: `hover:text-primary` is allowed, a resting `text-primary` is not.
    expect(summary?.className).not.toMatch(/(?:^|\s)text-primary(?:\s|$)/u);
  });
});

describe('AgentBriefAttachmentStrip goal insertion', () => {
  it('appends while preserving every prior goal byte', () => {
    const candidate = attachment();
    expect(addAgentBriefAttachmentV1(candidate).status).toBe('accepted');
    const prior = 'Keep every prior byte.  ';
    render(<Harness initialGoal={prior} />);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Add reference 1 description to my goal',
      }),
    );

    expect(goalValue()).toBe(
      `${prior}\n\n${describeAgentBriefAttachmentV1(candidate, 1)}`,
    );
    expect(
      screen.getByTestId('agent-brief-attachment-status').textContent,
    ).toBe('The local description was added to your goal.');
  });

  it('makes a repeated insertion a no-op', () => {
    const candidate = attachment();
    expect(addAgentBriefAttachmentV1(candidate).status).toBe('accepted');
    render(<Harness initialGoal="Keep this." />);
    const insert = screen.getByRole('button', {
      name: 'Add reference 1 description to my goal',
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
        name: 'Add reference 1 description to my goal',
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
        name: 'Add reference 1 description to my goal',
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

  it('keeps an edited generated description counted in review copy', async () => {
    expect(addAgentBriefAttachmentV1(attachment()).status).toBe('accepted');
    render(<Harness initialGoal="Keep this." />);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Add reference 1 description to my goal',
      }),
    );
    fireEvent.click(screen.getByTestId('edit-goal-byte'));

    await waitFor(() => {
      expect(
        screen.getByTestId('agent-brief-attachment-disclosure').textContent,
      ).toContain(
        `1 local description currently in your goal is sent to ${PROVIDER_LABEL}`,
      );
    });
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

  it('refuses multi-file overflow before reading its header', async () => {
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    render(<Harness initialGoal="Describe the look." />);
    const files = Array.from({ length: 5 }, (_, index) => {
      const header = pngHeader(20_000, 20);
      const file = new File(
        [header.buffer as ArrayBuffer],
        `oversized-${index.toString()}.png`,
        { type: 'image/png' },
      );
      const slice = vi.fn(() => ({ arrayBuffer: async () => header.buffer }));
      Object.defineProperty(file, 'slice', { configurable: true, value: slice });
      return { file, slice };
    });

    fireEvent.change(screen.getByTestId('agent-brief-file-input'), {
      target: { files: files.map(({ file }) => file) },
    });

    await waitFor(() => {
      for (const { slice } of files.slice(0, 4)) {
        expect(slice).toHaveBeenCalled();
      }
    });
    expect(files[4]!.slice).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
  });

  it('keeps stale and current document decodes on one serial queue', async () => {
    let resolveFirstDecode!: (bitmap: ImageBitmap) => void;
    const firstDecode = new Promise<ImageBitmap>((resolve) => {
      resolveFirstDecode = resolve;
    });
    const bitmap = (): ImageBitmap =>
      ({
        close: vi.fn(),
        height: 1,
        width: 1,
      }) as unknown as ImageBitmap;
    const decode = vi
      .fn()
      .mockImplementationOnce(() => firstDecode)
      .mockImplementationOnce(async () => bitmap());
    vi.stubGlobal('createImageBitmap', decode);
    vi.stubGlobal('crypto', {
      subtle: {
        digest: async () => new Uint8Array(32).buffer,
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          drawImage: vi.fn(),
          getImageData: () => ({
            data: new Uint8ClampedArray([20, 30, 40, 255]),
          }),
        }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,AA==',
    );
    render(<Harness initialGoal="Describe the look." />);
    const header = pngHeader(1, 1);
    const imageFile = (name: string): File => {
      const file = new File([header.buffer as ArrayBuffer], name, {
        type: 'image/png',
      });
      Object.defineProperty(file, 'slice', {
        configurable: true,
        value: () => ({ arrayBuffer: async () => header.buffer }),
      });
      Object.defineProperty(file, 'arrayBuffer', {
        configurable: true,
        value: async () => header.buffer,
      });
      return file;
    };

    fireEvent.change(screen.getByTestId('agent-brief-file-input'), {
      target: { files: [imageFile('first.png')] },
    });
    await waitFor(() => expect(decode).toHaveBeenCalledTimes(1));

    act(() => {
      useEditorStore.getState().setDocument(
        createDocument({
          height: 32,
          id: 'agent-brief-attachment-second-document',
          name: 'Second attachment test',
          width: 32,
        }),
      );
    });
    fireEvent.change(screen.getByTestId('agent-brief-file-input'), {
      target: { files: [imageFile('second.png')] },
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(decode).toHaveBeenCalledTimes(1);
    expect(
      screen
        .getByTestId('agent-brief-attachment-strip')
        .getAttribute('aria-busy'),
    ).toBe('true');
    expect(
      screen
        .getByTestId('agent-brief-attachment-ledger')
        .getAttribute('role'),
    ).toBe('status');

    resolveFirstDecode(bitmap());
    await waitFor(() => expect(decode).toHaveBeenCalledTimes(2));
  });

  it('retries Run History after a transient unavailable result', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ status: 'unavailable' as const })
      .mockResolvedValueOnce({
        status: 'listed' as const,
        entries: Object.freeze([]),
        corruptCount: 0,
      });
    const historyStore = {
      list,
    } as unknown as AgentRunWorkspaceHistoryStore;
    render(
      <Harness
        historyStore={historyStore}
        initialGoal="Describe the look."
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Browse Finished Outcomes' }),
    );
    const retry = await screen.findByRole('button', {
      name: 'Retry Finished Outcomes',
    });
    fireEvent.click(retry);

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(
      screen.getByText('No finished run has a closed outcome record to attach.'),
    ).toBeTruthy();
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
          name: 'Add reference 1 description to my goal',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('agent-brief-file-input') as HTMLInputElement)
        .disabled,
    ).toBe(true);
  });
});

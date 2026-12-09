// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import * as exportFiles from '@/lib/export/encode';
import { GeneralImageFailureCard } from './GeneralImageFailureCard';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as COPY } from './generalImageFailureCardCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const view = { taskId: 'task-1', phase: 'partial', modelReceipts: [], imageCostMicros: 0, modelCostMicros: 0 } as unknown as GeneralImageTaskView;

function card() {
  return render(<GeneralImageFailureCard view={view} sentence="I couldn’t complete every part of the edit." help={null} disabled={false}
    retryDisabled={false} retryDisclosure={null} retryHold={null} retryBlockedReason={null}
    onRetry={vi.fn()} onTryOnDevice={vi.fn()} onNewRequest={vi.fn()} onKeepAndFinish={vi.fn()} />);
}

it('never offers Download Diagnostic as a next step: it waits in a closed disclosure', () => {
  const save = vi.spyOn(exportFiles, 'saveTextFile').mockImplementation(() => {});
  card();
  const recovery = screen.getByRole('region', { name: COPY.title });
  expect(within(recovery).getByRole('status').closest('details')).toBeNull();
  for (const label of [COPY.keepAndHeal, COPY.keepAndClone]) expect(within(recovery).getByRole('button', { name: label }).closest('details')).toBeNull();
  const disclosure = recovery.querySelector<HTMLDetailsElement>('[data-general-image-diagnostic-disclosure="true"]')!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(disclosure.querySelector('summary')!);
  expect(disclosure.open).toBe(true);
  const download = within(disclosure).getByRole('button', { name: COPY.download });
  fireEvent.click(download);
  expect(save).toHaveBeenCalledTimes(1);
});

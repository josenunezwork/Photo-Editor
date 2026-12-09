// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';
import { useGeneralImageArrivalNotice, type GeneralImageStopNotice } from './useGeneralImageArrivalNotice';

describe('useGeneralImageArrivalNotice', () => {
  let hidden = false;

  beforeEach(() => {
    hidden = false;
    document.title = 'GIMPshop Web';
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.title = 'GIMPshop Web';
  });

  it('marks document.title and sends one Notification when hidden with permission already granted, then clears on return', () => {
    const close = vi.fn();
    const requestPermission = vi.fn();
    const NotificationMock = Object.assign(
      vi.fn(() => ({ close })),
      { permission: 'granted' as NotificationPermission, requestPermission },
    );
    vi.stubGlobal('Notification', NotificationMock);
    hidden = true;

    const { result } = renderHook(
      props => useGeneralImageArrivalNotice(props),
      { initialProps: { taskId: 'task-1', candidateId: null as string | null, activeResultPhase: false, container: null } },
    );
    expect(result.current).toBe(false);

    act(() => {
      hidden = true;
    });
    const hook = renderHook(
      props => useGeneralImageArrivalNotice(props),
      { initialProps: { taskId: 'task-1', candidateId: 'cand-1', activeResultPhase: true, container: null } },
    );
    expect(hook.result.current).toBe(true);
    expect(document.title).toBe(`${COPY.awayTitlePrefix}GIMPshop Web`);
    expect(NotificationMock).toHaveBeenCalledExactlyOnceWith(COPY.notificationTitle, {
      body: COPY.notificationBody,
      tag: 'gimpshop-engine-ready',
    });
    expect(requestPermission).not.toHaveBeenCalled();

    act(() => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(hook.result.current).toBe(false);
    expect(document.title).toBe('GIMPshop Web');
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(['default', 'denied'] as const)('never prompts or sends a Notification when permission is %s, while still marking title if Ask is scrolled away', permission => {
    const requestPermission = vi.fn();
    const NotificationMock = Object.assign(
      vi.fn(),
      { permission: permission as NotificationPermission, requestPermission },
    );
    vi.stubGlobal('Notification', NotificationMock);

    const container = document.createElement('section');
    const body = document.createElement('div');
    body.setAttribute('data-general-image-body', 'true');
    body.scrollTop = 260;
    container.append(body);
    document.body.append(container);

    const hook = renderHook(
      props => useGeneralImageArrivalNotice(props),
      { initialProps: { taskId: 'task-2', candidateId: 'cand-1', activeResultPhase: true, container } },
    );
    expect(hook.result.current).toBe(true);
    expect(document.title).toBe(`${COPY.awayTitlePrefix}GIMPshop Web`);
    expect(NotificationMock).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();

    act(() => {
      body.scrollTop = 0;
      body.dispatchEvent(new Event('scroll'));
    });
    expect(hook.result.current).toBe(false);
    expect(document.title).toBe('GIMPshop Web');
    container.remove();
  });

  it('announces a question, then a failure, each with its own tag, only while the tab is hidden', () => {
    const close = vi.fn();
    const NotificationMock = Object.assign(
      vi.fn(() => ({ close })),
      { permission: 'granted' as NotificationPermission, requestPermission: vi.fn() },
    );
    vi.stubGlobal('Notification', NotificationMock);
    type Props = { taskId: string; candidateId: string | null; activeResultPhase: boolean; container: null; stop: GeneralImageStopNotice | null };
    const base: Props = { taskId: 'task-3', candidateId: null, activeResultPhase: false, container: null, stop: null };
    const question: GeneralImageStopNotice = { kind: 'question', id: 'q1', request: 'Remove the sign' };

    // Visible tab: no title change, no notification.
    const visible = renderHook(props => useGeneralImageArrivalNotice(props), { initialProps: { ...base, stop: question } });
    expect(visible.result.current).toBe(false);
    expect(NotificationMock).not.toHaveBeenCalled();
    visible.unmount();

    hidden = true;
    const hook = renderHook(props => useGeneralImageArrivalNotice(props), { initialProps: base });
    expect(NotificationMock).not.toHaveBeenCalled();
    hook.rerender({ ...base, stop: question });
    expect(hook.result.current).toBe(true);
    expect(document.title).toBe(`${COPY.awayTitlePrefix}GIMPshop Web`);
    expect(NotificationMock).toHaveBeenLastCalledWith('Remove the sign needs a quick answer', expect.objectContaining({ tag: 'gimpshop-engine-question' }));

    hook.rerender({ ...base, stop: { kind: 'stopped', id: 'f1', request: 'Remove the sign', reason: 'the edit could not be checked' } });
    expect(close).toHaveBeenCalledOnce();
    expect(NotificationMock).toHaveBeenLastCalledWith('Remove the sign stopped: the edit could not be checked', expect.objectContaining({ tag: 'gimpshop-engine-stopped' }));
    expect(NotificationMock).toHaveBeenCalledTimes(2);
    expect(document.title).toBe(`${COPY.awayTitlePrefix}GIMPshop Web`);

    act(() => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(hook.result.current).toBe(false);
    expect(document.title).toBe('GIMPshop Web');
  });
});

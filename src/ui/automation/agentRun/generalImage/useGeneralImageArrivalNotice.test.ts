// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';
import { useGeneralImageArrivalNotice } from './useGeneralImageArrivalNotice';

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
});

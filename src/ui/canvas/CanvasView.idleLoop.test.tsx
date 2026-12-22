import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

const framebufferMocks = vi.hoisted(() => {
  const created: FakeFramebuffer[] = [];
  class FakeFramebuffer {
    readonly texture: { width: number; height: number };
    readonly destroy = vi.fn();

    constructor(width: number, height: number) {
      this.texture = { width, height };
    }

    static create = vi.fn((_gl: WebGL2RenderingContext, options: { width: number; height: number }) => {
      const framebuffer = new FakeFramebuffer(options.width, options.height);
      created.push(framebuffer);
      return framebuffer;
    });
  }
  return { created, FakeFramebuffer };
});

vi.mock('@/engine/gl/framebuffer', () => ({ Framebuffer: framebufferMocks.FakeFramebuffer }));

import { FboPool } from '@/engine/gl/fboPool';

import {
  createCanvasIdleRenderController,
  installObservedDirtyRef,
  installObservedPresenceRef,
  overlayRepaintIsRedundant,
  overlayUsesLiveCursor,
  type IdleRetirablePool,
  type OverlayLiveSignature,
} from './CanvasView';

const CANVAS_VIEW = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

const gl = { CLAMP_TO_EDGE: 0x812f, NEAREST: 0x2600, UNSIGNED_BYTE: 0x1401 } as unknown as WebGL2RenderingContext;
const formats = { internalFormat: 0x881a, format: 0x1908, type: 0x140b };
const BIG = { width: 4096, height: 3072 };

function createFakeClock() {
  let nowMs = 1_000;
  let nextFrameId = 1;
  let nextTimerId = 1;
  const frames = new Map<number, FrameRequestCallback>();
  const timers = new Map<number, { dueMs: number; callback: () => void }>();
  let totalFramesScheduled = 0;
  let totalTimersScheduled = 0;

  const requestFrame = (callback: FrameRequestCallback): number => {
    totalFramesScheduled += 1;
    const id = nextFrameId;
    nextFrameId += 1;
    frames.set(id, callback);
    return id;
  };
  const cancelFrame = (id: number): void => {
    frames.delete(id);
  };
  const setTimer = (callback: () => void, delayMs: number): number => {
    totalTimersScheduled += 1;
    const id = nextTimerId;
    nextTimerId += 1;
    timers.set(id, { dueMs: nowMs + Math.max(0, delayMs), callback });
    return id;
  };
  const clearTimer = (id: number): void => {
    timers.delete(id);
  };

  const flushNextFrame = (deltaMs = 16): boolean => {
    const first = frames.entries().next();
    if (first.done) return false;
    const [id, callback] = first.value;
    frames.delete(id);
    nowMs += deltaMs;
    callback(nowMs);
    return true;
  };

  const advanceTime = (deltaMs: number): void => {
    const targetMs = nowMs + deltaMs;
    while (true) {
      let earliestId: number | null = null;
      let earliestDue = Infinity;
      for (const [id, entry] of timers) {
        if (entry.dueMs <= targetMs && entry.dueMs < earliestDue) {
          earliestId = id;
          earliestDue = entry.dueMs;
        }
      }
      if (earliestId === null) break;
      const entry = timers.get(earliestId)!;
      timers.delete(earliestId);
      nowMs = Math.max(nowMs, entry.dueMs);
      entry.callback();
    }
    nowMs = targetMs;
  };

  /** Fires the earliest timer early (simulating OS timer jitter before `dueMs`). */
  const fireEarliestTimerAt = (atMs: number): boolean => {
    let earliestId: number | null = null;
    let earliestDue = Infinity;
    for (const [id, entry] of timers) {
      if (entry.dueMs < earliestDue) {
        earliestId = id;
        earliestDue = entry.dueMs;
      }
    }
    if (earliestId === null) return false;
    const entry = timers.get(earliestId)!;
    timers.delete(earliestId);
    nowMs = atMs;
    entry.callback();
    return true;
  };

  return {
    now: () => nowMs,
    requestFrame,
    cancelFrame,
    setTimer,
    clearTimer,
    flushNextFrame,
    advanceTime,
    fireEarliestTimerAt,
    pendingFrameCount: () => frames.size,
    pendingTimerCount: () => timers.size,
    totalFramesScheduled: () => totalFramesScheduled,
    totalTimersScheduled: () => totalTimersScheduled,
  };
}

function leaseTogether(pool: FboPool, count: number, size = BIG) {
  const leased = Array.from({ length: count }, () => pool.acquire(size.width, size.height));
  for (const framebuffer of leased) pool.release(framebuffer);
}

describe('CanvasView on-demand render controller', () => {
  it('never schedules rAF on cold Project Hub (no compositor) and settles to 0 idle rAFs after rendering', () => {
    const clock = createFakeClock();
    const dirtyRef = { current: true };
    let compositorLive = false;
    let renders = 0;

    const controller = createCanvasIdleRenderController({
      onFrame: () => {
        if (!controller.beginPass()) return;
        try {
          if (compositorLive && dirtyRef.current) {
            renders += 1;
            dirtyRef.current = false;
          }
        } finally {
          controller.endPass();
        }
      },
      canWake: () => compositorLive,
      needsAnotherFrame: () => compositorLive && dirtyRef.current,
      requestFrame: clock.requestFrame,
      cancelFrame: clock.cancelFrame,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now,
    });
    installObservedDirtyRef(dirtyRef, () => controller.schedule());

    // Cold Hub mount + theme/resize/document updates while compositor is absent: 0 rAFs.
    dirtyRef.current = true;
    dirtyRef.current = true;
    expect(clock.totalFramesScheduled()).toBe(0);
    expect(clock.pendingFrameCount()).toBe(0);
    expect(clock.pendingTimerCount()).toBe(0);

    // First photo opens: compositor attaches and marks dirty -> exactly 1 rAF -> settles to 0.
    compositorLive = true;
    dirtyRef.current = true;
    expect(clock.pendingFrameCount()).toBe(1);
    expect(clock.flushNextFrame()).toBe(true);
    expect(renders).toBe(1);
    expect(dirtyRef.current).toBe(false);
    expect(clock.pendingFrameCount()).toBe(0);

    // Idle for 10 seconds with zero input: 0 additional rAFs.
    clock.advanceTime(10_000);
    expect(clock.flushNextFrame()).toBe(false);
    expect(clock.totalFramesScheduled()).toBe(1);

    controller.dispose();
  });

  it('wakes immediately on dirtyRef writes, paint flushes, Quick Mask stroke toggles, and unblock events', () => {
    const clock = createFakeClock();
    const dirtyRef = { current: false };
    const quickMaskStrokeRef: { current: { revision: number } | null } = { current: null };
    let pendingPaintFlush: (() => void) | null = null;
    let quickMaskActive = false;
    let presentedQuickMaskGpu = false;
    let presentationHeld = false;
    let resizingLayerId: string | null = null;
    let resizingLayerDrawn = false;
    let renders = 0;

    const renderFrame = () => {
      if (!controller.beginPass()) return;
      try {
        if (pendingPaintFlush) {
          const flush = pendingPaintFlush;
          pendingPaintFlush = null;
          flush();
        }
        const wantQuickMaskGpu = quickMaskActive && quickMaskStrokeRef.current === null;
        if (wantQuickMaskGpu !== presentedQuickMaskGpu) dirtyRef.current = true;
        if (resizingLayerId === null && resizingLayerDrawn) dirtyRef.current = true;
        if (dirtyRef.current && !presentationHeld) {
          renders += 1;
          presentedQuickMaskGpu = wantQuickMaskGpu;
          resizingLayerDrawn = resizingLayerId !== null;
          dirtyRef.current = false;
        }
      } finally {
        controller.endPass();
      }
    };

    const controller = createCanvasIdleRenderController({
      onFrame: renderFrame,
      canWake: () => pendingPaintFlush !== null || !presentationHeld,
      needsAnotherFrame: () => pendingPaintFlush !== null || (!presentationHeld && (
        dirtyRef.current
        || (quickMaskActive && quickMaskStrokeRef.current === null) !== presentedQuickMaskGpu
        || (resizingLayerId === null && resizingLayerDrawn)
      )),
      requestFrame: clock.requestFrame,
      cancelFrame: clock.cancelFrame,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now,
    });
    installObservedDirtyRef(dirtyRef, () => controller.schedule());
    installObservedPresenceRef(quickMaskStrokeRef, () => controller.schedule());

    // 1. Writing dirtyRef.current = false does not wake.
    dirtyRef.current = false;
    expect(clock.pendingFrameCount()).toBe(0);

    // 2. Document / viewport / theme / mask-view change marks dirty -> 1 rAF -> settles.
    dirtyRef.current = true;
    expect(clock.flushNextFrame()).toBe(true);
    expect(renders).toBe(1);
    expect(clock.pendingFrameCount()).toBe(0);

    // 3. Paint flush schedules a wake even when dirtyRef starts false, without queuing a second frame
    //    when the flush itself sets dirtyRef.current = true mid-pass.
    let flushed = 0;
    pendingPaintFlush = () => {
      flushed += 1;
      dirtyRef.current = true;
    };
    controller.schedule();
    expect(clock.flushNextFrame()).toBe(true);
    expect(flushed).toBe(1);
    expect(renders).toBe(2);
    expect(clock.pendingFrameCount()).toBe(0);

    // 4. Quick Mask toggle -> GPU tint turns on; Quick Mask stroke start -> wakes to hide GPU tint;
    //    in-place stroke progress stays idle on the composite loop; stroke cancel -> wakes to restore GPU tint.
    quickMaskActive = true;
    dirtyRef.current = true;
    expect(clock.flushNextFrame()).toBe(true);
    expect(presentedQuickMaskGpu).toBe(true);
    expect(clock.pendingFrameCount()).toBe(0);

    const session = { revision: 1 };
    quickMaskStrokeRef.current = session;
    expect(clock.pendingFrameCount()).toBe(1);
    expect(clock.flushNextFrame()).toBe(true);
    expect(presentedQuickMaskGpu).toBe(false);
    expect(clock.pendingFrameCount()).toBe(0);

    // Replacing non-null with non-null or mutating revision in place does not wake composite loop.
    session.revision += 1;
    quickMaskStrokeRef.current = { revision: 2 };
    expect(clock.pendingFrameCount()).toBe(0);

    // Stroke finishes/cancels (even without selection change) -> wakes to restore GPU Quick Mask tint.
    quickMaskStrokeRef.current = null;
    expect(clock.pendingFrameCount()).toBe(1);
    expect(clock.flushNextFrame()).toBe(true);
    expect(presentedQuickMaskGpu).toBe(true);
    expect(clock.pendingFrameCount()).toBe(0);

    // 5. Transform resize ends -> wakes to repaint full-quality resampled layer.
    resizingLayerId = 'layer-1';
    dirtyRef.current = true;
    expect(clock.flushNextFrame()).toBe(true);
    expect(resizingLayerDrawn).toBe(true);
    expect(clock.pendingFrameCount()).toBe(0);

    resizingLayerId = null;
    dirtyRef.current = true;
    expect(clock.flushNextFrame()).toBe(true);
    expect(resizingLayerDrawn).toBe(false);
    expect(clock.pendingFrameCount()).toBe(0);

    // 6. Presentation hold suppresses spinning while held, then wakes even though dirtyRef is already true.
    presentationHeld = true;
    dirtyRef.current = true;
    expect(clock.pendingFrameCount()).toBe(0);
    presentationHeld = false;
    dirtyRef.current = true;
    expect(clock.pendingFrameCount()).toBe(1);
    expect(clock.flushNextFrame()).toBe(true);
    expect(dirtyRef.current).toBe(false);
    expect(clock.pendingFrameCount()).toBe(0);

    // 7. Synchronous presentPaintFrameNow cancels a redundant queued rAF once settled.
    dirtyRef.current = true;
    expect(clock.pendingFrameCount()).toBe(1);
    renderFrame();
    expect(dirtyRef.current).toBe(false);
    expect(clock.pendingFrameCount()).toBe(0);

    controller.dispose();
  });

  it('retires idle FboPool targets after IDLE_RETIREMENT_MS with 0 idle rAFs, resets on new renders, handles jitter and out-of-band acquisitions, and cancels on loss/unmount', () => {
    framebufferMocks.created.length = 0;
    const clock = createFakeClock();
    const pool = new FboPool(gl, formats);
    let live = true;
    let retirementFailed = false;
    const dirtyRef = { current: false };

    const runRetire = (nowMs: number): boolean => {
      if (!live || retirementFailed) return false;
      try {
        pool.retireIdle(nowMs);
        return true;
      } catch {
        retirementFailed = true;
        return false;
      }
    };

    const controller = createCanvasIdleRenderController({
      onFrame: () => {
        if (!controller.beginPass()) return;
        try {
          if (!live || !dirtyRef.current) return;
          leaseTogether(pool, 4);
          dirtyRef.current = false;
          controller.armIdleRetirement(pool, () => live && !retirementFailed, runRetire);
        } finally {
          controller.endPass();
        }
      },
      canWake: () => live,
      needsAnotherFrame: () => live && dirtyRef.current,
      requestFrame: clock.requestFrame,
      cancelFrame: clock.cancelFrame,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now,
    });
    installObservedDirtyRef(dirtyRef, () => controller.schedule());

    // Render 1 allocates 4 x 96 MiB (384 MiB > 256 MiB MAX_IDLE_BYTES) and arms 1 timer.
    dirtyRef.current = true;
    expect(clock.flushNextFrame()).toBe(true);
    expect(pool.allocationStats().idleBytes).toBe(4 * BIG.width * BIG.height * 8);
    expect(clock.pendingFrameCount()).toBe(0);
    expect(clock.pendingTimerCount()).toBe(1);

    // Render 2 after 10 s resets the 15 s deadline so nothing evicts at t + 15 s.
    clock.advanceTime(10_000);
    expect(pool.allocationStats().idle).toBe(4);
    dirtyRef.current = true;
    expect(clock.flushNextFrame()).toBe(true);
    expect(clock.pendingTimerCount()).toBe(1);

    clock.advanceTime(10_000);
    expect(pool.allocationStats().idle).toBe(4);

    // Simulate OS timer jitter firing 2 ms early: re-arms for 2 ms and retires accurately at the full deadline.
    const dueMs = clock.now() + 5_000;
    expect(clock.fireEarliestTimerAt(dueMs - 2)).toBe(true);
    expect(pool.allocationStats().idle).toBe(4);
    expect(clock.pendingTimerCount()).toBe(1);

    clock.advanceTime(2);
    expect(pool.allocationStats().idle).toBe(2);
    expect(pool.allocationStats().idleBytes).toBeLessThanOrEqual(256 * 1024 * 1024);
    expect(clock.pendingTimerCount()).toBe(0);
    expect(clock.totalFramesScheduled()).toBe(2);

    // Out-of-band acquisition during quiet window re-arms once via nextIdleRetirementDelayMs, then retires and stops.
    dirtyRef.current = true;
    expect(clock.flushNextFrame()).toBe(true);
    expect(pool.allocationStats().idle).toBe(4);
    clock.advanceTime(2_000);
    leaseTogether(pool, 1, { width: 8, height: 8 });
    // First timer at 15 s re-stamps idleSinceMs because acquisitions moved; follow-up timer retires 15 s later.
    clock.advanceTime(FboPool.IDLE_RETIREMENT_MS - 2_000);
    expect(pool.allocationStats().idle).toBe(5);
    expect(clock.pendingTimerCount()).toBe(1);
    clock.advanceTime(FboPool.IDLE_RETIREMENT_MS);
    expect(pool.allocationStats().idleBytes).toBeLessThanOrEqual(256 * 1024 * 1024);
    expect(clock.pendingTimerCount()).toBe(0);

    // Context loss / cancelIdleRetirement cancels any pending retirement timer.
    dirtyRef.current = true;
    expect(clock.flushNextFrame()).toBe(true);
    expect(clock.pendingTimerCount()).toBe(1);
    live = false;
    controller.cancelIdleRetirement();
    expect(clock.pendingTimerCount()).toBe(0);

    // A throwing retireIdle latches off cleanly and never stops future renders.
    live = true;
    const throwingPool: IdleRetirablePool = {
      idleRetirementMs: FboPool.IDLE_RETIREMENT_MS,
      retireIdle: vi.fn(() => { throw new Error('boom'); }),
    };
    controller.armIdleRetirement(throwingPool, () => live && !retirementFailed, (nowMs) => {
      try {
        throwingPool.retireIdle(nowMs);
        return true;
      } catch {
        retirementFailed = true;
        return false;
      }
    });
    expect(retirementFailed).toBe(true);
    expect(clock.pendingTimerCount()).toBe(0);

    controller.dispose();
  });
});

describe('CanvasView idle loop trigger wiring', () => {
  it('installs observed dirty and Quick Mask presence refs and removes the unconditional rAF spin', () => {
    expect(CANVAS_VIEW).toContain('installObservedDirtyRef(dirtyRef, () => scheduleRenderRef.current());');
    expect(CANVAS_VIEW).toContain('installObservedPresenceRef(quickMaskStrokeRef, () => scheduleRenderRef.current());');
    expect(CANVAS_VIEW).not.toContain('frame = window.requestAnimationFrame(render);');
  });

  it('wires every non-dirtyRef wake trigger into the on-demand scheduler', () => {
    // Paint flush
    const flushStart = CANVAS_VIEW.indexOf('const schedulePaintFrameFlush = useCallback(');
    const flushEnd = CANVAS_VIEW.indexOf('}, []);', flushStart);
    expect(CANVAS_VIEW.slice(flushStart, flushEnd)).toContain('scheduleRenderRef.current();');

    // Store state (document, effectDraft, adjustmentBefore, viewport, canvasSize, compareEffects*, channel*, quickMaskActive)
    const latestStart = CANVAS_VIEW.indexOf('latestRef.current = {');
    const latestEnd = CANVAS_VIEW.indexOf('const renderCropAngle =', latestStart);
    const latestBlock = CANVAS_VIEW.slice(latestStart, latestEnd);
    expect(latestBlock).toContain('dirtyRef.current = true;');
    for (const dep of [
      'adjustmentBefore',
      'canvasSize',
      'channelTarget',
      'channelView',
      'compareEffectsEnabled',
      'compareEffectsPeek',
      'compareEffectsSplit',
      'document',
      'effectDraft',
      'quickMaskActive',
      'viewport',
    ]) {
      expect(latestBlock).toContain(dep);
    }

    // Crop angle and transform resize end
    const interactionStart = CANVAS_VIEW.indexOf('const renderCropAngle =');
    const interactionEnd = CANVAS_VIEW.indexOf('}, [renderCropAngle, renderResizingLayerId]);', interactionStart);
    const interactionBlock = CANVAS_VIEW.slice(interactionStart, interactionEnd);
    expect(interactionBlock).toContain('previous.cropAngle !== renderCropAngle');
    expect(interactionBlock).toContain('previous.resizingLayerId !== null && renderResizingLayerId === null');
    expect(interactionBlock).toContain('dirtyRef.current = true;');

    // Mask view store, presentation hold, theme, stage resize, tab busy release, compositor init
    expect(CANVAS_VIEW).toContain('useMaskViewStore.subscribe(() => { dirtyRef.current = true; })');
    expect(CANVAS_VIEW).toContain('subscribeCanvasPresentationHold(() => { if (!canvasPresentationHeld()) dirtyRef.current = true; })');
    expect(CANVAS_VIEW).toContain('if (!documentTabsBusy && dirtyRef.current) scheduleRenderRef.current();');
    expect(CANVAS_VIEW).toContain('if (restoreSettled) {\n        dirtyRef.current = true;');
    // A frame owed while the photo is paged keeps polling until hydration lands.
    const needsStart = CANVAS_VIEW.indexOf('const needsAnotherFrame = () => {');
    const needsBlock = CANVAS_VIEW.slice(needsStart, CANVAS_VIEW.indexOf('const controller = createCanvasIdleRenderController(', needsStart));
    expect(needsBlock).toMatch(/isLayerResourcePaged\(layer\.id\)\)\) \{\s*return dirtyRef\.current;/);

    // Context loss, init failure, compositor teardown, and render failure all cancel idle retirement
    expect(CANVAS_VIEW.split('cancelIdleRetirementRef.current();').length).toBeGreaterThanOrEqual(4);
    expect(CANVAS_VIEW.split('controller.cancelIdleRetirement();').length).toBeGreaterThanOrEqual(3);
  });
});

describe('overlay idle fence — pointer moves', () => {
  type Tool = Parameters<typeof overlayUsesLiveCursor>[0];
  const QUIET_TOOLS: readonly Tool[] = ['move', 'hand', 'zoom', 'crop', 'transform', 'text', 'shape', 'pen', 'bucket', 'gradient', 'marquee', 'lasso', 'magneticLasso', 'wand', 'directSelect'];
  const RING_TOOLS: readonly Tool[] = ['brush', 'pencil', 'eraser', 'clone', 'heal', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify', 'quickSelect'];

  function liveFrame(tool: Tool, interactionType: string | null, cursor: { x: number; y: number } | null): OverlayLiveSignature {
    // Mirrors the effect's preamble: the cursor slot is filled only when the gate says so.
    return {
      reducedMotion: false,
      surfaceWidth: 2880,
      surfaceHeight: 1800,
      viewportPanX: 0,
      viewportPanY: 0,
      viewportZoom: 1,
      cursor: overlayUsesLiveCursor(tool, interactionType) ? cursor : null,
      cloneSource: null,
      cloneAlignedOffset: null,
      cloneStrokeOffset: null,
      quickMaskSession: null,
      quickMaskRevision: -1,
      selectionCarry: null,
      snapMarks: null,
      snapFadeStep: -1,
      hoveredHandle: '',
      moveMarks: null,
      moveHover: null,
      moveSelection: null,
      pressBlocked: false,
      brushRingHidden: false,
      brushHud: null,
      liquifyMark: 'none',
      antsCommittedStep: 0,
      antsPreviewStep: 0,
    };
  }

  /** Repaints after the instance's first frame, over 120 pointer moves that each hand the ref a fresh point. */
  function repaintsOverPointerMoves(tool: Tool, interactionType: string | null): number {
    let painted = null as OverlayLiveSignature | null;
    let repaints = -1; // the first frame of an instance always paints; count only what follows it
    for (let move = 0; move <= 120; move += 1) {
      const live = liveFrame(tool, interactionType, { x: 100 + move, y: 80 + move / 2 });
      if (!overlayRepaintIsRedundant(painted, live)) {
        repaints += 1;
        painted = live;
      }
    }
    return repaints;
  }

  it('repaints nothing on pointer moves for tools that draw no cursor overlay', () => {
    for (const tool of QUIET_TOOLS) {
      expect(overlayUsesLiveCursor(tool, null), tool).toBe(false);
      expect(repaintsOverPointerMoves(tool, null), tool).toBe(0);
    }
  });

  it('keeps repainting on every move for the brush ring, the Eyedropper footprint and selection drags', () => {
    for (const tool of [...RING_TOOLS, 'picker' as Tool]) {
      expect(overlayUsesLiveCursor(tool, null), tool).toBe(true);
      expect(repaintsOverPointerMoves(tool, null), tool).toBe(120);
    }
    // Marquee, lasso and magnetic-lasso drags draw a readout at the pointer.
    expect(repaintsOverPointerMoves('marquee', 'marquee')).toBe(120);
    expect(repaintsOverPointerMoves('lasso', 'lasso')).toBe(120);
    expect(repaintsOverPointerMoves('magneticLasso', 'magneticLasso')).toBe(120);
    // Other drags carry their pointer in `interaction`, an effect dependency, not the cursor ref.
    for (const drag of ['shape', 'pen', 'gradient', 'crop', 'transform', 'text-placement']) {
      expect(overlayUsesLiveCursor('move', drag), drag).toBe(false);
    }
  });

  it('gates the cursor slot in the live signature, and every cursor read sits behind a gated branch', () => {
    const start = CANVAS_VIEW.indexOf('let frame = 0;\n    const overlay = overlayRef.current;');
    const end = CANVAS_VIEW.indexOf('return () => {\n      window.cancelAnimationFrame(frame);', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const effect = CANVAS_VIEW.slice(start, end);
    expect(effect).toContain('const tracksCursor = overlayUsesLiveCursor(activeTool, interaction?.type ?? null);');
    expect(effect).toContain('cursor: tracksCursor ? brushCursorRef.current : null,');
    // Every painter that reads the live pointer, each behind a gate `overlayUsesLiveCursor` covers.
    // A new read here must be added to that gate (or this list) or it will freeze between moves.
    for (const gate of [
      "if (!document || activeTool !== 'picker' || !cursor) {",
      "if (interaction?.type === 'marquee') {",
      "} else if (interaction?.type === 'lasso') {",
      "} else if (interaction?.type === 'magneticLasso') {",
      "if ((activeTool === 'clone' || activeTool === 'heal') && sourcePoint && document) {",
      "if (toolHasFamily(activeTool, 'brush-cursor') && brushCursorRef.current && document && !pressBlockedRef.current) {",
      // The carry readout is fenced by `selectionCarry` in the signature: each pointer move makes a new delta object.
      'if (carriedBounds && brushCursorRef.current) {',
    ]) {
      expect(effect).toContain(gate);
    }
    // The handle hover is no gate's: its key is in the signature, so the pointer repaints only on a change of handle.
    expect(effect).toContain('hoveredHandle: hoveredHandleKey(hovered),');
    // 1 signature + 1 handle hover + 1 picker + 3 selection drags + 2 clone preview + 2 ring
    // + 2 selection carry.
    expect(effect.match(/brushCursorRef\.current/gu)).toHaveLength(12);
  });
});

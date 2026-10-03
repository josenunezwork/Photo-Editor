import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';

import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { useEditorStore } from '@/state/editorStore';

import { CAPTURED_COLOR_COMPARISON_LAUNCHER_COPY as COPY } from './capturedColorComparisonLauncherCopy';

type ComparisonLoad =
  | { phase: 'closed' | 'loading' | 'failed' }
  | { phase: 'ready'; Surface: ComponentType };

/** The dialog opens in the gesture; lazy completion replaces its body without taking focus. */
export function CapturedColorComparisonLauncher() {
  const [load, setLoad] = useState<ComparisonLoad>({ phase: 'closed' });
  const ownerRef = useRef<{ active: boolean; experienceMode: string; panelsShown: boolean } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const isOpen = load.phase !== 'closed';

  useLayoutEffect(() => () => {
    if (ownerRef.current) ownerRef.current.active = false;
    ownerRef.current = null;
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const reconcile = (next: ReturnType<typeof useEditorStore.getState>) => {
      const owner = ownerRef.current;
      if (!owner) return;
      const departed = next.hubOpen || next.zenMode || next.experienceMode !== owner.experienceMode
        || (next.showPanels !== owner.panelsShown && !next.showPanels)
        || (next.experienceMode === 'essentials' && next.activeEssentialPanel !== 'color')
        || (next.experienceMode === 'pro' && next.collapsedPanels.color);
      owner.panelsShown = next.showPanels;
      if (!departed) return;
      owner.active = false;
      ownerRef.current = null;
      setLoad({ phase: 'closed' });
    };
    const unsubscribe = useEditorStore.subscribe(reconcile);
    reconcile(useEditorStore.getState());
    return unsubscribe;
  }, [isOpen]);

  const close = () => {
    if (ownerRef.current) ownerRef.current.active = false;
    ownerRef.current = null;
    setLoad({ phase: 'closed' });
  };

  const open = () => {
    if (ownerRef.current) return;
    const current = useEditorStore.getState();
    if (current.hubOpen || current.zenMode
      || (current.experienceMode === 'essentials' && current.activeEssentialPanel !== 'color')
      || (current.experienceMode === 'pro' && current.collapsedPanels.color)) return;
    const owner = { active: true, experienceMode: current.experienceMode, panelsShown: current.showPanels };
    ownerRef.current = owner;
    setLoad({ phase: 'loading' });
    void import('@/ui/panels/color-comparison-lazy/CapturedColorComparison').then(
      ({ CapturedColorComparison }) => {
        if (!owner.active || ownerRef.current !== owner) return;
        setLoad({ phase: 'ready', Surface: CapturedColorComparison });
      },
      () => {
        if (!owner.active || ownerRef.current !== owner) return;
        setLoad({ phase: 'failed' });
      },
    );
  };

  return <>
    <button className="focus-ring min-h-7 w-full rounded border border-border bg-input px-2 py-1.5 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
      onClick={open} type="button">{COPY.launch}</button>
    <Dialog description={COPY.description} initialFocusRef={closeRef} onOpenChange={(isOpen) => { if (!isOpen) close(); }}
      open={isOpen} surfaceWidthClass="w-[min(640px,calc(100vw-24px))]" title={COPY.title}>
      {load.phase === 'ready' ? <load.Surface /> : <p aria-atomic="true" aria-live="polite" className="mt-3 text-[12px] leading-5 text-secondary">
        {load.phase === 'loading' ? COPY.loading : load.phase === 'failed' ? COPY.loadFailed : null}
      </p>}
      <div className={DIALOG_FOOTER_CLASS}>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} ref={closeRef} type="button">{COPY.close}</button>
      </div>
    </Dialog>
  </>;
}

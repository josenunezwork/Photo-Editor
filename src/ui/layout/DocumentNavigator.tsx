import { Files } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { retryableSurface } from './LazySurfaceBoundary';
import { DOCUMENT_NAVIGATOR_COPY as copy } from './documentNavigatorCopy';
import type { DocumentNavigatorProps } from './DocumentNavigatorBody';

const DocumentNavigatorBody = retryableSurface(async () => ({ default: (await import('./DocumentNavigatorBody')).DocumentNavigatorBody }), copy.title, 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 5 });

/** The always-visible trigger carries no search, selection or document-switching work. */
export function DocumentNavigator(props: DocumentNavigatorProps) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = props.open ?? localOpen;
  const changeOpen = (next: boolean) => {
    setLocalOpen(next);
    props.onOpenChange?.(next);
  };
  const { onOpenChange } = props;
  useEffect(() => {
    if (!open) return;
    const cancelLoading = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || globalThis.document.querySelector('[role="dialog"]')) return;
      setLocalOpen(false);
      onOpenChange?.(false);
    };
    window.addEventListener('keydown', cancelLoading);
    return () => window.removeEventListener('keydown', cancelLoading);
  }, [open, onOpenChange]);
  return <>
    {props.showTrigger !== false ? <Tooltip content={copy.open} side="bottom">
      <button aria-label={copy.open} className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        onClick={() => changeOpen(true)} type="button"><Files aria-hidden="true" className="h-4 w-4" /></button>
    </Tooltip> : null}
    {open ? <Suspense fallback={null}>
      <DocumentNavigatorBody {...props} onLoadClose={() => changeOpen(false)} onOpenChange={changeOpen} />
    </Suspense> : null}
  </>;
}

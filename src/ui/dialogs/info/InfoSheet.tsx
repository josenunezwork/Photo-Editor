import { useEffect, useRef, useState } from 'react';

import { Check, Copy, Info } from 'lucide-react';

import { isTextEntryTarget } from '@/lib/shell/shortcutBoundaries';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { INFO_COPY as COPY } from './infoCopy';
import { infoSheetText, type InfoSection } from './infoSheetModel';

/** What was copied last: a row's key, or `all`. */
interface CopyResult { readonly key: string; readonly label: string; readonly ok: boolean }

const COPY_ALL = 'all';

const ROW_COPY_CLASS =
  'btn btn-ghost focus-ring inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-secondary opacity-0 transition-[opacity,background-color,color] '
  + 'duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover hover:text-primary focus-visible:opacity-100 group-hover/row:opacity-100 '
  + 'data-[copied=true]:opacity-100 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 [@media(pointer:coarse)]:opacity-100';

/**
 * A read-only sheet of facts: labelled groups, every value selectable and copyable, one line about location at the end.
 * `closeKey` is the key that opened it, so pressing it again puts the sheet away.
 */
export function InfoSheet({ title, subtitle, sections, privacy, closeKey, returnFocusFallback, onClose }: {
  title: string;
  subtitle: string;
  sections: readonly InfoSection[];
  privacy: string;
  closeKey?: string;
  returnFocusFallback?: () => HTMLElement | null;
  onClose: () => void;
}) {
  // Focus lands on the body, so opening never shows a button's ring or tooltip over the facts.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<CopyResult | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), 1500);
    return () => window.clearTimeout(timer);
  }, [result]);

  useEffect(() => {
    if (!closeKey) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || isTextEntryTarget(event.target)) return;
      if (event.key.toLowerCase() !== closeKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closeKey, onClose]);

  const copy = async (key: string, label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ key, label, ok: true });
    } catch {
      setResult({ key, label, ok: false });
    }
  };
  const allResult = result?.key === COPY_ALL ? result : null;

  return (
    <Dialog
      footer={(
        <div className="flex w-full items-center justify-between gap-2">
          <button
            className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center gap-1.5`}
            onClick={() => void copy(COPY_ALL, title, infoSheetText(sections))}
            type="button"
          >
            {allResult?.ok ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" /> : <Copy aria-hidden="true" className="h-3.5 w-3.5" />}
            {allResult ? (allResult.ok ? COPY.copied : COPY.copyFailed) : COPY.copyAll}
          </button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.close}</button>
        </div>
      )}
      icon={Info}
      initialFocusRef={bodyRef}
      onOpenChange={open => { if (!open) onClose(); }}
      open
      returnFocusFallback={returnFocusFallback}
      scrollHint
      subtitle={subtitle}
      subtitleTitle={subtitle}
      surfaceWidthClass="w-[min(480px,calc(100vw-24px))]"
      title={title}
    >
      <div className="space-y-4 outline-none" data-info-sheet="true" ref={bodyRef} tabIndex={-1}>
        {sections.map(section => (
          <section aria-label={section.title} key={section.title}>
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{section.title}</h3>
            {section.rows.length > 0 ? (
              <dl className="mt-1">
                {section.rows.map(row => {
                  const key = `${section.title}/${row.label}`;
                  const copied = result?.key === key ? result : null;
                  return (
                    <div className="group/row flex min-h-7 items-start gap-3" key={key}>
                      <dt className="w-24 shrink-0 py-1 text-[12px] leading-5 text-muted">{row.label}</dt>
                      <dd className="flex min-w-0 flex-1 items-start gap-1 text-[12px] leading-5 text-primary">
                        <span className="min-w-0 flex-1 select-text break-words py-1 tabular-nums">{row.value}</span>
                        <button
                          aria-label={COPY.copyRow(row.label)}
                          className={`${ROW_COPY_CLASS} mt-0.5`}
                          data-copied={copied ? 'true' : undefined}
                          onClick={() => void copy(key, row.label, row.value)}
                          title={copied && !copied.ok ? COPY.copyFailed : COPY.copyRow(row.label)}
                          type="button"
                        >
                          {copied?.ok ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" /> : <Copy aria-hidden="true" className="h-3.5 w-3.5" />}
                        </button>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            ) : null}
            {section.note ? <p className="mt-1 text-[12px] leading-5 text-secondary">{section.note}</p> : null}
          </section>
        ))}
        <p className="border-t border-hairline pt-3 text-[12px] leading-5 text-secondary" data-info-privacy="true">{privacy}</p>
        <p className={result && !result.ok && !allResult ? 'text-[12px] text-secondary' : 'sr-only'} role="status">
          {result ? (result.ok ? COPY.rowCopied(result.label) : COPY.copyFailed) : ''}
        </p>
      </div>
    </Dialog>
  );
}

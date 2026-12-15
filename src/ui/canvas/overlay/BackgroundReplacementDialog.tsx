import { forwardRef, useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';

import { PaintBucket, type LucideIcon, type LucideProps } from 'lucide-react';

import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { ColorSwatch, Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogChoiceCards, type DialogChoice } from '@/ui/primitives/dialogParts';

type BackdropMode = 'white' | 'custom' | 'none';

interface Props {
  existingMask: boolean;
  keep: (color: string | null) => boolean;
  close: () => void;
}

const WhiteBackdropSwatch: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(function WhiteBackdropSwatch(props, ref) {
  return (
    <svg aria-hidden="true" fill="none" height="16" ref={ref} viewBox="0 0 16 16" width="16" {...props}>
      <rect fill="#ffffff" height="14" rx="3" stroke="rgba(0,0,0,0.22)" strokeWidth="1" width="14" x="1" y="1" />
    </svg>
  );
});

const CustomBackdropSwatch: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(function CustomBackdropSwatch(props, ref) {
  return (
    <svg aria-hidden="true" fill="none" height="16" ref={ref} viewBox="0 0 16 16" width="16" {...props}>
      <rect fill="var(--backdrop-custom-color, #e8ecf2)" height="14" rx="3" stroke="rgba(0,0,0,0.22)" strokeWidth="1" width="14" x="1" y="1" />
    </svg>
  );
});

const TransparentBackdropSwatch: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(function TransparentBackdropSwatch(props, ref) {
  return (
    <svg aria-hidden="true" fill="none" height="16" ref={ref} viewBox="0 0 16 16" width="16" {...props}>
      <rect fill="#ffffff" height="14" rx="3" width="14" x="1" y="1" />
      <rect fill="#b4b4be" height="3" width="3" x="2" y="2" />
      <rect fill="#b4b4be" height="3" width="3" x="8" y="2" />
      <rect fill="#b4b4be" height="3" width="3" x="5" y="5" />
      <rect fill="#b4b4be" height="3" width="3" x="11" y="5" />
      <rect fill="#b4b4be" height="3" width="3" x="2" y="8" />
      <rect fill="#b4b4be" height="3" width="3" x="8" y="8" />
      <rect fill="#b4b4be" height="3" width="3" x="5" y="11" />
      <rect fill="#b4b4be" height="3" width="3" x="11" y="11" />
      <rect height="14" rx="3" stroke="rgba(0,0,0,0.22)" strokeWidth="1" width="14" x="1" y="1" />
    </svg>
  );
});

const DEFAULT_CUSTOM_BACKDROP = '#e8ecf2';

export function BackgroundReplacementDialog({ existingMask, keep, close }: Props) {
  const [backdrop, setBackdrop] = useState<BackdropMode>('white');
  const [color, setColor] = useState(DEFAULT_CUSTOM_BACKDROP);
  const [error, setError] = useState(false);
  const choiceFocusRef = useRef<HTMLButtonElement | null>(null);

  const attachChoiceFocus = useCallback((node: HTMLDivElement | null) => {
    // Capture the active radiogroup tab stop during ref attachment, before Radix's
    // passive onOpenAutoFocus effect runs, so initial focus never falls back to ×.
    choiceFocusRef.current = node?.querySelector<HTMLButtonElement>('[role="radio"][tabindex="0"]') ?? null;
  }, []);

  const choices = useMemo<readonly DialogChoice<BackdropMode>[]>(() => [
    { value: 'white', label: COPY.white, hint: '#FFFFFF', icon: WhiteBackdropSwatch },
    { value: 'custom', label: COPY.color, hint: color.toUpperCase(), icon: CustomBackdropSwatch },
    ...(!existingMask ? [{ value: 'none' as const, label: 'Transparent', hint: COPY.noFill, icon: TransparentBackdropSwatch }] : []),
  ], [color, existingMask]);

  const previewColor = backdrop === 'white' ? '#ffffff' : backdrop === 'custom' ? color : null;
  const previewTitle = backdrop === 'white'
    ? 'White backdrop'
    : backdrop === 'custom'
      ? COPY.color
      : 'Transparent background';
  const previewDetail = backdrop === 'none'
    ? `${COPY.noFill} · Mask only`
    : `${(previewColor ?? '#ffffff').toUpperCase()} · ${existingMask ? 'Below masked layer' : 'New layer below mask'}`;

  function keepBackdrop() {
    if (keep(backdrop === 'none' ? null : backdrop === 'white' ? '#ffffff' : color)) close();
    else setError(true);
  }

  return (
    <Dialog
      open
      icon={PaintBucket}
      tone="tool"
      title={COPY.title}
      subtitle={existingMask ? COPY.existingMaskInfo : COPY.maskInfo}
      initialFocusRef={choiceFocusRef}
      overlayClassName="!bg-transparent"
      surfaceWidthClass="w-[min(400px,calc(100vw-24px))]"
      surfaceStyle={{ left: 'max(50%, calc(100% - 216px))' }}
      onOpenChange={open => { if (!open) close(); }}
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} type="button" onClick={close}>{COPY.cancel}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} type="button" onClick={keepBackdrop}>{COPY.keep}</button>
        </>
      }
    >
      <div
        className="space-y-4 text-[12px] text-primary"
        style={{ '--backdrop-custom-color': color } as CSSProperties}
      >
        <div
          className="flex items-center gap-3 rounded-floating bg-control-fill p-2.5 shadow-[inset_0_0_0_1px_var(--hairline)]"
          data-backdrop-preview={backdrop}
        >
          <div
            aria-hidden="true"
            className={
              'flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded shadow-[inset_0_0_0_1px_var(--hairline)]' +
              (backdrop === 'none' ? ' checkerboard' : '')
            }
            data-backdrop-preview-swatch={previewColor ?? 'transparent'}
            style={previewColor ? { backgroundColor: previewColor } : undefined}
          >
            <svg className="h-7 w-9" fill="none" viewBox="0 0 36 28">
              <ellipse
                cx="18"
                cy="14"
                fill="rgba(116,120,130,0.78)"
                rx="10.5"
                ry="8"
                stroke="rgba(255,255,255,0.72)"
                strokeWidth="1.25"
              />
              <ellipse
                cx="18"
                cy="14"
                fill="none"
                rx="11.25"
                ry="8.75"
                stroke="rgba(0,0,0,0.22)"
                strokeWidth="0.75"
              />
            </svg>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[13px] font-medium text-primary">{previewTitle}</span>
            <span className="truncate text-[11px] leading-4 tabular-nums text-secondary">{previewDetail}</span>
          </div>
        </div>

        <div ref={attachChoiceFocus}>
          <DialogChoiceCards
            choices={choices}
            label={COPY.mode}
            onChange={next => {
              setBackdrop(next);
              setError(false);
            }}
            value={backdrop}
          />
        </div>

        {backdrop === 'custom' && (
          <div className="flex items-center justify-between gap-3 rounded-floating bg-control-fill px-3 py-2 shadow-[inset_0_0_0_1px_var(--hairline)]">
            <ColorSwatch
              label={COPY.customColor}
              onChange={next => {
                setColor(next);
                setError(false);
              }}
              value={color}
            />
            <span className="text-[11px] font-medium uppercase tabular-nums text-secondary">{color}</span>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-4 text-primary">
            {COPY.unavailable}
          </p>
        )}
      </div>
    </Dialog>
  );
}

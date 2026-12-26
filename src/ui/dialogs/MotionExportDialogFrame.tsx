import { useCallback, useId, useRef, useState, type ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';

import { Dialog } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { useDialogVisit } from './useDialogVisit';

export type CancelWorkFn = (options?: { readonly close?: boolean }) => void;

export interface MotionExportFooterState<F extends string> {
  readonly busy: boolean;
  readonly showProgress: boolean;
  readonly progressPercent: number | null;
  readonly canSave: boolean;
  readonly saveLabel: string;
  readonly sizeState: 'estimate' | 'measured';
  readonly workingFormat: F;
}

export interface MotionExportBodyBridge<F extends string> {
  readonly formId: string;
  readonly onSubtitle: (text: string) => void;
  readonly onFooterState: (state: MotionExportFooterState<F>) => void;
  readonly cancelWorkRef: { current: CancelWorkFn | null };
  readonly onClose: () => void;
}

interface MotionExportDialogFrameProps<F extends string> {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly icon: LucideIcon;
  readonly widthClass: string;
  readonly cancelLabel: string;
  readonly initialFormat: F;
  readonly initialSaveLabel: string;
  readonly workingLabel: (format: F, percent: number | null) => string;
  readonly dataNamespace: 'moving-picture' | 'before-after';
  readonly Body: ComponentType<MotionExportBodyBridge<F>>;
}

/** Shared outer dialog shell for File ▸ Export Moving Picture… and File ▸ Export Before and After…. */
export function MotionExportDialogFrame<F extends string>({
  Body,
  cancelLabel,
  dataNamespace,
  icon,
  initialFormat,
  initialSaveLabel,
  onOpenChange,
  open,
  title,
  widthClass,
  workingLabel,
}: MotionExportDialogFrameProps<F>) {
  const formId = useId();
  const visit = useDialogVisit(open);
  const submitRef = useRef<HTMLButtonElement>(null);
  const cancelWorkRef = useRef<CancelWorkFn | null>(null);
  const [subtitle, setSubtitle] = useState('');
  const [footerState, setFooterState] = useState<MotionExportFooterState<F>>({
    busy: false,
    showProgress: false,
    progressPercent: null,
    canSave: false,
    saveLabel: initialSaveLabel,
    sizeState: 'estimate',
    workingFormat: initialFormat,
  });

  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  const handleCancel = useCallback(() => {
    if (cancelWorkRef.current) {
      cancelWorkRef.current({ close: false });
      return;
    }
    onOpenChange(false);
  }, [onOpenChange]);

  const sizeStateProp = dataNamespace === 'before-after'
    ? { 'data-before-after-size-state': footerState.sizeState }
    : { 'data-moving-picture-size-state': footerState.sizeState };

  return (
    <Dialog
      footer={(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleCancel} type="button">
            {cancelLabel}
          </button>
          <button
            className={`${DIALOG_SUBMIT_BUTTON_CLASS} numeric min-w-[12.5rem]`}
            disabled={!footerState.canSave}
            form={formId}
            ref={submitRef}
            type="submit"
            {...sizeStateProp}
            {...busyRefusal(footerState.busy)}
          >
            <SteadyLabel
              busy={footerState.showProgress}
              rest={footerState.saveLabel}
              working={workingLabel(footerState.workingFormat, footerState.progressPercent)}
            />
          </button>
        </>
      )}
      icon={icon}
      initialFocusRef={submitRef}
      onOpenChange={(next) => {
        if (!next && cancelWorkRef.current) {
          cancelWorkRef.current({ close: true });
          return;
        }
        onOpenChange(next);
      }}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={widthClass}
      title={title}
      tone="tool"
    >
      {open ? (
        <Body
          cancelWorkRef={cancelWorkRef}
          formId={formId}
          key={visit}
          onClose={handleClose}
          onFooterState={setFooterState}
          onSubtitle={setSubtitle}
        />
      ) : null}
    </Dialog>
  );
}

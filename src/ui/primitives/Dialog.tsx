import type { ReactNode, RefObject } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/dialogMeta';

import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from './dialogLayout';
import { IconButton } from './IconButton';
import { Tooltip } from './Tooltip';

interface DialogProps {
  children: ReactNode;
  description?: ReactNode;
  descriptionClassName?: string;
  dismissable?: boolean;
  initialFocusRef?: RefObject<HTMLElement>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  role?: 'alertdialog' | 'dialog';
  showCloseButton?: boolean;
  /** Extra utilities appended to the surface (rarely needed). */
  surfaceClassName?: string;
  /** Override the default 420px surface width, e.g. for wide dialogs. */
  surfaceWidthClass?: string;
  title: string;
}

export function Dialog({
  children,
  description,
  descriptionClassName,
  dismissable = true,
  initialFocusRef,
  onOpenChange,
  open,
  role = 'dialog',
  showCloseButton = true,
  surfaceClassName,
  surfaceWidthClass,
  title,
}: DialogProps) {
  const closeMeta = dialogCloseMeta(title);

  return (
    <DialogPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <DialogPrimitive.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={
            dialogSurfaceClass({ className: surfaceClassName, widthClass: surfaceWidthClass }) +
            ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'
          }
          onInteractOutside={(event) => {
            if (!dismissable) {
              event.preventDefault();
            }
          }}
          onOpenAutoFocus={(event) => {
            if (initialFocusRef?.current) {
              event.preventDefault();
              initialFocusRef.current.focus();
            }
          }}
          role={role}
        >
          <div className={DIALOG_HEADER_CLASS}>
            <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{title}</DialogPrimitive.Title>
            {showCloseButton ? (
              <Tooltip content={closeMeta.tooltip} side="bottom">
                <DialogPrimitive.Close asChild>
                  <IconButton label={closeMeta.ariaLabel} size="sm">
                    <X aria-hidden="true" className="h-4 w-4" />
                  </IconButton>
                </DialogPrimitive.Close>
              </Tooltip>
            ) : null}
          </div>
          <div className={DIALOG_BODY_CLASS}>
            {description ? (
              <DialogPrimitive.Description className={descriptionClassName ?? 'text-[12px] leading-5 text-secondary'}>
                {description}
              </DialogPrimitive.Description>
            ) : null}
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

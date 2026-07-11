import type { ReactNode } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/dialogMeta';

import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_SURFACE_CLASS, DIALOG_TITLE_CLASS } from './dialogLayout';
import { IconButton } from './IconButton';
import { Tooltip } from './Tooltip';

interface DialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  onOpenChange: (open: boolean) => void;
}

export function Dialog({ open, title, children, onOpenChange }: DialogProps) {
  const closeMeta = dialogCloseMeta(title);

  return (
    <DialogPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <DialogPrimitive.Content className={DIALOG_SURFACE_CLASS + ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'}>
          <div className={DIALOG_HEADER_CLASS}>
            <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{title}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
            <Tooltip content={closeMeta.tooltip} side="bottom">
              <DialogPrimitive.Close asChild>
                <IconButton label={closeMeta.ariaLabel} size="sm">
                  <X aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </DialogPrimitive.Close>
            </Tooltip>
          </div>
          <div className={DIALOG_BODY_CLASS}>{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

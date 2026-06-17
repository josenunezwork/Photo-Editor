import type { ReactNode } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { IconButton } from './IconButton';

interface DialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  onOpenChange: (open: boolean) => void;
}

export function Dialog({ open, title, children, onOpenChange }: DialogProps) {
  return (
    <DialogPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 w-[420px] -translate-x-1/2 -translate-y-1/2 rounded border border-border bg-panel text-primary shadow-2xl shadow-black/50">
	          <div className="flex h-10 items-center justify-between border-b border-border bg-panel-raised px-3">
	            <DialogPrimitive.Title className="text-[13px] font-medium">{title}</DialogPrimitive.Title>
	            <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
	            <DialogPrimitive.Close asChild>
              <IconButton label="Close dialog" size="sm">
                <X aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </DialogPrimitive.Close>
          </div>
          <div className="p-4">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

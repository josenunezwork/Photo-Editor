import type { ReactNode } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

export function ProjectPhotoContextMenu({ children, disabled, many = false, onRename }: {
  children: ReactNode; disabled: boolean; /** The rename covers a multi-photo selection, so the item says Photos. */ many?: boolean; onRename: () => void;
}) {
  return <ContextMenu.Root>
    <ContextMenu.Trigger asChild disabled={disabled}>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal>
      <ContextMenu.Content className="z-50 min-w-40 rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl">
        <ContextMenu.Item disabled={disabled} onSelect={onRename}
          className="focus-ring flex cursor-default items-center justify-between gap-6 rounded px-3 py-2 outline-none data-[highlighted]:bg-hover data-[disabled]:opacity-50">
          {many ? COPY.rename : COPY.renameOne}<span className="text-secondary" aria-hidden="true">F2</span>
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}

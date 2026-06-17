import { Box } from 'lucide-react';

import { Dropdown, type DropdownItem } from '@/ui/primitives';

const menus: Array<{ label: string; items: DropdownItem[] }> = [
  {
    label: 'File',
    items: [
      { label: 'New...', shortcut: 'Cmd+N' },
      { label: 'Open...', shortcut: 'Cmd+O' },
      { label: 'Open Recent', disabled: true },
      { label: '-' },
      { label: 'Save Project', shortcut: 'Cmd+S', disabled: true },
      { label: 'Export As...', shortcut: 'Shift+Cmd+E', disabled: true },
    ],
  },
  {
    label: 'Edit',
    items: [
      { label: 'Undo', shortcut: 'Cmd+Z', disabled: true },
      { label: 'Redo', shortcut: 'Shift+Cmd+Z', disabled: true },
      { label: '-' },
      { label: 'Cut', shortcut: 'Cmd+X', disabled: true },
      { label: 'Copy', shortcut: 'Cmd+C', disabled: true },
      { label: 'Paste', shortcut: 'Cmd+V', disabled: true },
      { label: '-' },
      { label: 'Preferences...', disabled: true },
    ],
  },
  {
    label: 'Image',
    items: [
      { label: 'Image Size...', disabled: true },
      { label: 'Canvas Size...', disabled: true },
      { label: 'Crop to Selection', disabled: true },
      { label: 'Rotate Canvas', disabled: true },
    ],
  },
  {
    label: 'Layer',
    items: [
      { label: 'New Layer...', shortcut: 'Shift+Cmd+N', disabled: true },
      { label: 'Duplicate Layer', shortcut: 'Cmd+J', disabled: true },
      { label: 'Add Layer Mask', disabled: true },
      { label: '-' },
      { label: 'Merge Down', shortcut: 'Cmd+E', disabled: true },
    ],
  },
  {
    label: 'Select',
    items: [
      { label: 'All', shortcut: 'Cmd+A', disabled: true },
      { label: 'None', shortcut: 'Cmd+D', disabled: true },
      { label: 'Invert', shortcut: 'Shift+Cmd+I', disabled: true },
      { label: 'Feather...', disabled: true },
    ],
  },
  {
    label: 'Filter',
    items: [
      { label: 'Gaussian Blur...', disabled: true },
      { label: 'Unsharp Mask...', disabled: true },
      { label: 'Pixelize...', disabled: true },
      { label: 'Noise...', disabled: true },
    ],
  },
  {
    label: 'View',
    items: [
      { label: 'Zoom In', shortcut: 'Cmd++', disabled: true },
      { label: 'Zoom Out', shortcut: 'Cmd+-', disabled: true },
      { label: 'Fit on Screen', shortcut: 'Cmd+0', disabled: true },
      { label: '-' },
      { label: 'Show Rulers', shortcut: 'Cmd+R', disabled: true },
    ],
  },
  {
    label: 'Window',
    items: [
      { label: 'Layers', disabled: true },
      { label: 'Properties', disabled: true },
      { label: 'History', disabled: true },
      { label: 'Color', disabled: true },
    ],
  },
  {
    label: 'Help',
    items: [
      { label: 'Keyboard Shortcuts', disabled: true },
      { label: 'About GIMPshop Web', disabled: true },
    ],
  },
];

export function MenuBar() {
  return (
    <header className="flex h-topbar items-center border-b border-strong bg-app">
      <div className="flex h-full w-[172px] items-center gap-2 border-r border-border px-3">
        <div className="grid h-6 w-6 place-items-center rounded border border-accent-muted bg-accent-muted text-accent-hover">
          <Box aria-hidden="true" className="h-4 w-4" />
        </div>
        <div className="leading-none">
          <div className="text-[13px] font-semibold tracking-normal text-primary">GIMPshop Web</div>
          <div className="text-[10px] text-muted">M0 Shell</div>
        </div>
      </div>
      <nav className="flex h-full items-center px-1" aria-label="Application menus">
        {menus.map((menu) => (
          <Dropdown
            items={menu.items}
            key={menu.label}
            trigger={
              <button
                className="focus-ring h-7 rounded px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary data-[state=open]:bg-active data-[state=open]:text-primary"
                type="button"
              >
                {menu.label}
              </button>
            }
          />
        ))}
      </nav>
      <div className="ml-auto flex h-full items-center border-l border-border px-3 text-[11px] text-muted">
        Untitled-1 @ 100%
      </div>
    </header>
  );
}

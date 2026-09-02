export interface DialogCloseMeta {
  ariaLabel: string;
  tooltip: string;
}

export function dialogCloseMeta(title: string, shortcut = 'Esc'): DialogCloseMeta {
  const trimmedTitle = title.trim();

  if (trimmedTitle.length === 0) {
    return {
      ariaLabel: 'Close dialog',
      tooltip: 'Close dialog (' + shortcut + ')',
    };
  }

  return {
    ariaLabel: 'Close ' + trimmedTitle + ' dialog',
    tooltip: 'Close ' + trimmedTitle + ' (' + shortcut + ')',
  };
}

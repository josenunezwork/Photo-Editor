

/**
 * Point and Brush chords. Cmd/Ctrl+Shift+P is the Project Hub, so Point takes O ("Object", the nearest free
 * letter); Cmd/Ctrl+Shift+B is free in the editor. Both are matched on the physical key too, so a layout that
 * changes the produced character under Shift still works.
 */
export const ASK_AREA_TOOL_CHORDS = { point: 'Cmd+Shift+O', brush: 'Cmd+Shift+B' } as const;

/** The one list of Ask's keys, one row per key: the shortcuts sheet, Ask's Keys list and the controls' tooltips read it. */
export const ASK_SHORTCUT_HINTS = [
  { action: 'Open Ask', shortcut: 'Cmd+/' },
  { action: 'Go to the request box', shortcut: '/' },
  { action: 'Send the request', shortcut: 'Cmd+Enter' },
  { action: 'Keep the draft or result', shortcut: 'K · Enter in the empty request box' },
  { action: 'Discard the draft or result; with none, leave the request box or the Send card', shortcut: 'Esc' },
  { action: 'Hold to see Before', shortcut: 'H' },
  { action: 'Next or previous look, option or set photo', shortcut: '] [' },
  { action: 'Show or hide outlines under the pointer', shortcut: ASK_AREA_TOOL_CHORDS.point },
  { action: 'Turn Brush on or off', shortcut: ASK_AREA_TOOL_CHORDS.brush },
] as const satisfies ReadonlyArray<{ action: string; shortcut: string; }>;

/** Session-only scalar search state; the MenuBar bridge imports this contract as a type. */
export interface CommandPaletteSearchSnapshot {
  readonly query: string;
  readonly group: string | null;
  readonly page: number;
  readonly commandId: string | null;
}

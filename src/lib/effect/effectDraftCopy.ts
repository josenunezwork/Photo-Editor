import { PANEL_DOCK_PANEL_LABELS } from '@/lib/shell/panelDock';

const PANEL = PANEL_DOCK_PANEL_LABELS.properties;

export const EFFECT_DRAFT_COPY = {
  recoveryTitle: 'Adjustment Recovery',
  activeTitle: 'Adjustment in Progress',
  activeBody: 'Finish to keep this change, or cancel to undo it.',
  conflictTitle: 'Adjustment Needs a Decision',
  conflictAnnouncement: `The photo changed while you were adjusting. Use Keep Current State in the ${PANEL} panel.`,
  conflictBody: 'The photo changed while you were adjusting. Keep Current State keeps what you see; History can undo earlier steps; Save Project As keeps a separate copy.',
  finish: 'Finish Adjustment',
  cancel: 'Cancel Adjustment',
  keep: 'Keep Current State',
  refused: `Could not finish the adjustment. Use the buttons in the ${PANEL} panel.`,
  blocked: `Finish or cancel the adjustment in the ${PANEL} panel first. If it is stuck, choose Keep Current State.`,
  finished: 'Adjustment added to History.',
  cancelled: 'Adjustment cancelled.',
  kept: 'Current state kept. Review History before undoing earlier changes.',
  unchanged: 'Nothing to change.',
  closeChanged: 'The document changed before it could be closed. Review it and close it again.',
} as const;

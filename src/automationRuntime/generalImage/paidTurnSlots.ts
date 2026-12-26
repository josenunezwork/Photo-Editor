import { paidTurnExtraSlots, type GeneralImagePaidTurnRoutes } from '@/lib/automation/generalImage/paidActionDisclosure';
import { shownTurnExtraSlots, type PaidTurnSlotKind } from '@/lib/automation/generalImage/paidTurnCalls';
import type { GeneralImageTaskInput } from '@/lib/automation/generalImage/types';

/**
 * The extra paid calls the turns of one task controller declare beside their first call. One function with the paid
 * controls (`paidTurnExtraSlots`), so a control and the turn it begins cannot differ.
 */
export function createPaidTurnSlots(routes: GeneralImagePaidTurnRoutes) {
  const routeShown = paidTurnExtraSlots(null, routes, true);
  return {
    /**
     * For a turn begun by Start or a continuation: the graphic print's retry, and only when the turn's input can reach
     * the print. Set from the turn's own input just before the spend ledger starts it, and put in the view
     * (`paidStartExtraSlots`) for the paid controls shown during that task; the control beside Start asks the same
     * question of the input it would send. Corrections and repairs are one-call turns. The near-miss slot is planned
     * only when the caller asked for it ('auto'), and only for a Start turn: a continuation (Send on a stopped task
     * shows one image) never gets it.
     */
    ofTurn: (turn: GeneralImageTaskInput | null, start = true) => paidTurnExtraSlots(turn, routes, start),
    /**
     * What the paid controls word a turn with, at the least: the panel words Start, follow-up and continuation controls
     * from the same routes, whatever the current view holds. The spend ledger's disclosure record of every turn is the
     * longest of the turn's own slots, the task's (`view.paidStartExtraSlots`) and these, so it is never shorter than
     * what was shown.
     */
    shown: (declared: readonly PaidTurnSlotKind[], taskSlots: readonly PaidTurnSlotKind[] | null | undefined) =>
      shownTurnExtraSlots(shownTurnExtraSlots(declared, taskSlots), routeShown),
  };
}

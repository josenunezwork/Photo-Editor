import type { AskRoad } from '@/lib/automation/askFace/askFace';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { programRoad } from './programRoad';

/** The one place where a road is plugged into the face: `make` gives the road for this window. */
export const askRoads: { make: (actions: CanvasActions) => AskRoad } = { make: programRoad };

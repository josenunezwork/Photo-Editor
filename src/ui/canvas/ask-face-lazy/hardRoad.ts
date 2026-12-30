/**
 * What is hard, done at the desk (askDesk/takeDesk.ts), with what the app lends it: the engine's own door, one question at a time, so
 * nothing leaves by another way than before. The stronger model leads there. How often and how long is what the card names.
 */
import type { ChainPorts, ModelAsk } from '@/lib/automation/askChain/types';
import { deskPage } from '@/lib/automation/askDesk/page';
import { takeDesk, type DeskEnd, type DeskTask } from '@/lib/automation/askDesk/takeDesk';
import { talkInWords } from '@/lib/automation/askDesk/talkInWords';

import { DESK_MINUTES, DESK_STEPS } from './hardLimits';

const [DESK = ''] = Object.values(import.meta.glob<string>('/src/lib/automation/askDesk/DESK.md', { eager: true, query: '?raw', import: 'default' }));
/** What the command itself reckons, in dollars; on a plan nobody pays them. Only against a talk that runs away: time and steps end it long before. */
const RUNAWAY = 6;
/** Who looks at what is handed in is no step of the work. */
export const isStep = ({ for: what, model }: Pick<ModelAsk, 'for' | 'model'>): boolean => what === 'desk' && model === 'lead';

export const takeHardRoad = ({ ask, canPaint, page, ...task }: Omit<DeskTask, 'freshEye' | 'limits' | 'model' | 'talk'> & { readonly ask: ChainPorts['ask']; readonly canPaint: boolean }): Promise<DeskEnd> =>
  takeDesk({ ...task, page: deskPage(DESK, page, canPaint), model: 'lead', talk: talkInWords(ask), limits: { usd: RUNAWAY, ms: DESK_MINUTES * 60_000, steps: DESK_STEPS } });

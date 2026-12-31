/**
 * What is hard, done at the desk (askDesk/takeDesk.ts), with what the app lends it: the engine's own door, one question at a time, so
 * nothing leaves by another way than before. The larger model leads there, and the strongest goes on when it is stuck. How often and how long is what the card names.
 */
import type { ChainPorts, ModelAsk } from '@/lib/automation/askChain/types';
import { deskPage } from '@/lib/automation/askDesk/page';
import { takeDesk, type DeskEnd, type DeskTask } from '@/lib/automation/askDesk/takeDesk';
import { FIRST_WORDS, firstQuestion, talkInWords } from '@/lib/automation/askDesk/talkInWords';
import type { ProgramTask } from '@/lib/automation/program/programTask';

import { DESK_MINUTES, DESK_STEPS } from './hardLimits';

const [DESK = ''] = Object.values(import.meta.glob<string>('/src/lib/automation/askDesk/DESK.md', { eager: true, query: '?raw', import: 'default' }));
/** A question with the answer to it. The program of an earlier try is left out: of it nothing is kept at the desk. */
const talkedIn = ({ answers = [] }: ProgramTask): string => answers.map(({ asked, said }) => `You asked: “${asked.replace(/\s*Your program was:\n[^]*$/u, '').slice(0, 600)}” They said: “${said}”`).join('\n');
/** What the command itself reckons, in dollars; on a plan nobody pays them. Only against a talk that runs away: time and steps end it long before. */
const RUNAWAY = 6;
/** Who looks at what is handed in is no step of the work. */
export const isStep = ({ for: what, words }: Pick<ModelAsk, 'for' | 'words'>): boolean => what === 'desk' && words.startsWith(FIRST_WORDS);

/** What the desk is asked first, to be read before. */
export const hardText = (page: string, canPaint: boolean, about: ProgramTask, /** What was asked and made before, where that still stands (askDesk/stays.ts). */ stood = ''): string => firstQuestion(deskPage(DESK, page, canPaint, about), [stood, about.words].filter(Boolean).join('\n\n'));

export const takeHardRoad = ({ about, ask, canPaint, leftUsd, page, ...task }: Omit<DeskTask, 'freshEye' | 'limits' | 'model' | 'talk'> & { readonly ask: ChainPorts['ask']; readonly canPaint: boolean; readonly about: ProgramTask; /** With the person's key: what is left of the most that the card named. */ readonly leftUsd?: number }): Promise<DeskEnd> =>
  takeDesk({ ...task, talked: talkedIn(about), page: deskPage(DESK, page, canPaint, about), model: 'large', /** With a key only models are asked whose price is known (askWay.ts). */ ...(leftUsd === undefined ? { stronger: 'lead' as const, isBriefed: true } : {}), talk: talkInWords(ask), limits: { usd: leftUsd === undefined ? RUNAWAY : Math.max(leftUsd, 0.001), ms: DESK_MINUTES * 60_000, steps: DESK_STEPS } });

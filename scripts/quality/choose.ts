import { basename } from 'node:path';
import { QUALITY_LIMIT_DEFAULT_MICROS, type QualityPlace, type QualityUse } from '@/lib/run/quality/choice';
import { QUALITY_BEFORE, QUALITY_REFUSED } from '@/lib/run/quality/words';
import { askQualityInTerminal, personAtTerminal, type TerminalAnswer } from './askInTerminal';
import { folderPlace, qualityChoiceDirectory, saveQualityChoice } from './choiceStore';
import { maySend, type MaySend } from './maySend';

/** The quality choice for one run over a folder: who is asked, and what the run may then send. */
export interface RunQuality {
  /** Written into the report: what the run was allowed to do and why. */
  readonly record: {
    readonly choice: 'best' | 'typed-for-this-run' | 'this-mac'; readonly line: string; readonly limitMicros?: number;
    /** Nobody was there: a schedule, a script or an agent started it. */
    readonly unattended?: true;
    /** The saved yes that allowed the sending, by the folder's own name and never its path. */
    readonly savedYes?: { readonly folder: string; readonly chosen: string; readonly limitMicros: number };
    /** The flag that allowed it instead. */
    readonly typedFlag?: string;
  };
  /** Absent: nothing is sent. */
  readonly sending?: { readonly capMicros: number; readonly place: QualityPlace; readonly typedLimitMicros?: number; readonly directory: string | null; readonly unattended: boolean };
}

export interface ChoosePorts {
  readonly directory: string | null;
  readonly person: () => boolean;
  /** What is missing before anything could be sent, if anything. */
  readonly missing: () => Promise<'service' | 'people-check' | null>;
  readonly ask: (folder: string, limitMicros: number) => Promise<TerminalAnswer | null>;
  readonly log: (line: string) => void;
}

export interface Choosing {
  readonly input: string; readonly use: QualityUse; readonly recursive?: boolean; readonly qualityFlag?: 'ask' | 'mac';
  /** A paid flag of the command. Without a limit of its own, `otherwiseMicros` is its limit where nobody has chosen. */
  readonly typed?: { readonly flag: string; readonly limitMicros?: number; readonly otherwiseMicros?: number };
  /** The command's own ceiling, whatever the person allowed. */
  readonly mostMicros?: number;
}

export const choosePorts: ChoosePorts = {
  directory: qualityChoiceDirectory(),
  person: () => personAtTerminal(),
  missing: async () => {
    const [{ paidServiceReady }, { peopleCheckReady }] = await Promise.all([import('./paidDoor'), import('./peopleBeforeSending')]);
    return !await paidServiceReady() ? 'service' : !await peopleCheckReady() ? 'people-check' : null;
  },
  ask: async (folder, limitMicros) => {
    const [{ NANO_BANANA_3_OUTLINE_PRICING }, { GEMINI_OUTLINE_MODEL }] = await Promise.all([
      import('../catalogue/paidOutlineSpend'), import('../generalImageWorker/geminiOutlineRequest')]);
    return askQualityInTerminal({ folder, limitMicros, onePhotoMicros: NANO_BANANA_3_OUTLINE_PRICING.reserve(GEMINI_OUTLINE_MODEL) ?? 0, input: process.stdin, output: process.stderr });
  },
  log: line => console.error(line),
};

const stays = (line: string): RunQuality => ({ record: { choice: 'this-mac', line } });
/** Why nothing is sent where the saved answer, or its absence, says so. */
const without = (answer: Exclude<MaySend, { ok: true }>) => stays(answer.why === 'this-mac-only' ? QUALITY_BEFORE.thisMac(answer.at!)
  : answer.why === 'choice-unreadable' ? QUALITY_BEFORE.unreadable : QUALITY_BEFORE.nobodyChose);

/**
 * Settles before the run starts what it may send. It asks at most once, only a person at a terminal, and only when sending
 * could work here. An answer is saved before anything is made or sent. A run without a person uses a saved yes as it is: the
 * only line below that saves one is behind the question.
 */
export async function chooseQuality(options: Choosing, world: ChoosePorts = choosePorts): Promise<RunQuality> {
  const quality = await settle(options, world);
  world.log(quality.record.line);
  return quality;
}

async function settle(options: Choosing, world: ChoosePorts): Promise<RunQuality> {
  const { directory } = world, { typed, use } = options;
  if (options.recursive) return stays(QUALITY_BEFORE.recursive);
  if (options.qualityFlag === 'mac') return stays(QUALITY_BEFORE.thisRun);
  const place = await folderPlace(options.input), unattended = !world.person();
  let typedMicros = typed?.limitMicros;
  const rule = () => maySend({ directory, place, use, ...(typedMicros === undefined ? {} : { typedLimitMicros: typedMicros }) });
  let answer = await rule();
  let ask = false;
  if (typed) {
    if (typedMicros === undefined && !answer.ok && answer.why === 'nobody-chose') { typedMicros = typed.otherwiseMicros; answer = await rule(); }
    if (!answer.ok) throw new Error(answer.why === 'above-saved-limit' ? QUALITY_REFUSED.aboveLimit(answer.savedMicros)
      : answer.why === 'choice-unreadable' ? QUALITY_REFUSED.unreadable : QUALITY_REFUSED.thisMac);
  } else {
    if (unattended && options.qualityFlag === 'ask') return stays(QUALITY_BEFORE.nobodyToAsk);
    ask = !unattended && (options.qualityFlag === 'ask' || !answer.ok && answer.why !== 'this-mac-only');
    if (!answer.ok && !ask) return without(answer);
  }
  const missing = await world.missing();
  if (missing) return stays(missing === 'service' ? QUALITY_BEFORE.noService : QUALITY_BEFORE.noPeopleCheck);
  if (ask) {
    const given = await world.ask(basename(options.input), answer.ok ? answer.limitMicros : QUALITY_LIMIT_DEFAULT_MICROS);
    if (!given) return stays(QUALITY_BEFORE.noAnswer);
    if (directory === null) throw new Error('This computer has no place to save the choice.');
    await saveQualityChoice(directory, place, { quality: given.quality, limitMicros: given.quality === 'best' ? given.limitMicros : QUALITY_LIMIT_DEFAULT_MICROS });
    answer = await rule();
  }
  if (!answer.ok) return without(answer);
  const limitMicros = Math.min(answer.limitMicros, options.mostMicros ?? Infinity), alone = unattended ? { unattended: true as const } : {};
  return { sending: { capMicros: limitMicros, place, directory, unattended, ...(typedMicros === undefined ? {} : { typedLimitMicros: typedMicros }) },
    record: answer.by === 'saved'
      ? { choice: 'best', line: QUALITY_BEFORE.best(answer.at!, limitMicros, unattended), limitMicros, ...alone, savedYes: { folder: basename(options.input), chosen: answer.at!, limitMicros: answer.savedMicros! } }
      : { choice: 'typed-for-this-run', line: QUALITY_BEFORE.typed(typed!.flag, limitMicros, unattended), limitMicros, ...alone, typedFlag: typed!.flag } };
}

/** The record as it stands after the run: which photos left, and what this run cost. */
export type FinishedQuality = RunQuality['record'] & { readonly sent?: readonly string[]; readonly spentMicros?: number };

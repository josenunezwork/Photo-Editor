/** What the program window tells the view of the work (askLiveEvents.ts): each event when the thing has happened. */
import type { AskLiveBox, AskLiveEvent } from '@/lib/automation/askLive/askLiveEvents';
import { programPlan } from '@/lib/automation/askLive/programSteps';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { WishJob } from '@/lib/automation/program/writeProgram';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import { countNoun } from '@/lib/shell/copyFormat';

import { bitmapOf } from './packedPictures';

type LayerResult = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;
const COPY = {
  plans: 'Working out the steps', plansAgain: 'Working out another way', works: 'Working on your photo', worksFiles: (count: number) => (count === 1 ? 'Working on your file' : `Working on ${countNoun(count, 'file')}`), tries: 'Trying it on your photo', triesFiles: (count: number) => (count === 1 ? 'Trying it on your file' : `Trying it on ${countNoun(count, 'file')}`), triesThree: (all: number) => `Trying it on the first three of ${String(all)}`,
  checks: (who: string) => `${who} looks at the result`, wentWrong: 'That did not work. Trying another way.', noProgram: 'No whole answer came. Asking again.', again: 'Not right yet. Doing it again.', leavesOut: (count: number) => `${count === 1 ? 'One file' : countNoun(count, 'file')} cannot be used. Going on without ${count === 1 ? 'it' : 'them'}.`, onceMore: (who: string) => `Asks ${who} once more`, looked: 'It looked closer first. Now it writes the change.',
} as const;

/** Where a new layer is painted, to about four pixels; null when it is empty. */
export function paintedBox({ bytes, height, left, top, width }: Pick<LayerResult, 'bytes' | 'height' | 'left' | 'top' | 'width'>): AskLiveBox | null {
  const step = width * height > 1_000_000 ? 4 : 1;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    if (bytes[(y * width + x) * 4 + 3]! < 8) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y;
  }
  return x1 < 0 ? null : { left: left + x0, top: top + y0, width: Math.min(width, x1 + step) - x0, height: Math.min(height, y1 + step) - y0 };
}

export interface ProgramLive {
  /** A piece of the answer, as it arrived. */ piece(text: string): void;
  readonly step: WishJob['onStep'];
  /** The program came to its end; null when it broke off. */ ran(outcome: ProgramBoxOutcome | null): void;
  /** The box asked for this file, or this layer. */ reads(place: { readonly file: string } | { readonly layer: string }): void;
  /** The work begins again without files nobody can read. */ leavesOut(names: readonly string[]): void;
  /** `isElsewhere`: the canvas has another size now. The places count from its corner, not from the photo's: none is lit. */ made(outcome: ProgramBoxOutcome, isElsewhere?: boolean): void;
}

export function programLive(send: (event: AskLiveEvent) => void, { allFiles, files, who }: Readonly<{ /** Null: no model is asked. */ who: string | null; /** Null: the open photo. */ files: readonly string[] | null; /** Set when these are only the first three. */ allFiles: number | null }>): ProgramLive {
  let text = '', lit = '', isCheck = false, plans: string = COPY.plans, last: 'worked' | 'looked' | 'broke' | 'no program' = 'no program';
  send({ kind: 'started', who, ...(files ? { files } : {}) });
  if (who === null) send({ kind: 'saying', words: files ? COPY.worksFiles(files.length) : COPY.works });
  return {
    piece(more) {
      const isFirst = text === '';
      text += more;
      if (isCheck) {
        // Who keeps the result says so in a word; only a new program is a step.
        if (!text.includes('```')) return;
        isCheck = false;
        send({ kind: 'went back', why: COPY.again });
        send({ kind: 'saying', piece: text });
        return;
      }
      if (isFirst) send({ kind: 'saying', words: plans });
      send({ kind: 'saying', piece: more });
      const layer = files ? undefined : programPlan(text).layers.at(-1);
      if (layer !== undefined && layer !== lit) { lit = layer; send({ kind: 'touching', places: [{ layer }] }); }
    },
    step(step) {
      if (step === 'running') {
        // A writer whose answer comes in one piece: that it wrote again shows only now.
        if (isCheck) { isCheck = false; send({ kind: 'went back', why: COPY.again }); }
        send({ kind: 'saying', words: allFiles !== null ? COPY.triesThree(allFiles) : files ? COPY.triesFiles(files.length) : COPY.tries }); last = 'no program';
        return;
      }
      text = ''; lit = ''; isCheck = step === 'looking';
      if (step === 'looking') send({ kind: 'checking', words: COPY.checks(who ?? '') });
      else if (step === 'mending') { plans = last === 'looked' ? COPY.plans : COPY.plansAgain; send({ kind: 'went back', why: last === 'looked' ? COPY.looked : last === 'broke' ? COPY.wentWrong : last === 'worked' ? COPY.again : COPY.noProgram, ...(who ? { cost: COPY.onceMore(who) } : {}) }); }
    },
    ran(outcome) { last = outcome === null ? 'broke' : outcome.answer ? 'worked' : 'looked'; },
    reads(place) { send({ kind: 'touching', places: [place] }); },
    leavesOut(names) { send({ kind: 'went back', why: COPY.leavesOut(names.length) }); },
    made({ results }, isElsewhere = false) {
      const comesFrom = sourcesOf(results.map(({ name }) => name), files ?? [], { anyKind: true });
      for (const one of results) {
        if (one.kind === 'layer') { const box = isElsewhere ? null : paintedBox(one); send({ kind: 'made', name: one.name, ...(box ? { box } : {}) }); continue; }
        // A list, or a picture made of several, belongs to no single file: it stands under Results.
        const from = one.kind === 'move' ? one.from : one.kind === 'file' ? null : comesFrom(one.name);
        if (from) send({ kind: 'made', name: one.name, from, ...(one.kind === 'picture' ? { picture: () => bitmapOf(one) } : {}) });
      }
    },
  };
}

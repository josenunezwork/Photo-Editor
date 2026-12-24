// What a walk does, as a list drawn from a seed. Pure: the same seed gives the same steps, whatever the app answers.
// A step says what a person means to do ("the third layer row, hide it") with fractions for the choices; performing it
// writes back what the fraction chose (`on`, `row`), so a shortened list still does the same things.
import { TOOL_DEFINITIONS } from '@/model/toolRegistry';

import type { WalkArea } from '../page/walkProbe';

export type Spot = readonly [number, number];
export type Hold = 'Shift' | 'Alt';

interface StepExtras {
  /** Follows the step before within 100 ms, without waiting for the app. */
  readonly hurry?: true;
  /** 0 to 1: how a dialog that is in the way gets settled first. */
  readonly settle: number;
  /** The name of the control or command `pick` chose, once performed. */
  readonly on?: string;
}

export type WalkStep = StepExtras & (
  | { readonly do: 'tool'; readonly tool: string; readonly by: 'rail' | 'key' }
  | { readonly do: 'stroke'; readonly points: readonly Spot[]; readonly ms: number; readonly hold?: Hold }
  | { readonly do: 'tap'; readonly at: Spot; readonly twice?: true; readonly hold?: Hold }
  | { readonly do: 'press'; readonly area: WalkArea; readonly part?: string; readonly pick: number }
  | { readonly do: 'slide'; readonly area: WalkArea; readonly part?: string; readonly pick: number; readonly how: 'drag' | 'nudge'; readonly to: number }
  | { readonly do: 'enter'; readonly area: WalkArea; readonly part?: string; readonly pick: number; readonly value: string; readonly end: 'Enter' | 'Escape' }
  | { readonly do: 'command'; readonly group: string; readonly pick: number }
  | { readonly do: 'row'; readonly act: 'select' | 'add' | 'move' | 'button'; readonly pick: number; readonly to: number; readonly row?: number }
  | { readonly do: 'undo' | 'redo'; readonly times: number }
  | { readonly do: 'key'; readonly key: string }
  | { readonly do: 'write'; readonly text: string }
  | { readonly do: 'tab'; readonly pick: number }
  | { readonly do: 'openPhoto'; readonly pick: number }
  | { readonly do: 'resize'; readonly width: number; readonly height: number }
  | { readonly do: 'theme'; readonly scheme: 'dark' | 'light' }
  | { readonly do: 'projectAndBack' }
  | { readonly do: 'checkUndo' }
  | { readonly do: 'checkSaved' }
);
export type WalkStepKind = WalkStep['do'];

export const CHECK_UNDO_EVERY = 30;
export const CHECK_SAVED_EVERY = 60;

/** Random numbers from a seed (mulberry32). */
export class Dice {
  constructor(private state: number) {}

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let mixed = this.state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  }

  between(low: number, high: number): number {
    return low + (high - low) * this.next();
  }

  whole(low: number, high: number): number {
    return Math.floor(this.between(low, high + 1));
  }

  chance(share: number): boolean {
    return this.next() < share;
  }

  of<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)]!;
  }

  weighted<T extends string>(weights: Readonly<Partial<Record<T, number>>>): T {
    const entries = Object.entries(weights) as [T, number][];
    let left = this.next() * entries.reduce((sum, [, weight]) => sum + weight, 0);
    for (const [name, weight] of entries) if ((left -= weight) < 0) return name;
    return entries.at(-1)![0];
  }
}

const EVERYWHERE = { undo: 5, redo: 3, key: 3, tool: 4, tab: 2, resize: 2, stroke: 4, view: 2, command: 2, save: 1, theme: 0.5 };
type Turn = keyof typeof EVERYWHERE | 'retouch' | 'options' | 'row' | 'layerCommand' | 'adjust' | 'look' | 'slide' | 'text' | 'openPhoto' | 'twoUp' | 'hub' | 'select' | 'dock' | 'closeTab' | 'enter' | 'tap';

/** A walk stays in one mood for a while, so that it goes deep and does not only hop about. */
const MOODS: Readonly<Record<string, Partial<Record<Turn, number>>>> = {
  retouching: { retouch: 8, stroke: 14, options: 7, tap: 4, undo: 6 },
  layers: { row: 16, layerCommand: 9, stroke: 4, dock: 3 },
  adjusting: { adjust: 7, look: 4, slide: 12, enter: 4, command: 6, undo: 4 },
  text: { text: 14, tap: 5, options: 6, stroke: 4 },
  selecting: { select: 8, stroke: 9, command: 6, tap: 3 },
  tabs: { tab: 14, openPhoto: 4, twoUp: 3, resize: 4, closeTab: 2, stroke: 4, hub: 2 },
  saving: { save: 10, stroke: 9, tab: 4, row: 3, hub: 2 },
};

const FAMILY = (family: string): string[] => TOOL_DEFINITIONS.filter((tool) => tool.railFamily === family).map((tool) => tool.id);
const RETOUCH = [...FAMILY('retouch'), ...FAMILY('paint'), ...FAMILY('fill')];
const SELECT = [...FAMILY('select'), ...FAMILY('crop')];
/** The tools everybody uses come up three times as often as the others. */
const ALL_TOOLS = TOOL_DEFINITIONS.flatMap((tool) => (tool.toolbarGroup === 'essentials' ? [tool.id, tool.id, tool.id] : [tool.id]));
/** What a hand holds while it does this; the other moods start with whatever was last. */
const HELD: Readonly<Record<string, readonly string[]>> = { retouching: RETOUCH, layers: ['move'], tabs: ['move', 'move', 'brush'], saving: ['brush', 'move'], selecting: SELECT, text: ['text'] };
const KEYS = ['Escape', 'Enter', '[', ']', 'x', 'd', 'Delete', 'Tab', 'ArrowLeft', 'Shift+ArrowDown', '5', '0', 'Meta+a', 'Meta+d', 'Meta+j', 'Meta+t', 'Meta+i', 'Meta+0', 'Meta+1', 'Meta+=', 'Meta+-', 'Shift+q'] as const;
const WINDOWS: readonly Spot[] = [[1440, 900], [1280, 720], [1100, 700], [1680, 1050], [1024, 768], [1920, 1080]];
const WORDS = ['Sale', 'Ünïcode ✓', 'two\nlines', 'A', 'The quick brown fox', '  '] as const;
const NUMBERS = ['0', '1', '7', '50', '100', '-20', '9999', '0.5', '', 'abc'] as const;

function spot(dice: Dice, spill = 0): Spot {
  const one = (): number => Math.round(dice.between(-spill, 1 + spill) * 1000) / 1000;
  return [one(), one()];
}

function strokeOf(dice: Dice): Pick<Extract<WalkStep, { do: 'stroke' }>, 'points' | 'ms' | 'hold'> {
  const points = [spot(dice)];
  for (let count = dice.whole(1, 4); count > 0; count -= 1) points.push(spot(dice, 0.08));
  const held = dice.next();
  return { points, ms: dice.of([60, 150, 300, 600]), ...(held < 0.12 ? { hold: 'Shift' as const } : held < 0.24 ? { hold: 'Alt' as const } : {}) };
}

type StepWish = WalkStep extends infer S ? S extends WalkStep ? Omit<S, 'hurry' | 'settle'> : never : never;

/** The steps of one turn; some take two or three, the way a hand does them. */
function turnSteps(turn: Turn, dice: Dice): StepWish[] {
  const pick = dice.next();
  const by = dice.chance(0.5) ? 'key' as const : 'rail' as const;
  switch (turn) {
    case 'tool': return [{ do: 'tool', tool: dice.of(ALL_TOOLS), by }];
    case 'retouch': return [{ do: 'tool', tool: dice.of(RETOUCH), by }, { do: 'stroke', ...strokeOf(dice) }];
    case 'select': return [{ do: 'tool', tool: dice.of(SELECT), by }, { do: 'stroke', ...strokeOf(dice) }];
    case 'stroke': return [{ do: 'stroke', ...strokeOf(dice) }];
    case 'tap': return [{ do: 'tap', at: spot(dice), ...(dice.chance(0.3) ? { twice: true as const } : {}), ...(dice.chance(0.2) ? { hold: dice.of(['Shift', 'Alt'] as const) } : {}) }];
    case 'options': return dice.chance(0.6)
      ? [{ do: 'slide', area: 'options', pick, how: dice.chance(0.6) ? 'drag' : 'nudge', to: dice.next() }]
      : dice.chance(0.5) ? [{ do: 'enter', area: 'options', pick, value: dice.of(NUMBERS), end: dice.chance(0.7) ? 'Enter' : 'Escape' }] : [{ do: 'press', area: 'options', pick }];
    case 'slide': return [{ do: 'slide', area: 'dock', part: dice.of(['Adjust', 'Adjust', 'Layers']), pick, how: dice.chance(0.7) ? 'drag' : 'nudge', to: dice.next() }];
    case 'enter': return [{ do: 'enter', area: 'dock', part: dice.of(['Adjust', 'Layers']), pick, value: dice.of(NUMBERS), end: dice.chance(0.7) ? 'Enter' : 'Escape' }];
    case 'adjust': return [{ do: 'press', area: 'dock', part: 'Adjust', pick }];
    case 'look': return [{ do: 'press', area: 'dock', part: 'Looks', pick }];
    case 'dock': return [{ do: 'press', area: 'dock', part: dice.of(['Layers', 'History', 'Color', 'Channels', 'Navigator', 'Scopes']), pick }];
    case 'view': return [{ do: 'press', area: 'view', pick }];
    case 'row': return [{ do: 'row', act: dice.of(['select', 'select', 'add', 'move', 'button', 'button']), pick, to: dice.next() }];
    case 'layerCommand': return [{ do: 'command', group: 'Layer', pick }];
    case 'command': return [{ do: 'command', group: dice.of(['Image', 'Layer', 'Select', 'Filter', 'View', 'Edit', 'Window', 'any']), pick }];
    case 'twoUp': return [{ do: 'command', group: 'Two Up', pick }];
    case 'undo': return [{ do: 'undo', times: dice.chance(0.3) ? dice.whole(3, 9) : 1 }];
    case 'redo': return [{ do: 'redo', times: dice.chance(0.3) ? dice.whole(3, 9) : 1 }];
    case 'key': return [{ do: 'key', key: dice.of(KEYS) }];
    case 'save': return [{ do: 'key', key: 'Meta+s' }];
    case 'text': return [{ do: 'tool', tool: 'text', by }, { do: 'tap', at: spot(dice) }, { do: 'write', text: dice.of(WORDS) }, { do: 'key', key: dice.of(['Escape', 'Meta+Enter', 'Meta+Enter']) }];
    case 'tab': return [{ do: 'tab', pick }];
    case 'closeTab': return [{ do: 'command', group: 'Close Document', pick }];
    case 'openPhoto': return [{ do: 'openPhoto', pick }];
    case 'resize': {
      const [width, height] = dice.of(WINDOWS);
      return [{ do: 'resize', width, height }];
    }
    case 'theme': return [{ do: 'theme', scheme: dice.chance(0.5) ? 'dark' : 'light' }];
    case 'hub': return [{ do: 'projectAndBack' }];
  }
}

/** Steps the app goes on working after: another photo, a save, a command. The next one is hurried twice as often, because only then do two things overlap. */
const goesOn = (step: StepWish): boolean => step.do === 'tab' || step.do === 'openPhoto' || step.do === 'projectAndBack' || step.do === 'command' || step.do === 'key' && step.key === 'Meta+s';

/** The endless walk of one seed. */
export function* walkSteps(seed: number): Generator<WalkStep> {
  const dice = new Dice(seed);
  let count = 0;
  let overlaps = false;
  for (;;) {
    const name = dice.of(Object.keys(MOODS));
    const mood = MOODS[name]!;
    if (HELD[name]) yield { do: 'tool', tool: dice.of(HELD[name]), by: 'key', settle: 0 };
    const weights: Partial<Record<Turn, number>> = { ...EVERYWHERE };
    for (const [turn, weight] of Object.entries(mood) as [Turn, number][]) weights[turn] = (weights[turn] ?? 0) + weight;
    for (let turns = dice.whole(8, 24); turns > 0; turns -= 1) {
      for (const wish of turnSteps(dice.weighted(weights), dice)) {
        yield { ...wish, ...(dice.chance(overlaps ? 0.5 : 0.2) ? { hurry: true as const } : {}), settle: Math.round(dice.next() * 1000) / 1000 };
        overlaps = goesOn(wish);
        count += 1;
        if (count % CHECK_UNDO_EVERY === 0) yield { do: 'checkUndo', settle: 0 };
        if (count % CHECK_SAVED_EVERY === 0) yield { do: 'checkSaved', settle: 0 };
      }
    }
  }
}

const place = ([x, y]: Spot): string => `${Math.round(x * 100).toString()}% across and ${Math.round(y * 100).toString()}% down`;
const holding = (hold: Hold | undefined): string => (hold ? `, holding ${hold === 'Alt' ? 'Option' : hold}` : '');
const keyWords = (key: string): string => key.replace('Meta', 'Cmd').replace('Alt', 'Option');

/** The step in plain words, for the report. */
export function sayStep(step: WalkStep): string {
  const words = ((): string => {
    const where = 'part' in step && step.part ? ` in ${step.part}` : 'area' in step ? { rail: ' in the tool rail', options: ' in the tool options', view: ' over the photo', tabs: ' in the tab strip', dock: ' in the panels', menu: '', dialog: ' in the dialog' }[step.area] : '';
    switch (step.do) {
      case 'tool': return `Take the ${TOOL_DEFINITIONS.find((tool) => tool.id === step.tool)?.label ?? step.tool} tool (${step.by === 'key' ? 'its key' : 'the rail'})`;
      case 'stroke': return `Drag on the photo from ${place(step.points[0]!)} to ${place(step.points.at(-1)!)}${step.points.length > 2 ? `, over ${(step.points.length - 2).toString()} more point(s)` : ''}, in ${step.ms.toString()} ms${holding(step.hold)}`;
      case 'tap': return `${step.twice ? 'Double-click' : 'Click'} the photo ${place(step.at)}${holding(step.hold)}`;
      case 'press': return `Press ${step.on ? `“${step.on}”` : 'a control'}${where}`;
      case 'slide': return `${step.how === 'drag' ? 'Drag' : 'Nudge with the arrow keys'} ${step.on ? `“${step.on}”` : 'a slider'}${where}${step.how === 'drag' ? ` to ${Math.round(step.to * 100).toString()}%` : ''}`;
      case 'enter': return `Type “${step.value}” into ${step.on ? `“${step.on}”` : 'a field'}${where} and press ${step.end}`;
      case 'command': return `Choose the command ${step.on ? `“${step.on}”` : `(${step.group})`}`;
      case 'row': {
        const row = step.row === undefined ? 'a layer row' : `layer row ${(step.row + 1).toString()} from the top`;
        return step.act === 'select' ? `Click ${row}` : step.act === 'add' ? `Shift-click ${row}` : step.act === 'move' ? `Drag ${row} to another place in the list` : `Press ${step.on ? `“${step.on}”` : 'a button'} on ${row}`;
      }
      case 'undo': return step.times === 1 ? 'Undo' : `Undo ${step.times.toString()} times quickly`;
      case 'redo': return step.times === 1 ? 'Redo' : `Redo ${step.times.toString()} times quickly`;
      case 'key': return step.key === 'Meta+s' ? 'Save (Cmd+S)' : `Press ${keyWords(step.key)}`;
      case 'write': return `Type “${step.text.replace(/\n/gu, '⏎')}”`;
      case 'tab': return `Switch to another photo${step.on ? ` (tab “${step.on}”)` : ''}`;
      case 'openPhoto': return 'Open another photo of the project';
      case 'resize': return `Make the window ${step.width.toString()}x${step.height.toString()}`;
      case 'theme': return `Change to the ${step.scheme} theme`;
      case 'projectAndBack': return 'Go to the project and back to the photo';
      case 'checkUndo': return 'Undo everything, then redo everything';
      case 'checkSaved': return 'Save, reload the page and open the photo again';
    }
  })();
  return step.hurry ? `${words} (at once, without waiting)` : words;
}

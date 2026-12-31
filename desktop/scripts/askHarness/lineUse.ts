/** What programs of one line are made of, and where they go on with code of their own: what several unlike wishes write by themselves is the next call, and a call that nobody uses goes. */
import { STEPS } from '@/lib/automation/programBox/kit/lineFront';

export interface LineUse { readonly steps: readonly string[]; /** Rules and steps of its own inside a line. */ readonly rules: readonly string[]; /** Commands of the kit besides lines. */ readonly commands: readonly string[]; /** Letters outside of lines, about: 0 for a program that is only lines. */ readonly ownLetters: number }
const COMMANDS = ['readPicture', 'savePicture', 'cutOut', 'traced', 'recolor', 'newGround', 'newFile', 'stand', 'shadow', 'arrange', 'clear', 'imagine', 'printOn', 'widen', 'resize', 'cut', 'fill', 'maskOf', 'letters', 'measure', 'answer'];
export function lineUseOf(program: string): LineUse {
  const steps = STEPS.filter((step) => program.includes(`.${step}(`)), rules = steps.filter((step) => new RegExp(String.raw`\.${step}\(\s*(?:async\s*)?\(?[\w\s,{}]*\)?\s*=>`, 'u').test(program)), commands = COMMANDS.filter((name) => new RegExp(String.raw`(?<!\.)\b${name}\(`, 'u').test(program));
  // A statement that begins with a line and holds no block is a line.
  const own = program.split(/;\s*\n|\n(?=\S)/u).filter((one) => one.trim() && !/^\s*(?:return\s+|await\s+)?(?:photo|photos|open|found|find|layers)\b[^;{]*$/u.test(one.replace(/\{[^{}]*:[^{}]*\}/gu, '')));
  return { steps, rules, commands, ownLetters: own.join('\n').length };
}

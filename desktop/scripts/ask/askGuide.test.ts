import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { chainPage, partsFor } from '@/lib/automation/program/chainPage';
import { STEPS, TAKES as STEPS_TAKE } from '@/lib/automation/programBox/kit/lineFront';
import { FIRST_4 } from '@/lib/automation/programBox/kit/lineNames';
import { seenEdge } from '@/lib/automation/programBox/seenUnit';

import { canTestDesk } from '../pydesk/lockedPython';
import { layCard } from './askCards.harness';
import { carryOut } from './askCarry';
import { GUIDE_HEAD, GUIDE_HEAD_4, guideText, stepsText } from './askGuide';
import { standIn, type StandIn } from './askHands.harness';
import { PROGRAM_HEAD } from './askProgramGuide';
import { kitPage } from './askRun';
import { askedIn, TAKES, type Word } from './askWords';

const ROOT = join(import.meta.dirname, '../../..'), page = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
/** Every page that tells somebody outside how the command is typed. */
const PAGES: Readonly<Record<string, string>> = { 'the head of the guide': GUIDE_HEAD, 'the head for front 4': GUIDE_HEAD_4, 'the head for Python': PROGRAM_HEAD, 'docs/agents/ask-cli.md': page('docs/agents/ask-cli.md'), 'the skill': page('.claude/skills/creative-gates-ask/SKILL.md'), 'the skill for Python': page('.claude/skills/creative-gates-python/SKILL.md'), 'the rules of the agent kit': page('automation-agent-kit/AGENT_RULES.md') };

const made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });

interface Typed { readonly word: Word | 'way'; readonly argv: string[]; /** It names kinds of things, not things: `--in PHOTO`, `[--types]`. */ readonly isPattern: boolean }
const BOOLEAN: ReadonlySet<string> = new Set(['yes', 'mend', 'json', 'types', 'dry-run', 'guide']), PLACE = /^"?[A-Z][A-Z_]*(?:=[A-Z_]+)?"?$/u;
/** Every command of `npm run ask` in a text, as far as it goes: a word, its flags with their values, and the bare words it takes. */
function commandsIn(text: string): Typed[] {
  return [...text.replaceAll('\\|', '|').matchAll(/npm (?:--silent )?run ask(:way)?((?: +(?:"[^"\n]*"|[^\s`"]+))*)/gu)].flatMap(([, way, rest = '']): Typed[] => {
    const tokens = [...rest.matchAll(/"([^"]*)"|(\S+)/gu)].map(([whole, quoted]) => ({ text: quoted ?? whole, isQuoted: quoted !== undefined })), argv: string[] = [];
    if (way) return [{ word: 'way', argv: ['way', ...tokens.filter(({ text: one }) => /^(?:plan|key)$/u.test(one)).map(({ text: one }) => one)], isPattern: tokens.some(({ text: one }) => one.includes('[')) }];
    if (tokens.shift()?.text !== '--') return [];
    const first = tokens[0]?.text ?? '', word: Word = first.startsWith('-') ? 'wish' : first as Word;
    if (!(word in TAKES)) return [];
    if (word !== 'wish') argv.push(tokens.shift()!.text);
    let bare = 0, isPattern = false;
    for (let at = 0; at < tokens.length; at += 1) {
      const { isQuoted, text: one } = tokens[at]!;
      if (!isQuoted && /[[\]|]/u.test(one)) { isPattern = true; argv.push(...(one.match(/--[a-z-]+/gu) ?? [])); continue; }
      if (!isQuoted && one.startsWith('--')) {
        const flag = one.replace(/[.,;:)]+$/u, '');
        argv.push(flag);
        if (!BOOLEAN.has(flag.slice(2)) && tokens[at + 1] && !tokens[at + 1]!.text.startsWith('--')) { at += 1; argv.push(tokens[at]!.text.replace(/[.,;)]+$/u, '')); }
      } else if (bare < TAKES[word].words) { bare += 1; argv.push(one); } else break;
    }
    return [{ word, argv, isPattern: isPattern || argv.some((one) => PLACE.test(one)) }];
  });
}

it('every command on the pages for outside writers is one that the command takes: its word, and only flags of that word', () => {
  for (const [name, text] of Object.entries(PAGES)) {
    const all = commandsIn(text);
    expect([name, all.length > 0]).toEqual([name, true]);
    for (const { argv, isPattern, word } of all) {
      const asked = isPattern && word !== 'way' ? null : askedIn(argv);
      if (word === 'way' || asked?.is === 'help') { expect(asked?.is).toBe(word === 'way' ? 'way' : 'help'); continue; }
      const flags = argv.filter((one) => one.startsWith('--')).map((one) => one.slice(2));
      expect([name, argv.join(' '), flags.filter((flag) => !(TAKES[word].flags as readonly string[]).includes(flag))]).toEqual([name, argv.join(' '), []]);
      if (asked) expect(asked.is === 'program' ? 'python' : asked.is).toBe(word);
    }
  }
});

it('every example on those pages runs, in its order, in one folder: with no model, and with stand-ins for the parts that other folders bring', async () => {
  for (const [name, text] of Object.entries(PAGES)) {
    // Nobody sits before the page of `review`: it is opened and ended.
    const one = standIn({ openPage: (address) => { void fetch(`${address}end`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: new URL(address).origin }, body: '{}' }); } }), examples = commandsIn(text).filter(({ isPattern, word }) => !isPattern && word !== 'way');
    made.push(one);
    layCard(one.here);
    writeFileSync(join(one.here, 'program.py'), /```python\n([\s\S]*?)```/u.exec(PAGES['the skill for Python']!)![1]!);
    for (const { argv } of examples) {
      const asked = askedIn(argv);
      if (asked.is === 'way' || asked.is === 'help' || (asked.is === 'program' && !canTestDesk())) continue;
      // Each ends as the page says: all good, where it makes pictures at all.
      expect([name, argv.join(' '), await carryOut(asked, one.hands)]).toMatchObject([name, argv.join(' '), { check: 0, left: 0 }]);
    }
    if (/Python/u.test(name)) expect([name, new Set(examples.map(({ argv }) => argv.find((one) => ['--run', '--show', '--guide'].includes(one)) ?? 'look')).size]).toEqual([name, name.includes('head') ? 3 : 4]);
    else if (name !== 'the rules of the agent kit') expect([name, examples.some(({ word }) => word === 'line'), examples.some(({ word }) => word === 'look')]).toEqual([name, true, true]);
  }
});

it('the guide that is printed is the text our own writer is given, and every step has its line', () => {
  expect(guideText()).toContain(chainPage(kitPage()));
  expect(guideText().startsWith(GUIDE_HEAD)).toBe(true);
  expect(stepsText().split('\n').map((line) => line.split(':')[0])).toEqual([...STEPS]);
  expect(guideText(true)).toBe(stepsText());
  // Of front 4 its own guide, with what it says of several photos; every step by its own word, and none by the word that front 3 has for it.
  const four = guideText(false, 4), several = partsFor(kitPage(), { about: 'a.jpg: photo\nb.jpg: photo' }, 4);
  expect([four.startsWith(GUIDE_HEAD_4), four.includes(chainPage(kitPage(), 4)), several.length > 500 && four.includes(several), four.includes(`longer side is ${seenEdge(4).toString()};`)]).toEqual([true, true, true, true]);
  expect([stepsText(4).split('\n').length, guideText(true, 4)]).toEqual([Object.keys(STEPS_TAKE).length, stepsText(4)]);
  for (const [was, now] of Object.entries(FIRST_4)) if (was in STEPS_TAKE) expect([was, new RegExp(`^${was}: `, 'mu').test(stepsText(4)), new RegExp(`^${now}: `, 'mu').test(stepsText(4))]).toEqual([was, false, true]);
});

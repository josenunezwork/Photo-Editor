import { expect, it } from 'vitest';

import { ANEW_FROM_THERE, programSaid, rewritten, stagesFrom } from './anyStage';
import type { ProgramStage } from './programStages';

const block = (code: string): string => `\`\`\`python\n${code}\n\`\`\``;
const stage = (title: string, code: string): ProgramStage => ({ title, code: `# stage: ${title}\n${code}` });
const [OPEN, CUT, LAY, END] = [stage('open', 'a = 1'), stage('cut', 'b = a'), stage('lay', 'c = b'), stage('hand over', 'cg.finish(c)')] as const, PROGRAM = [OPEN, CUT, LAY, END];
const codes = (program: readonly ProgramStage[] | null): readonly string[] | undefined => program?.map(({ code }) => code);

it('takes a rewrite from any stage on, and keeps the very stages that stay', () => {
  const cut = stage('cut', 'b = 2 * a'), lay = stage('lay', 'c = b + 1');
  // The fault shows in the last stage and was made in the second.
  const made = rewritten(block([cut, LAY, END].map(({ code }) => code).join('\n\n')), PROGRAM, 3)!;
  expect(codes(made)).toEqual([OPEN, cut, LAY, END].map(({ code }) => code));
  expect([made[0] === OPEN, made[2] === LAY, made[3] === END]).toEqual([true, true, true]);
  // All of it given back, one stage of it changed.
  expect(codes(rewritten(block(programSaid([OPEN, CUT, lay, END])), PROGRAM, 1))).toEqual([OPEN, CUT, lay, END].map(({ code }) => code));
});

it('takes no part of a stage for the whole of it, whatever stands beside it', () => {
  const long = stage('cut', Array.from({ length: 12 }, (_, n) => `b${n} = a + ${n}`).join('\n')), program = [OPEN, long, LAY, END];
  for (const part of ['b3 = 9', '# ... as before\nb3 = 9', '-b3 = a + 3\n+b3 = 9']) expect([part, rewritten(block(`# stage: cut\n${part}\n\n${LAY.code}`), program, 1)]).toEqual([part, null]);
  expect(codes(rewritten(block(`${long.code.replace('a + 3', '9')}\n\n${LAY.code}`), program, 1))).toEqual([OPEN.code, long.code.replace('a + 3', '9'), LAY.code, END.code]);
  expect(rewritten(block('b3 = 9'), program, 1)).toBeNull();
});

it('keeps the last stages where an answer leaves them out, and puts new ones where the fault shows', () => {
  const cut = stage('cut', 'b = 3'), light = stage('light', 'd = 4');
  expect(codes(rewritten(block(cut.code), PROGRAM, 2))).toEqual([OPEN, cut, LAY, END].map(({ code }) => code));
  expect(codes(rewritten(block('c = 5'), PROGRAM, 2))).toEqual([OPEN.code, CUT.code, '# stage: lay\nc = 5', END.code]);
  expect(codes(rewritten(block(`${light.code}\n${END.code}`), PROGRAM, 3))).toEqual([OPEN, CUT, LAY, light, END].map(({ code }) => code));
  expect(codes(rewritten(block('a = 9'), PROGRAM, 0))).toEqual(['# stage: open\na = 9', CUT.code, LAY.code, END.code]);
  // The first is new and stands where the fault shows, not before the one that is known; what lies between stays.
  expect(codes(rewritten(block(`${light.code}\n${END.code}`), PROGRAM, 1))).toEqual([OPEN, light, LAY, END].map(({ code }) => code));
  expect(rewritten('nothing', PROGRAM, 2)).toBeNull();
});

it('keeps a stage that an answer leaves out in the middle, unless a new one stands in its place', () => {
  const cut = stage('cut', 'b = 7'), light = stage('light', 'd = 4'), last = stage('give', 'cg.finish(2 * c)');
  const made = rewritten(block(`${cut.code}\n${END.code}`), PROGRAM, 3)!;
  expect([codes(made), made[2] === LAY]).toEqual([[OPEN, cut, LAY, END].map(({ code }) => code), true]);
  expect(codes(rewritten(block(`${cut.code}\n${light.code}\n${END.code}`), PROGRAM, 3))).toEqual([OPEN, cut, light, END].map(({ code }) => code));
  expect(codes(rewritten(block(`${cut.code}\n${last.code}`), PROGRAM, 3))).toEqual([OPEN, cut, LAY, last].map(({ code }) => code));
});

it('shows a part that went on after a look under a line of its own, and knows it again', () => {
  const program = [{ title: 'the whole program', code: "a = 1\ncg.look('a')" }, { title: 'after look 1', code: 'cg.finish(a)' }];
  expect(programSaid(program)).toContain('# stage: after look 1\ncg.finish(a)');
  const made = rewritten(block('# stage: after look 1\ncg.finish(2 * a)'), program, 0)!;
  expect([made[0] === program[0], made[1]!.code]).toEqual([true, '# stage: after look 1\ncg.finish(2 * a)']);
});

it('takes a program that was changed in place just as one that was written anew', () => {
  const changed = stagesFrom(programSaid(PROGRAM).replace('b = a', 'b = a + 1'), PROGRAM);
  expect([changed[0] === OPEN, changed[1]!.code, changed[2] === LAY, changed[3] === END]).toEqual([true, '# stage: cut\nb = a + 1', true, true]);
  const whole = [{ title: 'the whole program', code: 'a = 1' }];
  expect([stagesFrom('a = 1', whole), codes(stagesFrom('a = 2', whole)), codes(rewritten(block('a = 3'), whole, 0))]).toEqual([whole, ['a = 2'], ['a = 3']]);
});

it('takes a stage out where the answer says so, and keeps the one that it only leaves out', () => {
  const sharp = stage('sharpen', 'b = sharp(b)'), program = [OPEN, CUT, sharp, END], gone = '# stage: sharpen\npass', joined = stage('cut and sharpen', 'b = both(a)');
  expect(ANEW_FROM_THERE).toContain('with only `pass` under it');
  expect(codes(rewritten(block(`${CUT.code}\n${gone}\n${END.code}`), program, 3))).toEqual([OPEN, CUT, END].map(({ code }) => code));
  // Joined with the one before it, wherever the fault shows.
  for (const shownAt of [1, 2, 3]) expect(codes(rewritten(block(`${joined.code}\n# stage: cut\npass\n${gone}\n${END.code}`), program, shownAt))).toEqual([OPEN, joined, END].map(({ code }) => code));
  expect(codes(rewritten(block(`${stage('cut', 'b = a + 0').code}\n${END.code}`), program, 3))).toEqual([OPEN.code, '# stage: cut\nb = a + 0', sharp.code, END.code]);
  // A word that it stays takes nothing out, and nobody takes out what hands over.
  const long = stage('cut', Array.from({ length: 12 }, (_, n) => `b${n} = a + ${n}`).join('\n'));
  expect(rewritten(block(`# stage: cut\n# ... as before\n\n${END.code}`), [OPEN, long, sharp, END], 3)).toBeNull();
  expect(codes(rewritten(block(`# stage: cut\npass\n\n${END.code}`), [OPEN, long, sharp, END], 3))).toEqual([OPEN, sharp, END].map(({ code }) => code));
  expect(rewritten(block('# stage: hand over\npass'), program, 3)).toBeNull();
});

it('tells stages of one name apart, and runs none of them twice', () => {
  const [one, two] = [stage('words', 'draw(1)'), stage('words', 'draw(2)')], program = [OPEN, one, two, END], other = (n: string): string => stage('words', `draw('${n}')`).code;
  for (const [answer, made] of [
    [[other('1b'), two.code, END.code], [other('1b'), two.code]], [[OPEN.code, one.code, other('2b'), END.code], [one.code, other('2b')]], [[other('1b'), other('2b'), END.code], [other('1b'), other('2b')]],
    // All from the first changed one on are in an answer, so a single one is the last of them.
    [[other('2b'), END.code], [one.code, other('2b')]],
  ] as const) expect(codes(rewritten(block(answer.join('\n')), program, 1))).toEqual([OPEN.code, ...made, END.code]);
  // Twins, and lines without a name.
  const twins = [OPEN, one, one, END], [bare, more] = [stage('', 'draw(1)'), stage('', 'draw(2)')], unnamed = stagesFrom([OPEN, bare, more, END].map(({ code }) => code).join('\n'), []);
  expect(codes(rewritten(block([one, one, END].map(({ code }) => code).join('\n')), twins, 1))).toEqual(codes(twins));
  expect(codes(rewritten(block([stage('', 'draw(3)'), more, END].map(({ code }) => code).join('\n')), unnamed, 1))).toEqual([OPEN.code, '# stage: \ndraw(3)', more.code, END.code]);
  // In another order each of them runs once, too.
  expect(codes(rewritten(block([LAY, CUT, END].map(({ code }) => code).join('\n')), PROGRAM, 3))).toEqual([OPEN, LAY, CUT, END].map(({ code }) => code));
});

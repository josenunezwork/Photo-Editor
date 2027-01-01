import { appendFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { lineOfRow, type DeskQuestionRow, type DeskStoppedRow } from '../../desktop/scripts/pydesk/deskRows';
import { ROWS_MOST } from './jobLimits';
import { jobRows, TooMuchTold } from './jobRows';

let folder = '', path = '';
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'job-rows-')); path = join(folder, 'rows.jsonl'); });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });
/** A row of about so many bytes. */
const asks = (bytes: number, letter = 'N'): DeskQuestionRow => ({ is: 'question', at: 1, question: 1, by: 'program', asks: letter.repeat(bytes), choices: [], answer: null, answeredBy: null });
const last: DeskStoppedRow = { is: 'stopped', at: 2, by: 'person', why: null }, nearly = ROWS_MOST.row - 400;

it('takes no row that is too large, by its bytes and not its letters, and no more rows than a job may tell, and always the last one', () => {
  const rows = jobRows(folder);
  expect(() => { rows.tell(asks(ROWS_MOST.row)); }).toThrow(TooMuchTold);
  expect(() => { rows.tell(asks(ROWS_MOST.row / 2, 'é')); }).toThrow(TooMuchTold);
  expect(rows.all()).toEqual([]);
  let told = 0;
  expect(() => { for (;;) { rows.tell(asks(nearly)); told += 1; } }).toThrow(TooMuchTold);
  expect(told).toBe(ROWS_MOST.job / ROWS_MOST.row);
  rows.tell(last);
  // Read again, as the next host does: all of it is there, and it is over.
  expect([rows.isOver(), jobRows(folder).isOver(), jobRows(folder).all().length]).toEqual([true, true, told + 1]);
});

it('cuts a reply by its bytes, and the rest comes with the next ones', async () => {
  const rows = jobRows(folder), third = asks(ROWS_MOST.reply / 3);
  for (const row of [third, third, third, asks(nearly), last]) rows.tell(row);
  const replies: [number, boolean][] = [];
  for (let from = 0, isOver = false; !isOver;) { const one = await rows.from(from, 0); replies.push([one.rows.length, one.isOver]); ({ isOver, next: from } = one); }
  expect(replies).toEqual([[2, false], [1, false], [2, true]]);
});

it('takes a file that is larger than any of ours for over, and never for one that told nothing', () => {
  writeFileSync(path, lineOfRow(asks(9)));
  truncateSync(path, ROWS_MOST.job + ROWS_MOST.row + 1);
  expect([jobRows(folder).isOver(), jobRows(folder).all().length]).toEqual([true, 2]);
});

it('follows no link in the place of the file, neither to read nor to write', () => {
  const other = join(folder, 'other.txt'), rows = jobRows(folder);
  writeFileSync(other, 'half a line of somebody');
  symlinkSync(other, path);
  expect(() => { rows.tell(asks(9)); }).toThrow();
  expect(() => jobRows(folder)).toThrow();
  expect(readFileSync(other, 'utf8')).toBe('half a line of somebody');
});

it('goes on behind the last whole line', () => {
  jobRows(folder).tell(asks(9, 'é'));
  appendFileSync(path, '{"is":"quest');
  const rows = jobRows(folder);
  rows.tell(last);
  expect([rows.all().length, readFileSync(path, 'utf8')]).toEqual([2, lineOfRow(asks(9, 'é')) + lineOfRow(last)]);
});

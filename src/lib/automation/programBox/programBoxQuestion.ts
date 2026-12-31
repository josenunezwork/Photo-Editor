/** A question of a program for a photo tool, put together from its pieces and checked: whoever wrote the program can put anything into it. */
import { MOST_OUTLINE } from './kit/outline';
import { isRecord } from '@/lib/guards';

import type { PhotoTool, PictureRef } from './kit/photoTools';
import type { Box } from './kit/pictures';
import { plainBoxWords, PROGRAM_BOX_LIMITS, ProgramBoxError } from './programBox';
import type { ProgramBoxQuestion } from './programBoxRun';

type Rec = Readonly<Record<string, unknown>>;
const MOST_WORDS = 1500, MOST_REFS = 12, MOST_POINTS = MOST_OUTLINE;
const TOOLS: readonly PhotoTool[] = ['cutOut', 'imagine', 'clear'];
const refuse = (what: string): never => { throw new ProgramBoxError('reply', `question: ${what}`); };
const isSize = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= PROGRAM_BOX_LIMITS.edge;

function refFrom(value: unknown, files: readonly string[]): PictureRef {
  if (!isRecord(value)) return refuse('picture');
  if (value.standIn === true) return { standIn: true };
  if (typeof value.step === 'string' && /^[0-9a-f]{64}$/u.test(value.step)) return { step: value.step };
  const file = files.find((name) => name === value.file);
  return file === undefined ? refuse('file') : { file };
}
function boxFrom(value: unknown): Box | null {
  if (value === null || value === undefined) return null;
  const { bottom, left, right, top } = isRecord(value) ? value : {}, all = [left, top, right, bottom];
  if (!all.every((one): one is number => typeof one === 'number' && Number.isFinite(one) && Math.abs(one) <= PROGRAM_BOX_LIMITS.edge) || all[2]! <= all[0]! || all[3]! <= all[1]!) return refuse('box');
  return { left: all[0]!, top: all[1]!, right: all[2]!, bottom: all[3]! };
}
/** Boxes of four numbers, outlines of three points and more. */
const placesFrom = (value: unknown): number[][] => (value === undefined ? [] : Array.isArray(value) && value.length <= MOST_REFS && value.every((one): one is number[] => Array.isArray(one) && one.length >= 4 && one.length % 2 === 0 && one.length <= MOST_POINTS * 2 && one.every((at) => typeof at === 'number' && Number.isFinite(at) && Math.abs(at) <= PROGRAM_BOX_LIMITS.edge)) ? value : refuse('places'));
const refsFrom = (value: unknown, files: readonly string[]): PictureRef[] => (Array.isArray(value) && value.length <= MOST_REFS ? value.map((one) => refFrom(one, files)) : refuse('pictures'));

export class QuestionPieces {
  readonly question: ProgramBoxQuestion;
  private readonly bytes: Uint8Array;
  private at = 0;

  constructor(header: Rec, files: readonly string[]) {
    const { box, keep, keepPlaces, of, places, see, words } = header, tool = TOOLS.find((one) => one === header.tool) ?? refuse('tool');
    const said = plainBoxWords(words, MOST_WORDS).trim(), size = isRecord(of) && isRecord(of.own) ? of.own : null;
    if (said === '') refuse('words');
    if (size && (!isSize(size.width) || !isSize(size.height) || size.width * size.height > PROGRAM_BOX_LIMITS.pixels)) refuse('size');
    this.bytes = new Uint8Array(size ? (size.width as number) * (size.height as number) * 4 : 0);
    if (size && header.length !== this.bytes.byteLength) refuse('bytes');
    this.question = {
      tool, places: placesFrom(places), keepPlaces: placesFrom(keepPlaces), words: said, box: boxFrom(box), see: refsFrom(see, files), keep: refsFrom(keep, files), ...(tool === 'cutOut' && header.rough === true ? { rough: true } : {}),
      of: size ? { own: { width: size.width as number, height: size.height as number } } : refFrom(of, files),
      own: size ? { width: size.width as number, height: size.height as number, data: this.bytes } : null,
    };
  }

  /** True when all of it is there. */
  add(header: Rec, payload: Uint8Array): boolean {
    if (this.bytes.byteLength === 0) return true;
    if (header.at !== this.at || payload.byteLength !== Math.min(PROGRAM_BOX_LIMITS.pieceBytes, this.bytes.byteLength - this.at)) refuse('pieces');
    this.bytes.set(payload, this.at);
    this.at += payload.byteLength;
    return this.at === this.bytes.byteLength;
  }
}

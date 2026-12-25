import type { Compositor } from '@/engine/Compositor';
import { isQuestion, newsChosen, newsFor, type SizeInHand, type SizeNews } from '@/lib/document/sizeNews';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import type { SizeAnswers, SizeQuestion } from '@/lib/shell/anotherSizeState';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { layerKey, type LinkedPart } from '@/model/SizeLink';

import { readSmall } from './anotherSize';

/** A size as it was when the update began: what it gives is taken from there, whatever it gets itself meanwhile. */
export interface SizeTaking { readonly tabId: string; readonly title: string; readonly hand: SizeInHand }

/** A layer that more than one size has changed, with the sizes that agree on it side by side. `parts` is null where one of them took it out. */
export interface OpenQuestion { readonly key: string; readonly parts: ReadonlySet<LinkedPart> | null; readonly versions: readonly (readonly SizeTaking[])[] }

const layerOf = ({ document, link }: SizeInHand, key: string): Layer | undefined => document.layers.find(({ id }) => layerKey(link, id) === key);
const covers = ({ key, parts }: OpenQuestion, item: SizeNews): boolean => item.key === key && (!parts || ('part' in item && parts.has(item.part)));

export function questionsFor(giver: SizeTaking, others: readonly SizeTaking[]): OpenQuestion[] {
  const open = new Map<string, { parts: Set<LinkedPart>; whole: boolean; changed: Set<SizeTaking> }>();
  for (const other of others) {
    for (const item of newsFor(giver.hand, other.hand).filter(isQuestion)) {
      const entry = open.get(item.key) ?? { parts: new Set<LinkedPart>(), whole: false, changed: new Set<SizeTaking>() };
      if ('part' in item) entry.parts.add(item.part); else entry.whole = true;
      entry.changed.add(other);
      open.set(item.key, entry);
    }
  }
  const questions = [...open].map(([key, { changed, parts, whole }]): OpenQuestion => {
    const question: OpenQuestion = { key, parts: whole ? null : parts, versions: [] };
    const isSame = (a: SizeTaking, b: SizeTaking) => ![...newsFor(a.hand, b.hand), ...newsFor(b.hand, a.hand)].some((item) => covers(question, item));
    const versions: SizeTaking[][] = [[giver]];
    for (const size of changed) {
      const alike = versions.find(([first]) => isSame(first!, size));
      if (alike) alike.push(size); else versions.push([size]);
    }
    return { ...question, versions };
  });
  // As they stand in the picture, from the top.
  const topOf = ({ key, versions }: OpenQuestion) => {
    for (const [{ hand }] of versions as readonly (readonly [SizeTaking])[]) { const layer = layerOf(hand, key); if (layer) return layerContentBounds(layer).y / hand.document.height; }
    return 0;
  };
  return questions.sort((a, b) => topOf(a) - topOf(b));
}

/** What one size is to get from another. It is asked for again as the size changes with each gift. */
export interface Gift { readonly from: SizeTaking; readonly isUpdate: boolean; readonly for: (now: SizeInHand) => { readonly news: readonly SizeNews[]; readonly kept: readonly SizeNews[] } }

/** What the giver has for a size, then the layers for which another size's version was chosen. Nothing is taken where a question is still open. */
export function giftsFor(size: SizeTaking, giver: SizeTaking, all: readonly SizeTaking[], questions: readonly OpenQuestion[], answers: SizeAnswers): Gift[] {
  const gifts: Gift[] = [];
  if (size !== giver) {
    gifts.push({ from: giver, isUpdate: true, for: (now) => {
      const news: SizeNews[] = [], kept: SizeNews[] = [];
      for (const item of newsFor(giver.hand, now)) {
        const asked = questions.find((question) => covers(question, item)), answer = asked && answers.get(asked.key);
        if (answer === undefined ? !isQuestion(item) : answer === giver.tabId || (answer === null && !isQuestion(item))) {
          news.push(item.kind === 'both' ? { ...item, kind: 'part' } : item);
        } else if (answer === null) kept.push(item);
      }
      return { news, kept };
    } });
  }
  for (const { key, parts } of questions) {
    const from = all.find(({ tabId }) => tabId === answers.get(key));
    if (!from || from === giver || from === size) continue;
    gifts.push({ from, isUpdate: false, for: (now) => ({ news: newsChosen(from.hand, now, key, parts, size === giver), kept: [] }) });
  }
  return gifts;
}

/** Whether every size got this part of a layer from the size `tabId`. */
export const gaveToAll = (tabId: string, questions: readonly OpenQuestion[], answers: SizeAnswers) => (key: string, part: LinkedPart | null): boolean =>
  answers.get(key) === tabId && questions.some((question) => question.key === key && (!question.parts || (part !== null && question.parts.has(part))));

/** The longer side of a small picture, and of the whole one it is cut from, in pixels. */
const LOOK = 440, MOST_READ = 2048;
/** Room around a layer in its small picture, as a share of it. */
const AROUND = 0.12;

/** The place of a layer in its picture, as it looks there now. */
async function lookOf(renderer: Compositor, document: Document, layer: Layer, signal: AbortSignal): Promise<string | null> {
  const box = layer.type === 'raster' ? layerContentBounds(layer) : { x: 0, y: 0, w: document.width, h: document.height };
  const room = AROUND * Math.max(box.w, box.h);
  const x0 = Math.max(0, box.x - room), y0 = Math.max(0, box.y - room), x1 = Math.min(document.width, box.x + box.w + room), y1 = Math.min(document.height, box.y + box.h + room);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  const longest = Math.max(document.width, document.height);
  const pixels = await readSmall(renderer, document, Math.min(MOST_READ, longest, Math.ceil(longest * LOOK / Math.max(x1 - x0, y1 - y0))), signal, true);
  if (!pixels) return null;
  const scale = pixels.width / document.width, canvas = globalThis.document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((x1 - x0) * scale)); canvas.height = Math.max(1, Math.round((y1 - y0) * scale));
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), -Math.round(x0 * scale), -Math.round(y0 * scale));
  return canvas.toDataURL();
}

const onlyWords = ({ parts }: OpenQuestion): boolean => parts?.size === 1 && parts.has('words');

/** The questions as a person sees them: words as words, anything else as a small picture of it. `ready` loads what a picture is drawn from. */
export async function questionsToShow(renderer: Compositor, questions: readonly OpenQuestion[], ready: (size: SizeTaking) => Promise<void>, signal: AbortSignal): Promise<SizeQuestion[]> {
  const shown: SizeQuestion[] = [];
  for (const question of questions) {
    const versions: SizeQuestion['versions'][number][] = [];
    let name = '';
    for (const sizes of question.versions) {
      const first = sizes[0]!, layer = layerOf(first.hand, question.key);
      name ||= layer?.name ?? '';
      let picture: string | null = null;
      if (layer && !onlyWords(question)) { await ready(first); picture = await lookOf(renderer, first.hand.document, layer, signal); }
      versions.push({ tabId: first.tabId, sizes: sizes.map(({ title }) => title), words: layer ? layer.text?.content ?? (picture ? '' : layer.name) : null, picture });
    }
    shown.push({ key: question.key, name, versions });
  }
  return shown;
}

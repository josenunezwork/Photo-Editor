import { askedForStep } from '@/lib/command/commandFollowUp';
import { findNamedStep } from '@/lib/command/steps/namedTakeBack';
import { splitWishes } from '@/lib/command/steps/splitWishes';
import { takeBackStepName } from '@/lib/command/steps/takeBackFollowUp';
import type { NamedPhotos, WorkQuestion, WorkTakeBack } from '@/lib/command/steps/workWords';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { countNoun } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { getProjectUndoMenu } from '@/ui/projects/projectUndoMenu';
import { readProjectWorkState, type ProjectWorkState, type ProjectWorkStep } from '@/ui/projects/projectWorkState';
import { ASK_WORK_UNDO_UNFINISHED, ASK_WORK_UNDOING } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { askKeepReceipt } from './askDocumentConversations';
import { photoAt, placeOfNamedStep, projectChangesOf, type AskWorkWords } from './askWorkState';

/** Every line Ask says about its own work. Each number and name in it comes from `readProjectWorkState` or History. */
const COPY = {
  noProject: 'This project cannot be read just now. Try again in a moment.',
  noSteps: 'No step is on record since you opened this project. Steps are forgotten when you leave it.',
  savedEdits: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'has a saved edit' : 'have saved edits'} from before.`,
  asked: (what: string) => `Ask: ${what}.`,
  yours: (what: string) => `You: ${what}.`,
  working: 'A Keep is still running and is not counted yet.',
  drafts: (count: number) => `${countNoun(count, 'draft')} of Ask ${count === 1 ? 'waits' : 'wait'} for Keep.`,
  noneNamed: (name: string) => `No step since you opened this project was asked for as “${name}”.`,
  allDone: (total: number) => `Nothing is left: ${total === 1 ? 'the photo is' : `all ${countNoun(total, 'photo')} are`} exported as they are now, and nothing waits for you.`,
  exportedNow: (count: number, total: number) => `${count} of ${countNoun(total, 'photo')} ${count === 1 ? 'is' : 'are'} exported as they are now.`,
  never: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'was' : 'were'} never exported`,
  changedSince: (count: number) => `${countNoun(count, 'photo')} changed since ${count === 1 ? 'its' : 'their'} export`,
  ready: (count: number) => `${countNoun(count, 'result')} of a look ${count === 1 ? 'waits' : 'wait'} for Keep`,
  held: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'is' : 'are'} held for a check`,
  unsaved: (count: number) => `${countNoun(count, 'open photo')} ${count === 1 ? 'is' : 'are'} not saved`,
  noExport: 'No export of this project is on record on this device.',
  whoOpened: 'That cannot be known here. Once files leave this device, nothing reports back who opened them.',
  atShop: 'Whether they are in the shop cannot be seen from here.',
  dated: 'What was asked for is kept without dates and only while the project is open, so the changes of an earlier day cannot be picked out and repeated. A look you saved can be used again under Looks….',
  lookBefore: 'To see it without changing anything, open the photo and choose View > Show Before and After.',
  selectFirst: 'Nothing was undone. Select the photos you mean, then say it again.',
  notInStep: 'Nothing was undone: that step did not change these photos.',
  wholeOnly: (step: string) => `Nothing was undone. ${step} can only be undone for all its photos.`,
  oneStep: (step: string) => `Nothing was undone. ${step} was kept as one step, so Undo takes all of it back. Say “undo that” for the whole step.`,
  under: (step: string, above: string, count: number) => `Nothing was undone. ${step} is under ${above}, which Undo takes back first. Say “undo the last ${count}” to take back ${count === 2 ? 'both' : 'all of them'}.`,
  cannotStay: (step: string, stays: ProjectWorkStep, count: number) => `Nothing was undone. ${stepOn(stays)} came after ${step}, and Undo goes back in order, so it would go too. Say “undo the last ${count}”, then ask for ${stepName(stays)} again.`,
  mixed: (count: number) => `Nothing was undone. Steps of your own are in between and would go too. Say “undo the last ${count}” to take them all back.`,
  onlySoMany: (count: number) => `Only ${countNoun(count, 'step')} ${count === 1 ? 'was' : 'were'} there.`,
  notReached: (count: number) => `${countNoun(count, 'older step')} ${count === 1 ? 'was' : 'were'} not undone.`,
  nothingToUndo: 'Nothing to undo: no step is on record since you opened this project.',
  nothingToRedo: 'Nothing to redo.',
  less: (step: string) => `${step} is kept already, and Undo takes it back whole. Say “undo that”, then ask for a little less.`,
  notHere: 'Nothing was undone. Close what is open in front of the project, then say it again.',
} as const;

const SHOWN = 6;
const list = (items: readonly string[], shown = SHOWN): string => items.length > shown + 1
  ? `${items.slice(0, shown).join(', ')} and ${items.length - shown} more` : items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}` : items[0] ?? '';
const sentence = (parts: readonly string[]): string => parts.filter(Boolean).join(' ');
const stepName = (step: ProjectWorkStep): string => step.asked ? `“${step.asked}”` : step.name;
const stepOn = (step: ProjectWorkStep): string => step.photoIds.length ? `${stepName(step)} on ${countNoun(step.photoIds.length, 'photo')}` : stepName(step);
const when = (at: number): string => new Date(at).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const SENT_TO = { folder: 'saved to the folder you chose', zip: 'put into one ZIP download', downloads: 'handed to this browser’s downloads' } as const;

const titlesOf = (state: ProjectWorkState, ids: readonly string[]): string => {
  const titles = new Map(state.photos.map(({ id, title }) => [id, title]));
  return list(ids.flatMap(id => titles.get(id) ?? []));
};
const withNames = (state: ProjectWorkState, ids: readonly string[]): string => ids.length ? `${countNoun(ids.length, 'photo')}: ${titlesOf(state, ids)}` : '';
const union = (steps: readonly ProjectWorkStep[]): readonly string[] => [...new Set(steps.flatMap(({ photoIds }) => photoIds))];

/** Numbers count in the newest step that Ask made or kept photo by photo, as its drafts were numbered; without one, in the project. */
function photosMeant(photos: NamedPhotos, state: ProjectWorkState, step: ProjectWorkStep | undefined): readonly string[] {
  if (photos === 'all') return step?.photoIds ?? [];
  if (photos === 'selected') return state.selectedIds;
  const order = step?.numberedIds ?? state.photos.map(({ id }) => id);
  return photos.flatMap(at => photoAt(order, at) ?? []);
}

function lastExport({ delivery: { last } }: ProjectWorkState): string {
  if (!last) return '';
  const how = SENT_TO[last.delivery], day = when(last.at);
  switch (last.status) {
    case 'complete': return `The last export, ${day}, finished: ${countNoun(last.requested, 'photo')} ${last.requested === 1 ? 'was' : 'were'} ${how}.`;
    case 'partial': return `The last export, ${day}, finished in part: ${last.requested} of ${countNoun(last.total, 'photo')} ${last.requested === 1 ? 'was' : 'were'} ${how}, ${last.failed} failed.`;
    case 'failed': return `The last export, ${day}, failed.`;
    case 'stopped': return `The last export, ${day}, was stopped after ${last.requested} of ${countNoun(last.total, 'photo')}.`;
    case 'interrupted': return `The last export, ${day}, was cut off when the page closed. How many of ${countNoun(last.total, 'photo')} arrived is not on record.`;
    case 'unconfirmed': return `The last export, ${day}, ended without an answer. Check the files of its ${countNoun(last.total, 'photo')}.`;
  }
}

function stepsLine(state: ProjectWorkState, drafts: number): string {
  const own = state.steps.filter(step => step.asked), others = state.steps.filter(step => !step.asked), before = state.photos.filter(photo => photo.hasSavedEdit).length;
  return sentence([
    ...(state.steps.length ? [own.length ? COPY.asked(list(own.map(stepOn))) : '', others.length ? COPY.yours(list(others.map(stepOn))) : ''] : [COPY.noSteps, before ? COPY.savedEdits(before) : '']),
    state.working ? COPY.working : '', drafts ? COPY.drafts(drafts) : '']);
}

function photoLine(state: ProjectWorkState, id: string, sent: boolean): string {
  const title = titlesOf(state, [id]), { currentIds, changedSinceIds } = state.delivery;
  const went = currentIds.includes(id) ? `${title} is exported as it is now.` : changedSinceIds.includes(id) ? `${title} was exported, and changed since.` : `${title} was never exported from this project.`;
  if (sent) return went;
  const steps = state.steps.filter(step => step.photoIds.includes(id));
  return sentence([steps.length ? `${title}, newest first: ${list(steps.map(stepName))}.` : `${title}: no step since you opened this project.`,
    state.unsavedIds.includes(id) ? 'It is open with changes that are not saved.' : '']);
}

export function answerWorkQuestion(question: WorkQuestion, state: ProjectWorkState, drafts: number, openPhotoId: string | null = null): string {
  const { delivery, steps, photos } = state, total = photos.length, newest = steps[0];
  const out = [...delivery.currentIds, ...delivery.changedSinceIds], open = [...delivery.neverIds, ...delivery.changedSinceIds];
  switch (question.about) {
    case 'last-step': return newest ? sentence([`The last step: ${stepOn(newest)}${newest.asked ? ', made with Ask' : ''}.`, newest.photoIds.length ? `${titlesOf(state, newest.photoIds)}.` : '', state.working ? COPY.working : '', drafts ? COPY.drafts(drafts) : '']) : stepsLine(state, drafts);
    case 'steps': return stepsLine(state, drafts);
    case 'photos': {
      const own = steps.filter(step => step.asked), counted = own.length ? own : steps, ids = union(counted);
      return ids.length ? sentence([`${withNames(state, ids)}.`, counted.length > 1 ? `${list(counted.map(stepOn))}.` : '', drafts ? COPY.drafts(drafts) : '']) : stepsLine(state, drafts);
    }
    case 'named': {
      const { named } = question, matching = steps.filter(step => findNamedStep(named, [{ label: step.name, words: step.asked ? [step.asked] : [] }]) === 0), ids = union(matching);
      if (!ids.length) return sentence([COPY.noneNamed(named.said), stepsLine(state, drafts)]);
      if (question.sent) {
        const now = ids.filter(id => delivery.currentIds.includes(id)), since = ids.filter(id => delivery.changedSinceIds.includes(id)), never = ids.length - now.length - since.length;
        return sentence([`${now.length} of the ${countNoun(ids.length, 'photo')} went out as they are now.`, since.length ? `${COPY.changedSince(since.length)}: ${titlesOf(state, since)}.` : '', never ? `${COPY.never(never)}.` : '']);
      }
      return `${ids.length === total ? `All ${countNoun(total, 'photo')}` : `${ids.length} of ${countNoun(total, 'photo')}: ${titlesOf(state, ids)}`}, by ${list(matching.map(stepName))}.`;
    }
    case 'one-photo': {
      const meant = question.photo === 'selected' ? openPhotoId ? [openPhotoId] : state.selectedIds : photosMeant([question.photo], state, steps.find(step => step.canUndoPart));
      if (!meant.length) return question.photo === 'selected' ? 'Select the photo you mean, then ask again.' : `There is no photo ${question.photo} here. The project has ${countNoun(total, 'photo')}.`;
      return sentence(meant.slice(0, SHOWN).map(id => photoLine(state, id, question.sent)));
    }
    case 'left': {
      const waits = [drafts ? `${countNoun(drafts, 'draft')} of Ask ${drafts === 1 ? 'waits' : 'wait'} for Keep` : '', state.readyToKeep ? COPY.ready(state.readyToKeep) : '', state.heldIds.length ? COPY.held(state.heldIds.length) : '',
        state.unsavedIds.length ? COPY.unsaved(state.unsavedIds.length) : '', delivery.neverIds.length ? COPY.never(delivery.neverIds.length) : '', delivery.changedSinceIds.length ? COPY.changedSince(delivery.changedSinceIds.length) : ''].filter(Boolean);
      return waits.length ? sentence([COPY.exportedNow(delivery.currentIds.length, total), `Still open: ${list(waits)}.`, state.readyToKeep === null ? 'Whether results of a look wait could not be read.' : ''])
        : state.readyToKeep === null ? 'Whether results of a look wait could not be read. Nothing else is open.' : COPY.allDone(total);
    }
    case 'unsent': return open.length ? sentence([delivery.neverIds.length ? `Never exported: ${withNames(state, delivery.neverIds)}.` : '', delivery.changedSinceIds.length ? `Changed since their export: ${withNames(state, delivery.changedSinceIds)}.` : '']) : `None. ${COPY.exportedNow(total, total)}`;
    case 'changed-since': return !out.length ? COPY.noExport : delivery.changedSinceIds.length ? sentence([`${withNames(state, delivery.changedSinceIds)}.`, delivery.neverIds.length ? `${COPY.never(delivery.neverIds.length)}.` : '']) : 'None of the exported photos changed since.';
    case 'sent': return !out.length && !delivery.last ? COPY.noExport : sentence([out.length ? `${withNames(state, out)}.` : 'No photo of this project is on record as exported.', delivery.changedSinceIds.length ? `Of these, ${COPY.changedSince(delivery.changedSinceIds.length)}.` : '', lastExport(state), out.length ? COPY.atShop : '']);
    case 'export-went': return lastExport(state) || COPY.noExport;
    case 'opened': return COPY.whoOpened;
    case 'unsaved': {
      const { unsavedIds } = state;
      return sentence([unsavedIds.length ? `Not saved: ${titlesOf(state, unsavedIds)}. ${unsavedIds.length === 1 ? 'It is' : 'They are'} open with changes.` : 'Every open photo is saved in the project.', state.working ? COPY.working : '', drafts ? COPY.drafts(drafts) : '']);
    }
    case 'held': {
      const { heldIds, readyToKeep } = state;
      const needs = [drafts ? COPY.drafts(drafts) : '', heldIds.length ? `Held for a check: ${withNames(state, heldIds)}.` : '', readyToKeep ? `${COPY.ready(readyToKeep)}.` : '', state.unsavedIds.length ? `Not saved: ${titlesOf(state, state.unsavedIds)}.` : ''].filter(Boolean);
      if (needs.length) return sentence([...needs, heldIds.length ? '' : 'No photo is held for a check.']);
      return readyToKeep === null ? 'Whether results of a look wait could not be read. No photo is held.' : 'None. No photo is held, and nothing waits for Keep.';
    }
    case 'before': {
      const earlier = newest && steps.slice(1).filter(step => step.photoIds.some(id => newest.photoIds.includes(id)));
      return sentence([newest ? `The last step was ${stepOn(newest)}. Before it, ${newest.photoIds.length === 1 ? 'that photo' : 'those photos'} ${earlier?.length ? `had ${list(earlier.map(stepName))}` : 'had no other step since you opened this project'}.` : COPY.noSteps, COPY.lookBefore]);
    }
    case 'undoable': {
      const can = steps.filter(step => step.canUndo);
      return can.length ? `Undo can take back, newest first: ${list(can.map(stepOn))}.` : COPY.nothingToUndo;
    }
    case 'dated': return COPY.dated;
  }
}

/** The same for a photo that is open, read from its History. */
function answerPhotoQuestion(question: WorkQuestion): string {
  const { history: { undoStack }, dirty } = useEditorStore.getState();
  const steps = [...undoStack].reverse().map(step => ({ name: takeBackStepName(step.label), asked: askedForStep(step)?.words ?? askKeepReceipt(step)?.requests?.join(', ') ?? null }));
  const own = steps.filter(step => step.asked).map(step => `“${step.asked}”`), others = steps.filter(step => !step.asked).map(step => step.name);
  const all = steps.map(step => step.asked ? `“${step.asked}”` : step.name), none = 'No step is on record since this photo was opened.';
  switch (question.about) {
    case 'last-step': return steps.length ? `The last step: ${all[0]!}${steps[0]!.asked ? ', made with Ask' : ''}.` : none;
    case 'steps': case 'one-photo': return steps.length ? sentence([own.length ? COPY.asked(list(own)) : '', others.length ? COPY.yours(list(others)) : '', dirty ? 'Not all of it is saved.' : '']) : none;
    case 'unsaved': return dirty ? 'No. This photo has changes that are not saved.' : 'Yes. This photo has no unsaved changes.';
    case 'undoable': return steps.length ? `Undo can take back, newest first: ${list(all)}.` : none;
    case 'before': return sentence([steps.length ? `Before the last step, ${all[0]!}, ${all[1] ? `the newest step was ${all[1]}` : 'the photo was as you opened it'}.` : none, 'To see it without changing anything, choose View > Show Before and After.']);
    case 'opened': return COPY.whoOpened;
    default: return 'What was asked for is kept without dates and only while the photo is open, so the changes of an earlier day cannot be picked out and repeated.';
  }
}

/** The page's Undo says "Keep undone. …" of any Keep; here the person's own words name it. */
function saidOf(step: ProjectWorkStep, line: string): string {
  const named = step.asked ? line.replace(/\bKeep(?= (?:is |was not )?undone)/u, stepName(step)) : line;
  return named === line ? `${stepName(step)}: ${line}` : named;
}

/** Takes work back through the Undo of the page, one press for each step, and says what that Undo said. */
async function takeWorkBack(wish: WorkTakeBack, state: ProjectWorkState, progress: (line: string) => void): Promise<string> {
  const menu = getProjectUndoMenu(), { steps } = state;
  if (!menu || menu.projectId !== state.projectId || menu.busy) return COPY.notHere;
  const heard: string[] = [], answer = (message: string) => { heard.push(message); };
  if (wish.kind === 'redo') { await menu.redo({ answer }); return heard.join(' ') || COPY.nothingToRedo; }
  // An edit made in the editor is undone there. It stands in the list, but it holds back nothing under it.
  const can = steps.filter(step => step.canUndo), newest = can[0];
  if (wish.kind === 'less') return newest ? COPY.less(stepName(newest)) : COPY.nothingToUndo;
  const isPlain = wish.steps === 1 && wish.photos === 'all' && wish.except === null;
  if (!newest || isPlain && newest !== steps[0]) { progress(ASK_WORK_UNDOING); await menu.undo({ answer }); return heard.join(' ') || COPY.nothingToUndo; }
  let count = 1;
  if (typeof wish.steps === 'number') count = Math.min(wish.steps, can.length);
  else if (wish.steps === 'all') count = can.length;
  else if (wish.steps === 'asks') {
    count = can.reduce((last, step, at) => step.asked === null ? last : at + 1, 0);
    if (count === 0) return `Nothing was undone. ${stepsLine(state, 0)}`;
    if (can.slice(0, count).some(step => step.asked === null)) return COPY.mixed(count);
  } else {
    const at = placeOfNamedStep(wish.steps, can), step = can[at];
    if (!step) return `Nothing was undone. ${sentence([COPY.noneNamed(wish.steps.said.replace(/^(?:the|that) /u, '')), `The newest is ${stepOn(newest)}.`])}`;
    const { keeps } = wish.steps, kept = keeps ? placeOfNamedStep({ said: keeps, brings: false }, can) : -1;
    if (kept >= 0 && kept < at) return COPY.cannotStay(stepOn(step), can[kept]!, at + 1);
    if (at > 0) return COPY.under(stepOn(step), list(can.slice(0, at).map(stepOn)), at + 1);
    // "Brighter and warmer" was one Keep: Undo cannot take only the warmth out of it.
    const { steps: named } = wish;
    if (step.asked && splitWishes(step.asked).some(part => findNamedStep(named, [{ label: '', words: [part] }]) < 0)) return COPY.oneStep(stepName(step));
  }
  if (count < 1) return `Nothing was undone. The newest step is ${stepOn(newest)}.`;
  let only: ReadonlySet<string> | undefined;
  if (wish.photos !== 'all' || wish.except !== null) {
    if (count > 1 || !newest.canUndoPart) return COPY.wholeOnly(count > 1 ? 'Several steps at once' : stepName(newest));
    const named = photosMeant(wish.except ?? wish.photos, state, newest);
    if (!named.length) return (wish.except ?? wish.photos) === 'selected' ? COPY.selectFirst : COPY.notInStep;
    const chosen = newest.photoIds.filter(id => named.includes(id) === (wish.except === null));
    if (!chosen.length) return COPY.notInStep;
    only = new Set(chosen);
  }
  const said: string[] = [];
  let part: ProjectChange | undefined;
  progress(ASK_WORK_UNDOING);
  for (let taken = 0; taken < count;) {
    const order = projectChangesOf(state.projectId), before = order[0];
    heard.length = 0;
    await menu.undo({ answer, ...(only && !before?.cannot ? { only } : {}) });
    // A step stands, whole or for the photos that could not go back: the order is no shorter.
    const stands = projectChangesOf(state.projectId).length >= order.length;
    if (!before?.cannot) { part = before; said.push(saidOf(can[taken]!, heard.join(' ') || ASK_WORK_UNDO_UNFINISHED)); taken += 1; }
    // A step that stands, or an answer that never came, ends it: the next press would take back something nobody named.
    if (stands || !heard.length) break;
  }
  // Named are the photos this very Keep let go of, never those it was only asked to.
  const stays = only ? await part?.kept?.still?.() ?? [] : [], gone = [...only ?? []].filter(id => !stays.includes(id));
  return sentence([...said, gone.length ? `${gone.length === 1 ? 'Photo' : 'Photos'}: ${titlesOf(state, gone)}.` : '', said.length < count ? COPY.notReached(count - said.length) : typeof wish.steps === 'number' && wish.steps > can.length ? COPY.onlySoMany(can.length) : '']);
}

/** Ask's answer to words that `readAskWorkWords` took. It sends nothing and asks no model. */
export async function answerAskWorkWords(words: AskWorkWords, progress: (line: string) => void): Promise<string> {
  const { place } = words;
  const refId = place.documentId ? getProjectDocumentLink(place.documentId)?.refId ?? null : null;
  if ('question' in words && place.documentId !== null) {
    const { question } = words, ofPhoto = question.about === 'one-photo' ? question.photo === 'selected' && !question.sent
      : ['last-step', 'steps', 'before', 'undoable', 'unsaved'].includes(question.about);
    if (ofPhoto || place.projectId === null) return question.about === 'one-photo' && question.sent ? 'An export of a photo that is in no project is not on record here.' : answerPhotoQuestion(question);
  }
  const state = place.projectId === null ? null : await readProjectWorkState(place.projectId);
  if (!state) return COPY.noProject;
  return 'question' in words ? answerWorkQuestion(words.question, state, place.drafts, refId) : takeWorkBack(words.takeBack, state, progress);
}

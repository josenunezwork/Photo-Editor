import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { isOpenEndedStarter, type AskStarter } from './askCopy';
import type { AskStarterFit } from './askStarterFit';
import { ASK_JOB_LIST_COPY, ASK_JOB_LIST_MAX, ASK_JOB_LOOKS, ASK_JOB_LOOKS_ID, ASK_JOBS_AREA_ORDER, ASK_JOBS_DEFAULT, ASK_JOBS_MORE, ASK_JOBS_SET,
  type AskJob } from './askJobListCopy';

// Named askJobRows, not askJobList: on a case-insensitive disk `./AskJobList` would resolve to `askJobList.ts` first.

/**
 * What choosing a row does. `send` drafts the job's words; `write` puts them in the box with the caret at the end;
 * `open-looks` opens the mood filmstrip in place.
 */
export type AskJobAction = 'send' | 'write' | 'open-looks';

export type AskJobRow = Readonly<{
  id: string;
  name: string;
  text: string;
  action: AskJobAction;
  /** At most one quiet word on the right of the row. */
  tag: string | null;
  paid: boolean;
  engine: boolean;
  /** The first row of an empty box: double height, with a before/after split of the photo. */
  hero: boolean;
  /** Key into the rendered looks for this row's thumbnail; `null` draws the plain photo. */
  thumb: string | null;
  /** Hovering or arrow-focusing this row can show its draft on the canvas. */
  previews: boolean;
  kinds: readonly string[];
}>;

export type AskJobListInput = Readonly<{
  text: string;
  /** A marked area: only jobs admitted for an area, Remove first. */
  area?: boolean;
  engine: 'on' | 'off';
  jobs?: 'photo' | 'set';
  measuredEnhance?: CreativeAssignmentGraphV1 | null;
  /** Operation kinds (or job ids) just kept, drafted, discarded or refused; jobs that would repeat them are dropped. */
  recent?: Iterable<string>;
  /** Rendered looks by request words; `null` means that look cannot be made on this photo, so its job is dropped. */
  looks?: Readonly<Record<string, string | null>>;
  /** `jobs: 'set'`: how many photos the set holds; one photo has nothing to make consistent with. */
  setSize?: number;
  /** What suits the open photo. It shapes the empty box's rows only, so typed words always filter the same catalogue. */
  fit?: AskStarterFit | null;
}>;

/** The plain fix that stands in for each background job or Clean up while that one is left out. */
const PLACE_FILLS: Readonly<Record<string, string>> = { 'clean-up': 'brighter', 'white-background': 'warmer', 'blur-background': 'contrast' };

/** The operation kinds a job produces, for the area test and for `recent`. */
export function askJobKinds(job: AskJob, measured: CreativeAssignmentGraphV1 | null = null): readonly string[] {
  if (job.kinds) return job.kinds;
  if (job.id === 'clean-up') return measured?.operations.map(operation => operation.kind) ?? [];
  if (job.property) return CREATIVE_ASSIGNMENT_STEPS_V1[job.property].steps.map(([kind]) => kind);
  if (job.look) return creativeAssignmentLookV1(job.look)?.operations?.map(operation => operation.kind) ?? [];
  return [];
}

/** A job is offered on a marked area when it says so itself or every operation it makes is in the regional table. */
export function askJobAdmittedInArea(job: AskJob, measured: CreativeAssignmentGraphV1 | null = null): boolean {
  if (job.area) return true;
  if (job.route !== 'device' || job.subject) return false;
  const kinds = askJobKinds(job, measured);
  const admitted: readonly string[] = CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1;
  return kinds.length > 0 && kinds.every(kind => admitted.includes(kind));
}

const words = (value: string): string[] => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * How well typed words fit a job: 0 when the name starts with them, 1 when each typed word starts a word of the name,
 * 2 when a synonym is needed, `null` when some typed word starts nothing. Whole words only: "ite" never finds "White".
 */
export function askJobMatch(job: AskJob, query: string): 0 | 1 | 2 | null {
  const typed = words(query);
  if (typed.length === 0) return 0;
  const nameWords = words(job.name);
  if (nameWords.join(' ').startsWith(typed.join(' '))) return 0;
  if (typed.every(word => nameWords.some(candidate => candidate.startsWith(word)))) return 1;
  const all = [...nameWords, ...job.synonyms.flatMap(words)];
  return typed.every(word => all.some(candidate => candidate.startsWith(word))) ? 2 : null;
}

function row(job: AskJob, input: AskJobListInput, hero: boolean): AskJobRow {
  // With no engine an engine job is asked of this device, which draws the shadow or recolor and points to Heal itself.
  const engine = job.route === 'engine' && input.engine === 'on';
  const text = job.route === 'engine' && !engine ? job.deviceText ?? job.text : job.text;
  const paid = engine && job.paid === true;
  const action: AskJobAction = job.route === 'looks' ? 'open-looks' : isOpenEndedStarter(text) ? 'write' : 'send';
  const set = input.jobs === 'set';
  return {
    id: job.id, name: job.name, text, action, tag: paid ? ASK_JOB_LIST_COPY.paid : null, paid, engine, hero,
    // An engine job has no small picture of its result, so it shows the photo as it is.
    thumb: job.route === 'engine' || set ? null : job.route === 'looks' ? ASK_JOB_LOOKS[0]!.text : job.text,
    previews: !set && !input.area && job.route === 'device' && !job.subject,
    kinds: askJobKinds(job, input.measuredEnhance ?? null),
  };
}

/**
 * The job list for the box as it stands. Empty words: at most six rows, the first a hero. Typed words filter the same
 * catalogue (and the looks, by name). `null` means nothing fits, so the list is gone and Enter sends the words.
 */
export function askJobList(input: AskJobListInput): AskJobRow[] | null {
  const measured = input.measuredEnhance ?? null;
  const recent = new Set(input.recent ?? []);
  const repeats = (job: AskJob) => recent.has(job.id) || askJobKinds(job, measured).some(kind => recent.has(kind));
  const makeable = (job: AskJob) => job.route !== 'device' || input.looks?.[job.text] !== null;
  const offered = (job: AskJob) => !repeats(job) && makeable(job) && (!input.area || askJobAdmittedInArea(job, measured));
  const query = input.text.trim();

  if (input.jobs === 'set') {
    const matched = ASK_JOBS_SET.filter(job => !repeats(job) && !(job.id === 'set-consistent' && input.setSize === 1)).flatMap(job => {
      const score = askJobMatch(job, query);
      return score === null ? [] : [{ job, score }];
    }).sort((a, b) => a.score - b.score);
    return matched.length > 0 ? matched.slice(0, ASK_JOB_LIST_MAX).map(({ job }) => row(job, input, false)) : null;
  }

  if (query.length === 0) {
    let jobs: AskJob[];
    if (input.area) {
      const pool = [...ASK_JOBS_DEFAULT, ...ASK_JOBS_MORE];
      jobs = ASK_JOBS_AREA_ORDER.flatMap(id => pool.filter(job => job.id === id && offered(job)));
    } else {
      const { hide = [], hideOnDevice = [], first = [], last = [] } = input.fit ?? {};
      const blocked = input.engine === 'off' ? [...hide, ...hideOnDevice] : hide;
      const fits = (job: AskJob) => offered(job) && !blocked.includes(job.id);
      const looks = ASK_JOBS_DEFAULT.filter(job => job.id === ASK_JOB_LOOKS_ID && !blocked.includes(job.id));
      // Sort keeps the catalogue's order between equals: `first` in its own order, then the rest, then `last`.
      const place = (job: AskJob) => first.includes(job.id) ? first.indexOf(job.id) - first.length : last.includes(job.id) ? 1 : 0;
      const lead = ASK_JOBS_DEFAULT.filter(job => job.id !== ASK_JOB_LOOKS_ID).sort((a, b) => place(a) - place(b));
      // A job left out gives its own place to a plain fix, always the same one, so no other row moves under the pointer.
      const fill = new Map(ASK_JOBS_MORE.filter(job => job.route === 'device' && !job.subject && fits(job)).map(job => [job.id, job]));
      const take = (id: string | undefined): AskJob[] => { const found = id === undefined ? undefined : fill.get(id); fill.delete(id ?? ''); return found ? [found] : []; };
      const own = lead.map(job => fits(job) ? [job] : take(PLACE_FILLS[job.id]));
      jobs = [...own.flatMap((kept, index) => kept.length > 0 || fits(lead[index]!) ? kept : take(fill.keys().next().value)), ...looks];
    }
    if (jobs.length === 0) return null;
    return jobs.slice(0, ASK_JOB_LIST_MAX).map((job, index) => row(job, input, index === 0 && !input.area && job.route === 'device'));
  }

  const matched = [...ASK_JOBS_DEFAULT, ...ASK_JOBS_MORE, ...ASK_JOB_LOOKS].filter(offered).flatMap(job => {
    const score = askJobMatch(job, query);
    return score === null ? [] : [{ job, score }];
  }).sort((a, b) => a.score - b.score);
  return matched.length > 0 ? matched.slice(0, ASK_JOB_LIST_MAX).map(({ job }) => row(job, input, false)) : null;
}

/** The looks filmstrip's tiles: every mood look that can be made on this photo (and on the area, when one is marked). */
export function askJobLooks(input: Pick<AskJobListInput, 'area' | 'engine' | 'looks' | 'measuredEnhance'>): AskJobRow[] {
  return ASK_JOB_LOOKS.filter(job => input.looks?.[job.text] !== null && (!input.area || askJobAdmittedInArea(job)))
    .map(job => row(job, { ...input, text: '' }, false));
}

const asStarter = (job: AskJob): AskStarter => ({ id: job.id, label: job.name, text: job.text,
  ...(job.property ? { property: job.property } : {}), ...(job.look ? { look: job.look } : {}) });

/**
 * What the thumbnail renderer must draw for the job list: Clean up and the first look for the six rows (twelve looks
 * for the old grid), the two background jobs from the subject cutout, and every look only once the filmstrip is open.
 */
export function askJobThumbnailStarters({ area, looksOpen, cleanUpInArea = false }: Readonly<{ area: boolean; looksOpen: boolean;
  /** Whether this photo's measured correction is admitted for an area; the caller already holds that answer. */
  cleanUpInArea?: boolean }>): Readonly<{ starters: AskStarter[]; subjectStarters: AskStarter[] }> {
  const fits = (job: AskJob) => !area || (job.id === 'clean-up' ? cleanUpInArea : askJobAdmittedInArea(job));
  const device = [...ASK_JOBS_DEFAULT, ...(area ? ASK_JOBS_MORE : [])].filter(job => job.route === 'device' && fits(job));
  const looks = (looksOpen ? ASK_JOB_LOOKS : ASK_JOB_LOOKS.slice(0, 1)).filter(fits);
  return {
    starters: [...device.filter(job => !job.subject), ...looks].map(asStarter),
    subjectStarters: device.filter(job => job.subject).map(asStarter),
  };
}

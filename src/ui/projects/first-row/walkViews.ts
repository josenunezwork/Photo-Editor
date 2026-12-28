import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { InspectorPictures } from '@/ui/projects/project-methods-lazy/ProjectMethodInspector';
import type { InspectorViewportCandidate } from '@/ui/projects/project-methods-lazy/ProjectMethodInspectorViewport';
import { walkViewBytes, type WalkViewReply, type WalkViewRequest } from './walkView';

type Inspection = NonNullable<Awaited<ReturnType<InspectorPictures['inspect']>>>;
type Glance = InspectorViewportCandidate;

/** Drafts of 640 px at most, about 1.6 MB each, for the photos around the one on screen. */
const GLANCES = 12;
const GLANCE_BYTES = 640 * 640 * 4;
/** A person who pages quickly passes photos nobody needs made; a new maker starts once a photo has stood this long. */
const SETTLED_MS = 150;

export const createWalkViewWorker = () => new Worker(new URL('./walkView.worker.ts', import.meta.url), { type: 'module' });

export interface WalkViewPorts {
  /** The bytes this look-through may hold: what the project screen's review may hold today. */
  readonly byteLimit: number;
  readonly makeWorker: () => Worker;
  /** The small picture the grid shows, on the result's own plane. */
  readonly readGlance: (ordinal: number) => Promise<Glance | null>;
}

/**
 * The pictures of one look-through. The photo on screen, the next two and the ones before are made in a worker, one
 * at a time, in the order they are asked for, and kept while they are near and fit the limit. A photo the person has
 * left is given up. Until a picture is made its small draft stands in the same place.
 */
export class WalkViews implements InspectorPictures {
  private readonly views = new Map<number, Inspection | null>();
  private readonly glances = new Map<number, Glance | null>();
  private readonly asking = new Map<number, Promise<Glance | null>>();
  private readonly waiting = new Map<number, ((value: Inspection | undefined) => void)[]>();
  private readonly most: number;
  private wanted: readonly number[] = [];
  private around: readonly number[] = [];
  private worker: Worker | null = null;
  private making: number | null = null;
  private start: ReturnType<typeof setTimeout> | undefined;
  private reading = false;
  /** A maker was given up before: the next one waits until the photo has stood a moment. */
  private hurried = false;
  private closed = false;

  constructor(private readonly plan: AutomationJobPlan, private readonly jobId: string, resultPixels: number, private readonly ports: WalkViewPorts) {
    this.most = Math.max(1, Math.floor((ports.byteLimit - GLANCES * GLANCE_BYTES) / walkViewBytes(resultPixels)));
  }

  // The pictures of a result never change under the person, so nothing here asks the screen to draw a photo again.
  readonly subscribe = (): (() => void) => () => undefined;
  readonly snapshot = (): number => 0;
  readonly release = (): void => undefined;
  matches(plan: AutomationJobPlan, jobId: string): boolean { return !this.closed && jobId === this.jobId && plan.projectMethod?.versionJson === this.plan.projectMethod?.versionJson; }

  /** `near` in the order they are needed, the photo on screen first; `around` are those a quick pager may reach. */
  want(near: readonly number[], around: readonly number[]): void {
    if (this.closed) return;
    this.wanted = near.slice(0, this.most);
    this.around = [...new Set([...near, ...around])].slice(0, GLANCES);
    for (const ordinal of this.views.keys()) if (!this.wanted.includes(ordinal)) this.views.delete(ordinal);
    for (const ordinal of this.glances.keys()) if (!this.around.includes(ordinal)) this.glances.delete(ordinal);
    for (const [ordinal, answers] of this.waiting) {
      if (this.wanted.includes(ordinal)) continue;
      this.waiting.delete(ordinal);
      for (const answer of answers) answer(undefined);
    }
    this.make();
    void this.readGlances();
  }

  now(ordinal: number): { readonly inspection?: Inspection; readonly glance?: Glance } {
    return { inspection: this.views.get(ordinal) ?? undefined, glance: this.glances.get(ordinal) ?? undefined };
  }

  glance(ordinal: number): Promise<Glance | null> {
    const known = this.glances.get(ordinal);
    if (known !== undefined) return Promise.resolve(known);
    let asked = this.asking.get(ordinal);
    if (!asked) {
      asked = this.ports.readGlance(ordinal).catch(() => null).then(glance => {
        this.asking.delete(ordinal);
        if (!this.closed && this.around.includes(ordinal)) this.glances.set(ordinal, glance);
        return glance;
      });
      this.asking.set(ordinal, asked);
    }
    return asked;
  }

  inspect(ordinal: number): Promise<Inspection | undefined> {
    const known = this.views.get(ordinal);
    if (known !== undefined || this.closed) return Promise.resolve(known ?? undefined);
    return new Promise(resolve => { this.waiting.set(ordinal, [...this.waiting.get(ordinal) ?? [], resolve]); });
  }

  dispose(): void {
    this.want([], []);
    this.closed = true;
    this.stop();
  }

  private stop(): void {
    clearTimeout(this.start);
    this.start = undefined;
    if (this.worker) this.hurried = true;
    this.worker?.terminate();
    this.worker = null;
    this.making = null;
  }

  private make(): void {
    const next = this.wanted.find(ordinal => !this.views.has(ordinal));
    if (this.making !== null) {
      if (this.making === next || this.wanted.includes(this.making) && next !== this.wanted[0]) return;
      this.stop();
    }
    clearTimeout(this.start);
    this.start = undefined;
    if (next === undefined) return;
    if (this.worker) this.send(this.worker, next);
    else this.start = setTimeout(() => {
      this.start = undefined;
      try { this.worker = this.ports.makeWorker(); } catch { this.finish(next, null); return; }
      this.send(this.worker, next);
    }, this.hurried ? SETTLED_MS : 0);
  }

  private send(worker: Worker, ordinal: number): void {
    this.making = ordinal;
    worker.onmessage = ({ data }: MessageEvent<WalkViewReply>) => {
      this.making = null;
      this.finish(ordinal, data.result && { jobId: this.jobId, ordinal, result: data.result });
    };
    worker.onerror = event => { event.preventDefault(); this.stop(); this.finish(ordinal, null); };
    worker.postMessage({ jobId: this.jobId, ordinal } satisfies WalkViewRequest);
  }

  private finish(ordinal: number, inspection: Inspection | null): void {
    if (this.closed) return;
    if (this.wanted.includes(ordinal)) this.views.set(ordinal, inspection);
    const answers = this.waiting.get(ordinal) ?? [];
    this.waiting.delete(ordinal);
    for (const answer of answers) answer(inspection ?? undefined);
    this.make();
  }

  /** One after another: the nearest first, and only those not left meanwhile. */
  private async readGlances(): Promise<void> {
    if (this.reading) return;
    this.reading = true;
    for (let next; !this.closed && (next = this.around.find(ordinal => !this.glances.has(ordinal))) !== undefined;) await this.glance(next);
    this.reading = false;
  }
}

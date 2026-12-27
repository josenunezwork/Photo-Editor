import { newNodeForPhoto } from '@/lib/effect/patternSize';
import { registerProgramWarmup } from '@/lib/shell/programWarmupRequest';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import { createAdjustmentNode, createNewAdjustmentNode } from '@/engine/ops/registry';
import { OP_PRESETS } from '@/engine/ops/presets';
import { programsForNode, sharedPreviewPrograms, type ProgramRecipe } from '@/engine/ops/programPreparation';
import type { ProgramCache } from './programCache';
import { programDiagnostics } from './programDiagnostics';
import { pollIssuedPrograms, whenIssuedProgramsLinked } from './program';

/** Has the card link what `nodes` need for a picture of this size, all at once, and resolves when it has. A program it refuses is left for the draw to report. */
export async function linkProgramsFor(gl: WebGL2RenderingContext, cache: ProgramCache, nodes: readonly AdjustmentNode[], width: number, height: number, signal?: AbortSignal): Promise<void> {
  for (const node of nodes) for (const { key, fragment } of programsForNode(node, width, height)) cache.warm(key, fragment);
  await whenIssuedProgramsLinked(gl, signal);
}

/** Kept separate from the canvas: no textures, draws, document edits or history writes. */
export class IdleProgramWarmup {
  private readonly urgent = new Map<string, ProgramRecipe>();
  private readonly queue = new Map<string, ProgramRecipe>();
  private readonly requested = new Set<string>();
  private task: number | null = null;
  private taskIsIdle = false;
  private stopped = false;
  private pointerHeld = false;
  private lastInput = -Infinity;
  private pending = false;
  private releaseRequest: (() => void) | null = null;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly cache: ProgramCache,
    private readonly isBusy: () => boolean,
  ) {
    document.addEventListener('pointerdown', this.pointerDown, true);
    document.addEventListener('pointerup', this.pointerUp, true);
    document.addEventListener('pointercancel', this.pointerUp, true);
    document.addEventListener('pointermove', this.pointerMove, true);
    window.addEventListener('blur', this.pointerUp);
    gl.canvas.addEventListener('webglcontextlost', this.contextLost);
    gl.canvas.addEventListener('webglcontextrestored', this.contextRestored);
    this.releaseRequest = registerProgramWarmup(this, () => !this.stopped && !this.gl.isContextLost());
    this.enqueuePriority();
    this.report();
  }

  enqueue(nodes: readonly AdjustmentNode[], width = 1, height = 1): void {
    this.add(nodes, width, height, true);
  }

  private add(nodes: readonly AdjustmentNode[], width: number, height: number, urgent: boolean): void {
    for (const node of nodes) {
      for (const recipe of programsForNode(node, width, height)) {
        if (this.requested.has(recipe.key) && (!urgent || !this.queue.has(recipe.key))) continue;
        this.requested.add(recipe.key);
        if (urgent) { this.queue.delete(recipe.key); this.urgent.set(recipe.key, recipe); }
        else this.queue.set(recipe.key, recipe);
      }
    }
    this.schedule();
  }

  dispose(): void {
    this.stopped = true;
    this.releaseRequest?.();
    this.releaseRequest = null;
    this.cancel();
    this.urgent.clear();
    this.queue.clear();
    document.removeEventListener('pointerdown', this.pointerDown, true);
    document.removeEventListener('pointerup', this.pointerUp, true);
    document.removeEventListener('pointercancel', this.pointerUp, true);
    document.removeEventListener('pointermove', this.pointerMove, true);
    window.removeEventListener('blur', this.pointerUp);
    this.gl.canvas.removeEventListener('webglcontextlost', this.contextLost);
    this.gl.canvas.removeEventListener('webglcontextrestored', this.contextRestored);
  }

  private enqueuePriority(): void {
    const priority: AdjustmentOpType[] = [
      'curves', 'levels', 'hue-saturation', 'selective-color', 'color-balance',
      'color-temperature', 'vibrance', 'exposure', 'brightness-contrast',
      'clarity', 'sharpen', 'gaussian-blur', 'channel-mixer', 'vignette', 'film-grain', 'sepia', 'glow', 'invert-perceptual',
    ];
    // Ask uses an 8px clarity radius and a 1.5px sharpening radius; menus use registry defaults.
    const askClarity = createNewAdjustmentNode('clarity');
    askClarity.params.radius = 8;
    const askSharpen = createNewAdjustmentNode('sharpen');
    askSharpen.params.stdDev = 1.5;
    for (const recipe of sharedPreviewPrograms) {
      this.requested.add(recipe.key);
      this.queue.set(recipe.key, recipe);
    }
    this.add(priority.map((type) => (
      type === 'clarity' ? askClarity
        : type === 'sharpen' ? askSharpen
          : type === 'selective-color' ? createNewAdjustmentNode('selective-color')
            : createAdjustmentNode(type)
    )), 4096, 4096, false);
    this.add([createNewAdjustmentNode('clarity'), createNewAdjustmentNode('sharpen'), createNewAdjustmentNode('selective-color')], 4096, 4096, false);
    this.add(OP_PRESETS.flatMap(preset => preset.nodes.map(entry => ({
      ...createAdjustmentNode(entry.type), params: { ...createAdjustmentNode(entry.type).params, ...entry.params },
    }))), 4096, 4096, false);
    // Common filters not already covered by `priority` or `OP_PRESETS`.
    const largePhoto = { width: 4096, height: 4096 };
    const smoothSkin: AdjustmentNode = { ...newNodeForPhoto('smooth-skin', largePhoto), area: { id: 'warmup', map: [1, 0, 0, 0, 1, 0, 0, 0, 1] } };
    this.add([
      newNodeForPhoto('motion-blur', largePhoto),
      newNodeForPhoto('box-blur', largePhoto),
      newNodeForPhoto('high-pass', largePhoto),
      smoothSkin,
    ], largePhoto.width, largePhoto.height, false);
  }

  private readonly pointerDown = () => { this.pointerHeld = true; this.lastInput = performance.now(); };
  private readonly pointerUp = () => { this.pointerHeld = false; this.lastInput = performance.now(); this.schedule(); };
  private readonly pointerMove = () => { this.lastInput = performance.now(); };
  private readonly contextLost = () => {
    this.cancel();
    this.cache.clear();
    this.urgent.clear();
    this.queue.clear();
    this.requested.clear();
    this.pending = false;
    this.report();
  };
  private readonly contextRestored = () => { if (!this.stopped) this.enqueuePriority(); };

  private cancel(): void {
    if (this.task !== null) {
      if (this.taskIsIdle) window.cancelIdleCallback(this.task);
      else window.clearTimeout(this.task);
    }
    this.task = null;
  }

  private schedule(): void {
    if (this.stopped || this.task !== null || this.gl.isContextLost() || (!this.urgent.size && !this.queue.size && !this.pending)) return;
    this.taskIsIdle = typeof window.requestIdleCallback === 'function';
    this.task = this.taskIsIdle
      ? window.requestIdleCallback(this.run, { timeout: 1000 })
      : window.setTimeout(() => this.run({ didTimeout: true, timeRemaining: () => 0 }), 32);
  }

  private report(): void {
    if (import.meta.env.DEV && programDiagnostics.enabled) {
      programDiagnostics.warmup = { queued: this.urgent.size + this.queue.size, pending: this.pending, programs: this.cache.states() };
    }
  }

  private readonly run = (deadline: Pick<IdleDeadline, 'didTimeout' | 'timeRemaining'>): void => {
    this.task = null;
    if (this.stopped || this.gl.isContextLost()) return;
    if (this.pointerHeld || performance.now() - this.lastInput < 150 || this.isBusy()) { this.schedule(); return; }
    // Built-in programs issued without a link check settle here once their parallel link is done.
    this.pending = this.cache.poll() || pollIssuedPrograms(this.gl) > 0;
    let count = 0;
    for (const source of [this.urgent, this.queue]) {
      for (const [key, recipe] of source) {
        if (count >= 2 || (deadline.timeRemaining() < 2 && (!deadline.didTimeout || count > 0))) break;
        if (this.isBusy() || this.gl.isContextLost()) break;
        source.delete(key);
        const admitted = this.cache.warm(key, recipe.fragment);
        this.pending ||= admitted;
        count += 1;
      }
    }
    this.schedule();
    this.report();
  };
}

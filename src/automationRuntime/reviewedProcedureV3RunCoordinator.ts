import { useSyncExternalStore } from 'react';

/**
 * Same-tab authority for a Reviewed Procedure run. This deliberately owns no
 * document, History object, role authority, or canvas capability: those stay
 * private in the V3 workspace. The coordinator only retains the lifecycle
 * fence needed to prevent a remount from acquiring a second run while an
 * unmounted run is still settling a proven native publication.
 */
export type ReviewedProcedureV3RunPresentation = Readonly<{
  phase: 'idle' | 'running' | 'settling' | 'recovery-required' | 'quarantined';
  generation: number;
}>;

export interface ReviewedProcedureV3RunLease {
  readonly generation: number;
  isActive(): boolean;
  /** Called synchronously by the exact command witness. */
  onExactPublication(): void;
  /** Detach presentation, abort, and retain authority through settlement. */
  detach(): void;
  /** Called by the private workspace only after its exact settlement/revert proof. */
  settle(outcome: 'idle' | 'recovery-required' | 'quarantined'): void;
  release(): void;
}

type Listener = () => void;
export type ReviewedProcedureV3RecoveryOutcome = 'reverted' | 'quarantined';
type RecoveryHandler = () => Promise<ReviewedProcedureV3RecoveryOutcome>;
const idle: ReviewedProcedureV3RunPresentation = Object.freeze({ phase: 'idle', generation: 0 });

export class ReviewedProcedureV3RunCoordinator {
  private current: ReviewedProcedureV3RunLease | null = null;
  private snapshot: ReviewedProcedureV3RunPresentation = idle;
  private generation = 0;
  private listeners = new Set<Listener>();
  private recovery: { generation: number; handler: RecoveryHandler } | null = null;
  private recoveryFinalizer: { generation: number; finalize: () => boolean } | null = null;
  private recoveryInFlight = false;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = (): ReviewedProcedureV3RunPresentation => this.snapshot;
  private publish(phase: ReviewedProcedureV3RunPresentation['phase'], generation = this.generation): void {
    this.snapshot = Object.freeze({ phase, generation });
    this.listeners.forEach((listener) => listener());
  }

  acquire(abort: () => void): ReviewedProcedureV3RunLease | null {
    if (this.current || this.snapshot.phase !== 'idle') return null;
    const generation = ++this.generation;
    let released = false;
    let quarantined = false;
    let detached = false;
    let published = false;
    const releaseToIdle = (): boolean => {
      if (released || quarantined || this.current !== lease || this.snapshot.phase === 'quarantined') return false;
      released = true;
      this.current = null;
      this.recovery = null;
      this.recoveryFinalizer = null;
      this.publish('idle', generation);
      return true;
    };
    // Annotated (not inferred) because every method below closes over `lease`
    // itself; the annotation is what breaks that circular inference.
    const lease: ReviewedProcedureV3RunLease = Object.freeze({
      generation,
      isActive: () => !released && !quarantined && this.current === lease,
      onExactPublication: () => {
        if (!released && !quarantined && this.current === lease) {
          published = true;
          this.publish('settling', generation);
        }
      },
      detach: () => {
        if (released || quarantined || this.current !== lease) return;
        detached = true;
        abort();
        this.publish(published ? 'settling' : 'running', generation);
      },
      settle: (outcome: 'idle' | 'recovery-required' | 'quarantined') => {
        if (released || quarantined || this.current !== lease) return;
        if (outcome === 'quarantined') {
          quarantined = true;
          this.recovery = null;
          this.recoveryFinalizer = null;
          this.publish('quarantined', generation);
          return;
        }
        if (outcome === 'idle') {
          // Once exact publication survived a detach, only the installed
          // exact recovery handler may release its retained generation.
          // Pre-publication detached aborts still have no native edit to
          // recover and can settle normally.
          if (detached && published) return;
          releaseToIdle();
          return;
        }
        this.publish(outcome, generation);
      },
      release: () => {
        if (released || quarantined || this.current !== lease) return;
        // A mounted workspace calls release only after its interpreter has
        // completed all successor/digest settlement. A detached run instead
        // needs an explicit recovery proof; otherwise a remount could acquire
        // during the old generation's final continuation.
        if (detached) return;
        releaseToIdle();
      },
    });
    this.current = lease;
    this.recoveryFinalizer = { generation, finalize: releaseToIdle };
    this.publish('running', generation);
    return lease;
  }

  /** This private path is reachable only after the installed handler proves a revert. */
  private finalizeRecoveredRun(recovery: { generation: number; handler: RecoveryHandler }): boolean {
    const finalizer = this.recoveryFinalizer;
    if (
      !finalizer ||
      finalizer.generation !== recovery.generation ||
      !this.current ||
      this.current.generation !== recovery.generation ||
      this.recovery !== recovery ||
      this.snapshot.phase !== 'recovery-required'
    ) return false;
    return finalizer.finalize();
  }

  installRecovery(generation: number, handler: RecoveryHandler): boolean {
    if (!this.current || this.current.generation !== generation || this.snapshot.phase !== 'recovery-required') return false;
    this.recovery = { generation, handler };
    return true;
  }
  async revertRecovery(): Promise<ReviewedProcedureV3RecoveryOutcome | 'unavailable'> {
    const recovery = this.recovery;
    if (this.recoveryInFlight || !recovery || !this.current || this.current.generation !== recovery.generation || this.snapshot.phase !== 'recovery-required') return 'unavailable';
    this.recoveryInFlight = true;
    try {
      const outcome = await recovery.handler();
      // The handler can yield while a different terminal path quarantines this
      // generation. Never settle a newer/currently changed lease on return.
      if (!this.current || this.current.generation !== recovery.generation || this.recovery !== recovery || this.snapshot.phase !== 'recovery-required') return 'unavailable';
      if (outcome === 'reverted') {
        if (!this.finalizeRecoveredRun(recovery)) return 'unavailable';
      } else this.quarantine(recovery.generation);
      return outcome;
    } catch {
      if (this.current?.generation === recovery.generation && this.recovery === recovery) this.quarantine(recovery.generation);
      return 'quarantined';
    } finally {
      this.recoveryInFlight = false;
    }
  }
  quarantine(generation: number): boolean {
    if (!this.current || this.current.generation !== generation) return false;
    this.recovery = null;
    this.current.settle('quarantined');
    return true;
  }
}

/** Local-only singleton. Import it only through the local Agent Run graph. */
export const reviewedProcedureV3RunCoordinator = new ReviewedProcedureV3RunCoordinator();

export function useReviewedProcedureV3RunPresentation(): ReviewedProcedureV3RunPresentation {
  return useSyncExternalStore(
    reviewedProcedureV3RunCoordinator.subscribe,
    reviewedProcedureV3RunCoordinator.getSnapshot,
    reviewedProcedureV3RunCoordinator.getSnapshot,
  );
}

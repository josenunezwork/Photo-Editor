import { vi } from 'vitest';
import type { methodJobTestSetup } from './projectMethodTestFixtures';
import type {
  ProjectMethodWorkerConfig, ProjectMethodWorkerOutcome, ProjectMethodWorkerRequest, ProjectMethodWorkerResponse,
} from './projectMethodBatchProtocol';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItemWithContext } from './projectMethodPrepareItem';
import { projectMethodSource } from './projectMethodTypes';

/**
 * Makes `runProjectMethodJob` take the worker path (`applyProjectMethodItems`) with stand-in workers. Each prepare
 * task runs the worker's own prepare step on the setup's photo and replies as `projectMethodBatch.worker.ts` does,
 * through the pool's real messages. Returns every configuration the pool sent.
 */
export function standInProjectMethodWorkers(s: Awaited<ReturnType<typeof methodJobTestSetup>>): ProjectMethodWorkerConfig[] {
  const configs: ProjectMethodWorkerConfig[] = [];
  class StandInWorker {
    onmessage: ((event: MessageEvent<ProjectMethodWorkerResponse>) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessageerror: (() => void) | null = null;
    private config: ProjectMethodWorkerConfig | null = null;
    terminate() {}
    private emit(data: ProjectMethodWorkerResponse) { this.onmessage?.({ data } as MessageEvent<ProjectMethodWorkerResponse>); }
    postMessage(message: ProjectMethodWorkerRequest) {
      if (message.kind === 'configure') { this.config = message.config; configs.push(message.config); return; }
      if (message.kind !== 'task' || message.task.kind !== 'prepare') return;
      const { id, task } = message;
      const config = this.config!;
      void (async (): Promise<ProjectMethodWorkerOutcome> => {
        const { scope, version, proof } = await readProjectMethodPlan(config.plan);
        const target = scope.targets[task.ordinal]!;
        const { prepared, context } = await prepareProjectMethodItemWithContext({ source: s.sources[task.ordinal]!,
          expected: projectMethodSource(target), definition: version.definition, parameters: proof.parameters,
          markSet: config.markSet, assertActive: () => undefined }, config.photoContext === true);
        this.emit({ kind: 'ports-done', id });
        if (prepared.kind === 'skip') return context ? { ...prepared, context } : prepared;
        if (prepared.kind !== 'passed') return prepared;
        const record = await createMethodCandidateRecord(config.jobId, task.ordinal, prepared.result, undefined,
          projectMethodTargetHead(target));
        return { kind: 'candidate', record, ...(context ? { context } : {}) };
      })().then(result => this.emit({ kind: 'result', id, result }),
        (error: unknown) => this.emit({ kind: 'failed', id, error: error instanceof Error ? error.message : 'failed' }));
    }
  }
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  vi.stubGlobal('Worker', StandInWorker);
  vi.stubGlobal('OffscreenCanvas', class {});
  return configs;
}

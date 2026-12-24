/**
 * The part of Ask's set controller the group run drives. The group run adds no sender: it reaches the image engine
 * only through this set's own `startEngine`, and `correctEnginePhoto` for one more round on the first photo's open
 * task, under the set's one assignment, spending limit and consent key.
 */
import type { useAskSetController } from '@/ui/automation/agentRun/creative/partner/useAskSetController';

type Controller = ReturnType<typeof useAskSetController>;

export type GroupEngineSetPort = Pick<Controller, 'toggleSkipTile' | 'startEngine' | 'stop' | 'inspectTile100' | 'correctEnginePhoto' | 'enginePress' | 'enginePhotoGone' | 'enginePhotoAsShown' | 'requeueEngineTile'>
  & { readonly view: Pick<Controller['view'], 'setKey' | 'tiles' | 'engineRunning' | 'engineSpend' | 'projectId'> };

/** Where the group run reports what it sent and spent. Fire-and-forget: a sink must not throw or block a send. */
export interface GroupEngineSendSink {
  sent(input: {
    readonly projectId: string;
    readonly refId: string;
    readonly jobId: string;
    readonly approvalDigest: string;
    readonly sentTo: string;
    readonly whole: boolean;
    readonly first: boolean;
  }): void;
  spent(input: {
    readonly projectId: string;
    readonly jobId: string;
    readonly approvalDigest: string;
    readonly settledMicros: number;
    readonly limitMicros: number;
    readonly photos: number;
    readonly ended: 'done' | 'stopped';
  }): void;
}

export const NO_GROUP_ENGINE_SEND_SINK: GroupEngineSendSink = Object.freeze({
  sent: () => undefined,
  spent: () => undefined,
});

import type { PartQueryResolver } from '@/lib/automation/generalImage/layerProgramGrounding';
import type { DeriveChecksFn, NextRepairFn, PartAtlas, RankCropsFn, ResolveMatteFn, ReviewDraftFn, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import type { createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageDeliveryGateResult, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import type { GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';
import type { ProgramMemoryStore } from '@/lib/automation/generalImage/roleProgramMemory';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import type { PhotoPeopleCheck } from './generalImageLocalGeometry';
import type { GeneralImageDeliveryGateContext } from './generalImageWorkerDeliveryGate';

export interface GeneralImageTaskControllerOptions {
  readonly now?: () => number;
  readonly createTaskId?: () => string;
  readonly createPreview?: typeof createGeneralImagePreview;
  /**
   * Offers a placed graphic to the paid print (sources/graphicPrintSource.ts). On unless set to false: with false a
   * graphic is placed on the device only, and nothing about it is sent or charged. While on, a turn started with an
   * attachment the person approved for sending declares one more paid image call (the print's single retry) and its
   * paid control shows that before the person agrees; every other turn is a one-call turn exactly as with false.
   */
  readonly paidGraphicPrint?: boolean;
  /**
   * The near-miss second paid call (draft ADR w7-nearmiss). 'auto' declares one more regional call slot for a turn
   * begun by Start, shown in the Start control ("up to 2 tries") before the person agrees, that only a paid
   * removal's second try can take: the near-miss call on a small leftover, or a second draft when the first patch was
   * refused or lost (draft ADR eng-secondtry). Absent or 'off' declares none, and the flow never
   * sends it. Set it only where every control that starts a turn words it from the same routes
   * (`GENERAL_IMAGE_SCREEN_PAID_ROUTES`, paidActionDisclosure.ts): the screens and the CLI live task set it.
   */
  readonly nearMissSecondPaid?: 'auto' | 'off';
  /**
   * `start` declares no extra paid call slot: the turn was begun from a place that showed no paid line of its own (Ask's
   * composer after a Keep). Every later turn of the controller is recorded as its controls word it (the routes above).
   */
  readonly oneCallStart?: boolean;
  /** Local batch callers retain the same source-bound operation the canvas replays on Keep. */
  readonly onRetainedFrame?: (pixels: GeneralImagePixels, frame: GeneralImageRetainedFrame) => void;
  /** Per-task model-call cap for experiments (safe integer 8..48); absent means GENERAL_IMAGE_LIMITS.maxModelCalls. */
  readonly maxModelCalls?: number;
  /** Optional per-task wall deadline in ms (default GENERAL_IMAGE_LIMITS.taskTimeoutMs; bench runs may extend it). */
  readonly taskTimeoutMs?: number;
  /** Interval between worker spend-ledger polls while stopped holds are settling (default 250ms). */
  readonly spendLedgerPollMs?: number;
  /** Delivery gate policy (person identity and host checks). */
  readonly deliveryPolicy?: Readonly<{
    bestEffort?: boolean;
    relaxedAccept?: boolean;
    gateVetoesAccept?: boolean;
    gate?: (
      candidate: GeneralImageCandidate,
      context?: GeneralImageDeliveryGateContext,
    ) => GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>;
  }>;
  readonly includeLocalVariants?: boolean;
  /** Lets a new cut-out give back the backdrop it still holds, on photos without people. Without it the cut-out stays. */
  readonly showsPeople?: PhotoPeopleCheck;
  /**
   * Gives the page a turn right after a draft is staged, before its alternatives and checks run in the same flow, so the
   * draft is painted on the photo instead of waiting behind them in one long main-thread task. The screen passes it;
   * batch and test callers leave it out and run straight through.
   */
  readonly yieldAfterDraft?: () => Promise<unknown>;
  /** Single-photo Ask can ask the person when a shared review cannot represent the choices. */
  readonly allowSharedGroundingQuestion?: boolean;
  readonly upscale?: GeneralImageUpscaler;
  readonly programMemory?: ProgramMemoryStore;
  readonly programMemoryForProject?: (projectId: string | null) => ProgramMemoryStore | undefined;
  /** Injectable frozen contract hooks for LayerProgram flow (real modules or test doubles). */
  readonly layerProgramHooks?: Readonly<{
    readonly resolveMatte?: ResolveMatteFn;
    readonly runSource?: RunSourceFn;
    readonly groundQuery?: PartQueryResolver;
    readonly review?: ReviewDraftFn;
    readonly deriveChecks?: DeriveChecksFn;
    readonly rankCrops?: RankCropsFn;
    readonly nextRepair?: NextRepairFn;
    readonly buildSceneAndAtlas?: (
      source: GeneralImageAsset,
      nativeSize: Readonly<{ width: number; height: number }>,
    ) => Promise<Readonly<{ scene: LayerProgramWireScene; atlas: PartAtlas; sceneModel?: SceneModel }>>
      | Readonly<{ scene: LayerProgramWireScene; atlas: PartAtlas; sceneModel?: SceneModel }>;
    readonly personMask?: Uint8Array | null;
  }>;
}

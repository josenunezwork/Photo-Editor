export {
  SourceUnavailableError,
  clampCropToMatte,
  describeSourceKind,
  sourceChangesAlpha,
  type SourceExecutionContext,
  type SourcePlugin,
  type WorkerRecolorRequest,
  type WorkerMarkRemovalRequest,
  type WorkerDonorInpaintRequest,
  type WorkerLamaInpaintRequest,
  type WorkerGroundCompositeRequest,
  type GenerativeSourceRequest,
} from './types';
export { fillSourcePlugin, fillMatchRing } from './fillSource';
export { assetSourcePlugin } from './assetSource';
export { opSourcePlugin } from './opSource';
export { inpaintSourcePlugin, runDeviceDonorInpaint } from './inpaintSource';
export { generativeSourcePlugin } from './generativeSource';
export {
  SourceRegistry,
  DEFAULT_SOURCE_PLUGINS,
  defaultSourceRegistry,
  runSourceWithContext,
  runSource,
} from './runSource';
export {
  COMPETITION_KIND_CALIBRATION,
  classifyCompetitionKind,
  isCompetitionEnabledForKind,
  isOnDeviceSource,
  proposeLayerCandidates,
  proposeLayerCandidatesPruned,
  pruneCandidatesByPrior,
  rankLayerCompetitionFinalists,
  rastersIdenticalInRoi,
  runLayerCompetition,
  selectGeneratedOverLocalDraft,
  type CompeteGeneratedWithLocalInput,
  type CompetitionKindCalibrationEntry,
  type LayerCompetitionConfig,
  type LayerCompetitionFinalists,
  type LayerCompetitionResult,
  type ProposeCandidatesOptions,
  type PrunedLayerCandidates,
  type ProposedLayerCandidate,
  type RefusedLayerCandidate,
  type RenderedLayerCandidate,
} from './compete';
export {
  evaluateGeneratedVsLocalDraft,
  GENERATED_SELECTION_MIN_IMPROVEMENT,
  MARK_CONTOUR_LIMIT,
  measureRegionGrainSigma,
  measureRetainedMarkContour,
  measureSymmetricBoundarySeam,
  REMOVAL_SELECTION_MIN_IMPROVEMENT,
  type EvaluateGeneratedVsLocalInput,
  type GeneratedDraftTaskKind,
  type GeneratedSelectionRejectReason,
  type GeneratedVsLocalSelection,
  type TruthFreeDraftSignals,
} from './generatedDraftSelection';
export {
  evaluateRemovalFloorTrigger,
  measureRemovalFloorSignals,
  type RemovalFloorSignals,
  type RemovalFloorTriggerDecision,
  type RemovalFloorTriggerInput,
  type RemovalFloorTriggerReason,
} from './removalFloorTrigger';

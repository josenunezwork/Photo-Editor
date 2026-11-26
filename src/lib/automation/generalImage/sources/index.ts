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
  runLayerCompetition,
  type CompetitionKindCalibrationEntry,
  type LayerCompetitionConfig,
  type LayerCompetitionResult,
  type ProposeCandidatesOptions,
  type ProposedLayerCandidate,
  type RefusedLayerCandidate,
  type RenderedLayerCandidate,
} from './compete';

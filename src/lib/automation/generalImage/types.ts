/** Inert task data crosses compute and model boundaries; only the canvas host publishes pixels. */
export const GENERAL_IMAGE_PROTOCOL = 'general-image-v1' as const;
export const GENERAL_IMAGE_LIMITS = Object.freeze({ maxPixels: 4_194_304, maxAssets: 8, maxTotalPixels: 8_388_608, maxProgramCharacters: 32_768, maxGoalCharacters: 4000, maxTurns: 16, maxExperiments: 8, maxModelCalls: 24, maxCandidates: 6, experimentTimeoutMs: 30_000, taskTimeoutMs: 600_000, maxHistory: 32 });
export type GeneralImageAssetRole = 'source' | 'reference' | 'mask';
export interface GeneralImagePixels { readonly width: number; readonly height: number; readonly rgbaBase64: string }
export interface GeneralImageAsset extends GeneralImagePixels { readonly id: string; readonly name: string; readonly role: GeneralImageAssetRole }
export interface GeneralImageAssetInfo { readonly id: string; readonly name: string; readonly role: GeneralImageAssetRole; readonly width: number; readonly height: number }
export interface GeneralImagePreview { readonly assetId: string; readonly role: 'source' | 'reference' | 'candidate'; readonly dataUrl: string; readonly width: number; readonly height: number }
export interface GeneralImageMeasurement { readonly changedPixels: number; readonly totalPixels: number; readonly meanAbsoluteDelta: number; readonly maxOutsideMaskDelta: number | null; readonly opaquePixels: number }
export interface GeneralImageJournalEntry { readonly sequence: number; readonly stage: 'plan' | 'experiment' | 'review' | 'question' | 'failure' | 'publish'; readonly summary: string; readonly candidateId?: string; readonly measurement?: GeneralImageMeasurement }
export interface GeneralImageModelRequest {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly taskId: string;
  readonly role: 'planner' | 'critic';
  readonly goal: string;
  readonly assets: readonly GeneralImageAssetInfo[];
  readonly journal: readonly GeneralImageJournalEntry[];
  readonly previews: readonly GeneralImagePreview[];
  readonly feedback: string;
  readonly remainingExperiments: number;
  readonly imageServicesAllowed: boolean;
  readonly maxImageCostMicros: number;
}
export type GeneralImageProposal =
  | Readonly<{ kind: 'experiment'; program: string; explanation: string }>
  | Readonly<{ kind: 'image-edit'; prompt: string; sourceAssetId: string; maskAssetId: string | null; explanation: string }>
  | Readonly<{ kind: 'question'; question: string; options: readonly string[] }>
  | Readonly<{ kind: 'finish'; outcome: 'complete' | 'partial' | 'unsupported'; summary: string; unmet: readonly string[] }>
  | Readonly<{ kind: 'critique'; verdict: 'accept' | 'revise' | 'reject'; summary: string; issues: readonly string[] }>;
export interface GeneralImageExperimentRequest { readonly version: typeof GENERAL_IMAGE_PROTOCOL; readonly taskId: string; readonly program: string; readonly assets: readonly GeneralImageAsset[] }
export interface GeneralImageExperimentResult { readonly pixels: GeneralImagePixels; readonly summary: string; readonly measurements: Readonly<Record<string, number>> }
export interface GeneralImageServiceRequest { readonly version: typeof GENERAL_IMAGE_PROTOCOL; readonly taskId: string; readonly prompt: string; readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null; readonly maxCostMicros: number }
export interface GeneralImageServiceResult extends GeneralImageExperimentResult { readonly chargedMicros: number; readonly costStatus: 'upper-bound' | 'reported' }
export interface GeneralImageWorkerStatus { readonly version: typeof GENERAL_IMAGE_PROTOCOL; readonly workerId: string; readonly runtime: 'ready' | 'unavailable'; readonly provider: string; readonly model: string; readonly providerReady: boolean; readonly imageService: Readonly<{ provider: string; model: string; maxCostMicrosPerCall: number }> | null }
export interface GeneralImageWorkerPort {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal): Promise<GeneralImageProposal>;
  experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentResult>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
  cancel(taskId: string): Promise<void>;
}
export interface GeneralImageSourceBinding { readonly documentId: string; readonly revision: number; readonly generation: number }
export interface GeneralImageCapture { readonly binding: GeneralImageSourceBinding; readonly asset: GeneralImageAsset }
export type GeneralImagePublication = Readonly<{ status: 'published'; historyEntryId: string; binding: GeneralImageSourceBinding }> | Readonly<{ status: 'stale' | 'cancelled' | 'invalid' | 'unavailable' | 'failed' | 'uncertain' }>;
export interface GeneralImageCanvasPort {
  capture(signal: AbortSignal): Promise<GeneralImageCapture | null>;
  publish(input: Readonly<{ binding: GeneralImageSourceBinding; pixels: GeneralImagePixels; name: string; signal: AbortSignal }>): Promise<GeneralImagePublication>;
}
export interface GeneralImageCandidate { readonly id: string; readonly pixels: GeneralImagePixels; readonly summary: string; readonly measurement: GeneralImageMeasurement; readonly review: 'pending' | 'accepted' | 'revise' | 'rejected'; readonly reviewSummary: string }
export interface GeneralImageTaskInput { readonly goal: string; readonly assets: readonly GeneralImageAsset[]; readonly binding: GeneralImageSourceBinding | null; readonly sharePreviews: boolean; readonly maxImageCostMicros: number }
export type GeneralImageTaskPhase = 'idle' | 'planning' | 'experimenting' | 'reviewing' | 'needs-input' | 'ready' | 'partial' | 'unsupported' | 'stopped' | 'failed' | 'publishing' | 'published';
export interface GeneralImageTaskView { readonly taskId: string | null; readonly phase: GeneralImageTaskPhase; readonly goal: string; readonly journal: readonly GeneralImageJournalEntry[]; readonly candidates: readonly GeneralImageCandidate[]; readonly selectedCandidateId: string | null; readonly question: Readonly<{ text: string; options: readonly string[] }> | null; readonly summary: string; readonly unmet: readonly string[]; readonly experiments: number; readonly modelCalls: number; readonly imageCostMicros: number; readonly error: string | null }
export interface GeneralImageTaskController { getSnapshot(): GeneralImageTaskView; subscribe(listener: () => void): () => void; start(input: GeneralImageTaskInput): Promise<void>; answer(text: string): Promise<void>; correct(text: string): Promise<void>; selectCandidate(id: string): void; keep(): Promise<GeneralImagePublication>; stop(): void; dispose(): void }

export { AutomationBridge } from './AutomationBridge';
export type {
  AutomationLibraryDocumentSummary,
  AutomationLibraryProjectSummary,
  AutomationRecentFileSummary,
  GimpshopAutomationApi,
} from './AutomationBridge';
export {
  AUTOMATION_JOBS_LAUNCHER_BASE_CLASS,
  AutomationWorkspaceHost,
  automationJobsFocusAttentionForSource,
  automationJobsLauncherPositionClass,
  automationJobsLauncherSummary,
} from './AutomationWorkspaceHost';
export type { AutomationJobsLauncherSummary } from './AutomationWorkspaceHost';
export {
  AutomationJobCoordinatorProvider,
  automationJobRunnerMessage,
  persistJobControlWithResumeLock,
  preflightProjectBatchSources,
  queryOnlyReadPermission,
  runReviewedProjectAiTreatmentCanary,
  runtimeWhenExecutionAvailable,
  submitReviewedProjectBatch,
  useAutomationJobCoordinator,
} from './AutomationJobCoordinatorProvider';
export type {
  AutomationJobCoordinatorContextValue,
  AutomationJobRunnerState,
  ProjectAiTreatmentCanaryDeps,
  ProjectAiTreatmentCanaryRequest,
  ProjectAutomationSubmitOptions,
  SubmitReviewedProjectBatchDeps,
} from './AutomationJobCoordinatorProvider';
export { useAutomationRuntime } from './useAutomationRuntime';
export type { AutomationRuntime } from '@/lib/automation/recipe/runtime';

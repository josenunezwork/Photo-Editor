/** Code that does a project's work, stored just after the install: a part of `BACKGROUND_FEATURE_SOURCE_PATHS` in `chunk-policy.ts`. */
export const PROJECT_WORK_SOURCE_PATHS = {
  // Runs a project's jobs. `AutomationRoot` loads it on every visit; the screens that start a job are stored later too.
  'menu-rare-job-runner': [
    'src/automationRuntime/AutomationJobCoordinatorProvider.tsx',
    'src/automationRuntime/agentProjectLookRolloutController.ts',
    'src/automationRuntime/automationJobNotifications.ts',
    'src/automationRuntime/useAutomationRuntime.ts',
    'src/lib/automation/agent/agentAdjustment.ts',
    'src/lib/automation/agent/agentEffect.ts',
    'src/lib/automation/agent/project/agentProjectLookGrant.ts',
    'src/lib/automation/project/aiTreatmentCanary.ts',
    'src/lib/automation/project/aiTreatmentPlan.ts',
    'src/lib/automation/project/jobs/adaptiveCanary.ts',
    'src/lib/automation/project/jobs/coordinator.ts',
    'src/lib/automation/project/jobs/creativeSeriesRuntimeCopy.ts',
    'src/lib/automation/project/jobs/projectBatchExecutor.ts',
    'src/lib/automation/project/jobs/projectBatchPlan.ts',
    'src/lib/automation/provider/providerDefaults.ts',
    'src/lib/automation/recipe/bridge.ts',
    'src/lib/automation/recipe/commandManifest.ts',
    'src/lib/automation/recipe/historyRecipeDigest.ts',
    'src/lib/automation/recipe/mintedSteps.ts',
    'src/lib/automation/recipe/projectRecipeOutputCopy.ts',
    'src/lib/automation/recipe/runtime.ts',
    'src/ui/automation/applyRecordedSteps/projectAutomationModel.ts',
    'src/ui/automation/shared/recordedStepLabel.ts',
    'src/ui/projects/away/quitMarker.ts',
    'src/ui/projects/away/steadyTimer.ts',
  ],
  // Not with the runner: a visit that runs no job would load what it imports.
  'menu-rare-job-result': ['src/ui/projects/retainProjectBatchResult.ts'],
} as const;

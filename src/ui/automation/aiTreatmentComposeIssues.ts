export type AiTreatmentComposeIssueKind =
  | "compose-error"
  | "planning-recovery"
  | "capability-gap"
  | "unsafe-goal"
  | "missing-original"
  | "missing-desired"
  | "duplicate-local-examples"
  | "goal"
  | "photos"
  | "choose-preview-photo"
  | "open-or-readd-preview-photo"
  | "planning-quality"
  | "connection-checking"
  | "connection"
  | "preview"
  | "consent";

export interface AiTreatmentComposeIssue {
  readonly actionLabel: string;
  readonly kind: AiTreatmentComposeIssueKind;
  readonly message: string;
}

export interface AiTreatmentComposeIssueInput {
  readonly companionReady: boolean;
  readonly connectionChecking: boolean;
  readonly hasCapabilityGap: boolean;
  readonly hasComposeError: boolean;
  readonly hasConsent: boolean;
  readonly exampleIssue: AiTreatmentExampleIssue;
  readonly hasGoal: boolean;
  readonly hasPlanningRecovery: boolean;
  readonly hasPreviewableSelectedPhoto: boolean;
  readonly hasAdvertisedPlanningRoute: boolean;
  readonly hasSelectedPhoto: boolean;
  readonly isExampleMode: boolean;
  readonly planningRouteAvailable: boolean;
  readonly previewsReady: boolean;
  readonly representativePreviewAvailable: boolean;
  readonly unsafeGoalMessage: string | null;
}

export type AiTreatmentExampleIssue =
  | "none"
  | "missing-original"
  | "missing-desired"
  | "duplicate-local";

export function aiTreatmentExampleIssue(input: {
  readonly hasDesiredSource: boolean;
  readonly hasDuplicateLocalUploads: boolean;
  readonly hasOriginalSource: boolean;
}): AiTreatmentExampleIssue {
  if (!input.hasOriginalSource) return "missing-original";
  if (!input.hasDesiredSource) return "missing-desired";
  return input.hasDuplicateLocalUploads ? "duplicate-local" : "none";
}

const issue = (
  kind: AiTreatmentComposeIssueKind,
  actionLabel: string,
  message: string,
): AiTreatmentComposeIssue => ({ actionLabel, kind, message });

/**
 * One typed, ordered source for both blocking and next-step guidance. UI copy
 * is deliberately data, never the decision key.
 */
export function aiTreatmentComposeIssues(
  input: AiTreatmentComposeIssueInput,
): readonly AiTreatmentComposeIssue[] {
  if (input.hasComposeError)
    return [issue("compose-error", "Review Issue", "Review the current compose issue before continuing.")];
  if (input.hasPlanningRecovery)
    return [issue("planning-recovery", "Review Recovery", "Review the current planning recovery guidance before continuing.")];
  if (input.hasCapabilityGap)
    return [issue("capability-gap", "Review Compatible Options", "Review the compatible treatment options before continuing.")];
  if (input.unsafeGoalMessage)
    return [issue("unsafe-goal", "Revise Goal", input.unsafeGoalMessage)];

  if (input.connectionChecking)
    return [issue("connection-checking", "Wait for Connection Check", "Wait for the local connection check to finish before planning.")];

  const issues: AiTreatmentComposeIssue[] = [];
  if (input.isExampleMode && input.exampleIssue !== "none") {
    const exampleIssues: Record<Exclude<AiTreatmentExampleIssue, "none">, AiTreatmentComposeIssue> = {
      "missing-original": issue("missing-original", "Add Original", "Add an Original example."),
      "missing-desired": issue("missing-desired", "Add Desired Result", "Add a Desired Result example."),
      "duplicate-local": issue("duplicate-local-examples", "Replace Desired Result", "Original and Desired Result must be different images."),
    };
    issues.push(exampleIssues[input.exampleIssue]);
  }
  if (!input.isExampleMode && !input.hasGoal)
    issues.push(issue("goal", "Describe Outcome", "Describe the outcome you want."));
  if (!input.hasSelectedPhoto)
    issues.push(issue("photos", "Choose Photos", "Choose at least one photo to process."));
  else if (!input.representativePreviewAvailable)
    issues.push(
      input.hasPreviewableSelectedPhoto
        ? issue("choose-preview-photo", "Choose Test Photo", "Choose a selected photo with a saved local preview for planning.")
        : issue("open-or-readd-preview-photo", "Review Photos", "Open and re-add a selected photo to create a saved local preview before planning."),
    );
  if (input.companionReady && input.hasAdvertisedPlanningRoute && !input.planningRouteAvailable)
    issues.push(issue("planning-quality", "Choose Planning Quality", "Choose an available Planning Quality before planning."));
  else if (!input.companionReady || !input.hasAdvertisedPlanningRoute)
    issues.push(issue("connection", "Recheck Connection", "Connection status did not provide an available Planning Quality. Recheck the Local Gemini companion connection before planning."));
  if (input.representativePreviewAvailable && !input.previewsReady)
    issues.push(issue("preview", "Review Exact Preview", "Review the exact low-resolution preview before consent."));
  if (input.previewsReady && !input.hasConsent)
    issues.push(issue("consent", "Review Consent", "Review and confirm preview consent before planning."));
  return issues;
}

export function aiTreatmentGenerationBlockerCopy(
  issues: readonly AiTreatmentComposeIssue[],
): string[] {
  return issues.map((current) => current.message);
}

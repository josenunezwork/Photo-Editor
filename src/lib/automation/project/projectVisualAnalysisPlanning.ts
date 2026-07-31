/**
 * Provider-neutral, read-only contract for the first pass of a large-project
 * visual analysis.  The provider sees an already-prepared visual overview
 * outside this module.  It may only say whether that overview is enough or
 * ask for a bounded set of opaque detail tiles; it cannot select targets,
 * describe pixels, or author any work.
 */
import {
  inspectPlanningGoalSafety,
  PLANNING_GOAL_MAX_LENGTH,
} from "../core/planningGoalSafety";

export const PROJECT_VISUAL_ANALYSIS_TOOL_NAME =
  "gimpshop_submit_project_visual_analysis" as const;
export const PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_TOKENS = 6;
export const PROJECT_VISUAL_ANALYSIS_MAX_VISIBLE_SAMPLES = 72;
/** Matches the established Project Intent textarea and route-parser limit. */
export const PROJECT_VISUAL_ANALYSIS_MAX_GOAL_LENGTH = PLANNING_GOAL_MAX_LENGTH;
export const PROJECT_VISUAL_ANALYSIS_MAX_SAMPLE_LENGTH = 160;

export type ProjectVisualAnalysisOutcome =
  "overview-sufficient" | "request-details";
export type ProjectVisualAnalysisResult = Readonly<{
  outcome: ProjectVisualAnalysisOutcome;
  detailTokens: readonly string[];
}>;

/** Deliberately contains neither file bindings nor source-local identifiers. */
export type ProjectVisualAnalysisInput = Readonly<{
  goal: string;
  visibleSampleCount: number;
  visibleSamples?: readonly string[];
}>;

export type ProjectVisualAnalysisFunctionTool = Readonly<{
  type: "function";
  name: typeof PROJECT_VISUAL_ANALYSIS_TOOL_NAME;
  description: string;
  parameters: Readonly<Record<string, unknown>>;
}>;

const DETAIL_TOKEN_PATTERN = /^S[12]-[A-F][1-6]$/;
const OWN = Object.prototype.hasOwnProperty;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isSafeBoundedText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

/** Uses the same multiline-safe security policy as Full Project Request. */
function isSafePlanningGoal(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= PROJECT_VISUAL_ANALYSIS_MAX_GOAL_LENGTH &&
    inspectPlanningGoalSafety(value).safe
  );
}

/** Matches the normalized Gemini transport's safe opaque-correlation shape. */
function isOpaqueProviderValue(
  value: unknown,
  maxLength = 4_096,
): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
  );
}

function normalizedAllowedTokens(
  allowedDetailTokens: ReadonlySet<string>,
): ReadonlySet<string> {
  const tokens = new Set<string>();
  for (const token of allowedDetailTokens) {
    if (typeof token !== "string" || !DETAIL_TOKEN_PATTERN.test(token)) {
      throw new Error(
        "Project visual analysis allowed detail tokens are invalid.",
      );
    }
    tokens.add(token);
  }
  return tokens;
}

export function projectVisualAnalysisToolDefinition(
  allowedDetailTokens: ReadonlySet<string>,
): ProjectVisualAnalysisFunctionTool {
  const allowed = [...normalizedAllowedTokens(allowedDetailTokens)].sort();
  return {
    type: "function",
    name: PROJECT_VISUAL_ANALYSIS_TOOL_NAME,
    description:
      "Submit only whether the supplied visual overview is sufficient, or request up to six opaque visual-detail tokens.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["outcome", "detailTokens"],
      properties: {
        outcome: {
          type: "string",
          enum: ["overview-sufficient", "request-details"],
        },
        detailTokens: {
          type: "array",
          minItems: 0,
          maxItems: PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_TOKENS,
          // The provider gets only the reviewed roster for this overview.
          // The pattern remains a local validation boundary, not broad model authority.
          items: { type: "string", enum: allowed },
        },
      },
    },
  };
}

export function projectVisualAnalysisSystemInstruction(): string {
  return [
    "You are in read-only Project Analysis mode for GIMPshop Web.",
    "Inspect the supplied stitched visual overview only to decide if it is sufficient for broad analysis.",
    "Call gimpshop_submit_project_visual_analysis exactly once. Return no prose.",
    "Use overview-sufficient with an empty detailTokens list when no individual detail tiles are needed.",
    "Use request-details with one to six unique supplied opaque detail tokens when closer inspection is needed.",
    "Do not request, infer, or output filenames, paths, IDs, image bytes, target selection, edits, approval, canaries, execution, or reasoning.",
  ].join("\n");
}

/**
 * Bounded provider input. `visibleSamples` are neutral labels for positions in
 * the already-rendered overview, never local document identities or paths.
 */
export function projectVisualAnalysisInstruction(
  input: ProjectVisualAnalysisInput,
): string {
  if (!isSafePlanningGoal(input.goal)) {
    throw new Error("Project visual analysis goal is invalid.");
  }
  if (
    !Number.isSafeInteger(input.visibleSampleCount) ||
    input.visibleSampleCount < 1 ||
    input.visibleSampleCount > PROJECT_VISUAL_ANALYSIS_MAX_VISIBLE_SAMPLES
  ) {
    throw new Error("Project visual analysis visible sample count is invalid.");
  }
  const samples = input.visibleSamples ?? [];
  if (
    !Array.isArray(samples) ||
    samples.length > PROJECT_VISUAL_ANALYSIS_MAX_VISIBLE_SAMPLES ||
    samples.length > input.visibleSampleCount ||
    Object.keys(samples).length !== samples.length ||
    samples.some(
      (sample) =>
        !isSafeBoundedText(sample, PROJECT_VISUAL_ANALYSIS_MAX_SAMPLE_LENGTH),
    )
  ) {
    throw new Error("Project visual analysis visible samples are invalid.");
  }
  return [
    "Goal: " + input.goal,
    "Visible overview sample count: " + input.visibleSampleCount.toString(),
    ...(samples.length === 0
      ? []
      : ["Visible overview positions: " + samples.join(", ")]),
  ].join("\n");
}

export function normalizeProjectVisualAnalysisResult(
  value: unknown,
  allowedDetailTokens: ReadonlySet<string>,
): ProjectVisualAnalysisResult {
  const allowed = normalizedAllowedTokens(allowedDetailTokens);
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["outcome", "detailTokens"]) ||
    !OWN.call(value, "outcome") ||
    !OWN.call(value, "detailTokens") ||
    (value.outcome !== "overview-sufficient" &&
      value.outcome !== "request-details") ||
    !Array.isArray(value.detailTokens) ||
    value.detailTokens.length > PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_TOKENS ||
    Object.keys(value.detailTokens).length !== value.detailTokens.length ||
    value.detailTokens.some(
      (token) =>
        typeof token !== "string" ||
        !DETAIL_TOKEN_PATTERN.test(token) ||
        !allowed.has(token),
    )
  ) {
    throw new Error("Project visual analysis result is invalid.");
  }
  const detailTokens = value.detailTokens as string[];
  if (
    new Set(detailTokens).size !== detailTokens.length ||
    (value.outcome === "overview-sufficient" && detailTokens.length !== 0) ||
    (value.outcome === "request-details" && detailTokens.length === 0)
  ) {
    throw new Error("Project visual analysis result is inconsistent.");
  }
  return { outcome: value.outcome, detailTokens: [...detailTokens] };
}

function parseCallArguments(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (value.length === 0 || value.length > 4_096)
    throw new Error("Project visual analysis tool arguments are invalid.");
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new Error("Project visual analysis tool arguments are invalid.");
  }
}

function opaqueThoughtItem(value: unknown): boolean {
  if (
    !isRecord(value) ||
    (value.type !== "reasoning" && value.type !== "thought") ||
    !hasOnlyKeys(value, ["type", "thoughtSignature", "partMetadata"])
  )
    return false;
  if (
    value.thoughtSignature !== undefined &&
    !isOpaqueProviderValue(value.thoughtSignature)
  )
    return false;
  return value.partMetadata === undefined || isRecord(value.partMetadata);
}

function extractFunctionCall(value: unknown): unknown | null {
  if (
    !isRecord(value) ||
    value.type !== "function_call" ||
    !hasOnlyKeys(value, [
      "type",
      "name",
      "arguments",
      "call_id",
      "thoughtSignature",
      "gemini_replay_token",
      "gemini_provider_call_id",
    ])
  )
    return null;
  if (
    value.name !== PROJECT_VISUAL_ANALYSIS_TOOL_NAME ||
    !OWN.call(value, "arguments")
  )
    return null;
  if (value.call_id !== undefined && !isOpaqueProviderValue(value.call_id))
    return null;
  if (
    value.thoughtSignature !== undefined &&
    !isOpaqueProviderValue(value.thoughtSignature)
  )
    return null;
  if (
    value.gemini_replay_token !== undefined &&
    !isOpaqueProviderValue(value.gemini_replay_token)
  )
    return null;
  if (
    value.gemini_provider_call_id !== undefined &&
    !isOpaqueProviderValue(value.gemini_provider_call_id)
  )
    return null;
  return parseCallArguments(value.arguments);
}

/**
 * Accepts only the normalized terminal response shape used by the responder.
 * Provider text is deliberately rejected, including alongside an otherwise
 * valid call. Gemini opaque thought metadata is accepted but never surfaced.
 */
export function extractProjectVisualAnalysisTerminalResponse(
  response: unknown,
  allowedDetailTokens: ReadonlySet<string>,
): ProjectVisualAnalysisResult {
  if (
    !isRecord(response) ||
    !hasOnlyKeys(response, ["id", "output", "output_text"]) ||
    !OWN.call(response, "id") ||
    !OWN.call(response, "output") ||
    !OWN.call(response, "output_text") ||
    !Array.isArray(response.output) ||
    response.output.length === 0 ||
    response.output.length > 8 ||
    response.output_text !== "" ||
    (response.id !== null && !isOpaqueProviderValue(response.id))
  ) {
    throw new Error("Project visual analysis terminal response is invalid.");
  }
  const calls: unknown[] = [];
  for (const item of response.output) {
    if (opaqueThoughtItem(item)) continue;
    const call = extractFunctionCall(item);
    if (call === null)
      throw new Error("Project visual analysis terminal response is invalid.");
    calls.push(call);
  }
  if (calls.length !== 1)
    throw new Error(
      "Project visual analysis terminal response requires exactly one tool call.",
    );
  return normalizeProjectVisualAnalysisResult(calls[0], allowedDetailTokens);
}

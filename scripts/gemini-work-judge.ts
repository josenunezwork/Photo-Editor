/**
 * A deliberately small, opt-in reviewer for Codex engineering evidence.
 * It never reads repository files beyond the explicitly admitted packet and
 * never turns a provider judgement into a work-test failure.
 */
import { isAbsolute, relative, resolve } from "node:path";
import { readFile, realpath, stat } from "node:fs/promises";
import {
  disposeGeminiNodeResponder,
  geminiNodeResponder,
  resolveGeminiApiKey,
} from "../src/lib/automation/provider/geminiNodeTransport";
import type {
  OpenAiAutomationFunctionTool,
  OpenAiResponsesRequest,
} from "../src/lib/automation/provider/responsesProtocol";
import { createProviderDeadline } from "./provider-deadline";
import { GEMINI_AGENT_RUN_MODEL } from "../src/lib/automation/provider/providerDefaults";

const MODEL = GEMINI_AGENT_RUN_MODEL;
const DEADLINE_MS = 120_000;
const TOOL_NAME = "submit_codex_work_verdict";
const REQUIRED_FLAGS = new Set([
  "--live",
  "--allow-remote-content",
  "--max-provider-requests=1",
]);
const PACKET_PREFIX = "--packet=";
const MAX_ITEMS = 12;
const MAX_STRING = 600;
const MAX_PACKET_BYTES = 16_384;

export type EvidencePacket = Readonly<{
  objective: string;
  implementationFacts: readonly string[];
  acceptanceCriteria: readonly string[];
  gates: readonly string[];
  knownLimitations: readonly string[];
  evidenceBoundaries: readonly string[];
}>;

export type WorkVerdict = Readonly<{
  verdict: "evidence-supported" | "evidence-incomplete";
  rationale: string;
  followUps: readonly string[];
}>;

export type EvaluationUnavailableStage =
  "cli" | "packet" | "credential" | "provider" | "verdict";
/**
 * Deliberately closed local classifications for a provider reply that did not
 * yield a usable verdict. These values are safe for tests and internal
 * telemetry because none contains provider content, response IDs, paths, or
 * credentials. They are not emitted by the CLI.
 */
export type VerdictDiagnostic =
  | "missing-call"
  | "multiple-calls"
  | "wrong-call"
  | "malformed-arguments"
  | "contradictory-arguments";

type Responder = ReturnType<typeof geminiNodeResponder>;

export interface GeminiWorkJudgeDependencies {
  cwd: () => string;
  createDeadline: typeof createProviderDeadline;
  createResponder: typeof geminiNodeResponder;
  disposeResponder: typeof disposeGeminiNodeResponder;
  realpath: (path: string) => Promise<string>;
  readFile: (path: string, encoding: BufferEncoding) => Promise<string>;
  resolveApiKey: typeof resolveGeminiApiKey;
  stat: (path: string) => Promise<{ size: number }>;
}

const productionDependencies: GeminiWorkJudgeDependencies = {
  cwd: process.cwd,
  createDeadline: createProviderDeadline,
  createResponder: geminiNodeResponder,
  disposeResponder: disposeGeminiNodeResponder,
  realpath,
  readFile,
  resolveApiKey: resolveGeminiApiKey,
  stat,
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeText(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_STRING
  )
    return false;
  // URLs, absolute paths, secrets, ids, payloads, raw diffs/logs, controls, and bidi marks are out of scope.
  return !(
    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value) ||
    /\b(?:https?|file):\/\//iu.test(value) ||
    /(?:^|\s)\/(?:\S*)/u.test(value) ||
    /(?:^|\s)[A-Za-z]:\\/u.test(value) ||
    /\b(?:api[_ -]?key|secret|token|password|authorization)\s*[:=]/iu.test(
      value,
    ) ||
    /\b(?:provider|local)(?:[_ -]?(?:call|request))?[_ -]?id\b/iu.test(value) ||
    /\b(?:data:image|base64)\b/iu.test(value) ||
    /^(?:diff --git|@@ |\+\+\+ |--- |\[[^\]]+\]\s+(?:info|warn|error|debug)\b)/imu.test(
      value,
    )
  );
}

function stringList(value: unknown): readonly string[] | null {
  if (
    !Array.isArray(value) ||
    value.length > MAX_ITEMS ||
    !value.every(safeText)
  )
    return null;
  return value;
}

/** Parses a closed, text-only evidence format before any credential lookup. */
export function parseEvidencePacket(source: string): EvidencePacket | null {
  if (Buffer.byteLength(source, "utf8") > MAX_PACKET_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(source) as unknown;
  } catch {
    return null;
  }
  const packet = record(value);
  if (!packet) return null;
  const keys = Object.keys(packet).sort();
  const expected = [
    "acceptanceCriteria",
    "evidenceBoundaries",
    "gates",
    "implementationFacts",
    "knownLimitations",
    "objective",
  ];
  if (
    keys.length !== expected.length ||
    keys.some((key, index) => key !== expected[index])
  )
    return null;
  const implementationFacts = stringList(packet.implementationFacts);
  const acceptanceCriteria = stringList(packet.acceptanceCriteria);
  const gates = stringList(packet.gates);
  const knownLimitations = stringList(packet.knownLimitations);
  const evidenceBoundaries = stringList(packet.evidenceBoundaries);
  if (
    !safeText(packet.objective) ||
    !implementationFacts ||
    !acceptanceCriteria ||
    !gates ||
    !knownLimitations ||
    !evidenceBoundaries
  )
    return null;
  return {
    objective: packet.objective,
    implementationFacts,
    acceptanceCriteria,
    gates,
    knownLimitations,
    evidenceBoundaries,
  };
}

/** Requires exactly the four deliberate live-call flags and a repo-contained JSON packet. */
export function admittedPacketPath(
  args: readonly string[],
  cwd: string,
): string | null {
  if (args.length !== 4 || new Set(args).size !== 4) return null;
  const packetFlag = args.find((arg) => arg.startsWith(PACKET_PREFIX));
  if (
    !packetFlag ||
    packetFlag.length === PACKET_PREFIX.length ||
    args.filter((arg) => arg.startsWith(PACKET_PREFIX)).length !== 1
  )
    return null;
  if (
    !args
      .filter((arg) => !arg.startsWith(PACKET_PREFIX))
      .every((arg) => REQUIRED_FLAGS.has(arg))
  )
    return null;
  const packetPath = packetFlag.slice(PACKET_PREFIX.length);
  if (!packetPath.endsWith(".json") || isAbsolute(packetPath)) return null;
  const resolved = resolve(cwd, packetPath);
  const outward = relative(cwd, resolved);
  return outward === "" ||
    outward === ".." ||
    outward.startsWith(".." + "/") ||
    isAbsolute(outward)
    ? null
    : resolved;
}

function verdictTool(): OpenAiAutomationFunctionTool {
  return {
    description:
      "Return the closed evidence verdict only. Use evidence-supported only with no follow-ups; otherwise use evidence-incomplete with one to three follow-ups.",
    name: TOOL_NAME,
    parameters: {
      additionalProperties: false,
      properties: {
        followUps: {
          items: { maxLength: 300, minLength: 1, type: "string" },
          maxItems: 3,
          type: "array",
        },
        rationale: { maxLength: 500, minLength: 1, type: "string" },
        verdict: {
          enum: ["evidence-supported", "evidence-incomplete"],
          type: "string",
        },
      },
      required: ["verdict", "rationale", "followUps"],
      type: "object",
    },
    strict: false,
    type: "function",
  };
}

export function createJudgeRequest(
  packet: EvidencePacket,
): OpenAiResponsesRequest {
  return {
    input: [
      {
        content: [{ text: JSON.stringify(packet), type: "input_text" }],
        role: "user",
      },
    ],
    instructions:
      "Evaluate only this closed Codex engineering evidence packet. Do not infer facts beyond it. Call submit_codex_work_verdict exactly once and do not write prose or use another tool. Return exactly the three required arguments. For evidence-supported, followUps must be an empty array. For evidence-incomplete, followUps must contain one to three concrete items. Keep the rationale under five hundred characters and every follow-up under three hundred characters. A valid verdict is an evidence assessment, never a test result or work failure.",
    // Medium thinking uses the same output budget as the reasoning route.
    // A smaller cap can terminate before the short verdict tool call exists.
    max_output_tokens: 4096,
    model: MODEL,
    parallel_tool_calls: false,
    store: false,
    tool_choice: "required",
    tools: [verdictTool()],
  };
}

type VerdictEvaluation =
  | Readonly<{ verdict: WorkVerdict; diagnostic: null }>
  | Readonly<{ verdict: null; diagnostic: VerdictDiagnostic }>;

/**
 * Treats normalized output_text as incidental provider prose. The only
 * admissible authority is exactly one locally valid function call.
 */
function evaluateVerdict(response: unknown): VerdictEvaluation {
  const root = record(response);
  if (!root || !Array.isArray(root.output) || root.output.length === 0)
    return { verdict: null, diagnostic: "missing-call" };
  if (root.output.length !== 1)
    return { verdict: null, diagnostic: "multiple-calls" };
  const call = record(root.output[0]);
  if (!call || call.type !== "function_call" || call.name !== TOOL_NAME)
    return { verdict: null, diagnostic: "wrong-call" };
  if (typeof call.arguments !== "string")
    return { verdict: null, diagnostic: "malformed-arguments" };
  let args: unknown;
  try {
    args = JSON.parse(call.arguments) as unknown;
  } catch {
    return { verdict: null, diagnostic: "malformed-arguments" };
  }
  const verdict = record(args);
  if (
    !verdict ||
    Object.keys(verdict).length !== 3 ||
    !("verdict" in verdict) ||
    !("rationale" in verdict) ||
    !("followUps" in verdict) ||
    !safeText(verdict.rationale) ||
    verdict.rationale.length > 500 ||
    !Array.isArray(verdict.followUps) ||
    verdict.followUps.length > 3 ||
    !verdict.followUps.every(
      (followUp) => safeText(followUp) && followUp.length <= 300,
    ) ||
    (verdict.verdict !== "evidence-supported" &&
      verdict.verdict !== "evidence-incomplete")
  )
    return { verdict: null, diagnostic: "malformed-arguments" };
  if (
    (verdict.verdict === "evidence-supported" &&
      verdict.followUps.length !== 0) ||
    (verdict.verdict === "evidence-incomplete" &&
      verdict.followUps.length === 0)
  )
    return { verdict: null, diagnostic: "contradictory-arguments" };
  return {
    verdict: {
      verdict: verdict.verdict,
      rationale: verdict.rationale,
      followUps: verdict.followUps,
    },
    diagnostic: null,
  };
}

/** Returns only a fixed local classifier; it never returns provider-derived text. */
export function classifyVerdictFailure(
  response: unknown,
): VerdictDiagnostic | null {
  return evaluateVerdict(response).diagnostic;
}

/** Rejects extra calls, unknown fields, unsafe strings, and contradictory verdicts. */
export function parseVerdict(response: unknown): WorkVerdict | null {
  return evaluateVerdict(response).verdict;
}

function unavailable(
  write: (line: string) => void,
  stage: EvaluationUnavailableStage,
): number {
  // This is deliberately the complete public diagnostic surface. In
  // particular, it never reflects provider status, response text, bodies,
  // request IDs, exception messages, or local paths.
  write(JSON.stringify({ stage, status: "evaluation-unavailable" }));
  return 1;
}

export async function main(
  args = process.argv.slice(2),
  env: { GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string } = process.env,
  write: (line: string) => void = console.log,
  dependencies: GeminiWorkJudgeDependencies = productionDependencies,
): Promise<number> {
  const path = admittedPacketPath(args, dependencies.cwd());
  if (!path) return unavailable(write, "cli");
  let packet: EvidencePacket | null;
  try {
    const actualPath = await dependencies.realpath(path);
    const outward = relative(dependencies.cwd(), actualPath);
    if (
      outward === "" ||
      outward === ".." ||
      outward.startsWith(".." + "/") ||
      isAbsolute(outward)
    )
      return unavailable(write, "packet");
    if ((await dependencies.stat(actualPath)).size > MAX_PACKET_BYTES)
      return unavailable(write, "packet");
    packet = parseEvidencePacket(
      await dependencies.readFile(actualPath, "utf8"),
    );
  } catch {
    return unavailable(write, "packet");
  }
  if (!packet) return unavailable(write, "packet");
  let apiKey: string;
  try {
    apiKey = dependencies.resolveApiKey(env);
  } catch {
    return unavailable(write, "credential");
  }
  if (!apiKey) return unavailable(write, "credential");
  const deadline = dependencies.createDeadline({ timeoutMs: DEADLINE_MS });
  let responder: Responder | undefined;
  try {
    responder = dependencies.createResponder({
      apiKey,
      signal: deadline.signal,
      thinkingLevel: "medium",
    });
    let response: unknown;
    try {
      response = await deadline.race(responder(createJudgeRequest(packet)));
    } catch {
      return unavailable(write, "provider");
    }
    const verdict = parseVerdict(response);
    if (!verdict) return unavailable(write, "verdict");
    write(JSON.stringify(verdict));
    return 0;
  } catch {
    return unavailable(write, "provider");
  } finally {
    if (responder) dependencies.disposeResponder(responder);
    deadline.clear();
  }
}

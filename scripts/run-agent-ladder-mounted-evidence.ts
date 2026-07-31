/** Fixed, provider-free launcher for the one mounted-evidence spec. */
import { mkdtemp, readFile } from "node:fs/promises";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseMountedEvidenceArtifactV1 } from "./agent-run-mounted-evidence";

export const MOUNTED_EVIDENCE_OUTPUT = "/tmp/gimpshop-agent-mounted-evidence-v1.json";
const SPEC = "tests/e2e/agent-run-evidence-ladder.browser.spec.ts";
type Launch = (command: string, args: readonly string[], options: { readonly env: NodeJS.ProcessEnv; readonly shell: false; readonly stdio: "inherit" }) => ChildProcess;

export function parseMountedEvidenceArguments(args: readonly string[]): boolean { return args.length === 0; }
async function snapshotDigest(): Promise<Readonly<{ sourceDigest: string; specDigest: string }>> { const listed = await promisify(execFile)("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]); const files = listed.stdout.split("\0").filter(Boolean).sort(); const source = createHash("sha256"); source.update("gimpshop-mounted-source-v1\0"); for (const file of files) { source.update(file).update("\0").update(await readFile(file)).update("\0"); } return { sourceDigest: source.digest("hex"), specDigest: createHash("sha256").update("gimpshop-mounted-spec-v1\0").update(await readFile(SPEC)).digest("hex") }; }
export async function runMountedEvidence(args = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env, launch: Launch = spawn, read: (path: string, encoding: "utf8") => Promise<string> = readFile): Promise<number> {
  if (!parseMountedEvidenceArguments(args)) { console.log(JSON.stringify({ status: "skipped", classification: "invalid-mounted-evidence-arguments" })); return 2; }
  let correlation: Readonly<{ sourceDigest: string; specDigest: string }>; let output: string;
  try { correlation = await snapshotDigest(); output = join(await mkdtemp(join(tmpdir(), "gimpshop-mounted-evidence-")), "receipt.json"); } catch { return 1; }
  return new Promise((resolve) => {
    const child = launch(process.execPath, ["./node_modules/@playwright/test/cli.js", "test", "--config=playwright.agent.config.ts", SPEC, "--reporter=list"], { env: { ...env, GIMPSHOP_AGENT_MOUNTED_EVIDENCE_OUTPUT: output, GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SOURCE_DIGEST: correlation.sourceDigest, GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SPEC_DIGEST: correlation.specDigest }, shell: false, stdio: "inherit" });
    child.once("error", () => resolve(1));
    child.once("exit", async (code) => {
      if (code !== 0) return resolve(1);
      try { const after = await snapshotDigest(); if (after.sourceDigest !== correlation.sourceDigest || after.specDigest !== correlation.specDigest) { console.log(JSON.stringify({ status: "failed", classification: "mounted-evidence-source-drift" })); return resolve(1); } const parsed = parseMountedEvidenceArtifactV1(JSON.parse(await read(output, "utf8")), correlation); console.log(JSON.stringify(parsed ? { status: "completed", digest: parsed.digest } : { status: "failed", classification: "invalid-mounted-evidence-artifact" })); resolve(parsed ? 0 : 1); } catch { console.log(JSON.stringify({ status: "failed", classification: "missing-mounted-evidence-artifact" })); resolve(1); }
    });
  });
}
export function isDirectMountedEvidenceEntry(entry = process.argv[1], moduleUrl = import.meta.url): boolean {
  if (!entry) return false;
  const modulePath = fileURLToPath(moduleUrl);
  return entry === modulePath || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entry);
}
if (isDirectMountedEvidenceEntry()) void runMountedEvidence().then((code) => { process.exitCode = code; });

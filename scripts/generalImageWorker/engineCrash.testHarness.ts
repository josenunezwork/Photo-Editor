import { createAgyAcpWarmRunner, runAgyCliProcess, type VerifiedClaudeExecutable } from './agyCliProcess';
import { CodexAppServerRunner } from './codexAppServerProcess';

const { authFile, executable } = JSON.parse(process.argv.at(-1)!) as { authFile: string; executable: VerifiedClaudeExecutable };
const { signal } = new AbortController(), deadline = performance.now() + 60_000;
const agy = { executable, model: 'gemini-4-neon-high', effort: 'high', systemAppend: 'x', promptBlocks: [{ type: 'text', text: 'x' }], deadline } as const;
await Promise.all([
  new CodexAppServerRunner(1).run({ executable, authFile, model: 'gpt-6.2-sol', effort: 'low', role: 'planner', baseInstructions: 'x', prompt: 'x', schemaText: '{}', images: [], deadline }, signal),
  runAgyCliProcess(agy, signal),
  createAgyAcpWarmRunner().runTurn(agy, signal),
]);

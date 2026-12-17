/**
 * $0 check of the paid removal wording: rebuilds the request text of saved removal calls with the current code and prints
 * it beside the text that was sent. It reads words only (goal, saved plan, saved request); it opens no image and has no
 * network path.
 *   npx vite-node scripts/engine-eval/nb3/nameObjectReplay.ts -- <calls.json> [--out <file.json>]
 * calls.json = [{ id, goal, sent, width, height, maskFree, box, program }]; `program` is the saved plan whose layer
 * made the call, `sent` is the prompt saved in replay-request.json.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { geminiMaskFreeBrief } from '../../generalImageWorker/geminiEditInput';
import { currentRequest, type SavedRemovalCall } from './nameObjectRequests';

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
  const calls = JSON.parse(await readFile(resolve(args[0] ?? ''), 'utf8')) as SavedRemovalCall[];
  const rows = calls.map(call => {
    const { text, delivered } = currentRequest(call);
    const before = call.maskFree && call.box ? geminiMaskFreeBrief(call.sent, call.box, call.width, call.height) ?? call.sent : call.sent;
    return { id: call.id, goal: call.goal, before, after: delivered, text, named: !/what is marked|that defect|marked object/u.test(delivered) };
  });
  const distinct = new Map<string, number>();
  for (const row of rows) distinct.set(row.after.replace(/\d+x\d+ px/u, 'WxH px'), (distinct.get(row.after.replace(/\d+x\d+ px/u, 'WxH px')) ?? 0) + 1);
  for (const [text, count] of [...distinct].sort((a, b) => b[1] - a[1])) console.log(`${String(count).padStart(3)}  ${text}`);
  console.log(`${rows.length} calls, ${rows.filter(row => row.named).length} name the object, ${distinct.size} distinct texts, longest ${Math.max(...rows.map(row => row.after.length))}`);
  if (out) await writeFile(resolve(out), JSON.stringify(rows, null, 1));
}

main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });

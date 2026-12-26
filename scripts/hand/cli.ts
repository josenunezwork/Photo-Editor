import { readFileSync, writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { readHandPlan } from '@/lib/hand/contract';
import { playHand } from '@/lib/hand/play';
import { ports } from './ports';

/** hand play PHOTO.jpg PLAN.json OUT.jpg : plays a plan of strokes on a photo and says what came of each. */
const [task, photoPath, planPath, outPath] = process.argv.slice(2);
if (task !== 'play' || !photoPath || !planPath || !outPath) { console.error('hand play PHOTO.jpg PLAN.json OUT.jpg'); process.exit(2); }
const decoded = jpeg.decode(readFileSync(photoPath), { useTArray: true, formatAsRGBA: true }), photo = { width: decoded.width, height: decoded.height, data: decoded.data as Uint8Array };
const read = readHandPlan(JSON.parse(readFileSync(planPath, 'utf8')), photo);
if ('wrong' in read) { console.error(read.wrong); process.exit(1); }
const start = performance.now();
let last = start;
const { photo: now } = await playHand(photo, read.plan, ports, { onStroke: ({ report }, i) => {
  const at = performance.now();
  console.log(JSON.stringify({ stroke: i + 1, tool: report.tool, done: report.done, say: report.say, ...report.numbers, ms: Math.round(at - last) })); last = at;
} });
writeFileSync(outPath, jpeg.encode({ width: now.width, height: now.height, data: Buffer.from(now.data) }, 95).data);

import { homedir } from 'node:os';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { digestRoleProgram, generalizeLayerProgramToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { previewRoleSample } from '@/lib/automation/generalImage/projectRoleBatch';
import { synthesizeProjectRoleMethod, type ProjectRolePhoto } from '@/lib/automation/generalImage/projectMethodSynthesis';
import {
  listRoleMethodImages, roleMethodContactCard, roleMethodDevelopmentPath, roleMethodFileReader,
  runProjectRoleMethodFiles, writeRoleMethodContactSheet,
} from './projectRoleMethodFiles';

const DEVELOPMENT_MAILBOXES = `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb/catalogue-full/mailboxes`;
const out = resolve('.tmp/g2learn');

async function dimensions(path: string) {
  const canonical = await roleMethodDevelopmentPath(path);
  if (path !== canonical) throw new Error('Photo must be a regular development file.');
  const file = await open(canonical, 'r');
  try {
    const prefix = new Uint8Array(512 * 1024);
    const { bytesRead } = await file.read(prefix);
    return parseImageMetadataDimensionsFromPrefix(prefix.subarray(0, bytesRead), (await file.stat()).size);
  } finally {
    await file.close();
  }
}

const methodProgram = generalizeLayerProgramToRoleProgram({
  program: {
    programId: 'subject-exposure', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [],
    pre: [{ id: 'tone', kind: 'adjust', where: { part: 'product' },
      node: { type: 'exposure', params: { exposure: -0.25, blackLevel: 0 } } }],
    reframe: null, post: [], attempts: [],
  },
  scene: {
    native: { width: 4000, height: 3000 }, working: { width: 400, height: 300 }, backdrop: 'plain', subject: null, tilt: null,
    corners: [], logoReference: false, upscale: false,
    parts: [{ id: 'product', kind: 'product', label: 'Product', reliable: true, box: { left: 500, top: 500, right: 9500, bottom: 9500 } }],
  },
  goal: 'Darken the subject by 0.25 EV.',
  name: 'Reduce Subject Exposure',
});
if (!methodProgram) throw new Error('The recorded edit could not be generalized.');

await mkdir(out, { recursive: true });
const { root, names } = await listRoleMethodImages(DEVELOPMENT_MAILBOXES);
const [phase, ...approvals] = process.argv.slice(2);
if (phase !== 'preview' && (phase !== 'approve' || new Set(approvals).size !== 3 || approvals.length !== 3)) {
  throw new Error('Use preview, then approve followed by exactly three previewed photo filenames.');
}
const reader = roleMethodFileReader(root);
const manifestPath = join(out, 'development-samples.json');
try {
  if (phase === 'preview') {
    const sized: { name: string; width: number; height: number; pixels: number }[] = [];
    for (const name of names) {
      const size = await dimensions(join(root, name));
      if (size) sized.push({ name, ...size, pixels: size.width * size.height });
    }
    const large = sized.filter(photo => photo.pixels >= 12_000_000);
    const chosen = new Set(large.slice(0, 3).map(photo => photo.name));
    const spread = (count: number) => Array.from({ length: count }, (_, index) =>
      sized[Math.floor((index + 0.5) * sized.length / count)]!.name);
    for (const photo of spread(7)) chosen.add(photo);
    const candidates: { photo: string; ready: boolean; sourceDigest: string | null; outputDigest: string | null; reasons: readonly string[] }[] = [];
    const cards: string[] = [];
    for (const photo of chosen) {
      const { before, sample } = await previewRoleSample(methodProgram, photo, reader.read);
      candidates.push({ photo, ready: !!sample.raster, sourceDigest: sample.raster ? sample.sourceDigest : null, outputDigest: sample.raster ? sample.outputDigest : null, reasons: sample.confidence.reasons });
      cards.push(roleMethodContactCard(photo, before, sample.raster, sample.confidence.reasons.join(', ') || 'Ready for approval'));
    }
    const batch = spread(60).filter(photo => !chosen.has(photo)).slice(0, 50);
    if (batch.length !== 50) throw new Error('The development batch requires 50 non-sample photos.');
    await writeRoleMethodContactSheet(join(out, 'samples.html'), cards, 'Sample Approval');
    await writeFile(manifestPath, JSON.stringify({ candidates, batch, programDigest: await digestRoleProgram(methodProgram), numberOf12MPPhotos: large.length,
      maxPhotoPixels: Math.max(...sized.map(photo => photo.pixels)) }, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ sampleCandidates: candidates, batchSize: batch.length, numberOf12MPPhotos: large.length }));
  } else {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      programDigest: string;
      candidates: { photo: string; ready: boolean; sourceDigest: string | null; outputDigest: string | null }[];
      batch: string[];
    };
    if (await digestRoleProgram(methodProgram) !== manifest.programDigest) throw new Error('Method changed after review.');
    const reviewed: ProjectRolePhoto[] = [];
    for (const photo of approvals) {
      const binding = manifest.candidates.find(candidate => candidate.photo === photo && candidate.ready);
      if (!binding) throw new Error('Approve only samples shown in the development sheet.');
      const { sample } = await previewRoleSample(methodProgram, photo, reader.read);
      if (!sample.raster || sample.sourceDigest !== binding.sourceDigest || sample.outputDigest !== binding.outputDigest) throw new Error('Sample changed after review.');
      reviewed.push(sample);
    }
    const method = await synthesizeProjectRoleMethod(methodProgram, reviewed);
    if (!method) throw new Error('The three approvals could not be composed into a method.');
    await writeFile(join(out, 'approved.role-method.json'), JSON.stringify(method, null, 2) + '\n', { flag: 'wx' });
    const started = performance.now();
    const receipt = await runProjectRoleMethodFiles({ method, input: root, out: join(out, 'mailbox-results'),
      photos: manifest.batch, recordQueue: true, proofSheet: join(out, 'contact-sheet.html') });
    const reasonCounts: Record<string, number> = {};
    for (const row of 'rows' in receipt ? receipt.rows : []) {
      for (const reason of row.confidence.reasons) reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
    }
    const summary = { methodDigest: method.contentDigest, approvals, checked: receipt.count,
      applied: receipt.written, held: receipt.needsCheck, reasonCounts, seconds: (performance.now() - started) / 1000,
      providerCalls: receipt.providerCalls, spendMicros: receipt.spendMicros };
    await writeFile(join(out, 'development-summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(summary));
  }
} finally {
  await reader.close();
}

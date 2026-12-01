import { writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { parseRoleCatalogueArgs } from '../../scripts/catalogue/args';
import { runMethodFiles, runRoleProgramMethodFiles } from '../../scripts/catalogue/methodRun';
import { runCatalogue } from '../../scripts/catalogue/run';
import { ADDITIONAL_EVAL_TASKS } from '../../scripts/engine-eval/taskSets';
import { developmentPath } from '../../scripts/engine-eval/removalPhysicsBank';

const photos = await developmentPath(process.argv[2]!);
const output = await developmentPath(process.argv[3]!, true);
async function replayCatalogue() {
  const e15 = ADDITIONAL_EVAL_TASKS.find(task => task.id === 'E15-ten-photo-catalogue');
  if (!e15 || e15.photoPaths.length !== 10) throw new Error('The E15 catalogue fixture is incomplete.');
  const input = join(photos, 'smb', dirname(e15.photoPaths[0]!));
  const sources = e15.photoPaths.map(path => basename(path));
  await Promise.all(sources.map(name => developmentPath(join(input, name))));
  const savedLook = await handBuiltMethodVersion({
    name: 'E15 Catalogue Framing', request: e15.prompt, size: { width: 1000, height: 1000 },
    margin: 0.08, background: '#ffffff', shadow: 'remove', logos: { policy: 'remove' },
  });
  const roleProgram = compileMethodV6ToRoleProgram(savedLook.definition, { sourceMethodDigest: savedLook.contentDigest });
  const programPath = join(dirname(output), 'catalogue-program.json');
  await writeFile(programPath, JSON.stringify(roleProgram), { flag: 'wx' });
  const catalogue: Record<string, string> = {};
  for (let repeat = 1; repeat <= 3; repeat++) {
    const out = join(dirname(output), `saved-look-${repeat}`);
    const result = await runMethodFiles({ method: savedLook.definition, input, out, sources, jobs: 1 });
    if (result.providerRequests || result.providerSpend || result.rows.length !== 10) throw new Error('Invalid saved-look receipt.');
    for (const row of result.rows) {
      const png = row.outputs.find(file => file.path.endsWith('-result.png'));
      if (row.status !== 'written' || !png) throw new Error(`Saved look did not render ${row.source}.`);
      catalogue[`saved-look/${repeat}/${row.source}`] = png.sha256;
    }
    const roleOut = join(dirname(output), `role-program-${repeat}`);
    const role = repeat === 3
      ? await runRoleProgramMethodFiles({ method: savedLook.definition, input, out: roleOut, sources })
      : await runCatalogue(parseRoleCatalogueArgs(['--program', programPath, '--assets', input, '--out', roleOut, '--local-only',
        ...sources.flatMap(source => ['--photo', source])]), () => {});
    if (!role || role.tokensUsed || role.providerCalls || role.spendMicros || role.failedInputs.length ||
      role.photos.length !== 10 || role.summary.cleanCount !== 10) throw new Error('Invalid role-program receipt.');
    for (const photo of role.photos) catalogue[`role-program/${repeat}/${basename(photo.photoId)}`] = photo.outputSha256;
  }
  if (Object.keys(catalogue).length !== 60) throw new Error('Expected 30 saved-look and 30 role-program digests.');
  return catalogue;
}

const catalogue = await replayCatalogue();
await writeFile(output, JSON.stringify(catalogue, null, 2) + '\n', { flag: 'wx' });
console.log('30 saved-look digests, 30 role-program digests, with zero provider use.');

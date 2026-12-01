/** Run before live evaluation with npm run engine:guards -- neighbours [--out report.json]. */
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fixtureFor, matrixRecipes, repairReviewRecipes } from './neighbourAttackCases';
import { auditNeighbourRung, hasNeighbourViolation } from './neighbourAttackHarness';
import { groundingFixture, groundingRecipes, runGrounding } from './neighbourAttackGrounding';
import { competitionRecipes, retryRecipes, runNeighbourRepair } from './neighbourAttackHost';
import { auditPaidNeighbours, paidNeighbourIds } from './paidNeighbourAttacks';
import { developmentPath } from './removalPhysicsBank';

const { values } = parseArgs({ options: { out: { type: 'string' }, only: { type: 'string' } } });
const matches = ({ id }: { id: string }) => !values.only || id.startsWith(values.only);
const recipes = [...matrixRecipes, ...repairReviewRecipes, ...competitionRecipes, ...retryRecipes].filter(matches);
const grounding = groundingRecipes.filter(matches);
const paid = paidNeighbourIds.filter(id => matches({ id }));
if (recipes.length + grounding.length + paid.length === 0) throw new Error('No neighbour fixtures match --only.');
const lookup = new Map(recipes.map(recipe => [recipe.id, recipe]));
const rows = await auditNeighbourRung(recipes.map(fixtureFor), (fixture, grid) => runNeighbourRepair(lookup.get(fixture.id)!, grid));
const groundingById = new Map(grounding.map(recipe => [recipe.id, recipe]));
rows.push(...await auditNeighbourRung(grounding.map(groundingFixture),
  (fixture, grid) => runGrounding(groundingById.get(fixture.id)!, grid)));
rows.push(...await auditPaidNeighbours(paid));
const failures = rows.filter(hasNeighbourViolation);
const failingCells = new Set(failures.map(row => `${row.id}/${row.grid}`)).size;
if (values.out) await writeFile(await developmentPath(values.out, true), JSON.stringify(rows) + '\n');
for (const row of failures) {
  const { id, grid, route, counts, pixels } = row;
  process.stdout.write(JSON.stringify({ id, grid, route, counts, ...(values.out ? {} : { pixels }) }) + '\n');
}
const vacuous = rows.filter(row => row.grid === 'preview' && !row.route.startsWith('initial-draft-') && row.counts.edited === 0);
process.stdout.write(`Neighbour audit: ${(recipes.length + grounding.length + paid.length) * 3} cells, ${failingCells} failing cells (${failures.length} observations), ${vacuous.length} previews without a target edit.\n`);
if (paid.length) process.stdout.write(`Paid return guards executed on ${paid.length} provider replies and ${paid.length * 3} preview/Keep cells.\n`);
process.stdout.write(`Removal competition: ${recipes.filter(recipe => recipe.id.startsWith('competition/')).length * 3} cells dispatched multiple source methods.\n`);
process.stdout.write(`Worker refusal: ${recipes.filter(recipe => recipe.id.startsWith('worker-retry/')).length * 3} cells reached publication through retry.\n`);
if (vacuous.length) process.stdout.write(`Unedited previews: ${vacuous.map(row => row.id).join(', ')}\n`);
if (failures.length) process.exitCode = 1;

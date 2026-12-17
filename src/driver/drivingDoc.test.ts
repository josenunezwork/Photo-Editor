// Keeps docs/agents/driving-the-app.md honest: every anchor, API member, step kind and scenario it
// names exists in the code, and every one in the code is named in the doc.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { DRIVE_STEP_KINDS } from '@/../scripts/drive/lib/scenario';
import { DRIVER_ANCHORS } from '@/driver/driverAnchors';

const root = join(__dirname, '../..');
const doc = readFileSync(join(root, 'docs/agents/driving-the-app.md'), 'utf8');

function section(heading: string): string {
  const start = doc.indexOf(`\n## ${heading}`);
  const end = doc.indexOf('\n## ', start + 1);
  return doc.slice(start, end === -1 ? undefined : end);
}

function firstColumn(text: string): string[] {
  return [...text.matchAll(/^\| `([^`]+)`/gmu)].map((match) => match[1]!);
}

describe('driving-the-app.md', () => {
  it('lists exactly the anchors in the catalogue', () => {
    expect(firstColumn(section('Anchors')).sort()).toEqual(Object.keys(DRIVER_ANCHORS).sort());
  });

  it('names every step kind in the step reference', () => {
    const reference = doc.slice(doc.indexOf('### Step reference'));
    expect(firstColumn(reference.slice(0, reference.indexOf('\n## '))).sort()).toEqual([...DRIVE_STEP_KINDS].sort());
  });

  it('names every driver member from the contract', () => {
    const api = readFileSync(join(root, 'src/driver/driverApi.ts'), 'utf8');
    const body = api.slice(api.indexOf('export interface GimpshopDriver'), api.indexOf('/** The non-core part'));
    const members = new Set([...body.matchAll(/^ {2}(?:readonly )?([a-zA-Z]+)[(:]/gmu)].map((match) => match[1]!));
    expect(members.size).toBeGreaterThan(15);
    const documented = section('The API');
    for (const member of members) expect(documented, `member ${member}`).toContain(`\`${member}`);
  });

  it('names every shipped scenario', () => {
    const shipped = readdirSync(join(root, 'scripts/drive/scenarios')).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -5));
    const table = section('`npm run app:drive`');
    for (const name of shipped) expect(table, `scenario ${name}`).toContain(`\`${name}\``);
  });
});

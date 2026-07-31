import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { automationManifestPayload } from '../src/lib/automation/agent/agentKit';

const outPath = resolve(process.cwd(), 'docs/generated/gimpshop-automation-tools.json');
const payload = automationManifestPayload();

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
console.log('Wrote ' + outPath);

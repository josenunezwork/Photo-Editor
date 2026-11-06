import { localPath } from '../graphicsIntake/paths';
import { refuse } from './contract';
import { prepareAppearance, publishAppearance, verifyAppearance } from './appearanceMain';

export async function appearanceCommand(argv: string[]): Promise<unknown> {
  const mode = argv[0], values = new Map<string, string | true>();
  const allowed = mode === 'appearance-prepare' ? ['--input', '--out', '--assume-srgb', '--allow-held']
    : mode === 'appearance-publish' ? ['--prepared', '--approval', '--out'] : mode === 'appearance-verify' ? ['--out'] : [];
  if (!allowed.length) refuse('operator-command-invalid');
  for (let i = 1; i < argv.length; i++) {
    const key = argv[i]!;
    if (!allowed.includes(key) || values.has(key)) refuse('operator-option-invalid');
    if (key === '--assume-srgb' || key === '--allow-held') values.set(key, true);
    else { const value = argv[++i]; if (!value || value.startsWith('--')) refuse('operator-option-value-required'); values.set(key, value); }
  }
  const path = (key: string): string => { const value = values.get(key); if (typeof value !== 'string') refuse('operator-option-required'); return localPath(value); };
  if (mode === 'appearance-prepare') {
    const report = await prepareAppearance({ input: path('--input'), out: path('--out'), assumeSrgb: values.has('--assume-srgb'), allowHeld: values.has('--allow-held') });
    return { status: report.status, candidates: report.candidates, newlyAccepted: report.newlyAccepted, held: report.held, published: 0 };
  }
  const report = mode === 'appearance-publish' ? await publishAppearance({ prepared: path('--prepared'), approval: path('--approval'), out: path('--out') }) : await verifyAppearance(path('--out'));
  return { status: report.status, delivered: report.delivered, newlyAccepted: report.newlyAccepted, held: report.held, verified: mode === 'appearance-verify' };
}

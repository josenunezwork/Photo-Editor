import { localPath } from '../graphicsIntake/paths';
import { refuse, type Options } from './contract';

export function args(argv: string[]): { help: true } | { run: Options } | { verify: string } {
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0]!)) return { help: true };
  const mode = argv[0];
  if (mode !== 'normalize' && mode !== 'verify') refuse('operator-command-invalid');
  const values = new Map<string, string | true>();
  for (let i = 1; i < argv.length; i++) {
    const key = argv[i]!;
    if (values.has(key) || !(mode === 'verify' ? ['--out'] : ['--input', '--out', '--assume-srgb', '--allow-held']).includes(key)) refuse('operator-option-invalid');
    if (key === '--assume-srgb' || key === '--allow-held') values.set(key, true);
    else {
      const value = argv[++i];
      if (!value || value.startsWith('--')) refuse('operator-option-value-required');
      values.set(key, value);
    }
  }
  const out = values.get('--out');
  if (typeof out !== 'string') refuse('operator-output-required');
  if (mode === 'verify') return { verify: localPath(out) };
  const input = values.get('--input');
  if (typeof input !== 'string') refuse('operator-input-required');
  return { run: { input: localPath(input), out: localPath(out), assumeSrgb: values.has('--assume-srgb'), allowHeld: values.has('--allow-held') } };
}

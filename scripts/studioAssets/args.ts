import { parseOptions, type Options } from './contract';

export function args(argv: string[]): { verify: string } | { run: Options } | { help: true } {
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0]!)) return { help: true };
  const [mode, ...rest] = argv;
  if (!mode || !['trim', 'mark', 'verify', '--verify'].includes(mode)) throw new Error('expected-trim-mark-or-verify');
  const flags = new Map<string, string | true>();
  const booleans = new Set(['--assume-srgb', '--allow-held']);
  const allowed = mode === 'trim' ? ['--input', '--out', '--padding', '--canvas', ...booleans]
    : mode === 'mark' ? ['--input', '--out', '--logo', '--anchor', '--inset', '--opacity', '--light-logo', '--critical-regions', '--min-visibility', ...booleans] : ['--out'];
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i]!;
    if (!allowed.includes(key) || flags.has(key)) throw new Error('unknown-or-duplicate-option: ' + key);
    if (booleans.has(key)) flags.set(key, true);
    else {
      const value = rest[++i];
      if (!value || value.startsWith('--')) throw new Error('missing-option-value: ' + key);
      flags.set(key, value);
    }
  }
  const text = (name: string): string => {
    const value = flags.get(name);
    if (typeof value !== 'string') throw new Error('required-option: ' + name);
    return value;
  };
  const numeric = (name: string): number => {
    const value = text(name);
    if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value)) throw new Error('invalid-number: ' + name);
    return Number(value);
  };
  if (mode === 'verify' || mode === '--verify') return { verify: text('--out') };
  let canvas: { width: number; height: number } | undefined;
  if (flags.has('--canvas')) {
    const match = /^([1-9][0-9]*)x([1-9][0-9]*)$/u.exec(text('--canvas'));
    if (!match) throw new Error('canvas-must-be-WIDTHxHEIGHT');
    canvas = { width: Number(match[1]), height: Number(match[2]) };
  }
  const visibility = ['--light-logo', '--critical-regions', '--min-visibility'].some(key => flags.has(key))
    ? { lightLogo: text('--light-logo'), minRatio: numeric('--min-visibility'), regions: JSON.parse(text('--critical-regions')) as unknown } : undefined;
  return { run: parseOptions({ input: text('--input'), out: text('--out'), assumeSrgb: flags.has('--assume-srgb'), allowHeld: flags.has('--allow-held'),
    job: mode === 'trim' ? { mode, padding: numeric('--padding'), ...(canvas ? { canvas } : {}) }
      : { mode, logo: text('--logo'), anchor: text('--anchor'), inset: numeric('--inset'), opacity: numeric('--opacity'), ...(visibility ? { visibility } : {}) } }) };
}

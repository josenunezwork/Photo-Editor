import { reason } from '../graphicsPack/contract';
import { collect, prepare, verify } from './pipeline';
import { CLI_COPY, USAGE } from './copy';

export { USAGE } from './copy';
export async function main(args: string[], log: (message: string) => void = console.log): Promise<number> {
  try {
    if (args.length === 1 && args[0] === '--help') { log(USAGE); return 0; }
    const [command, ...rawRest] = args;
    const retouch = command === 'prepare' && rawRest.includes('--retouch');
    if (rawRest.filter(value => value === '--retouch').length > 1) throw new Error('duplicate-retouch-option');
    const rest = retouch ? rawRest.filter(value => value !== '--retouch') : rawRest;
    const required = command === 'prepare' ? ['input', 'out'] : command === 'collect' ? ['proof', 'decisions', 'input', 'out']
      : command === 'verify' ? ['proof', 'input'] : null;
    if (!required || rest.length % 2) throw new Error('invalid-command-or-options');
    const allowed = [...required, ...(command === 'verify' ? ['collection'] : [])], options = new Map<string, string>();
    for (let i = 0; i < rest.length; i += 2) {
      const key = rest[i]!.slice(2), value = rest[i + 1]!;
      if (!rest[i]!.startsWith('--') || !allowed.includes(key) || options.has(key) || !value || value.startsWith('--')) throw new Error('unknown-duplicate-or-empty-option');
      options.set(key, value);
    }
    if (required.some(key => !options.has(key))) throw new Error('missing-required-option');
    if (command === 'prepare') {
      const proof = await prepare(options.get('input')!, options.get('out')!, retouch);
      log(CLI_COPY.prepared(proof.items.length, proof.edition));
    } else if (command === 'collect') {
      const decisions = await collect(options.get('proof')!, options.get('decisions')!, options.get('input')!, options.get('out')!);
      log(CLI_COPY.collected(decisions.items.filter(item => item.decision === 'approve').length, decisions.items.filter(item => item.decision === 'undecided').length));
    } else {
      const proof = await verify(options.get('proof')!, options.get('input')!, options.get('collection'));
      log(CLI_COPY.verified(proof.items.length, options.has('collection')));
    }
    return 0;
  } catch (error) { log('studio:proof refused: ' + reason(error)); return 1; }
}

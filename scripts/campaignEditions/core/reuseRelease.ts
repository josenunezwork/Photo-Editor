import { join, relative, sep } from 'node:path';
import { localPath } from '../../graphicsIntake/paths';
import { noSymlinks } from '../../graphicsPack/files';
import { CAPS, digest, hash, release, requireThat, type ChannelEvidence } from './contract';
import { checked } from './verified';
import type { ArtifactCapsule } from './artifacts';
import { read } from './io';
import { cellKey, type CellInput, type ProducerIdentity, type ReuseReason } from './renderIdentity';

export interface ReuseOptions { release: string; approval: string }
function disjoint(a: string, b: string): void {
  for (const [parent, child] of [[a, b], [b, a]]) {
    const path = relative(parent!, child!);
    requireThat(path !== '' && (path === '..' || path.startsWith('..' + sep) || path.startsWith(sep)), 'reuse-roots-must-be-disjoint');
  }
}
/** One pinned, completely verified release. This object never follows a recorded source path. */
export async function openPrevious(options: ReuseOptions, catalog: string, destination: string) {
  const root = localPath(options.release); hash(options.approval);
  disjoint(root, localPath(catalog)); disjoint(root, localPath(destination));
  await noSymlinks(root);
  const previous = await checked(root, 'release', options.approval);
  const evidence = { approval: previous.approval, manifestSha256: digest(release(previous.plan, previous.source, previous.approval)) };
  const index = new Map(previous.plan.files.filter((f): f is ChannelEvidence => f.kind === 'channel').map(f => [f.path, f]));
  const render = previous.plan.version === 2 ? previous.plan.render : null;
  const cells = new Map(render?.cells.filter(c => c.outcome !== 'held').map(c => [`${c.channel}/${c.id}.png`, c]));
  return {
    evidence, unchanged: previous.unchanged,
    find(input: CellInput, producer: ProducerIdentity | null): { reason: ReuseReason; file?: ChannelEvidence } {
      if (!producer) return { reason: 'current-producer-unqualified' };
      if (!render) return { reason: 'legacy-previous-plan' };
      if (!render.producer) return { reason: 'previous-producer-unqualified' };
      if (digest(producer) !== digest(render.producer)) return { reason: 'producer-mismatch' };
      const path = `${input.channel}/${input.id}.png`, cell = cells.get(path), file = index.get(path);
      if (!cell || !file) return { reason: 'previous-cell-unavailable' };
      if (cell.key !== cellKey(producer, input)) return { reason: 'input-mismatch' };
      return { reason: 'exact-match', file };
    },
    async bytes(file: ChannelEvidence, capsule: ArtifactCapsule): Promise<Buffer> {
      requireThat(index.get(file.path) === file, 'unselected-previous-cell');
      const bytes = await read(join(root, 'public', file.path), CAPS.png);
      capsule.admit(bytes, file); return bytes;
    },
  };
}

import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rmdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { atomic } from '../catalogue/storage';
import { assertDevPath } from './calibrationData';
import type { EvalScore } from './score';

export type MainArm = 'a' | 'b';

interface ArmRegistration {
  readonly scorePath: string;
  readonly scoreSha256: string;
  readonly scoreRevision?: string;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const hex = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const revisionHex = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const PROTOCOL_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

async function readOptional(path: string) {
  return readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

async function privateDirectory(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error('Expected a private shared-baseline directory.');
}

export function sharedBaselineRegistry(root: string, revision: string, protocolKey?: string) {
  if (!revisionHex(revision)) throw new Error('Expected the exact main revision for baseline registration.');
  if (protocolKey !== undefined && !PROTOCOL_KEY_PATTERN.test(protocolKey)) {
    throw new Error('Invalid shared-baseline protocol key.');
  }
  const directory = join(root, protocolKey ? `${revision}--${protocolKey}` : revision);
  const armFile = (arm: MainArm) => join(directory, `main-${arm}.json`);

  async function readArm(arm: MainArm) {
    const manifest = await readOptional(armFile(arm));
    if (manifest === null) return null;
    const raw: unknown = JSON.parse(manifest);
    if (!isRecord(raw) || typeof raw.scorePath !== 'string' || !isAbsolute(raw.scorePath) || !hex(raw.scoreSha256)
      || (raw.scoreRevision !== undefined && !revisionHex(raw.scoreRevision))) {
      throw new Error(`Invalid baseline registration for Main ${arm.toUpperCase()}.`);
    }
    assertDevPath(raw.scorePath);
    if (await realpath(raw.scorePath) !== raw.scorePath) throw new Error('The registered baseline score path moved.');
    const data = await readFile(raw.scorePath, 'utf8');
    if (sha256(data) !== raw.scoreSha256) throw new Error('The registered baseline score digest differs.');
    const score = JSON.parse(data) as EvalScore;
    const expectedRevision = protocolKey !== undefined && raw.scoreRevision !== undefined ? raw.scoreRevision : revision;
    if (score.revision !== expectedRevision) throw new Error('The registered baseline score has a different main revision.');
    return { scorePath: raw.scorePath, score };
  }

  return {
    directory,
    async single() {
      const a = await readArm('a');
      if (!a) throw new Error(`No shared Main A baseline at ${directory}. Register Main A before scoring.`);
      return { baseline: a.scorePath };
    },
    async pair() {
      const [a, b] = await Promise.all([readArm('a'), readArm('b')]);
      if (!a || !b) throw new Error(`No complete shared main baseline at ${directory}. Register both arms before scoring.`);
      return { baseline: a.scorePath, baselineNoise: b.scorePath };
    },
    async begin(arm: MainArm, head: string, ledgerPath: string, options?: { readonly allowEvaluatorOnlyHead?: boolean }) {
      if (!revisionHex(head) || (!options?.allowEvaluatorOnlyHead && head !== revision)) {
        throw new Error('Register a shared baseline from a worktree at the exact local main revision.');
      }
      await privateDirectory(root);
      await privateDirectory(directory);
      const lock = join(directory, 'registering');
      await mkdir(lock, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EEXIST') throw new Error(`Baseline registration is locked at ${lock}.`);
        throw error;
      });
      const release = () => rmdir(lock);
      try {
        if (await lstat(armFile(arm)).then(() => true, (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return false;
          throw error;
        })) throw new Error(`Main ${arm.toUpperCase()} is already registered at ${directory}. Reuse the saved arm.`);
        const a = arm === 'b' ? await readArm('a') : null;
        if (arm === 'b' && !a) throw new Error('Register Main A before Main B.');
        const ledger = join(await realpath(dirname(ledgerPath)), basename(ledgerPath));
        const boundLedger = await readOptional(join(directory, 'budget-ledger-path.json'));
        if (boundLedger === null && !a) await atomic(directory, 'budget-ledger-path.json', { path: ledger });
        else if (boundLedger === null || JSON.parse(boundLedger)?.path !== ledger) {
          throw new Error('Use the same budget ledger for both arms and every registration attempt.');
        }
        const expectedRevision = options?.allowEvaluatorOnlyHead ? head : revision;
        return {
          baseline: a?.scorePath ?? null,
          release,
          async publish(path: string) {
            const scorePath = await realpath(path);
            assertDevPath(scorePath);
            const data = await readFile(scorePath, 'utf8');
            const score = JSON.parse(data) as EvalScore;
            if (score.version !== 2 || score.revision !== expectedRevision || !hex(score.receiptDigest)
              || !hex(score.devReceiptDigest) || !hex(score.devCohortDigest) || !hex(score.cohortDigest)
              || (a && (score.protocol !== a.score.protocol || score.cohortDigest !== a.score.cohortDigest
                || score.devCohortDigest !== a.score.devCohortDigest || score.receiptDigest === a.score.receiptDigest))) {
              throw new Error('The completed score does not form a protocol-matched shared baseline.');
            }
            const registration: ArmRegistration = {
              scorePath,
              scoreSha256: sha256(data),
              ...(expectedRevision !== revision ? { scoreRevision: expectedRevision } : {}),
            };
            await atomic(directory, `main-${arm}.json`, registration);
          },
        };
      } catch (error) {
        await release();
        throw error;
      }
    },
  };
}

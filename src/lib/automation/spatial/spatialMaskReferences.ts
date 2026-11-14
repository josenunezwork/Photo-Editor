const scopes = new WeakMap<object, Map<string, Map<string, Set<symbol>>>>();
const unavailableFactory = {};

/** Open workspaces hold shared locks; collectors can only take exclusive locks. */
export class SpatialMaskReferences {
  private readonly owner = Symbol();
  private readonly hashes: Map<string, Set<symbol>>;
  private readonly releases = new Map<string, () => void>();
  private readonly holds = new Map<string, Promise<unknown>>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly locks = globalThis.navigator?.locks;

  constructor(factory: object | undefined, private readonly databaseName: string) {
    const key = factory ?? unavailableFactory;
    let databases = scopes.get(key);
    if (!databases) { databases = new Map(); scopes.set(key, databases); }
    let hashes = databases.get(databaseName);
    if (!hashes) { hashes = new Map(); databases.set(databaseName, hashes); }
    this.hashes = hashes;
  }

  private lockName(hash: string): string { return `${this.databaseName}:mask:${hash}`; }

  async retain(hash: string): Promise<void> {
    const pending = this.pending.get(hash);
    if (pending) return pending;
    if (this.hashes.get(hash)?.has(this.owner)) return;
    let owners = this.hashes.get(hash);
    if (!owners) { owners = new Set(); this.hashes.set(hash, owners); }
    owners.add(this.owner);
    if (!this.locks) return;
    const acquired = new Promise<void>((resolve, reject) => {
      const done = this.locks!.request(this.lockName(hash), { mode: 'shared' }, async () => {
        const held = new Promise<void>((release) => {
          if (this.owns(hash)) this.releases.set(hash, release);
          else release();
        });
        resolve();
        await held;
      });
      this.holds.set(hash, done.catch(() => undefined));
      void done.catch(reject);
    });
    this.pending.set(hash, acquired);
    try { await acquired; } catch (error) { await this.release(hash); throw error; }
    finally { this.pending.delete(hash); }
  }

  async release(hash: string): Promise<void> {
    const owners = this.hashes.get(hash);
    owners?.delete(this.owner);
    if (owners?.size === 0) this.hashes.delete(hash);
    this.releases.get(hash)?.();
    this.releases.delete(hash);
    const held = this.holds.get(hash);
    await held;
    if (this.holds.get(hash) === held) this.holds.delete(hash);
  }

  owns(hash: string): boolean { return this.hashes.get(hash)?.has(this.owner) ?? false; }

  has(hash: string): boolean {
    return (this.hashes.get(hash)?.size ?? 0) > 0;
  }

  get crossTabKnown(): boolean { return !!this.locks; }

  async withUnreferenced<T>(hashes: readonly string[], work: (available: ReadonlySet<string>) => Promise<T>): Promise<T> {
    const available = new Set<string>();
    const visit = async (index: number): Promise<T> => {
      const hash = hashes[index];
      if (hash === undefined) return work(available);
      if (this.has(hash)) return visit(index + 1);
      if (!this.locks) { available.add(hash); return visit(index + 1); }
      return this.locks.request(this.lockName(hash), { mode: 'exclusive', ifAvailable: true }, async (lock) => {
        if (lock) available.add(hash);
        return visit(index + 1);
      });
    };
    return visit(0);
  }
}

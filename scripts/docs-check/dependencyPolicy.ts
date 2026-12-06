/**
 * Stack and dependency policy (docs:check).
 *
 * The editor stays client-side and offline-first: no Electron, native addons,
 * backend frameworks or Prettier. `scripts/dependency-policy.json` holds a
 * hard ban list (glob patterns, `*` only) and an allowlist with one reason per
 * dependency. The set of declared dependency names must equal the allowlist,
 * so adding a dependency means writing down why, in the same change.
 */

export interface DependencyPolicy {
  banned: string[];
  allowed: Record<string, string>;
}

interface PackageJsonDependencies {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export function parseDependencyPolicy(text: string): DependencyPolicy {
  const value = JSON.parse(text) as Partial<DependencyPolicy>;
  if (!Array.isArray(value.banned) || value.banned.some((entry) => typeof entry !== 'string')) {
    throw new Error('dependency-policy.json: "banned" must be an array of name patterns.');
  }
  if (!value.allowed || typeof value.allowed !== 'object' || Array.isArray(value.allowed)) {
    throw new Error('dependency-policy.json: "allowed" must map each dependency name to a reason.');
  }
  return { banned: value.banned, allowed: value.allowed };
}

function bannedMatcher(pattern: string): RegExp {
  const escaped = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\/]/gu, '\\$&')).join('.*');
  return new RegExp(`^${escaped}$`, 'u');
}

export function declaredDependencyNames(packageJson: PackageJsonDependencies): string[] {
  return [...new Set([
    ...Object.keys(packageJson.dependencies ?? {}),
    ...Object.keys(packageJson.devDependencies ?? {}),
    ...Object.keys(packageJson.optionalDependencies ?? {}),
    ...Object.keys(packageJson.peerDependencies ?? {}),
  ])].sort();
}

export function dependencyPolicyFailures(
  packageJson: PackageJsonDependencies,
  policy: DependencyPolicy,
): string[] {
  const declared = declaredDependencyNames(packageJson);
  const failures: string[] = [];
  const matchers = policy.banned.map((pattern) => ({ pattern, regex: bannedMatcher(pattern) }));

  for (const name of declared) {
    const banned = matchers.find(({ regex }) => regex.test(name));
    if (banned) {
      failures.push(`  - ${name} is banned (${banned.pattern}): the editor has no Electron, native addons, backend framework or Prettier.`);
      continue;
    }
    const reason = policy.allowed[name];
    if (reason === undefined) {
      failures.push(`  - ${name} is not in scripts/dependency-policy.json "allowed". Add it with a one-line reason.`);
    } else if (typeof reason !== 'string' || !reason.trim()) {
      failures.push(`  - ${name} needs a non-empty reason in scripts/dependency-policy.json.`);
    }
  }
  for (const name of Object.keys(policy.allowed).sort()) {
    if (!declared.includes(name)) {
      failures.push(`  - ${name} is allowlisted but no longer a dependency. Remove it from scripts/dependency-policy.json.`);
    } else if (matchers.some(({ regex }) => regex.test(name))) {
      failures.push(`  - ${name} is both allowlisted and banned. The ban wins; remove the allowlist entry.`);
    }
  }
  return failures;
}

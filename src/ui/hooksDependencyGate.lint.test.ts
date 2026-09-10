import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * `react-hooks/exhaustive-deps` fails the build, not just the reader's eye.
 *
 * `AGENTS.md` has told contributors since QR1a that a new hook-dependency warning is a build break.
 * Nothing enforced that: the rule was configured `warn`, and `npm run lint` is plain `eslint .`
 * with no `--max-warnings`, so a new warning left `lint`, `npm run verify` and CI's lint step all
 * green. GR1 raised the severity. This test is the part that keeps it raised — a severity is one
 * word, and a well-meaning "quiet the noise" edit would restore the gap invisibly, since a repo
 * at zero warnings looks identical either way.
 *
 * Deliberately asserted as SEVERITY, not as "some message appears": `warn` and `error` produce the
 * same message text, so an assertion on the message alone would survive the exact regression.
 */
let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: process.cwd() });
});

const RULE = 'react-hooks/exhaustive-deps';

/** A `useEffect` reading a prop its dependency array omits — the canonical stale-closure shape. */
const MISSING_DEPENDENCY = "import { useEffect } from 'react';\n"
  + 'export function Probe({ value }: { value: number }) {\n'
  + '  useEffect(() => {\n'
  + '    globalThis.dispatchEvent(new CustomEvent("probe", { detail: value }));\n'
  + '  }, []);\n'
  + '  return null;\n'
  + '}\n';

const COMPLETE_DEPENDENCY = MISSING_DEPENDENCY.replace('}, []);', '}, [value]);');

async function severities(code: string, filePath: string): Promise<number[]> {
  const [result] = await eslint.lintText(code, { filePath, warnIgnored: false });
  return (result?.messages ?? []).filter((message) => message.ruleId === RULE).map((message) => message.severity);
}

describe('the hook-dependency gate', () => {
  it('reports a missing dependency at error severity, so `eslint .` exits non-zero', async () => {
    expect(await severities(MISSING_DEPENDENCY, 'src/ui/projects/Probe.tsx')).toEqual([2]);
  });

  it('holds for hook-bearing modules anywhere under src', async () => {
    expect(await severities(MISSING_DEPENDENCY, 'src/ui/automation/agentRun/Probe.tsx')).toEqual([2]);
    expect(await severities(MISSING_DEPENDENCY, 'src/lib/shell/useProbe.ts')).toEqual([2]);
  });

  it('stays silent on a complete dependency array', async () => {
    // A rule that fired on correct code would be turned back down within the week.
    expect(await severities(COMPLETE_DEPENDENCY, 'src/ui/projects/Probe.tsx')).toEqual([]);
  });

  it('still honours a hand-written disable, which several files carry with justifications', async () => {
    // Raising the severity must not have converted the existing deliberate omissions into errors:
    // `AGENTS.md` records that each is a classified, pin-protected decision.
    const disabled = MISSING_DEPENDENCY.replace(
      '  }, []);',
      '    // eslint-disable-next-line react-hooks/exhaustive-deps\n  }, []);',
    );
    expect(await severities(disabled, 'src/ui/projects/Probe.tsx')).toEqual([]);
  });
});

/** Verify the paired worker's /v1/status source stamp before dispatching an eval task. */
import { readExactDataRecord } from '@/lib/automation/core/exactData';

export function assertEvalHostPythonIdentity(
  header: string | null,
  expected: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  let value: unknown;
  try {
    value = header === null ? null : JSON.parse(header);
  } catch {
    throw new Error('Invalid worker host Python SHA-256 stamp.');
  }
  const files = Object.keys(expected);
  const actual = readExactDataRecord(value, { required: files });
  if (!actual) throw new Error('Worker host Python SHA-256 manifest is missing or has a different file set.');
  const changed = files.filter(file => actual[file] !== expected[file]);
  if (changed.length) throw new Error(`Worker host Python SHA-256 differs for ${changed.join(', ')}.`);
  return expected;
}

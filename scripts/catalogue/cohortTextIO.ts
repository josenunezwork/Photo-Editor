import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { refuseHeldOutPath } from './sharedOverlayIO';

const execute = promisify(execFile);
const helper = fileURLToPath(new URL('./cohortText.py', import.meta.url));

export async function removeSharedCatalogueText(input: string, out: string, census: string, artworks: string): Promise<string> {
  for (const path of [input, out, census]) refuseHeldOutPath(path);
  try {
    const { stdout } = await execute(resolveIsolatedPython(), [
      '-I', '-B', '-c',
      'import pathlib,runpy,sys; p=sys.argv.pop(1); sys.path.insert(0,str(pathlib.Path(p).parent)); runpy.run_path(p,run_name="__main__")',
      helper, '--input', input, '--out', out, '--census', census, '--artworks', artworks,
    ], {
      maxBuffer: 64 * 1024,
      env: { PATH: process.env.PATH, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
    });
    return stdout;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr;
    throw new Error(stderr?.trim().split('\n').at(-1) ?? 'Could not start the local text cohort helper (Python with NumPy, SciPy and Pillow).');
  }
}

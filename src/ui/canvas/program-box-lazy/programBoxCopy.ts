import type { ProgramBoxError } from '@/lib/automation/generalImage/capability/programBox';

import type { FilesOutcome } from './programBoxResults';

export const PROGRAM_BOX_COPY = {
  title: 'Run a Program', cancel: 'Cancel', keep: 'Keep', run: 'Run', stop: 'Stop', save: 'Save', saveAll: 'Save All',
  about: 'The program runs in a closed box on this Mac. It sees only what you hand it, and nothing changes until you keep it.',
  program: 'Program', photo: 'This Photo', files: 'Photoshop Files…', results: 'Results', shown: 'New layers shown',
  saved: 'Saved in Downloads.', notSaved: 'This could not be saved. Try again.', saving: (at: number, of: number) => `Saving ${String(at + 1)} of ${String(of)}`,
  changed: 'The photo has changed. Run the program again.', failed: 'The new layers could not be shown. They may be too large.',
  occupied: 'Turn off Before/After to see the new layers.', nothing: 'The program finished and gave nothing back.',
} as const;

const FAILURES: Readonly<Record<ProgramBoxError['code'], string>> = {
  program: 'The program has a mistake', time: 'The program took too long and was stopped.', memory: 'The program needed too much memory and was stopped.',
  crashed: 'The box closed unexpectedly. Nothing has changed.', reply: 'The box closed unexpectedly. Nothing has changed.',
  result: 'The program gave back something that does not fit, so it was not used', input: 'This is too large for the box, or cannot be read.',
  cancelled: 'Stopped.', busy: 'The box is still working.', unavailable: 'The box could not be opened.',
};

/** What a person should know after a run over several files, or null. */
export function filesWords({ skipped, fullAfter }: FilesOutcome, of: number): string | null {
  const shown = skipped.slice(0, 3).map(({ name, error }) => `${name} (${failureWords(error).replace(/\.$/u, '')})`).join(', ');
  const left = skipped.length > 0 ? `Left out: ${shown}${skipped.length > 3 ? ` and ${String(skipped.length - 3)} more` : ''}.` : '';
  const full = fullAfter ? `One run holds no more. Done: ${String(fullAfter.done)} of ${String(of)}, the last is ${fullAfter.name}. Save these, then run the others.` : '';
  return [full, left].filter(Boolean).join(' ') || null;
}

export function failureWords({ code, detail, line }: ProgramBoxError): string {
  if (code !== 'program' && code !== 'result') return FAILURES[code];
  return `${FAILURES[code]}${line ? ` in line ${String(line)}` : ''}${detail ? `: ${detail}` : '.'}`;
}

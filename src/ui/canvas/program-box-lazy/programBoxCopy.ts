import type { ProgramBoxError } from '@/lib/automation/generalImage/capability/programBox';

export const PROGRAM_BOX_COPY = {
  title: 'Run a Program', cancel: 'Cancel', keep: 'Keep', run: 'Run', stop: 'Stop', save: 'Save', saveAll: 'Save All',
  about: 'The program runs in a closed box on this Mac. It sees only what you hand it, and nothing changes until you keep it.',
  program: 'Program', photo: 'This Photo', files: 'Photoshop Files…', results: 'Results', shown: 'New layers shown',
  changed: 'The photo has changed. Run the program again.', failed: 'The new layers could not be shown. Run the program again.',
  occupied: 'Turn off Before/After to see the new layers.', nothing: 'The program finished and gave nothing back.',
  full: 'The results fill the memory set aside for them. Save these, then run the other files.',
} as const;

const FAILURES: Readonly<Record<ProgramBoxError['code'], string>> = {
  program: 'The program has a mistake', time: 'The program took too long and was stopped.', memory: 'The program needed too much memory and was stopped.',
  crashed: 'The box closed unexpectedly. Nothing has changed.', reply: 'The box closed unexpectedly. Nothing has changed.',
  result: 'The program gave back something that does not fit, so it was not used', input: 'This is too large for the box, or cannot be read.',
  cancelled: 'Stopped.', busy: 'The box is still working.', unavailable: 'The box could not be opened.',
};

export function failureWords({ code, detail, line }: ProgramBoxError): string {
  if (code !== 'program' && code !== 'result') return FAILURES[code];
  return `${FAILURES[code]}${line ? ` in line ${String(line)}` : ''}${detail ? `: ${detail}` : '.'}`;
}

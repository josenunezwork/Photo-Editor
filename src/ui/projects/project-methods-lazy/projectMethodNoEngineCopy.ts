/** Words for a project that does not have the image engine: named only where a step needs it, never as a badge. */
export const PROJECT_METHOD_NO_ENGINE_COPY = {
  need: 'Setting up a look from your samples needs the image engine.',
  turnOn: 'Turn On Image Engine',
  onDevice: 'Use on-device steps instead',
} as const;

/** A count line that may say the engine is the one working, for a run that uses it. */
export function projectMethodCountLine(line: string, engineWorking: boolean): string {
  return engineWorking ? `${line} · engine working` : line;
}

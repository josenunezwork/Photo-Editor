export function projectCardProgressCopy(projectName: string, done: number, total: number) {
  return {
    label: `Processing files for ${projectName}`,
    text: `Processed ${done} of ${total} ${total === 1 ? 'file' : 'files'}`,
  };
}

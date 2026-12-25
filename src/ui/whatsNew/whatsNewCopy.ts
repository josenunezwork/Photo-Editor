export const WHATS_NEW_COPY = {
  title: 'What’s New',
  mark: 'There are new features',
  tryIt: 'Try It',
  tryLabel: (title: string) => `Try It: ${title}`,
  line: (names: readonly string[], more: number) => {
    const rest = more > 0 ? `${COUNT_WORDS[more] ?? more.toString()} more` : null;
    const parts = rest ? [...names, rest] : names;
    return `New: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]!}` : parts.join('')}`;
  },
  notReady: 'This is not ready yet. Try again in a moment.',
  adjustFirst: 'Adjust this photo first. Then Edit > Copy Adjustments takes the same edits to your other photos.',
} as const;

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

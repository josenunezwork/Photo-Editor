export const PROJECT_METHOD_REVIEW_COPY = {
  navigation: 'Review sections',
  ready: (count: number) => `Ready (${count})`,
  checks: (count: number) => `Checks (${count})`,
  kept: (count: number) => `Kept photos (${count})`,
  undone: (count: number) => `Undone (${count})`,
  reasons: 'Jump to a reason',
  reason: (heading: string) => `Go to ${heading}`,

} as const;

export const PROJECT_METHOD_SAMPLE_FILTER_COPY = {
  label: 'Find a sample',
  placeholder: 'Photo name',
  matches: (shown: number, total: number) => `${shown} of ${total} photos match`,
  noMatch: 'No photo matches that name.',
  clear: 'Clear',
} as const;

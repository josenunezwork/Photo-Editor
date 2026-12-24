/**
 * For a test that starts a command with an environment of its own: such a command does not see that a test runs it, and
 * would make or use built workers. Spread this into that environment, so every test runs the source (built.ts).
 */
export const SOURCE_WORKERS = { GIMPSHOP_BATCH_BUILD: 'off' } as const;

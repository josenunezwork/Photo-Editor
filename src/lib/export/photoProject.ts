/**
 * The project an open photo belongs to. The part that knows the links fills it in, so that the export memory can keep
 * each project's settings apart without loading, or being loaded by, the projects.
 */
export const photoProject: { of: (documentId: string) => string | undefined } = { of: () => undefined };

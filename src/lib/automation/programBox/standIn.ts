/** An answer of a photo tool that is neither made nor refused: it stands in for what is not there yet (askRoad/passes.ts), and what a program keeps from then on may hold it. */
export const isStandInAnswer = ({ header }: { readonly header: Readonly<Record<string, unknown>> }): boolean => typeof header.refused !== 'string' && typeof header.step !== 'string';

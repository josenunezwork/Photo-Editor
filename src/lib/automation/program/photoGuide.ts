export const NO_MODEL = 'No image model is there for this wish: `imagine` refuses, and a hard edge cannot be had. Do it with the other commands, or let `answer` say what is missing.';
/** The commands with the photo tools. That there is no image model stands before the first group: a group goes along only when the wish calls for it. */
export const photoGuide = (page: string, photoTools: string, canPaint: boolean): string => `${page.trim()}\n\n${canPaint ? photoTools.trim() : photoTools.trim().replace(/^(?=## )/mu, () => `${NO_MODEL}\n\n`)}`;

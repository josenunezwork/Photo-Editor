/**
 * What a picture of the image model costs, in micro-dollars: the one place where these numbers stand. The worker's price table
 * (scripts/generalImageWorker/imagePrices.ts, with the page they were read from and the day), Ask's reckoning and Power's words
 * take them from here. Ask and the image engine ask for one or two thousand pixels a side, never more.
 */
export const PICTURE_PRICE = Object.freeze({ input: 1.5, textOutput: 7.5, image1K: 33_600, image2K: 50_400 });

/** Tokens: what a picture is told and shown, the most thought ever seen for one, and what one is held for, over three times that. */
const TOLD = 4000, THOUGHT = 1639, MOST_THOUGHT = 6000;
const inDollars = (micros: number): number => Math.ceil(micros / 10_000) / 100;
/** What Ask counts for a picture whose own price is not told: a large one with all that comes with it, up to the next cent. */
export const PICTURE_USD = inDollars(PICTURE_PRICE.image2K + TOLD * PICTURE_PRICE.input + THOUGHT * PICTURE_PRICE.textOutput);
/** What is held for a picture until its price is known. The model takes no limit for a single one. */
export const PICTURE_HOLD_USD = inDollars(PICTURE_PRICE.image2K + MOST_THOUGHT * PICTURE_PRICE.textOutput);
/** What is said of one picture: the large one by itself, to the nearest cent. */
export const ABOUT_A_PICTURE = `About ${String(Math.round(PICTURE_PRICE.image2K / 10_000))} cents a picture`;

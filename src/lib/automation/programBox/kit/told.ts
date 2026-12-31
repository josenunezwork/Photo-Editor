/** What a command has to say of the picture it made: it goes with the picture, for the program and for the sentence to the person. */
import type { Picture } from './pictures';

export interface Told { /** One sentence of what was done. */ readonly said: string; /** 0 to 1: how sure it is that nobody has to look. */ readonly sure: number; /** What may be wrong, one sentence each. */ readonly wrong: readonly string[] }
/** From here on nobody has to look. */
export const SURE = 0.7;
export const told = <T extends Picture>(picture: T, { said, sure, wrong }: Told): T & Told => ({ ...picture, said, sure: Math.round(Math.min(1, Math.max(0, sure)) * 100) / 100, wrong });

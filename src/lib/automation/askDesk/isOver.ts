import { isRecord } from '@/lib/guards';

/** The photo is another one now, or was closed: nothing goes on, and whoever called knows what to do. */
export const isOver = (error: unknown): boolean => isRecord(error) && error.code === 'changed';

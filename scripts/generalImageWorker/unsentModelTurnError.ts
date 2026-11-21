import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';

/** A refusal the worker adapter can prove happened before any provider dispatch in the turn. */
export class UnsentModelTurnError extends GeneralImageModelTurnError {}

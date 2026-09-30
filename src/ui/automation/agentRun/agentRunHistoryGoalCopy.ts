export type AgentRunHistoryGoalOutcome = 'drafted' | 'queued' | 'refused';

export const AGENT_RUN_HISTORY_GOAL_ACTION_COPY = Object.freeze({
  idle: 'Use as New Goal',
  adding: 'Adding Goal…',
  addingAnother: 'Adding Another Goal…',
});

export const AGENT_RUN_HISTORY_GOAL_COPY = Object.freeze({
  drafted:
    'Goal text added to a new draft. No run started and no consent was granted.',
  queued:
    'Goal text added to the brief inbox. No run started and no consent was granted.',
  refused:
    'The goal was not added to a draft or the brief inbox. No run started and no consent was granted.',
  unconfirmed:
    'Could not confirm whether the goal was drafted or queued. Check the goal field and brief inbox before trying again. No run started and no consent was granted.',
});

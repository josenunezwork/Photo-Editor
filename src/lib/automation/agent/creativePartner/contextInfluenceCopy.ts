export const contextInfluenceCopy = Object.freeze({
  temperature: (value: number) => `Use the included temperature value ${value / 1000}.`,
  comparedVeto: (value: number) => `Review the saved objection to temperature ${value / 1000}.`,
  unresolvedTemperature: 'Review the included reference; it has no supported temperature value.',
  resolvedChoice: (text: string) => `Previously resolved choice: ${text}`,
  standingObjective: (text: string) => `Project objective: ${text}`,
  standingKeep: (lines: readonly string[]) => `Keep: ${lines.join('; ')}`,
  standingAvoid: (lines: readonly string[]) => `Avoid: ${lines.join('; ')}`,
  standingChecks: (lines: readonly string[]) => `Success checks: ${lines.join('; ')}`,
  emptyBrief: 'Review the included project brief.',
});

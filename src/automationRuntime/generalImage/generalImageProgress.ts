type Criterion = Readonly<{ id: string; text: string }>;
type Plateau = { intent: string; family: string; criteria: readonly Criterion[]; failures: number };

/** Assignment-local reviewed failure evidence; it carries no execution authority. */
export class GeneralImageProgress {
  private plateaus: Plateau[] = [];

  clear(): void { this.plateaus = []; }

  private intent(goal: string, directions: readonly string[]): string {
    return JSON.stringify([goal, directions.filter((direction, index) => index === 0 || direction !== directions[index - 1])]);
  }

  record(goal: string, directions: readonly string[], family: string, criteria: readonly Criterion[]): void {
    if (!family || criteria.length === 0) return;
    const intent = this.intent(goal, directions);
    const sorted = [...criteria].sort((a, b) => a.id.localeCompare(b.id));
    const previous = this.plateaus.find(item => item.intent === intent && item.family === family && JSON.stringify(item.criteria) === JSON.stringify(sorted));
    if (previous) previous.failures += 1;
    else this.plateaus = [...this.plateaus, { intent, family, criteria: sorted, failures: 1 }].slice(-32);
  }

  improve(previous: readonly string[], next: readonly string[]): void {
    if (next.length <= previous.length || !previous.every(id => next.includes(id))) return;
    const gained = next.filter(id => !previous.includes(id));
    this.plateaus = this.plateaus.filter(item => !item.criteria.some(criterion => gained.includes(criterion.id)));
  }

  advice(goal: string, directions: readonly string[], current: readonly Criterion[]): readonly string[] {
    const intent = this.intent(goal, directions);
    return this.plateaus.filter(item => item.intent === intent && item.failures >= 2 && item.criteria.every(criterion => current.some(value => value.id === criterion.id && value.text === criterion.text))).map(item =>
      `Repeated reviewed failures for ${item.criteria.map(criterion => criterion.id).join(', ')} using ${item.family}. Consider a different strategy or provide a grounded revised hypothesis.`);
  }
}

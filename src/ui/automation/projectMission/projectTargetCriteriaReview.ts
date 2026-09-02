import type {
  ProjectTargetCriteriaV1,
  ProjectTargetPredicateV1,
} from '@/lib/automation/project/projectTargetCriteria';

const PREDICATE_LABELS: Readonly<Record<ProjectTargetPredicateV1['field'], string>> = Object.freeze({
  'aspect-ratio': 'Aspect ratio',
  flag: 'Flag',
  height: 'Height',
  'layer-count': 'Layer count',
  megapixels: 'Megapixels',
  orientation: 'Orientation',
  rating: 'Rating',
  'source-kind': 'Source kind',
  title: 'Title',
  width: 'Width',
});

function comparisonLabel(operator: 'eq' | 'gte' | 'lte'): string {
  return operator === 'eq' ? 'equals' : operator === 'gte' ? 'is at least' : 'is at most';
}

function predicateValueLabel(predicate: Exclude<ProjectTargetPredicateV1, Readonly<{ field: 'rating'; operator: 'unset' }>>): string {
  if (predicate.field === 'flag') return predicate.value === 'pick' ? 'Picked' : predicate.value === 'reject' ? 'Rejected' : 'Unflagged';
  if (predicate.field === 'orientation') return predicate.value === 'landscape' ? 'Landscape' : predicate.value === 'portrait' ? 'Portrait' : 'Square';
  if (predicate.field === 'source-kind') return predicate.value === 'handle' ? 'Original file' : 'Local snapshot';
  if (predicate.field === 'rating') return `${predicate.value} ${predicate.value === 1 ? 'star' : 'stars'}`;
  return String(predicate.value);
}

function orderLabel(order: ProjectTargetCriteriaV1['order']): string {
  return order === 'project-order' ? 'Project order'
    : order === 'rating-desc' ? 'Highest rating first'
      : order === 'added-newest' ? 'Newest added first'
        : 'Title A–Z';
}

/** A complete, local review of every closed AST field before it can replace rules. */
export function formatProjectTargetCriteriaReview(criteria: ProjectTargetCriteriaV1): readonly string[] {
  const predicates = criteria.predicates.length === 0
    ? ['Predicates: no filters']
    : criteria.predicates.map((predicate, index) => {
      const field = PREDICATE_LABELS[predicate.field];
      if (predicate.field === 'rating' && predicate.operator === 'unset') return `Predicate ${index + 1}: ${field} is unset`;
      if (predicate.field === 'title') return `Predicate ${index + 1}: ${field} ${predicate.operator.replace(/-/gu, ' ')} “${predicate.value}”`;
      if ('value' in predicate) {
        const comparison = predicate.operator === 'eq' ? 'equals' : comparisonLabel(predicate.operator);
        return `Predicate ${index + 1}: ${field} ${comparison} ${predicateValueLabel(predicate)}`;
      }
      throw new TypeError('Project target criteria predicate is incomplete.');
    });
  return Object.freeze([
    `Match: ${criteria.match === 'all' ? 'all predicates' : 'any predicate'}`,
    ...predicates,
    `Order: ${orderLabel(criteria.order)}`,
    `Maximum matches: ${criteria.take === null ? 'all matches' : criteria.take.toString()}`,
  ]);
}

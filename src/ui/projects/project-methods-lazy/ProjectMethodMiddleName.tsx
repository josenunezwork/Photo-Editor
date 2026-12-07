/** Characters kept whole at the end of a name; shop file names differ at their end ("…-6-door", "…-7-door"). */
export const MIDDLE_NAME_TAIL = 10;

/**
 * A name shortened once, to the width it has: the head truncates with an ellipsis and the tail never shrinks, so
 * the ellipsis lands in the middle only when the name does not fit. The full name stays in `title`.
 */
export function ProjectMethodMiddleName({ name, className = '' }: { readonly name: string; readonly className?: string }) {
  const split = name.length > MIDDLE_NAME_TAIL * 2 ? name.length - MIDDLE_NAME_TAIL : name.length;
  return <span className={`flex min-w-0 ${className}`} data-project-method-middle-name="true" title={name}>
    <span className="min-w-0 truncate">{name.slice(0, split)}</span>
    {split < name.length ? <span className="shrink-0 whitespace-pre">{name.slice(split)}</span> : null}
  </span>;
}

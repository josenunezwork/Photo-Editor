import type { ReactNode } from 'react';

/** One titled block of the look form: no box, 12 px between rows, sections sit 24 px apart. */
export function FormSection({ title, children, ...rest }: {
  readonly title: string;
  readonly children: ReactNode;
  readonly [key: `data-${string}`]: string | undefined;
}) {
  return <div className="grid gap-3" {...rest}>
    <h4 className="text-[13px] font-semibold text-primary">{title}</h4>
    {children}
  </div>;
}

/**
 * A label column (140 px, Meta) beside the control. The label is visual only: each control carries its own accessible
 * name, so the pair is never announced twice.
 */
export function FormRow({ label, children, ...rest }: {
  readonly label: string;
  readonly children: ReactNode;
  readonly [key: `data-${string}`]: string | undefined;
}) {
  return <div className="grid grid-cols-[140px_minmax(0,1fr)] items-start gap-x-3" {...rest}>
    <span aria-hidden="true" className="flex min-h-7 items-center text-[11px] text-secondary">{label}</span>
    <div className="grid min-w-0 gap-1.5">{children}</div>
  </div>;
}

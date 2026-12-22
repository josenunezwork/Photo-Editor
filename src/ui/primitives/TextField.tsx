import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';

import { clsx } from 'clsx';

import { TEXT_FIELD_CLASS, type TextFieldSize } from './textFieldClass';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'type'> {
  label: ReactNode;
  /** Why the text is refused. Marks the field invalid, describes it, and takes the place of `note`. */
  error?: ReactNode;
  /** One quiet line under the field that describes it. */
  note?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
  /** Width of the label column, so rows of different kinds in one dialog share an edge. */
  labelWidth?: number;
  size?: TextFieldSize;
}

/** A labelled one-line text field: the label names it, and the line under it (`error`, else `note`) describes it. */
export function TextField({ className, error, id, inputRef, label, labelWidth = 72, note, size = 'dialog', ...props }: TextFieldProps) {
  const ownId = useId();
  const fieldId = id ?? ownId;
  const line = error || note;
  const lineId = fieldId + '-line';
  return (
    <div className="grid items-center gap-x-2 gap-y-1.5" style={{ gridTemplateColumns: `${labelWidth}px minmax(0, 1fr)` }}>
      <label className={size === 'dialog' ? 'text-[12px] text-secondary' : 'text-[11px] text-secondary'} htmlFor={fieldId}>{label}</label>
      <input
        {...props}
        aria-describedby={clsx(props['aria-describedby'], line ? lineId : null) || undefined}
        aria-invalid={error ? true : props['aria-invalid']}
        className={clsx(TEXT_FIELD_CLASS[size], className)}
        id={fieldId}
        ref={inputRef}
        type="text"
      />
      {line ? (
        <p className={clsx('col-start-2 min-w-0 break-words text-[11px] leading-4', error ? 'text-primary' : 'text-muted')} id={lineId}>{line}</p>
      ) : null}
    </div>
  );
}

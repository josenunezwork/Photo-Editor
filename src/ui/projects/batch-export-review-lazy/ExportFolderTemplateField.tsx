import { useRef } from 'react';

import { FOLDER_TEMPLATE_TOKENS } from '@/lib/library/batchExportNameTemplate';

import { Select } from '@/ui/primitives/Select';

import { BATCH_EXPORT_REVIEW_COPY } from './batchExportReviewCopy';

const COPY = BATCH_EXPORT_REVIEW_COPY.folderTemplate;
/** Radix items cannot carry an empty value, so the prompt row has its own; choosing it does nothing. */
const INSERT_PROMPT = '__insert__';
const TOKEN_LABELS = BATCH_EXPORT_REVIEW_COPY.template.tokens;

/**
 * The optional "Subfolder" pattern for folder and ZIP exports: one level, in the name pattern's `{token}` grammar.
 * The dialog owns the reasons a pattern is refused and the planned paths; this shows them, with the first three paths.
 */
export function ExportFolderTemplateField({
  id, value, onChange, problem, previewPaths, labelClassName, fieldClassName, metaClassName,
}: {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Why the pattern cannot place these photos, in words; null when it can (or is empty). */
  readonly problem: string | null;
  /** The planned relative paths, in export order; only the first three are shown. */
  readonly previewPaths: readonly string[];
  readonly labelClassName: string;
  readonly fieldClassName: string;
  readonly metaClassName: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  const insert = (token: string) => {
    const start = field.current?.selectionStart ?? value.length;
    const end = field.current?.selectionEnd ?? start;
    const text = `{${token}}`;
    onChange(value.slice(0, start) + text + value.slice(end));
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(start + text.length, start + text.length);
    });
  };
  const active = value.trim().length > 0;
  return (
    <div className="grid gap-1" data-batch-export-folder-template="true">
      <label className={labelClassName} htmlFor={id}>{COPY.label}</label>
      <div className="flex min-w-0 items-center gap-2">
        <input
          aria-describedby={`${id}-help`}
          aria-invalid={problem ? true : undefined}
          className={`${fieldClassName} min-w-0 grow font-mono`}
          id={id}
          onChange={event => onChange(event.target.value)}
          placeholder={COPY.placeholder}
          ref={field}
          spellCheck={false}
          type="text"
          value={value}
        />
        <Select
          className="h-8 shrink-0 [@media(pointer:coarse)]:min-h-11"
          label={COPY.insertLabel}
          onChange={(next) => {
            const token = FOLDER_TEMPLATE_TOKENS.find(item => item === next);
            if (token) insert(token);
          }}
          options={[
            { value: INSERT_PROMPT, label: BATCH_EXPORT_REVIEW_COPY.template.insertPrompt },
            ...FOLDER_TEMPLATE_TOKENS.map(token => ({ value: token, label: TOKEN_LABELS[token] })),
          ]}
          value={INSERT_PROMPT}
        />
      </div>
      {problem ? (
        <p className="text-[11px] leading-4 text-primary" id={`${id}-help`} role="alert">{problem}</p>
      ) : (
        <p className={metaClassName} id={`${id}-help`}>{COPY.help}</p>
      )}
      {active && problem === null && previewPaths.length > 0 ? (
        <div className="grid gap-0.5 rounded-floating bg-control-fill px-3 py-2" data-batch-export-folder-paths="true">
          <span className={metaClassName}>{COPY.firstPaths}</span>
          <ul className="grid gap-0.5" role="list">
            {previewPaths.slice(0, 3).map(path => (
              <li className="break-words font-medium text-primary" key={path}>{path}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

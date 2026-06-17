import { CheckCircle2 } from 'lucide-react';

const states = ['New document', 'Imported image', 'Added adjustment layer', 'Changed opacity', 'Selected brush tool'];

export function HistoryPanel() {
  return (
    <div className="p-3">
      <div className="overflow-hidden rounded border border-border bg-input">
        {states.map((state, index) => {
          const current = index === 3;

          return (
            <div
              className={current ? 'flex h-8 items-center gap-2 border-b border-border bg-active px-2 text-primary last:border-b-0' : 'flex h-8 items-center gap-2 border-b border-border px-2 text-secondary transition-colors duration-150 ease-pro last:border-b-0 hover:bg-hover'}
              key={state}
            >
              <span className="numeric w-5 text-[10px] text-muted">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate text-[12px]">{state}</span>
              {current ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-accent" /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}


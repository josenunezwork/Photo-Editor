import { Fragment } from 'react';

type StepStatus = 'done' | 'live' | 'todo';

/**
 * How far a request is, as dots joined into one track: finished, one wide live dot, open. The live dot widens into place
 * and the line before it fills once when its step starts; nothing loops, because the mark beside the sentence already moves.
 * A paused step keeps its width and goes hollow. `current` is the running step, or `count` when every step is finished.
 * It follows the request's own step and never a clock. Decorative: the caller says the step in words.
 */
export function AskStepTrack({ count, current, paused = false }: Readonly<{ count: number; current: number; paused?: boolean }>) {
  return <span data-ask-step-track={current + 1} aria-hidden="true" className="flex shrink-0 items-center gap-0.5">
    {Array.from({ length: count }, (_, index) => {
      const status: StepStatus = index < current ? 'done' : index === current ? 'live' : 'todo';
      const look = status === 'live' ? (paused ? 'w-3.5 border border-[var(--text-secondary)] bg-transparent' : 'w-3.5 bg-ask') : status === 'done' ? 'w-1.5 bg-[var(--text-secondary)]' : 'w-1.5 border border-control bg-transparent';
      return <Fragment key={index}>
        {index > 0 ? <span data-ask-step-link={status === 'todo' ? 'ahead' : 'reached'} className="block h-px w-2.5 bg-[var(--border-control)]">
          <span className={`block h-full origin-left bg-[var(--text-secondary)] transition-transform duration-[var(--mo-arrive)] ease-pro motion-reduce:transition-none ${status === 'todo' ? 'scale-x-0' : 'scale-x-100'}`} />
        </span> : null}
        <span data-ask-step-dot={status} className={`block h-1.5 rounded-full transition-[width,background-color] duration-[var(--mo-enter)] ease-pro motion-reduce:transition-none ${look}`} />
      </Fragment>;
    })}
  </span>;
}

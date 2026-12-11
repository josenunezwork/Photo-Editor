/** Ask's muted line about the project's earlier choices, under Ask's reply; nothing when there is no line. */
export function AskProjectEarlierLine({ line }: Readonly<{ line: string | null }>) {
  return line ? <p data-ask-project-earlier="true" className="min-w-0 break-words px-1 text-[12px] leading-5 text-secondary">{line}</p> : null;
}

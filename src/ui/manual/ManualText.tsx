import type { ReactNode } from 'react';

/** The name a link gives a heading: "Zoom & compare" is `zoom--compare`. */
export const headingId = (text: string): string => text.toLowerCase().replace(/[`*]/gu, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/gu, '-');

type OnPage = (id: string, heading: string | null) => void;

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|(?<![\p{L}\p{N}*])[*_]([^*_]+)[*_](?![\p{L}\p{N}*])|!?\[([^\]]*)\]\(([^)\s]+)\)/gu;

/** Words of one line. A link to another page of the manual turns to it; one that leaves the app stays plain words. */
function inline(text: string, page: string, onPage: OnPage): ReactNode[] {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, code, bold, italic, label, href] = match, key = match.index;
    if (key > at) parts.push(text.slice(at, key));
    at = key + whole.length;
    if (code !== undefined) parts.push(<code className="rounded bg-inset px-1 py-0.5 font-mono text-[12px] text-primary" key={key}>{code}</code>);
    else if (bold !== undefined) parts.push(<strong className="font-semibold text-primary" key={key}>{inline(bold, page, onPage)}</strong>);
    else if (italic !== undefined) parts.push(<em key={key}>{inline(italic, page, onPage)}</em>);
    else if (!whole.startsWith('!')) {
      const [, id, heading] = /^(?:([a-z-]+)\.md)?(?:#(.+))?$/u.exec(href!) ?? [];
      parts.push(id || heading ? <button className="focus-ring rounded text-left text-primary underline underline-offset-2 hover:no-underline" key={key}
        onClick={() => onPage(id ?? page, heading ?? null)} type="button">{inline(label!, page, onPage)}</button> : <span key={key}>{inline(label!, page, onPage)}</span>);
    }
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

const LIST = /^\s*(?:[-*]|\d+\.) /u;
const cells = (row: string): string[] => row.trim().replace(/^\||\|$/gu, '').split(/(?<!\\)\|/u).map((cell) => cell.trim().replace(/\\\|/gu, '|'));

/** One page of the manual. It reads the few forms the pages are written in: headings, lists, tables, code and paragraphs. Pictures are left out. */
export function ManualText({ onPage, page, text }: { onPage: OnPage; page: string; text: string }) {
  const words = (said: string) => inline(said, page, onPage);
  const lines = text.replace(/<!--[\s\S]*?-->/gu, '').replace(/<\/?(?:a|details|summary)\b[^>]*>/gu, '').split('\n'), blocks: ReactNode[] = [];
  for (let at = 0; at < lines.length;) {
    const line = lines[at]!, key = at;
    const take = (goesOn: (next: string) => boolean): string[] => { const from = at; do at += 1; while (at < lines.length && goesOn(lines[at]!)); return lines.slice(from, at); };
    const heading = /^(#{1,4}) (.+)$/u.exec(line);
    if (!line.trim() || /^!\[[^\]]*\]\([^)]*\)\s*$/u.test(line)) at += 1;
    else if (heading) {
      at += 1;
      const level = heading[1]!.length, Tag = level === 1 ? 'h3' : level === 2 ? 'h4' : 'h5';
      blocks.push(<Tag className={`scroll-mt-2 font-semibold text-primary ${level === 1 ? 'text-[20px] leading-7' : level === 2 ? 'mt-7 text-[15px] leading-6' : 'mt-5 text-[13px] leading-5'}`}
        data-manual-heading={headingId(heading[2]!)} key={key} tabIndex={-1}>{words(heading[2]!)}</Tag>);
    } else if (line.startsWith('```')) {
      const code = take((next) => !next.startsWith('```')).slice(1);
      at += 1;
      blocks.push(<pre className="mt-3 overflow-x-auto rounded bg-inset p-3 font-mono text-[12px] leading-5 text-primary" key={key} tabIndex={0}>{code.join('\n')}</pre>);
    } else if (line.startsWith('|')) {
      const [head, , ...rows] = take((next) => next.startsWith('|'));
      blocks.push(<div className="mt-3 overflow-x-auto" key={key}><table className="w-full border-collapse text-left text-[13px] leading-5">
        <thead><tr>{cells(head!).map((cell, i) => <th className="border-b border-strong py-1.5 pr-4 font-medium text-primary" key={i} scope="col">{words(cell)}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{cells(row).map((cell, j) => <td className="border-b border-strong py-1.5 pr-4 align-top" key={j}>{words(cell)}</td>)}</tr>)}</tbody>
      </table></div>);
    } else if (LIST.test(line)) {
      const items: { said: string; readonly inner: string[] }[] = [];
      for (const said of take((next) => LIST.test(next) || /^\s+\S/u.test(next))) {
        const last = items[items.length - 1];
        if (!LIST.test(said)) { if (last?.inner.length) last.inner[last.inner.length - 1] += ` ${said.trim()}`; else if (last) last.said += ` ${said.trim()}`; }
        else if (last && /^\s/u.test(said)) last.inner.push(said.replace(LIST, ''));
        else items.push({ said: said.replace(LIST, ''), inner: [] });
      }
      const Tag = /^\s*\d/u.test(line) ? 'ol' : 'ul';
      blocks.push(<Tag className={`mt-2 space-y-1.5 pl-5 ${Tag === 'ol' ? 'list-decimal' : 'list-disc'}`} key={key}>
        {items.map(({ said, inner }, i) => <li key={i}>{words(said)}{inner.length > 0
          ? <ul className="mt-1.5 list-[circle] space-y-1.5 pl-5">{inner.map((one, j) => <li key={j}>{words(one)}</li>)}</ul> : null}</li>)}</Tag>);
    } else {
      const said = take((next) => next.trim() !== '' && !/^(?:#|\||```|!\[)/u.test(next) && !LIST.test(next));
      // "It looks like this:" before a picture that is left out.
      const showsPicture = lines.slice(at).find((next) => next.trim() !== '')?.startsWith('![') === true, whole = said.map((one) => one.replace(/^> ?/u, '').trim()).join(' ');
      blocks.push(<p className="mt-3 [text-wrap:pretty]" key={key}>{words(showsPicture ? whole.replace(/:$/u, '.') : whole)}</p>);
    }
  }
  return <>{blocks}</>;
}

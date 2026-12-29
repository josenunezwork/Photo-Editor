import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown } from 'lucide-react';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import {
  projectPhotoSelection,
  projectPhotoSelectionRevision,
  selectProjectReviewPhotos,
  subscribeProjectPhotoSelection,
} from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { clearProjectTriage } from '@/ui/projects/projectTriageActions';
import { RadioGroup } from '@/ui/primitives/RadioGroup';
import { askSetGridResultsFor, askSetGridSnapshot, shownGridPhotos, subscribeAskSetGrid } from '@/ui/projects/askSetGridBridge';
import { useAskProjectStanding } from '@/ui/projects/askProjectStanding';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { ASK_SET_SCOPE_COPY as COPY } from './askSetCopy';
import { canTryOneFirst } from './askSetProjectScope';
import { resolveAskSetTargets, type AskSetRememberedScope } from './askSetTargets';
import type { AskSetSampleView } from './askSetTypes';
import { AskWhichPhotos } from './AskWhichPhotos';
import type { AskWhichQuestion } from './useDeferredAskSet';
import { readAskSetBindingFacts, useAskScopeFacts } from './scope/askScopeFacts';

const LINE_THUMBNAILS = 3;

interface ScopeChoice {
  readonly value: string;
  readonly label: string;
  /** Null chooses the whole project: no photo is selected. */
  readonly ids: readonly string[] | null;
}

export interface AskSetScopeLineProps {
  /** The typed words read as a set request, or null while they are none. Words can name other photos than the grid does. */
  readonly request: AskSetCompiledIntent | null;
  /** The words are for the photos that look this way; which those are is known once they are measured. */
  readonly looks?: 'dark' | 'bright' | 'blur' | null;
  /** Reuse wording aimed at open photo tabs (`apply this to all open photos`, `do the same to the others`). */
  readonly tabsReuse?: 'all' | 'others' | null;
  /** The live set takes the words as changes to its drafts, so the line names the drafts. */
  readonly changesDrafts: boolean;
  /** Unkept drafts the words would replace with a new set; 0 when they replace none. */
  readonly replacesDrafts?: number;
  readonly sample: AskSetSampleView | null;
  readonly preparing: boolean;
  readonly rememberedScope: () => AskSetRememberedScope | null;
  readonly forgetScope: () => void;
  readonly onTryOne: () => void;
  /** The wish named some of the photos: the line asks whether only those are meant. */
  readonly which?: AskWhichQuestion | null;
  readonly onWhich?: (answer: 'named' | 'all' | 'stop') => void;
  readonly onFinishSample: () => void;
}

/** Both buttons leave as they are pressed; focus goes to the box, where Send leaves it, instead of to the page. */
function toAskBox(button: HTMLElement): void {
  if (document.activeElement !== button) return;
  button.closest('[data-ask-experience]')?.querySelector<HTMLElement>('[data-ask-composer="true"]')?.focus({ preventScroll: true });
}

const sameIds = (a: readonly string[], b: ReadonlySet<string>) => a.length === b.size && a.every(id => b.has(id));

/** The grid's product groups of two photos or more, read when the picker opens; none until they have loaded. */
function useProductGroups(project: LibraryProject | null, open: boolean): readonly ScopeChoice[] {
  const [groups, setGroups] = useState<{ readonly documents: LibraryProject['documents']; readonly choices: readonly ScopeChoice[] } | null>(null);
  const documents = project?.documents ?? null;
  useEffect(() => {
    if (!open || !documents) return undefined;
    let current = true;
    void Promise.all([import('@/ui/projects/families-lazy/productFamilies'), import('@/ui/projects/families-lazy/projectFamilyScan')])
      .then(([{ groupProductFamilies }, { cachedProductShape }]) => {
        if (!current) return;
        const photos = documents.filter(ref => ref.source.kind !== 'placeholder');
        const shapes = new Map(documents.flatMap(photo => {
          const shape = cachedProductShape(photo.thumbnail);
          return shape === undefined ? [] : [[photo.id, shape] as const];
        }));
        const { families } = groupProductFamilies(documents, shapes, photos);
        setGroups({ documents, choices: families.filter(family => family.photos.length > 1 && family.photos.length < photos.length)
          .map(family => ({ value: `group:${family.id}`, label: COPY.group(family.label, family.photos.length), ids: family.photos.map(photo => photo.id) })) });
      })
      .catch(() => { /* The groups are a shortcut: without them the picker still offers every other choice. */ });
    return () => { current = false; };
  }, [documents, open]);
  return groups?.documents === documents ? groups?.choices ?? [] : [];
}

function Thumbnail({ photo, className }: { readonly photo: Pick<LibraryDocumentRef, 'thumbnail'>; readonly className: string }) {
  return <span aria-hidden="true" className={`block shrink-0 overflow-hidden rounded-sm bg-inset ${className}`}>
    <LibraryThumbnailImage value={photo.thumbnail} fallback={null} alt="" decoding="async" className="h-full w-full object-cover" />
  </span>;
}

/**
 * The line above Ask's box that says which photos the next request changes, opens them, and changes them. It resolves
 * them as the request itself will (`resolveAskSetTargets`), typed words and remembered scope included, so it never
 * names photos the request would skip. Choosing here moves the grid's own selection: there is no second scope to keep.
 */
export function AskSetScopeLine({ request, looks = null, tabsReuse = null, changesDrafts, replacesDrafts = 0, sample, preparing, rememberedScope, forgetScope, onTryOne, onFinishSample, which = null, onWhich }: AskSetScopeLineProps) {
  useAskScopeFacts();
  useLibraryStore(state => state.projects);
  const openTabs = useDocumentTabsStore(state => state.tabs);
  useProjectTriageStore(state => state.view);
  useSyncExternalStore(subscribeProjectPhotoSelection, projectPhotoSelectionRevision, projectPhotoSelectionRevision);
  const grid = useSyncExternalStore(subscribeAskSetGrid, askSetGridSnapshot, askSetGridSnapshot);
  const [open, setOpen] = useState(false);
  const [, redraw] = useState(0);
  const hintId = useId();
  const targets = resolveAskSetTargets({ words: looks ? 'auto' : tabsReuse ? 'tabs' : request?.scope ?? 'auto', onDevice: !request || request.engineStepWords === null, facts: readAskSetBindingFacts(), via: 'typed', remembered: rememberedScope(), excludeCurrentPhoto: request?.excludeCurrentPhoto });
  const { project, scope } = targets;
  const groups = useProductGroups(project, open);
  const needYou = useAskProjectStanding(project?.id ?? null)?.needYou;

  const usable = project?.documents.filter(ref => ref.source.kind !== 'placeholder') ?? [];
  const usableIds = new Set(usable.map(ref => ref.id));
  const selected = project ? projectPhotoSelection(project.id).filter(id => usableIds.has(id)) : [];
  // The person's own selection stays on offer after they try All or a group, until they select something else on the grid.
  const ownSelection = useRef<{ projectId: string; ids: readonly string[] } | null>(null);
  const pickedHere = useRef<string | null>(null);
  if (project && selected.length > 0 && pickedHere.current !== selected.join('\n')) ownSelection.current = { projectId: project.id, ids: selected };
  const own = ownSelection.current?.projectId === project?.id ? ownSelection.current?.ids.filter(id => usableIds.has(id)) ?? [] : [];

  if (which && onWhich) return <AskWhichPhotos named={which.named} projectId={which.projectId} onAnswer={answer => { onWhich(answer); }} />;

  // The review below asks about the first three itself.
  if (sample?.three) return null;

  if (sample) {
    const blocked = sample.keepFirst;
    return <div data-ask-set-sample="true" className="grid gap-1.5 px-3 pt-2 text-[12px] leading-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="min-w-0 flex-1 truncate text-secondary">
          {preparing ? COPY.sampleDrafting(sample.total) : COPY.sampleShown(sample.total, sample.name)}
        </p>
        <button type="button" data-ask-set-sample-rest="true" className={`${ASK_PRIMARY_CLASS} shrink-0`} disabled={!sample.ready || blocked}
          aria-describedby={blocked ? hintId : undefined} onClick={event => { toAskBox(event.currentTarget); onFinishSample(); }}>{COPY.rest(sample.total)}</button>
      </div>
      {blocked ? <p id={hintId} className="text-secondary">{COPY.sampleKeepFirst}</p> : null}
    </div>;
  }

  if (changesDrafts) {
    // The grid bar's own count: a kept, unchanged or reference photo is no draft.
    const drafts = project ? askSetGridResultsFor(project.id, grid)?.drafts ?? 0 : 0;
    return drafts > 0 ? <p data-ask-set-scope="drafts" className="px-3 pt-2 text-[12px] font-medium leading-4 text-primary">{COPY.drafts(drafts)}</p> : null;
  }

  if (tabsReuse) {
    const activeTabId = useDocumentTabsStore.getState().activeTabId;
    const count = openTabs.filter(tab => tab.kind === 'document' && (tabsReuse === 'all' || tab.id !== activeTabId)).length;
    if (count > 1) return <p data-ask-set-scope="tabs" className="px-3 pt-2 text-[12px] font-medium leading-4 text-primary">{tabsReuse === 'others' ? COPY.otherOpenTabs(count) : COPY.openTabs(count)}</p>;
    return null;
  }

  const photos: readonly { readonly id: string; readonly name: string; readonly thumbnail: string | null }[] = scope === 'tabs'
    ? targets.tabs.map(tab => ({ id: tab.tabId, name: tab.name, thumbnail: null }))
    : targets.photos.map(ref => ({ id: ref.id, name: ref.title, thumbnail: ref.thumbnail }));
  if (photos.length === 0) return null;

  const subject = looks ? ` · ${COPY.only[looks]}` : request && request.subjectFilter !== 'all' ? ` · ${COPY.only[request.subjectFilter]}` : '';
  // A filter or a photo review hides photos the request still changes, so the line says how many are on screen.
  const usableShown = project ? (shownGridPhotos(project.id, grid) ?? []).filter(id => usableIds.has(id)) : [];
  const narrowed = scope === 'project' && !request?.excludeCurrentPhoto && usableShown.length > 0 && usableShown.length < usable.length;
  const label = `${scope === 'tabs' ? (request?.excludeCurrentPhoto ? COPY.otherOpenTabs(photos.length) : COPY.openTabs(photos.length))
    : request?.excludeCurrentPhoto ? COPY.otherPhotos(photos.length)
    : photos.length === usable.length ? COPY.all(photos.length) : COPY.these(photos.length)}${subject}${narrowed ? ` · ${COPY.shownNow(usableShown.length)}` : ''}${replacesDrafts > 0 ? ` · ${COPY.replaces(replacesDrafts)}` : ''}`;
  // Words that name the project, the other photos, or the open photos outrank the grid's selection, so no choice here would change them.
  const fromWords = request?.scope === 'project' || request?.scope === 'tabs' || request?.excludeCurrentPhoto === true;

  const covered = new Set(photos.map(photo => photo.id));
  const need = (needYou ?? []).filter(id => usableIds.has(id));
  const offered: ScopeChoice[] = [
    { value: 'all', label: COPY.all(usable.length), ids: null },
    ...(own.length > 0 && own.length < usable.length ? [{ value: 'selection', label: COPY.selected(own.length), ids: own }] : []),
    ...(usableShown.length > 0 && usableShown.length < usable.length ? [{ value: 'shown', label: COPY.shown(usableShown.length), ids: usableShown }] : []),
    ...(need.length > 0 && need.length < usable.length ? [{ value: 'need-you', label: COPY.needYou(need.length), ids: need }] : []),
    ...groups,
  ];
  const chosen = photos.length === usable.length ? 'all' : offered.find(choice => choice.ids && sameIds(choice.ids, covered))?.value ?? '';
  const choose = (value: string) => {
    const choice = offered.find(item => item.value === value);
    if (!project || !choice) return;
    const ids = choice.ids ?? [];
    pickedHere.current = ids.join('\n');
    // A remembered scope would outrank this choice on the next plain request.
    forgetScope();
    // So would Ask's photo review, whose photos a plain request takes while the page lists them.
    if (targets.reviewed && value !== 'shown') clearProjectTriage();
    selectProjectReviewPhotos(project.id, ids);
    redraw(count => count + 1);
  };

  return <div data-ask-set-scope={scope} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 pt-2">
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" aria-label={COPY.show(label)}
          className="btn btn-ghost focus-ring ask-focus-ring -ml-1 inline-flex min-h-7 min-w-0 items-center gap-1.5 rounded px-1 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill">
          {scope === 'tabs' ? null : <span className="flex shrink-0 gap-0.5">
            {photos.slice(0, LINE_THUMBNAILS).map(photo => <Thumbnail key={photo.id} photo={photo} className="h-5 w-5" />)}
          </span>}
          <span className="min-w-0 truncate">{label}</span>
          <ChevronDown aria-hidden="true" size={12} className="shrink-0 text-secondary" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" side="top" sideOffset={6} collisionPadding={12} aria-label={COPY.title}
          data-automation-workspace-host="true" data-ask-set-scope-popover="true"
          className="z-dialog flex max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-24px)] flex-col gap-3 overflow-hidden rounded-floating border border-hairline bg-elevated p-3 text-[12px] text-primary shadow-floating data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out">
          {fromWords ? <p className="shrink-0 leading-4 text-secondary">{COPY.fromWords}</p>
            : scope !== 'tabs' && offered.length > 1 ? <div className="max-h-[min(11rem,calc(var(--radix-popover-content-available-height,440px)*0.45))] shrink-0 overflow-y-auto overscroll-contain">
              <RadioGroup label={COPY.choices} value={chosen} options={offered} onValueChange={choose} />
            </div> : null}
          <ul aria-label={label} data-ask-set-scope-photos="true" className="grid min-h-0 flex-1 max-h-52 content-start grid-cols-4 gap-1.5 overflow-y-auto overscroll-contain" tabIndex={0}>
            {photos.map((photo, index) => <li key={photo.id} title={photo.name} className="min-w-0">
              {scope === 'tabs' ? null : <Thumbnail photo={photo} className="aspect-square w-full" />}
              {/* Names cut to the same few letters, or shared by two photos, are told apart by the number Ask calls each by. */}
              <span className="flex min-w-0 gap-1 text-[11px] leading-4 text-secondary">
                {photos.length > 1 ? <span className="shrink-0 tabular-nums text-primary">{COPY.photoNumber(index + 1)}</span> : null}
                <span className="min-w-0 truncate">{photo.name}</span>
              </span>
            </li>)}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    {/* The sample drafts the first of these same resolved photos, in project order whatever order the grid shows. */}
    {looks === null && canTryOneFirst(request, scope, photos.length) ? <button type="button" data-ask-set-try-one="true" className={`${ASK_QUIET_ACTION_CLASS} shrink-0`}
      title={COPY.tryOneHint(photos[0]!.name, photos.length)} onClick={event => { toAskBox(event.currentTarget); onTryOne(); }}>{COPY.tryOne}</button> : null}
  </div>;
}

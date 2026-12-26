import { resolvePaletteActionIds } from '@/lib/command/commandPaletteCore';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { clsx } from 'clsx';
import { ArrowRight, CircleX, CornerDownLeft, Lightbulb, Search, Star, X } from 'lucide-react';

import { publishAskWorkspaceDraft } from '@/lib/shell/askWorkspaceDraft';
import { getProjectSimilarShotsCommand, subscribeProjectSimilarShotsCommand } from '@/lib/shell/projectSimilarShotsCommand';
import {
  COMMAND_PALETTE_PAGE_COPY,
  COMMAND_PALETTE_CONTINUITY_COPY,
  COMMAND_PALETTE_EFFECT_COPY,
  commandPaletteCorrectedLine,
  commandPaletteDisplayTitle,
  commandPaletteFavoriteCommandAriaLabel,
  commandPaletteHiddenReasonLine,
  commandPaletteRefusalLine,
  commandPaletteRowPlace,
  commandPaletteSharedNeed,
  commandPaletteSharedReasonLine,
} from '@/lib/command/commandPaletteCopy';
import { shortcutGlyphLabel } from '@/lib/shell/keymap';
import { ASK_ENTRY_COPY, askDraftOfferAriaLabel, commandSearchDescription, commandSearchPlaceholder } from '@/lib/shell/askEntryCopy';
import {
  COMMAND_PALETTE_AGENT_OFFER_ROW_ID,
  COMMAND_PALETTE_AGENT_OPEN_COMMAND_ID,
  canActivatePaletteResultByPointer,
  commandPaletteAgentOfferSubtitle,
  commandPaletteClearQueryMeta,
  commandPaletteCloseMeta,
  commandPaletteDisabledReasonLabel,
  commandPaletteEmptyState,
  commandPaletteFooterMeta,
  commandPaletteGroupFilterItems,
  commandPaletteKeywordCue,
  commandPalettePaginationMeta,
  commandPaletteOptionAriaLabel,
  commandPaletteQueryInsight,
  commandPaletteRecentCommandItems,
  commandPaletteSuggestedQueryItems,
  firstActiveResultIndex,
  nextActiveResultIndex,
  commandPaletteRowAppliesAtOnce,
  type MatchRange,
  type PaletteCommand,
  type PaletteEmptyState,
  type PaletteQueryInsight,
} from '@/lib/command/commandPalette';
import { COMMAND_PALETTE_RECENT_SECTION, commandPaletteHomeSection, searchPaletteCommands } from '@/lib/command/commandPaletteSearch';
import { loadCommandPaletteRequestProbe, type CommandPaletteRequestProbe } from '@/lib/command/commandPaletteRequestProbe';
import { commandPaletteAskDraftMatch, commandPaletteAskOffer, commandPaletteAskOfferIndex, commandPaletteAskRequestMatch } from './commandPaletteAgentOffer';
import { MAX_CONTEXTUAL_COMMANDS, type ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import {
  isFavoriteCommand,
  loadFavoriteCommands,
  persistFavoriteCommands,
  toggleFavoriteCommand,
} from '@/lib/shell/favoriteCommands';
import { clearRecentCommands, loadRecentCommands, persistRecentCommands, recentCommandsWith } from '@/lib/recent/recentCommands';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import type { CommandPaletteSearchSnapshot } from '@/lib/command/commandPaletteSearchSnapshot';
import { BUTTON_CHIP, BUTTON_ICON, BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { commandPaletteGlyph } from './commandPaletteGlyph';
import { initialCommandPaletteNavigation, inspectedCommandPaletteNavigation, reconcileCommandPaletteNavigation } from './commandPaletteNavigation';

export interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  contextualSuggestions: readonly ContextualCommandSuggestion[];
  experienceMode: ExperienceMode;
  hasDocument: boolean;
  isFreshBlankCanvas: boolean;
  beforeRun?: (command: PaletteCommand) => boolean;
  onOpenChange: (open: boolean) => void;
  /** `ran` is true when a command was chosen, false when the search was only closed. */
  onReturnFocus?: (ran: boolean) => void;
  previousSearch?: CommandPaletteSearchSnapshot | null;
  onSearchSnapshotChange?: (snapshot: CommandPaletteSearchSnapshot | null) => void;
  /** What was typed while this surface was still loading. Stable, so it never restarts a search. */
  typedAhead?: () => string;
}

const LIST_ID = 'command-palette-list';
const MATCH_PAGE_SIZE = 60;
// A burst of keystrokes recomputes the result state on every pass; announcing
// each one would talk over the typist. This is the settle the WAI-ARIA combobox
// pattern asks for, and the same "one sentence, no competing announcement"
// discipline the IMP62 Curves deviation recorded.
const ANNOUNCEMENT_SETTLE_MS = 350;

// MAGIC2 P1: the on-device planner, fetched once per page with the Agent chunk the first time the words typed
// could be a request (no command title matches them, or Ask is already offered) where Ask exists — so an
// ordinary search ("blur", "levels") never fetches it. Held here so a later open answers on the first keystroke.
let requestProbeLoad: Promise<CommandPaletteRequestProbe | null> | null = null;
function loadRequestProbeOnce(): Promise<CommandPaletteRequestProbe | null> {
  requestProbeLoad ??= loadCommandPaletteRequestProbe().then((probe) => {
    if (!probe) requestProbeLoad = null;
    return probe;
  });
  return requestProbeLoad;
}

// The palette already shows its result state to sighted readers — the "All N"
// chip, the active group chip, and the no-match panel.
// This composes those same values into the one sentence the live region
// speaks; it invents no copy of its own.
export function commandPaletteAnnouncement(
  hasQuery: boolean,
  queryInsight: PaletteQueryInsight | null,
  emptyState: PaletteEmptyState | null,
  activeGroupFilter: string | null,
): string {
  if (!hasQuery) {
    return '';
  }

  if (!queryInsight) {
    return emptyState ? emptyState.title : '';
  }

  return activeGroupFilter === null
    ? queryInsight.resultSummary
    : activeGroupFilter + ': ' + queryInsight.resultSummary;
}

/** `ranges` index the printed (display) title: the palette ranks on the words it shows. */
function highlightTitle(title: string, ranges: MatchRange[]) {
  if (ranges.length === 0) {
    return title;
  }

  const segments: Array<{ text: string; match: boolean }> = [];
  let cursor = 0;

  for (const [start, end] of ranges) {
    if (start > cursor) {
      segments.push({ text: title.slice(cursor, start), match: false });
    }

    segments.push({ text: title.slice(start, end), match: true });
    cursor = end;
  }

  if (cursor < title.length) {
    segments.push({ text: title.slice(cursor), match: false });
  }

  return segments.map((segment, index) => (
    <Fragment key={index}>
      {segment.match ? <mark className="bg-transparent font-semibold text-accent-hover">{segment.text}</mark> : segment.text}
    </Fragment>
  ));
}

interface CommandChipProps extends Omit<React.ComponentPropsWithoutRef<'button'>, 'aria-label' | 'onClick'> {
  ariaLabel: string;
  command: PaletteCommand;
  onRun: (command: PaletteCommand) => void;
}

/** A pinned or recent command above the list. An unavailable one stays focusable so its reason can be read. */
function CommandChip({ ariaLabel, command, onRun, ...buttonProps }: CommandChipProps) {
  return (
    <Tooltip content={commandPaletteDisabledReasonLabel(command) ?? command.group} side="bottom">
      <button
        {...buttonProps}
        aria-disabled={!command.enabled}
        aria-label={ariaLabel}
        className={`${BUTTON_CHIP} max-w-full gap-1.5`}
        onClick={() => onRun(command)}
        type="button"
      >
        <span className="max-w-[180px] truncate">{commandPaletteDisplayTitle(command)}</span>
        <span className="numeric shrink-0 text-[11px] leading-none text-muted">
          {command.shortcut ? shortcutGlyphLabel(command.shortcut) : command.group}
        </span>
      </button>
    </Tooltip>
  );
}

export function CommandPalette({
  open,
  commands,
  contextualSuggestions,
  experienceMode,
  hasDocument,
  isFreshBlankCanvas,
  beforeRun,
  onOpenChange,
  onReturnFocus,
  previousSearch: retainedSearch = null,
  onSearchSnapshotChange,
  typedAhead,
}: CommandPaletteProps) {
  const canvasActions = useOptionalCanvasActions();
  const [query, setQuery] = useState('');
  const [navigation, setNavigation] = useState(initialCommandPaletteNavigation);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [previousSearch, setPreviousSearch] = useState(retainedSearch);
  const [resumedSearch, setResumedSearch] = useState(false);
  const [askDraftFailure, setAskDraftFailure] = useState<string | null>(null);
  /** The unavailable command last pressed; the count makes a second press on it read out again. */
  const [refused, setRefused] = useState<{ command: PaletteCommand; presses: number } | null>(null);
  const [requestProbe, setRequestProbe] = useState<CommandPaletteRequestProbe | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [storedRecentCommandIds, setRecentCommandIds] = useState<string[]>(() => loadRecentCommands());
  const [storedFavoriteCommandIds, setFavoriteCommandIds] = useState<string[]>(() => loadFavoriteCommands());
  const projectSimilar = useSyncExternalStore(subscribeProjectSimilarShotsCommand, getProjectSimilarShotsCommand);
  const allCommands = useMemo(() => {
    const hasHub = commands.some((command) => command.id === 'editor.window.project-hub');
    if ((!projectSimilar && !hasHub) || commands.some((command) => command.id === 'project.view.group-similar-shots')) {
      return commands;
    }
    return [
      ...commands,
      {
        id: 'project.view.group-similar-shots',
        group: 'View',
        title: projectSimilar?.active ? 'Ungroup Similar Shots' : 'Group Similar Shots',
        aliasTitles: ['Group Similar Shots', 'Similar Shots'],
        keywords: 'group similar shots stack burst compare shots pick best sharpest duplicates same moment',
        enabled: projectSimilar ? projectSimilar.canGroup : false,
        disabledReason: projectSimilar
          ? (projectSimilar.canGroup ? undefined : 'Add at least 2 photos to group similar shots')
          : 'Open a project with photos to group similar shots',
        humanOnly: true,
        run: () => { projectSimilar?.toggle(); },
      } satisfies PaletteCommand,
    ];
  }, [commands, projectSimilar]);
  const recentCommandIds = useMemo(() => resolvePaletteActionIds(allCommands, storedRecentCommandIds), [allCommands, storedRecentCommandIds]);
  const favoriteCommandIds = useMemo(() => resolvePaletteActionIds(allCommands, storedFavoriteCommandIds), [allCommands, storedFavoriteCommandIds]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const composingRef = useRef(false);
  const managedFocusOnCloseRef = useRef(false);
  const ranRef = useRef(false);
  const searchIntentRef = useRef(false);
  const snapshotOnCloseRef = useRef<(() => CommandPaletteSearchSnapshot | null) | undefined>(undefined);
  const capturedOnCloseRef = useRef(false);
  const snapshotPublisherRef = useRef(onSearchSnapshotChange);
  snapshotPublisherRef.current = onSearchSnapshotChange;

  // Ranking retains the whole corpus. The page cap is presentation-only: group
  // counts and filters must describe every match, including commands past page one.
  const search = useMemo(
    () => searchPaletteCommands(allCommands, query, recentCommandIds, commandPaletteDisplayTitle),
    [allCommands, query, recentCommandIds],
  );
  // Words the device serves as typed are a request, not a slip: they go to Ask uncorrected.
  const requestServed = useMemo(
    () => search.correctedQuery !== null && requestProbe?.(query.trim())?.served === true,
    [query, requestProbe, search.correctedQuery],
  );
  const correctedQuery = requestServed ? null : search.correctedQuery;
  const rankedMatches = useMemo(() => (requestServed ? [] : search.matches), [requestServed, search.matches]);
  // Opened with nothing typed and no group chosen, where commands wait on a document or the editor (the Project
  // Hub), the list holds only what runs here; the reason line counts the rest, and any typed word finds them.
  // A document reason counts only with no document: a few editor rows say it with one open, and
  // hiding every unavailable editor row behind a sentence that is not true there would be wrong.
  const homeHiddenReason = query.trim().length === 0 && groupFilter === null
    ? rankedMatches.map((match) => commandPaletteDisabledReasonLabel(match.command))
      .find((reason) => {
        const need = commandPaletteSharedNeed(reason);
        return need !== null && (!hasDocument || need !== 'document');
      }) ?? null
    : null;
  const fullRankedMatches = useMemo(
    () => homeHiddenReason !== null ? rankedMatches.filter((match) => match.command.enabled) : rankedMatches,
    [homeHiddenReason, rankedMatches],
  );
  const homeHiddenLine = homeHiddenReason !== null
    ? commandPaletteHiddenReasonLine(rankedMatches.length - fullRankedMatches.length, homeHiddenReason)
    : null;
  const groupFilterItems = commandPaletteGroupFilterItems(fullRankedMatches, groupFilter);
  const activeGroupFilter = groupFilter;
  const missingGroup = groupFilter !== null && groupFilterItems.some((item) => item.group === groupFilter && item.count === 0);
  const scopedMatches = useMemo(
    () => activeGroupFilter !== null ? fullRankedMatches.filter((match) => match.command.group === activeGroupFilter) : fullRankedMatches,
    [activeGroupFilter, fullRankedMatches],
  );
  // The existing command ID gates artifact and surface availability. This row
  // drafts words in Ask; capability is assessed only after explicit submission.
  const agentOpenCommand = useMemo(
    () => commands.find((command) => command.id === COMMAND_PALETTE_AGENT_OPEN_COMMAND_ID),
    [commands],
  );
  const agentOffer = useMemo(
    () => (agentOpenCommand?.enabled && !missingGroup ? commandPaletteAskOffer(query, scopedMatches, requestProbe) : null),
    [agentOpenCommand, missingGroup, query, requestProbe, scopedMatches],
  );
  const agentOfferGoal = agentOffer?.goal ?? null;
  const agentOfferServed = agentOffer?.served === true;
  const agentOfferReply = agentOffer?.served === true ? agentOffer.reply : null;
  const agentOfferMatch = useMemo(() => {
    if (agentOfferGoal === null || !agentOpenCommand?.enabled) {
      return null;
    }

    // Mailbox conflicts are checked before closing the palette, preserving its query.
    const open = () => {
      void agentOpenCommand.run();
    };
    return agentOfferReply !== null
      ? commandPaletteAskRequestMatch(agentOfferReply, open, agentOpenCommand.managesFocusOnClose)
      : commandPaletteAskDraftMatch(agentOfferGoal, open, agentOpenCommand.managesFocusOnClose);
  }, [agentOfferGoal, agentOfferReply, agentOpenCommand]);
  // Where the Ask row sits: last, as before, unless the device serves the words (then first, or second after a
  // command that names them). An index short of the end only happens when every result fits one page.
  const agentOfferIndex = agentOffer && agentOfferMatch
    ? commandPaletteAskOfferIndex(agentOffer, scopedMatches, MATCH_PAGE_SIZE)
    : scopedMatches.length;
  const agentOfferInline = agentOfferMatch !== null && agentOfferIndex < scopedMatches.length;
  const navigableMatches = useMemo(
    () => (agentOfferMatch
      ? [...scopedMatches.slice(0, agentOfferIndex), agentOfferMatch, ...scopedMatches.slice(agentOfferIndex)]
      : scopedMatches),
    [agentOfferIndex, agentOfferMatch, scopedMatches],
  );
  const reconciledNavigation = useMemo(
    () => reconcileCommandPaletteNavigation(navigation, navigableMatches, scopedMatches.length, MATCH_PAGE_SIZE),
    [navigation, navigableMatches, scopedMatches.length],
  );
  // Publish the scalar reconciliation in this render; an effect would leave
  // Enter and the active descendant briefly bound to a different command.
  if (reconciledNavigation.navigation !== navigation) setNavigation(reconciledNavigation.navigation);
  const resultPage = reconciledNavigation.navigation.page;
  const activeIndex = reconciledNavigation.activeIndex;
  const paginationMeta = useMemo(
    () => commandPalettePaginationMeta(scopedMatches.length, MATCH_PAGE_SIZE, resultPage),
    [resultPage, scopedMatches.length],
  );
  const matches = useMemo(
    () => paginationMeta ? scopedMatches.slice(paginationMeta.start, paginationMeta.end) : scopedMatches,
    [paginationMeta, scopedMatches],
  );
  const agentOfferBelongsOnCurrentPage = agentOfferMatch !== null
    && (!paginationMeta || paginationMeta.page === paginationMeta.pageCount - 1);
  const displayMatches = useMemo(
    () => (agentOfferInline ? navigableMatches
      : agentOfferBelongsOnCurrentPage && agentOfferMatch ? [...matches, agentOfferMatch] : matches),
    [agentOfferBelongsOnCurrentPage, agentOfferInline, agentOfferMatch, matches, navigableMatches],
  );
  const emptyState = missingGroup && groupFilter !== null ? {
    title: COMMAND_PALETTE_CONTINUITY_COPY.missingGroupTitle(groupFilter),
    body: COMMAND_PALETTE_CONTINUITY_COPY.missingGroupBody,
    actionLabel: COMMAND_PALETTE_CONTINUITY_COPY.showAll,
  } : commandPaletteEmptyState(query, experienceMode);
  const scopedDisabledCount = scopedMatches.filter((match) => !match.command.enabled).length;
  const footerMeta = commandPaletteFooterMeta(
    displayMatches,
    allCommands.length,
    query,
    activeIndex,
    scopedMatches.length,
    scopedDisabledCount,
  );
  const queryInsight = commandPaletteQueryInsight(scopedMatches, query);
  const clearMeta = commandPaletteClearQueryMeta(query, experienceMode);
  const closeMeta = commandPaletteCloseMeta(experienceMode);
  const suggestedQueries = useMemo(
    () => commandPaletteSuggestedQueryItems(allCommands, experienceMode),
    [allCommands, experienceMode],
  );
  const recentQuickActions = commandPaletteRecentCommandItems(allCommands, recentCommandIds);
  const favoriteQuickActions = useMemo(() => {
    const byId = new Map(allCommands.map((command) => [command.id, command]));
    return favoriteCommandIds
      .map((id) => byId.get(id))
      .filter((command): command is PaletteCommand => Boolean(command))
      .slice(0, 12);
  }, [allCommands, favoriteCommandIds]);
  const hasQuery = query.trim().length > 0;
  const showContextualHome = experienceMode === 'essentials' && !hasQuery && groupFilter === null && !resumedSearch && contextualSuggestions.length > 0;
  const showStarterHome = showContextualHome && !hasDocument;
  const showFreshCanvasHome = showContextualHome && isFreshBlankCanvas;
  const previousSearchShown = Boolean(previousSearch) && !hasQuery && groupFilter === null && !resumedSearch;
  // The list names the recent commands itself, on top; only the home with cards has no list to do it.
  const recentChipsShown = showContextualHome && recentQuickActions.length > 0;
  const quickActionStripShown = !hasQuery && !showStarterHome && (favoriteQuickActions.length > 0 || recentChipsShown);
  const activeMatch = activeIndex >= 0 ? displayMatches[activeIndex] : undefined;
  const activeMatchId = activeMatch?.command.id;
  const activeMatchGoal = activeMatchId === COMMAND_PALETTE_AGENT_OFFER_ROW_ID
    ? agentOfferGoal : null;
  const activeMatchFavorite = activeMatch ? isFavoriteCommand(favoriteCommandIds, activeMatch.command.id) : false;
  // The listbox popup is only in the DOM when we are not showing the empty
  // state; aria-expanded / aria-controls must reflect that to stay valid.
  const listRendered = !showContextualHome && !(displayMatches.length === 0 && emptyState);
  const sharedReasonLine = !listRendered ? null : homeHiddenLine ?? (
    scopedMatches.reduce<string | null>((line, match) => line ?? commandPaletteSharedReasonLine(commandPaletteDisabledReasonLabel(match.command)), null));
  // With nothing typed the list is a browse of the menus, so it carries their names once each. A page starts with
  // its own heading. The star rail leaves the same gap, or its stars would drift off their rows.
  const browsing = !hasQuery && groupFilter === null;
  const headingAt = (index: number): string | null => {
    const match = browsing ? displayMatches[index] : undefined;
    if (!match) return null;
    const section = commandPaletteHomeSection(match);
    const previous = displayMatches[index - 1];
    return previous && commandPaletteHomeSection(previous) === section ? null : section;
  };
  // Said over the commands and under Ask's own row, which does what was typed.
  const searchNote = hasQuery && !requestServed && activeGroupFilter === null && resultPage === 0 ? search.note : null;
  const noteIndex = searchNote === null ? -1 : displayMatches.findIndex((match) => match.command.id !== COMMAND_PALETTE_AGENT_OFFER_ROW_ID);
  /** The row Enter was typed for stands out: larger, with its place under its name. A row that is only near does not. */
  const bestIndex = hasQuery && noteIndex < 0 && activeGroupFilter === null && resultPage === 0 && (displayMatches[0]?.matchClass ?? 2) < 2 ? 0 : -1;
  const selectionMissing = reconciledNavigation.navigation.missing;
  const missingSelectionNotice = missingGroup
    ? COMMAND_PALETTE_CONTINUITY_COPY.selectionMissingGroup
    : displayMatches.length > 0 ? COMMAND_PALETTE_CONTINUITY_COPY.selectionMissing : COMMAND_PALETTE_CONTINUITY_COPY.selectionMissingSearch;
  const missingSelectionHint = missingGroup
    ? COMMAND_PALETTE_CONTINUITY_COPY.missingSelectionGroupHint
    : displayMatches.length > 0 ? COMMAND_PALETTE_CONTINUITY_COPY.missingSelectionHint : COMMAND_PALETTE_CONTINUITY_COPY.missingSelectionSearchHint;
  const announcementText = selectionMissing
    ? missingSelectionNotice
    : missingGroup ? emptyState?.title ?? '' : (correctedQuery !== null ? commandPaletteCorrectedLine(correctedQuery) + '. ' : '')
      + (searchNote !== null ? searchNote.replace(/:$/u, '.') + ' ' : '') + commandPaletteAnnouncement(hasQuery, queryInsight, emptyState, activeGroupFilter);

  // Gone once another row is chosen, the words change, or the command can run.
  const refusal = refused && activeMatchId === refused.command.id && activeMatch?.command.enabled === false
    || refused && !hasQuery && navigation.commandId === null ? refused : null;
  const refusalLine = refusal ? commandPaletteRefusalLine(refusal.command) : null;
  // A live region repeats itself only when its text changes, so every second press ends in a no-break space.
  const spokenText = refusal ? refusalLine + (refusal.presses % 2 === 0 ? '\u00a0' : '') : announcementText;
  const inspectedCommandId = reconciledNavigation.navigation.commandId;
  const captureSearch = (commandId = inspectedCommandId): CommandPaletteSearchSnapshot | null => (
    query.length > 2_048 ? null : {
      query,
      group: groupFilter,
      page: resultPage,
      commandId: commandId === COMMAND_PALETTE_AGENT_OFFER_ROW_ID ? null : commandId,
    }
  );
  if (searchIntentRef.current) snapshotOnCloseRef.current = () => captureSearch();

  const captureBeforeClose = (commandId?: string) => {
    if (capturedOnCloseRef.current) return;
    capturedOnCloseRef.current = true;
    if (commandId !== undefined) snapshotPublisherRef.current?.(captureSearch(commandId));
    else if (snapshotOnCloseRef.current !== undefined) snapshotPublisherRef.current?.(snapshotOnCloseRef.current());
  };

  useLayoutEffect(() => () => {
    if (!capturedOnCloseRef.current && snapshotOnCloseRef.current !== undefined) {
      snapshotPublisherRef.current?.(snapshotOnCloseRef.current());
    }
  }, []);

  // Before the first frame: run later, this cleared the letters already typed into the new field.
  useLayoutEffect(() => {
    if (open) {
      composingRef.current = false;
      managedFocusOnCloseRef.current = false;
      setQuery(typedAhead?.() ?? '');
      setGroupFilter(null);
      setNavigation(initialCommandPaletteNavigation());
      setResumedSearch(false);
      searchIntentRef.current = false;
      snapshotOnCloseRef.current = undefined;
      capturedOnCloseRef.current = false;
      setAnnouncement('');
      setRecentCommandIds(loadRecentCommands());
      setFavoriteCommandIds(loadFavoriteCommands());
    }
  }, [open, typedAhead]);

  const mayBeRequest = agentOffer !== null || (hasQuery && (correctedQuery !== null || !scopedMatches.some((match) => match.ranges.length > 0)));
  const wantsRequestProbe = open && agentOpenCommand?.enabled === true && !missingGroup && mayBeRequest;
  useEffect(() => {
    if (!__AGENT_RUNS__ || !wantsRequestProbe || requestProbe) return undefined;
    let current = true;
    void loadRequestProbeOnce().then((probe) => {
      if (current && probe) setRequestProbe(() => probe);
    });
    return () => {
      current = false;
    };
  }, [requestProbe, wantsRequestProbe]);

  useEffect(() => {
    const settle = window.setTimeout(() => setAnnouncement(spokenText), ANNOUNCEMENT_SETTLE_MS);

    return () => window.clearTimeout(settle);
  }, [spokenText]);

  useEffect(() => {
    if (activeIndex < 0) {
      return;
    }

    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, activeMatchId, activeMatchGoal]);

  const runCommand = (command: PaletteCommand) => {
    if (!command.enabled) {
      setRefused((last) => ({ command, presses: last?.command.id === command.id ? last.presses + 1 : 1 }));
      return;
    }
    if (beforeRun?.(command) === false) {
      captureBeforeClose();
      onOpenChange(false);
      return;
    }

    if (command.id === COMMAND_PALETTE_AGENT_OFFER_ROW_ID && agentOfferGoal !== null) {
      // A served request is sent on arrival (the Ask host reads `pending.intent`); anything else is drafted.
      const result = publishAskWorkspaceDraft(agentOfferGoal, agentOfferServed ? 'send' : 'draft');
      if (result !== 'published') {
        setAskDraftFailure(result === 'occupied' ? ASK_ENTRY_COPY.draftOccupied : result === 'too-long' ? ASK_ENTRY_COPY.draftTooLong : ASK_ENTRY_COPY.draftPending);
        return;
      }
    }
    setAskDraftFailure(null);

    // The synthetic agent-offer row is query-specific, and Command Palette itself
    // never enters Recent (matching MenuBar.tsx); every other real command records as before.
    if (command.id !== COMMAND_PALETTE_AGENT_OFFER_ROW_ID && command.id !== 'editor.edit.command-palette') {
      const nextRecentCommandIds = recentCommandsWith(recentCommandIds, command.id);

      setRecentCommandIds(nextRecentCommandIds);
      persistRecentCommands(nextRecentCommandIds);
    }

    ranRef.current = true;
    managedFocusOnCloseRef.current = Boolean(command.managesFocusOnClose);
    captureBeforeClose(command.id);
    onOpenChange(false);
    // Defer so the palette unmounts before a command that opens another dialog
    // mounts (avoids Radix focus-scope / scroll-lock conflicts between two modals).
    // Use a macrotask, not requestAnimationFrame: rAF is paused in background or
    // occluded tabs, which would silently delay or drop the command.
    window.setTimeout(() => command.run(), 0);
  };

  const clearRecentQuickActions = () => {
    clearRecentCommands();
    setRecentCommandIds([]);
    inputRef.current?.focus();
  };

  const toggleFavorite = (commandId: string) => {
    setFavoriteCommandIds((currentIds) => {
      const nextIds = toggleFavoriteCommand(resolvePaletteActionIds(commands, currentIds), commandId);
      persistFavoriteCommands(nextIds);
      return nextIds;
    });
  };

  const moveActiveResultTo = (nextNavigableIndex: number) => {
    searchIntentRef.current = true;
    if (nextNavigableIndex < 0) {
      setNavigation(inspectedCommandPaletteNavigation(null, resultPage));
      return;
    }

    const isAgentOffer = agentOfferMatch !== null && !agentOfferInline && nextNavigableIndex === scopedMatches.length;
    const nextPage = isAgentOffer
      ? paginationMeta?.pageCount ? paginationMeta.pageCount - 1 : 0
      : Math.floor(nextNavigableIndex / MATCH_PAGE_SIZE);
    setNavigation(inspectedCommandPaletteNavigation(navigableMatches[nextNavigableIndex]?.command.id ?? null, nextPage));
  };

  const moveActiveResult = (direction: 1 | -1) => {
    moveActiveResultTo(nextActiveResultIndex(navigableMatches, reconciledNavigation.scopedIndex, direction));
  };

  const inspectResult = (index: number) => {
    searchIntentRef.current = true;
    setNavigation(inspectedCommandPaletteNavigation(displayMatches[index]?.command.id ?? null, resultPage));
  };

  const changeResultPage = (page: number) => {
    searchIntentRef.current = true;
    const first = scopedMatches[page * MATCH_PAGE_SIZE];
    setNavigation(inspectedCommandPaletteNavigation(first?.command.id ?? agentOfferMatch?.command.id ?? null, page));
    // Back to the search field: arrows and Enter are ignored on a button, and a
    // Next/Previous that disables on the last/first page drops focus to the page.
    inputRef.current?.focus({ preventScroll: true });
  };

  const resetSearchNavigation = () => {
    searchIntentRef.current = true;
    setResumedSearch(false);
    setRefused(null);
    setNavigation(initialCommandPaletteNavigation());
  };

  /** The Essentials home has cards instead of a list: Down enters them from the search field, Up from the first returns. */
  const moveBetweenSuggestions = (event: React.KeyboardEvent<HTMLDivElement>): boolean => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
    const cards = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-contextual-command]'));
    const from = cards.findIndex((card) => card === event.target);
    if (from < 0 && !(event.target === inputRef.current && event.key === 'ArrowDown')) return false;
    const next = from + step;
    if (next < 0) inputRef.current?.focus();
    else cards[Math.min(next, cards.length - 1)]?.focus();
    return true;
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || composingRef.current || event.nativeEvent.keyCode === 229) {
      return;
    }

    // Radix's Escape listener attaches after the first paint, but the field is focused before it: an Escape in
    // that gap closes here. Radix marks the Escapes it handles as default-prevented.
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      captureBeforeClose();
      onOpenChange(false);
      return;
    }

    // The key that opened the palette closes it. The global keymap stands down while
    // a modal is open, so without this the chord reached the browser's address bar.
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      captureBeforeClose();
      onOpenChange(false);
      return;
    }

    const target = event.target;

    if (showContextualHome && moveBetweenSuggestions(event)) {
      event.preventDefault();
      return;
    }

    if (target instanceof HTMLElement && target.closest('button')) {
      // Typing on a chip or a star goes to the search field: focus moves before the browser inserts the letter.
      if (event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey) inputRef.current?.focus();
      return;
    }

    if (showContextualHome && !hasQuery) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActiveResult(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActiveResult(-1);
    } else if (event.key === 'Home' && (event.ctrlKey || event.metaKey)) {
      // Bare Home/End belong to the text caret (WAI-ARIA combobox pattern);
      // only the modified chords jump the result list to first / last.
      event.preventDefault();
      moveActiveResultTo(firstActiveResultIndex(scopedMatches.length > 0 && !agentOfferInline ? scopedMatches : navigableMatches));
    } else if (event.key === 'End' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      moveActiveResultTo(nextActiveResultIndex(scopedMatches.length > 0 && !agentOfferInline ? scopedMatches : navigableMatches, 0, -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const match = displayMatches[activeIndex];
      if (match) {
        runCommand(match.command);
      }
    } else if (event.altKey && event.code === 'KeyS') {
      // Keyboard-first pin: star the active row without leaving the keyboard,
      // completing the otherwise pointer-only favorites flow. Uses event.code
      // (physical key) because Option+S emits a composed character on macOS,
      // so event.key would not be "s" while Alt is held.
      // The synthetic agent-offer row cannot be pinned; it has no stable
      // command behind it.
      event.preventDefault();
      const match = displayMatches[activeIndex];
      if (match && match.command.id !== COMMAND_PALETTE_AGENT_OFFER_ROW_ID) {
        toggleFavorite(match.command.id);
      }
    }
  };

  return (
    <DialogPrimitive.Root onOpenChange={(nextOpen) => {
      if (!nextOpen) captureBeforeClose();
      onOpenChange(nextOpen);
    }} open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
        <DialogPrimitive.Content
          aria-label={ASK_ENTRY_COPY.searchTitle}
          className="fixed left-1/2 top-[12vh] z-dialog flex max-h-[70vh] w-[min(640px,92vw)] -translate-x-1/2 flex-col overflow-hidden rounded-dialog bg-elevated text-primary outline-none [box-shadow:var(--shadow-dialog)] data-[state=open]:animate-palette-in data-[state=closed]:animate-palette-out"
          data-gimpshop-focus-layer="true"
          onEscapeKeyDown={(event) => {
            if (event.isComposing || composingRef.current || event.keyCode === 229) {
              event.preventDefault();
            }
          }}
          onCloseAutoFocus={(event) => {
            const managesFocusOnClose = managedFocusOnCloseRef.current;
            managedFocusOnCloseRef.current = false;

            if (managesFocusOnClose) {
              event.preventDefault();
              // Not every such command has a field to give the keyboard to (a crop ratio): left on the page, it has no
              // visible place and the next Tab starts from the top. A dialog still on its way takes it from here.
              requestAnimationFrame(() => { if (document.activeElement === document.body) onReturnFocus?.(true); });
              return;
            }

            if (!onReturnFocus) {
              return;
            }

            event.preventDefault();
            onReturnFocus(ranRef.current);
          }}
          onKeyDown={handleKeyDown}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <DialogPrimitive.Title className="sr-only">
            {ASK_ENTRY_COPY.searchTitle}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {commandSearchDescription(__AGENT_RUNS__)}
          </DialogPrimitive.Description>

          <div className="flex items-center gap-2 border-b border-hairline px-3">
            <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
            <input
              aria-activedescendant={listRendered && activeIndex >= 0 ? `command-option-${activeIndex}` : undefined}
              aria-autocomplete="list"
              aria-label={ASK_ENTRY_COPY.searchTitle}
              aria-controls={listRendered ? LIST_ID : undefined}
              aria-expanded={listRendered}
              className="h-12 flex-1 bg-transparent text-[13px] text-primary outline-none placeholder:text-muted"
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setAskDraftFailure(null);
                setGroupFilter(null);
                resetSearchNavigation();
              }}
              onCompositionEnd={() => { composingRef.current = false; }}
              onCompositionStart={() => { composingRef.current = true; }}
              placeholder={commandSearchPlaceholder(__AGENT_RUNS__)}
              ref={inputRef}
              role="combobox"
              spellCheck={false}
              type="text"
              value={query}
            />
            <div
              aria-atomic="true"
              aria-live="polite"
              className="sr-only"
              data-command-palette-announcement="true"
              role="status"
            >
              {announcement}
            </div>
            <Tooltip content={clearMeta.tooltip} side="bottom">
              <button
                aria-hidden={hasQuery ? undefined : true}
                aria-label={hasQuery ? clearMeta.ariaLabel : undefined}
                className={clsx(
                  BUTTON_ICON,
                  !hasQuery && 'invisible pointer-events-none',
                )}
                onClick={() => {
                  setQuery('');
                  setAskDraftFailure(null);
                  setGroupFilter(null);
                  resetSearchNavigation();
                  inputRef.current?.focus();
                }}
                tabIndex={hasQuery ? 0 : -1}
                type="button"
              >
                <CircleX aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            <kbd className="numeric hidden rounded bg-control-fill px-1.5 py-0.5 text-[11px] text-muted sm:block">
              Esc
            </kbd>
            <Tooltip content={closeMeta.tooltip} side="bottom">
              <DialogPrimitive.Close
                aria-label={closeMeta.ariaLabel}
                className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
                type="button"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </DialogPrimitive.Close>
            </Tooltip>
          </div>

          {sharedReasonLine ? (
            <p className="flex h-7 items-center gap-2 border-b border-hairline px-3 text-[11px] text-secondary">
              <span className="min-w-0 flex-1 truncate">{sharedReasonLine}</span>
            </p>
          ) : null}

          {correctedQuery !== null ? (
            <p className="flex h-7 items-center border-b border-hairline px-3 text-[11px] text-secondary" data-command-palette-corrected="true">
              <span className="min-w-0 flex-1 truncate">{commandPaletteCorrectedLine(correctedQuery)}</span>
            </p>
          ) : null}

          {askDraftFailure ? <p role="status" className="border-b border-hairline px-3 py-2 text-[12px] leading-5 text-primary">{askDraftFailure}</p> : null}

          {selectionMissing ? (
            <p className="border-b border-hairline px-3 py-2 text-[12px] leading-5 text-primary" data-command-palette-selection-missing="true">
              {missingSelectionNotice}
            </p>
          ) : null}

          {previousSearch && previousSearchShown ? (
            <div className="flex h-7 items-center gap-2 border-b border-hairline px-3 text-[11px] text-secondary">
              <p
                className="min-w-0 flex-1 truncate"
                title={previousSearch.group !== null ? COMMAND_PALETTE_CONTINUITY_COPY.previousScope(previousSearch.group) : undefined}
              >
                {COMMAND_PALETTE_CONTINUITY_COPY.previousSearch}{' '}
                <span className="text-primary">{previousSearch.query ? `“${previousSearch.query}”` : COMMAND_PALETTE_CONTINUITY_COPY.emptyQuery}</span>
              </p>
              <button
                aria-label={COMMAND_PALETTE_CONTINUITY_COPY.resumeLabel}
                className="btn btn-quiet focus-ring mo-press h-6 shrink-0 rounded bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                onClick={() => {
                  searchIntentRef.current = true;
                  setResumedSearch(true);
                  setQuery(previousSearch.query);
                  setGroupFilter(previousSearch.group);
                  setAskDraftFailure(null);
                  setNavigation(inspectedCommandPaletteNavigation(previousSearch.commandId, previousSearch.page));
                  inputRef.current?.focus();
                }}
                type="button"
              >
                {COMMAND_PALETTE_CONTINUITY_COPY.resume}
              </button>
              <Tooltip content={COMMAND_PALETTE_CONTINUITY_COPY.forget} side="bottom">
                <button
                  aria-label={COMMAND_PALETTE_CONTINUITY_COPY.forgetLabel}
                  className={BUTTON_ICON_SMALL}
                  onClick={() => {
                    inputRef.current?.focus();
                    setPreviousSearch(null);
                    searchIntentRef.current = false;
                    snapshotOnCloseRef.current = undefined;
                    snapshotPublisherRef.current?.(null);
                  }}
                  type="button"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            </div>
          ) : null}

          {!hasQuery ? (
            <div
              className={clsx(showContextualHome && 'min-h-0 flex-1 overflow-y-auto')}
              data-command-center-home={showContextualHome ? 'true' : undefined}
            >
              {showContextualHome ? (
                <section
                  aria-label={showStarterHome
                    ? 'Suggested starting actions'
                    : showFreshCanvasHome
                      ? 'Fresh canvas starting actions'
                      : 'Suggested next actions'}
                  className="border-b border-hairline px-3 py-3"
                >
                  <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-primary">
                    <Lightbulb aria-hidden="true" className="h-3.5 w-3.5 text-accent-hover" />
                    {showStarterHome ? 'Start here' : showFreshCanvasHome ? 'Start your canvas' : 'Suggested next'}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {contextualSuggestions.slice(0, MAX_CONTEXTUAL_COMMANDS).map((suggestion) => {
                      const title = (suggestion.edits === 'text' && suggestion.label) || commandPaletteDisplayTitle(suggestion.command);
                      return (
                      <button
                        aria-label={'Run suggested action ' + title + '. ' + suggestion.rationale}
                        className="focus-ring group flex min-h-[92px] min-w-0 flex-col rounded-floating bg-control-fill p-2.5 text-left transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
                        data-contextual-command={suggestion.command.id}
                        key={suggestion.command.id}
                        onClick={() => runCommand(suggestion.edits === 'text' ? {
                          ...suggestion.command,
                          managesFocusOnClose: true,
                          run: () => {
                            const { activeLayerId, document } = useEditorStore.getState();
                            if (!document || !activeLayerId || !canvasActions?.editActiveTextOnCanvas?.(document.id, activeLayerId)) {
                              suggestion.command.run();
                            }
                          },
                        } : suggestion.command)}
                        type="button"
                      >
                        <span className="flex w-full min-w-0 items-start justify-between gap-2">
                          <span className="truncate text-[12px] font-medium text-primary">{title}</span>
                          <ArrowRight aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted transition-colors duration-150 ease-pro group-hover:text-accent-hover" />
                        </span>
                        <span className="mt-1 min-h-[32px] text-[11px] leading-4 text-secondary">{suggestion.rationale}</span>
                        <span className="mt-auto flex w-full items-center justify-between gap-2 pt-2 text-[11px] text-muted">
                          <span className="truncate">{suggestion.edits === 'text' ? 'Layer' : suggestion.command.group}</span>
                          {suggestion.command.shortcut ? (
                            <kbd className="numeric shrink-0 rounded bg-elevated px-1 py-0.5 leading-none">
                              {shortcutGlyphLabel(suggestion.command.shortcut)}
                            </kbd>
                          ) : null}
                        </span>
                      </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

          {quickActionStripShown ? (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-hairline px-3 py-2">
              {favoriteQuickActions.length > 0 ? (
                <div
                  aria-label="Pinned commands"
                  className="contents"
                  role="group"
                >
                  <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <Star aria-hidden="true" className="h-3 w-3 fill-accent-hover text-accent-hover" />
                    Pinned
                  </span>
                  {favoriteQuickActions.map((command) => (
                    <CommandChip
                      ariaLabel={commandPaletteFavoriteCommandAriaLabel(command)}
                      command={command}
                      data-command-palette-favorite-command={command.id}
                      key={command.id}
                      onRun={runCommand}
                    />
                  ))}
                </div>
              ) : null}
              {recentChipsShown ? (
                <div
                  aria-label="Recent commands"
                  className="contents"
                  role="group"
                >
                  {favoriteQuickActions.length > 0 ? <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-hairline" /> : null}
                  <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    Recent
                  </span>
                  {recentQuickActions.map((item) => (
                    <CommandChip
                      ariaLabel={item.ariaLabel}
                      command={item.command}
                      data-command-palette-recent-command={item.command.id}
                      key={item.command.id}
                      onRun={runCommand}
                    />
                  ))}
                  <Tooltip content="Clear recent commands" side="bottom">
                    <button
                      aria-label="Clear recent commands"
                      className="btn btn-ghost focus-ring mo-press ml-auto inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium text-muted transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                      data-command-palette-clear-recent="true"
                      onClick={clearRecentQuickActions}
                      type="button"
                    >
                      <span>Clear Recent</span>
                    </button>
                  </Tooltip>
                </div>
              ) : null}
            </div>
          ) : null}

          {!hasQuery && !showContextualHome && !quickActionStripShown && recentQuickActions.length === 0 && !previousSearchShown && suggestedQueries.length > 0 ? (
            <div
              aria-label="Suggested searches"
              className="flex flex-wrap items-center gap-1.5 border-b border-hairline px-3 py-2"
              role="group"
            >
              {suggestedQueries.map((item) => (
                <button
                  aria-label={item.ariaLabel}
                  className={`${BUTTON_CHIP} gap-1.5`}
                  data-command-palette-suggested-query={item.query}
                  key={item.query}
                  onClick={() => {
                    setQuery(item.query);
                    setAskDraftFailure(null);
                    setGroupFilter(null);
                    resetSearchNavigation();
                    inputRef.current?.focus();
                  }}
                  title={item.resultLabel}
                  type="button"
                >
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          ) : null}
            </div>
          ) : null}

          {groupFilterItems.length > 0 && (queryInsight || groupFilter !== null) ? (
            <div className="flex h-10 flex-nowrap items-center gap-2 border-b border-hairline px-3 text-[11px] text-secondary">
              <span className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 py-1 [scrollbar-width:none]">
                {groupFilterItems.map((item) => (
                  <button
                    aria-label={item.ariaLabel}
                    aria-pressed={item.active}
                    className={clsx(
                      // Without a sideways scroll, six long chips (All, four groups, the active one) shrink to fit 616 px.
                      'btn btn-ghost focus-ring mo-press inline-flex h-6 min-w-0 max-w-[150px] items-center gap-1 truncate rounded-full px-2.5 text-[12px] leading-none font-medium transition-colors duration-150 ease-pro',
                      item.active
                        ? 'bg-accent-surface-strong text-primary'
                        : 'bg-button-fill text-secondary hover:bg-button-fill-hover hover:text-primary',
                    )}
                    data-command-palette-filter-chip={item.group ?? 'all'}
                    key={item.group ?? 'all'}
                    onClick={() => {
                      setAskDraftFailure(null);
                      setGroupFilter(item.group);
                      resetSearchNavigation();
                      inputRef.current?.focus();
                    }}
                    type="button"
                  >
                    <span className="truncate">{item.label}</span>
                    <span className="numeric shrink-0">{item.count}</span>
                  </button>
                ))}
              </span>
            </div>
          ) : null}

          {showContextualHome ? null : !listRendered && emptyState ? (
            <DialogEmptyState
              spot="searchMiss"
              message={emptyState.title}
              action={(
                <>
                  <p className="mx-auto -mt-1 max-w-[34ch] text-[12px] text-secondary [text-wrap:balance]">{emptyState.body}</p>
                  <button
                    className={DIALOG_CANCEL_BUTTON_CLASS}
                    onClick={() => {
                      if (!missingGroup) setQuery('');
                      setAskDraftFailure(null);
                      setGroupFilter(null);
                      resetSearchNavigation();
                      inputRef.current?.focus();
                    }}
                    type="button"
                  >
                    {emptyState.actionLabel}
                  </button>
                </>
              )}
            />
          ) : (
            <div className="flex min-h-0 flex-1 overflow-y-auto p-1">
              <ul className="min-w-0 flex-1" id={LIST_ID} ref={listRef} role="listbox">
                {displayMatches.map((match, index) => {
                const active = index === activeIndex;
                const { command } = match;
                const canActivateByPointer = canActivatePaletteResultByPointer(displayMatches, index);
                const disabledReasonLabel = commandPaletteDisabledReasonLabel(command);
                // The typed sentence said back beside every row explains nothing; one word that found a row does.
                const wholeWish = match.matchHint?.kind === 'keyword' && match.matchHint.label.includes(' ') && match.matchHint.label === query.trim().toLowerCase();
                const keywordCue = wholeWish ? null : commandPaletteKeywordCue(match);
                const heading = headingAt(index);
                const best = index === bestIndex;
                const Glyph = commandPaletteGlyph(command);
                // The menu's name is already on screen: over the row, or on the chosen chip.
                const groupNamed = command.menuLocation === undefined
                  && (activeGroupFilter !== null || (browsing && commandPaletteHomeSection(match) === command.group));
                const place = commandPaletteRowPlace(command, groupNamed);
                const isAgentOffer = command.id === COMMAND_PALETTE_AGENT_OFFER_ROW_ID;

                if (isAgentOffer && agentOfferGoal !== null) {
                  // Choosing the offer opens Ask with the query drafted —
                  // or, for words the device serves, sent, so the draft is
                  // on the photo at once. Nothing is kept until Keep.
                  return (
                    <li
                      aria-label={agentOfferReply !== null
                        ? COMMAND_PALETTE_EFFECT_COPY.servedAriaLabel(agentOfferGoal, agentOfferReply)
                        : askDraftOfferAriaLabel(agentOfferGoal)}
                      aria-selected={active}
                      className={clsx(
                        'flex min-h-9 cursor-pointer items-center rounded transition-colors duration-150 ease-pro',
                        active && 'bg-control-fill',
                      )}
                      data-active={active}
                      data-command-palette-agent-offer="true"
                      data-command-palette-ask-served={agentOfferServed ? 'true' : undefined}
                      id={`command-option-${index}`}
                      key={command.id}
                      onClick={() => {
                        inspectResult(index);
                        runCommand(command);
                      }}
                      onMouseMove={() => {
                        if (canActivateByPointer && !active) {
                          inspectResult(index);
                        }
                      }}
                      role="option"
                    >
                      <div
                        aria-hidden="true"
                        className={clsx(
                          'flex min-h-9 min-w-0 flex-1 items-center justify-between gap-4 rounded px-2 py-2 text-left',
                          active ? 'text-primary' : 'text-secondary',
                        )}
                      >
                        {agentOfferServed ? (
                          // One line, so the row keeps the list's row height
                          // wherever it sits and the star rail stays aligned.
                          <span className="flex min-w-0 items-center gap-2 text-[13px]" title={COMMAND_PALETTE_EFFECT_COPY.servedSubtitle(agentOfferGoal)}>
                            <span className="grid h-5 w-5 shrink-0 place-items-center"><Lightbulb aria-hidden="true" className="h-3.5 w-3.5 text-accent-hover" /></span>
                            <span className="shrink-0">{command.title}</span>
                            <span className="min-w-0 truncate text-[11px] text-muted">{commandPaletteAgentOfferSubtitle(agentOfferGoal)}</span>
                          </span>
                        ) : (
                          <span className="min-w-0">
                            <span className="flex items-center gap-2 text-[13px]">
                              <span className="grid h-5 w-5 shrink-0 place-items-center"><Lightbulb aria-hidden="true" className="h-3.5 w-3.5 text-accent-hover" /></span>
                              <span className="truncate">{command.title}</span>
                            </span>
                            <span className="mt-0.5 block truncate pl-7 text-[11px] leading-4 text-muted">
                              {commandPaletteAgentOfferSubtitle(agentOfferGoal)}
                            </span>
                          </span>
                        )}
                        <span className="flex max-w-[300px] shrink-0 items-center gap-2">
                          {agentOfferServed ? (
                            <span
                              className="max-w-[126px] truncate rounded-full bg-accent-surface px-2 py-0.5 text-[11px] leading-none text-accent"
                              data-command-palette-row-effect="draft"
                            >
                              {COMMAND_PALETTE_EFFECT_COPY.draft}
                            </span>
                          ) : null}
                          <span className="max-w-[90px] truncate text-[11px] text-muted">{command.menuLocation ?? command.group}</span>
                        </span>
                      </div>
                    </li>
                  );
                }

                return (
                  <Fragment key={command.id}>
                  {index === noteIndex ? (
                    <li aria-hidden="true" className="flex h-8 items-center px-2 text-[12px] text-secondary" data-command-palette-note="true" role="presentation">
                      <span className="truncate" title={searchNote ?? undefined}>{searchNote}</span>
                    </li>
                  ) : null}
                  {heading !== null ? (
                    <li aria-hidden="true" className="flex h-7 items-end px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted" data-command-palette-heading={heading} role="presentation">
                      {heading}
                    </li>
                  ) : null}
                  <li
                    aria-disabled={!command.enabled}
                    aria-label={commandPaletteOptionAriaLabel(match)}
                    aria-selected={active}
                    className={clsx(
                      'flex items-center rounded transition-colors duration-150 ease-pro',
                      best ? 'min-h-12' : 'min-h-9',
                      heading !== null && 'scroll-mt-7',
                      active && 'bg-control-fill',
                      // Dropdown.tsx:70-74: dimming the whole row composited the
                      // unavailable-reason chip down to about 2.74 against the
                      // surface behind it, making the explanation of why a
                      // command is unavailable the least legible thing on the
                      // row. The title, the group and the chord dim below; the
                      // explanation does not.
                      command.enabled ? 'cursor-pointer' : 'cursor-not-allowed',
                    )}
                    data-active={active}
                    id={`command-option-${index}`}
                    onClick={() => {
                      inspectResult(index);
                      runCommand(command);
                    }}
                    onMouseMove={() => {
                      if (canActivateByPointer && !active) {
                        inspectResult(index);
                      }
                    }}
                    role="option"
                    title={disabledReasonLabel ?? undefined}
                  >
                    <div
                      aria-hidden="true"
                      className={clsx(
                        'flex min-w-0 flex-1 items-center gap-2 rounded px-2 text-left',
                        best ? 'min-h-12 py-1.5' : 'min-h-9 py-2',
                        active ? 'text-primary' : 'text-secondary',
                      )}
                    >
                      <span className={clsx('grid h-5 w-5 shrink-0 place-items-center', !command.enabled && 'opacity-dim')} data-command-palette-glyph={Glyph ? 'true' : undefined}>
                        {Glyph ? <Glyph size={best ? 20 : 16} /> : null}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex min-w-0 items-baseline gap-1.5">
                        <span className={clsx('min-w-0 truncate', best ? 'text-[15px] font-medium leading-5' : 'text-[13px]', !command.enabled && 'opacity-dim')}>{highlightTitle(commandPaletteDisplayTitle(command), match.ranges)}</span>
                        {keywordCue ? (
                          // Shrinks to nothing before the title gives up a letter.
                          <span className={clsx('min-w-0 shrink-[999] truncate text-[11px] text-muted', !command.enabled && 'opacity-dim')}>
                            matches “{keywordCue}”
                          </span>
                        ) : null}
                      </span>
                      {best && place !== null ? <span className={clsx('truncate text-[11px] leading-4 text-muted', !command.enabled && 'opacity-dim')} data-command-palette-place="true">{place}</span> : null}
                      </span>
                      <span className="flex max-w-[400px] shrink-0 items-center gap-2">
                        {disabledReasonLabel ? (commandPaletteSharedReasonLine(disabledReasonLabel) !== null ? null : (
                          <span className="min-w-0 max-w-[240px] truncate text-[11px] text-secondary">
                            {disabledReasonLabel}
                          </span>
                        )) : commandPaletteRowAppliesAtOnce(command) ? (
                          <span
                            className="whitespace-nowrap text-[11px] leading-none text-muted"
                            data-command-palette-row-effect="applies"
                            title={COMMAND_PALETTE_EFFECT_COPY.appliesTitle}
                          >
                            {COMMAND_PALETTE_EFFECT_COPY.applies}
                          </span>
                        ) : null}
                        {place === null || best ? null : <span className={clsx('max-w-[180px] shrink-0 truncate text-[11px] text-muted', !command.enabled && 'opacity-dim')} data-command-palette-place="true">{place}</span>}
                        {command.shortcut ? <span className={clsx('numeric shrink-0 whitespace-nowrap rounded bg-control-fill px-1.5 py-0.5 text-[11px] text-muted', !command.enabled && 'opacity-dim')}>{shortcutGlyphLabel(command.shortcut)}</span> : null}
                      </span>
                    </div>
                  </li>
                  </Fragment>
                );
                })}
              </ul>
              {/* The rail maps the rows: the agent-offer row cannot be pinned,
                  so it keeps an empty seat (when it is last, it needs none) and
                  the star column stays index-aligned with the list. */}
              <div aria-label="Pin controls" className="relative z-10 w-8 shrink-0" role="group">
                {(agentOfferInline ? displayMatches : matches).map((match, index) => {
                  if (match.command.id === COMMAND_PALETTE_AGENT_OFFER_ROW_ID) {
                    return <div aria-hidden="true" className="h-9 w-8" key={match.command.id} />;
                  }
                  const favorite = isFavoriteCommand(favoriteCommandIds, match.command.id);

                  return (
                    <Fragment key={match.command.id + ':' + (favorite ? 'pinned' : 'unpinned')}>
                    {index === noteIndex ? <div aria-hidden="true" className="h-8" /> : null}
                    {headingAt(index) === COMMAND_PALETTE_RECENT_SECTION ? (
                      <div className="grid h-7 place-items-center">
                        <Tooltip content="Clear recent commands" side="bottom">
                          <button
                            aria-label="Clear recent commands"
                            className={BUTTON_ICON_SMALL}
                            data-command-palette-clear-recent="true"
                            onClick={clearRecentQuickActions}
                            type="button"
                          >
                            <X aria-hidden="true" className="h-3.5 w-3.5" />
                          </button>
                        </Tooltip>
                      </div>
                    ) : headingAt(index) !== null ? <div aria-hidden="true" className="h-7" /> : null}
                    <button
                      aria-label={(favorite ? 'Unpin ' : 'Pin ') + commandPaletteDisplayTitle(match.command)}
                      aria-pressed={favorite}
                      className={clsx(
                        'btn btn-ghost focus-ring mo-press grid w-8 place-items-center rounded transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary hover:opacity-100 focus-visible:opacity-100',
                        index === bestIndex ? 'h-12' : 'h-9',
                        // One visible star per unpinned row at most: the active row's (the footer Pin acts on it too). A Tabbed-to star shows itself.
                        favorite ? 'text-accent-hover' : index === activeIndex ? 'text-muted opacity-70' : 'text-muted opacity-0',
                      )}
                      data-command-palette-favorite-toggle={match.command.id}
                      onClick={(event) => {
                        // Pointer input is handled on pointer-down so the
                        // button can safely remount when its pressed state
                        // changes. Keyboard and assistive-tech activation
                        // produces a synthetic click with detail 0.
                        if (event.detail !== 0) {
                          return;
                        }

                        inspectResult(index);
                        toggleFavorite(match.command.id);
                      }}
                      onPointerDown={(event) => {
                        if (event.button !== 0) {
                          return;
                        }

                        event.preventDefault();
                        inspectResult(index);
                        toggleFavorite(match.command.id);
                      }}
                      tabIndex={-1}
                      title={favorite ? 'Unpin' : 'Pin'}
                      type="button"
                    >
                      <Star aria-hidden="true" className={clsx('h-3.5 w-3.5', favorite && 'fill-accent-hover')} />
                    </button>
                    </Fragment>
                  );
                })}
              </div>
            </div>
          )}

          {paginationMeta && !showContextualHome ? (
            <nav
              aria-label={COMMAND_PALETTE_PAGE_COPY.navigationAriaLabel}
              className="flex items-center justify-between border-t border-hairline px-3 py-1.5 text-[11px] text-secondary"
            >
              <span className="numeric">
                {COMMAND_PALETTE_PAGE_COPY.summary(paginationMeta.start + 1, paginationMeta.end, scopedMatches.length)}
              </span>
              <span className="flex items-center gap-1.5">
                <button
                  aria-label={COMMAND_PALETTE_PAGE_COPY.previousAriaLabel}
                  className="btn btn-ghost focus-ring mo-press rounded px-2 py-1 font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                  disabled={paginationMeta.page === 0}
                  onClick={() => changeResultPage(Math.max(0, resultPage - 1))}
                  type="button"
                >
                  {COMMAND_PALETTE_PAGE_COPY.previousLabel}
                </button>
                <button
                  aria-label={COMMAND_PALETTE_PAGE_COPY.nextAriaLabel}
                  className="btn btn-ghost focus-ring mo-press rounded px-2 py-1 font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                  disabled={paginationMeta.page >= paginationMeta.pageCount - 1}
                  onClick={() => changeResultPage(Math.min(paginationMeta.pageCount - 1, resultPage + 1))}
                  type="button"
                >
                  {COMMAND_PALETTE_PAGE_COPY.nextLabel}
                </button>
              </span>
            </nav>
          ) : null}

          <div className="flex h-8 flex-nowrap items-center justify-between gap-3 border-t border-hairline bg-dialog-footer px-3 text-[11px] text-secondary">
            <span className="flex min-w-0 flex-1 items-center gap-1">
              {!selectionMissing && !showContextualHome && activeMatch?.command.enabled ? <CornerDownLeft aria-hidden="true" className="h-3 w-3 shrink-0" /> : null}
              <span className={clsx('min-w-0 flex-1 truncate', refusalLine && 'font-medium text-primary')} data-command-palette-refusal={refusalLine ? 'true' : undefined} title={refusalLine ?? undefined}>
                {refusalLine ?? (selectionMissing ? missingSelectionHint : showContextualHome
                  ? 'Arrow keys to choose, Enter to run'
                  : activeMatch?.command.id === COMMAND_PALETTE_AGENT_OFFER_ROW_ID
                    ? agentOfferServed ? COMMAND_PALETTE_EFFECT_COPY.servedHint : ASK_ENTRY_COPY.draftKeyboardHint
                    : scopedMatches.length === 0 ? null : footerMeta.runHint)}
              </span>
            </span>
            {listRendered && activeMatch && activeMatch.command.id !== COMMAND_PALETTE_AGENT_OFFER_ROW_ID ? (
              <button
                aria-label={(activeMatchFavorite ? 'Unpin ' : 'Pin ') + commandPaletteDisplayTitle(activeMatch.command)}
                aria-pressed={activeMatchFavorite}
                className={clsx(
                  'btn btn-ghost focus-ring mo-press inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary',
                  activeMatchFavorite ? 'text-accent-hover' : 'text-muted',
                )}
                data-command-palette-active-favorite-toggle={activeMatch.command.id}
                onClick={() => toggleFavorite(activeMatch.command.id)}
                type="button"
              >
                <Star aria-hidden="true" className={clsx('h-3 w-3', activeMatchFavorite && 'fill-accent-hover')} />
                {activeMatchFavorite ? 'Pinned' : 'Pin'}
                <span aria-hidden="true" className="numeric rounded bg-control-fill px-1.5 py-0.5 text-[11px] leading-none text-muted">{shortcutGlyphLabel('Alt+S')}</span>
              </button>
            ) : null}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

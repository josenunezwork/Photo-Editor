import type { AskSpotlightImage } from '@/lib/automation/agent/creativePartner/askSpotlight';
import type { StoredAskSavedPhoto } from '@/lib/library/askPhotoConversations';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { MadeStep } from '@/lib/command/commandFollowUp';
import type { Command } from '@/state/history';
import type { CreativePartnerSelectedAreaControlsV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { MutableRefObject, ReactNode, Ref } from 'react';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentDispatchResultV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { SquareCropChoiceV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import type { CreativeAssignmentGraphV1, CreativeAssignmentInputContextV1, CreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { AskReferenceRoute } from './askReferenceAttachmentState';
import type { AskEngineOpenTarget } from './askEngineOpenRoute';
import type { AskPhotoFacts } from '@/ui/canvas/agent/partner/askPhotoFacts';
import type { AskStarterFit } from './askStarterFit';
import type { GeneralImageDiscardWait, GeneralImageEmptyTurn, GeneralImageWaitingPicture } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';

/** Bodies the header can navigate between. */
export type AskBody = 'conversation' | 'context' | 'activity';
/** Every body the workspace can show, including ones reached only through an explicit action. */
export type AskBodyView = AskBody | 'series';
export type AskPresentation = 'column' | 'sheet-review' | 'sheet-peek' | 'editor-panels';

/** Unsent words belong to the mounted host, never the persisted assignment. */
export interface AskDraft {
  readonly text: string;
  readonly context: CreativeAssignmentInputContextV1 | null;
}

/** Display-only session entries. Rendering these never creates a saved conversation. */
export interface AskMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly requestOrdinal?: number;
  readonly photoIds?: readonly string[];
  readonly savedPhotos?: readonly StoredAskSavedPhoto[];
  readonly reply?: string;
  readonly replyDrafted?: boolean;
  readonly discarded?: boolean;
  readonly unkept?: boolean;
  /** How the person asked: typed words, or a chip, starter, look tile or offer they picked. Absent reads as typed. */
  readonly via?: 'typed' | 'picked';
  /** A picked turn's chip label, drawn in place of its words. */
  readonly label?: string;
  /** This page's record of the area and image the request carried (`askTurnInputs`). The stored thread never keeps it. */
  readonly inputsKey?: number;
  /**
   * This turn's words were handed to the engine's panel: `on` is where the panel runs them. `routed`: the host sent them
   * straight there, so Ask's session never answered and nothing it holds (a refusal, a draft, a Keep) is this turn's
   * answer. In memory only; the stored thread keeps the turn's words and reply, never this.
   */
  readonly engine?: Readonly<{ on: 'engine' | 'device'; routed: boolean }>;
  /** The next request replaced this turn's draft. Nothing sets it yet; the step row draws "Replaced" once it does. */
  readonly replaced?: boolean;
  /** Read back from storage, which keeps words only: nothing in this page's History belongs to it. Never stored. */
  readonly restored?: true;
  /** More than one History step may have been meant when taking back, so Undo History stands beside the reply. */
  readonly showUndoHistory?: boolean;
  /** Set when Ask handled this turn as a take-back or tone-down follow-up, so no stray button stands under it. */
  readonly takeBack?: 'changed' | 'dropped-draft' | 'no-change';
  /** The step this turn named lies under others: Go Back takes all of them back, down to `to`, while `top` is still the newest. In memory only. */
  readonly goBack?: Readonly<{ to: WeakRef<Command>; top: WeakRef<Command>; steps: readonly MadeStep[] }>;
}

/**
 * How an input from Ask came about, for the host's record of it. Absent: the person typed it. `then`: the follow-up
 * steer of an offer the person picked; it rides on that picked turn and records no row of its own.
 */
export type AskInputMeta = Readonly<{ via: 'picked'; label: string; then?: boolean }>;

/** A request waiting on the person to point at the photo: a prompt on the turn, never Ask's reply to it. */
export type AskWaiting = Readonly<{ sentence: string; onCancel: () => void }>;

export type AskRequestDraftRefusal = 'unsent-words' | 'checking-source' | 'pending-ingress' | 'composing' | 'unavailable';
export type AskRequestDraftResult = Readonly<{ code: 'staged' }> | Readonly<{ code: 'refused'; reason: AskRequestDraftRefusal }>;

/** One successful staging gesture; the presentation consumes it at the next layout. */
export interface AskDraftFocusHandoff {
  readonly draft: AskDraft;
  readonly owner: HTMLButtonElement;
  readonly priorFocus: Element | null;
  readonly presentation: AskPresentation;
  readonly isCurrent: () => boolean;
}

/** Optional presentation recovery; every transition remains host-owned. */
export interface AskDraftReplacementControls {
  readonly hasPrevious: boolean;
  readonly notice: string | null;
  readonly announcement: string | null;
  readonly replacementDisabledReason: string | null;
  readonly restoreDisabledReason: string | null;
  readonly onReviewReplacement: (messageId: string, owner: HTMLButtonElement) => void;
  readonly onReviewRestore: (owner: HTMLButtonElement) => void;
  readonly onDiscard: () => boolean;
}

/**
 * A displayed full-resolution draft whose exact proof is still running (CP1 §7
 * "Progressive render", CP2 §9). Presentation-only: it carries no frame, review or
 * publication token, so no code path can turn it into Keep authority.
 */
export interface AskProgressiveDisplay {
  /** One id per settled display, so the shared status region announces it once. */
  readonly displayId: string;
  readonly branchId: string;
  readonly graphDigest: string;
}

/** MAGIC1 A1 — the photo without the draft, at display size; see `CreativePartnerBeforeImageV1`. The receiver owns `image`. */
export interface AskBeforeImage {
  readonly image: ImageBitmap;
  readonly width: number;
  readonly height: number;
  /** CSS pixels relative to the canvas area's top-left corner. */
  readonly placement: Readonly<{ left: number; top: number; width: number; height: number }>;
  isCurrent(): boolean;
}

export type AskStarterSubjectStatus = 'pending' | 'ready' | 'no-subject' | 'unavailable';

export interface AskStarterThumbnailsView {
  readonly ranked?: readonly string[];
  /** Quiet plain-photo placeholder rendered first from the shared downscaled source. */
  readonly plainUrl: string | null;
  /** Split images keyed by `starter.text`; null means not offered, absent means pending. */
  readonly looks: Readonly<Record<string, string | null>>;
  /** Outcome of background cutout preparation for the current photo. */
  readonly subjectStatus?: AskStarterSubjectStatus;
  /** Read from the plain thumbnail; absent until it arrives. */
  readonly facts?: AskPhotoFacts;
}

/**
 * MAGIC1 A1 — what Ask may do to the photo's display, and nothing else: a render-only audition of the on-device
 * planner's draft for some words (no assignment, frame, review or History; it never enables Keep), and a picture of
 * the photo without the draft. The host owns the session behind them and clears an audition on every exit.
 */
export interface AskPhotoPorts {
  /** Shows the on-device draft for these words over the photo; does nothing when the planner or the photo cannot. */
  readonly audition: (text: string) => void;
  readonly measuredEnhance?: CreativeAssignmentGraphV1 | null;
  /** Live local look thumbnails for the open photo; absent when no photo is open or rendering is unavailable. */
  readonly starterThumbnails?: AskStarterThumbnailsView | null;
  /** Which jobs suit the open photo, chosen on this device. */
  readonly starterFit?: AskStarterFit | null;
  /** Signals when More Moods opens so its extra looks render on demand. */
  readonly onMoreMoodsOpenChange?: (open: boolean) => void;
  /** Ends any audition, restoring a draft it displaced. */
  readonly endAudition: () => void;
  /** True from an audition's start until its end has settled; Keep waits for it (CP1 §11). */
  readonly auditioning: boolean;
  readonly captureSpotlight?: (frameId: string, signal: AbortSignal) => Promise<AskSpotlightImage | null>;
  readonly captureBefore: (signal: AbortSignal) => Promise<AskBeforeImage | null>;
  /** Repositions an unkept whole-photo crop draft on the canvas. */
  readonly onRepositionCrop?: (position: Readonly<{ x: number; y: number }>) => boolean | void;
  readonly peekSquareCropChoice?: () => SquareCropChoiceV1 | null;
  /** The graph these words would leave the open draft with, read on this device; it changes nothing. */
  readonly previewLocalWords?: (text: string) => CreativeAssignmentGraphV1 | null;
}

export interface AskSlots {
  /** One quiet line about where this conversation is kept. It opens the conversation, directly above the first request, so it never stands alone at the top of the panel. */
  readonly conversationNote?: ReactNode;
  readonly project?: ReactNode;
  readonly engineStatus?: ReactNode;
  readonly engineSetup?: ReactNode;
  readonly engineEstimate?: ReactNode;
  /** Also without an open photo. */
  readonly estimateOnProject?: boolean;
  /** Directly above the box: which photos a set request covers. */
  readonly setScope?: ReactNode;
  /** The box's quiet line when `setScope` already names the photos. */
  readonly setPlaceholder?: string;
  /** The send button's name for the route the host knows before Send ("Send to Engine"); absent means the default. */
  readonly submitLabel?: string;
  readonly selectedAreaAction?: ReactNode;
  /** Standing state about the photo that must stay in view above the box (a held protection and its prompts). */
  readonly sourceActions?: ReactNode;
  /**
   * Explicit review launchers a person reaches for (Reviewed Areas, Follow This Edit, Compare): inside More Options
   * after a first request (UX10 A2). The host owns their eligibility and lifetime; each stays mounted while closed.
   */
  readonly optionActions?: ReactNode;
  /** A host-owned route to another workspace; rendering it never changes the assignment. */
  readonly workspaceSwitch?: ReactNode;
  /** The route to the older Agent Run workspace: beside the conversation, or inside Advanced Details before a first request. */
  readonly legacySwitch?: ReactNode;
  readonly context?: ReactNode;
  readonly activity?: ReactNode;
  /** Reviewed series body. Rendering it neither creates a runtime nor prepares anything. */
  readonly series?: ReactNode;
  readonly advanced?: ReactNode;
  /** A late card for an earlier decision must not occupy the current decision slot. */
  readonly decision?: Readonly<{ decisionId: string; content: ReactNode }>;
}

export interface AskExperienceProps {
  readonly onReviewSavedPhoto?: (photo: StoredAskSavedPhoto) => void;
  readonly projectReplyOverride?: string | null;
  readonly projectRequest?: Readonly<{ matches: (text: string) => boolean; submit: (text: string) => void }>;
  readonly editorCommands?: readonly PaletteCommand[];
  readonly getEditorCommands?: () => readonly PaletteCommand[];
  readonly view: CreativeAssignmentViewV1;
  readonly selectedArea?: CreativePartnerSelectedAreaControlsV1;
  readonly draft: AskDraft;
  readonly onDraftChange: (draft: AskDraft) => void;
  readonly onInput: (input: CreativeAssignmentInputV1) => CreativeAssignmentDispatchResultV1 | void;
  /**
   * Called synchronously just before each submit or steer `onInput` with how it came about: a pick's mark, or null for
   * typed words. The host records the mark on the message it adds for that input (a `then` step adds none).
   */
  readonly onInputMeta?: (meta: AskInputMeta | null) => void;
  /** Explicit human gesture only. The host revalidates and owns publication. */
  readonly onKeep: (review: CreativeAssignmentPublicationReviewV1) => void | Promise<void>;
  readonly presentation: AskPresentation;
  readonly activeBody: AskBodyView;
  readonly onBodyChange: (body: AskBodyView) => void;
  readonly onShowEditorPanels: () => void;
  readonly onRequestReview: () => void;
  readonly onRequestPeek?: () => void;
  readonly onMarkArea?: () => void;
  readonly onClose?: () => void;
  readonly onOpenPhoto?: () => void;
  readonly onCreateDocument?: () => void;
  /** Present while the image engine is connected: sends these words to it instead of the on-device edits. */
  readonly onSendToEngine?: (text: string) => void;
  readonly onConnectEngine?: (text: string) => void;
  readonly onCheckEngine?: (text: string) => void;
  readonly onReply?: (text: string, drafted: boolean) => void;
  /**
   * Present while an engine is offered by its link or connected: opens the engine panel with these words carried into
   * its request box. It starts nothing; a first engine request still needs the person's own Start (ADR 0097).
   */
  readonly onOpenEngine?: (text: string) => void;
  /** Where `onOpenEngine` with these words goes, read from the host's own hand-off decision; it names the button. */
  readonly engineOpenRoute?: (text: string) => AskEngineOpenTarget;
  /** Where Google can make one picture from these words: opens its card, which sends nothing by itself. Null where it cannot. */
  readonly onePictureInstead?: (text: string) => (() => void) | null;
  /** The words in the box need a new picture and a draft waits: Send keeps the draft first, so the picture is made from what is seen. */
  readonly keepsDraftFirst?: boolean;
  /** The one place to turn the engine on, check it and fix it. Opening it starts, connects and sends nothing. */
  readonly onOpenEngineDoor?: () => void;
  /** Clears the project's conversation; the photos stay as they are. */
  readonly onStartFresh?: () => void;
  /** Clears these settled turns from the thread. Absent where the thread cannot be cleared step by step. */
  readonly onClearEarlier?: (messageIds: readonly string[]) => void;
  /** What was just cleared, until the next request: the thread says so where it stood and offers it back. */
  readonly clearedThread?: Readonly<{ line: string; onUndo: () => void }> | null;
  /** A small on-device picture of the open photo, shown before a first request. */
  readonly photoPreviewUrl?: string | null;
  /** Opens the bundled sample so a first-time visitor can try a request without a photo of their own. */
  readonly onTrySample?: () => void;
  readonly onReconcileSource?: () => void;
  readonly sourceLabel?: string;
  /** A photo exists but has not been captured. Submit lets the host admit it explicitly. */
  readonly canAdmitCurrentPhoto?: boolean;
  /** The open photo is being checked for a request already sent: it is a photo, not "no photo yet". */
  readonly checkingPhoto?: boolean;
  /** True while the browser graphics display is interrupted and waiting to return on an open photo. */
  readonly displayInterrupted?: boolean;
  /** A request on a light backdrop is still waiting for the product's cutout. */
  readonly findingProduct?: boolean;
  /**
   * A first request the host has taken and not yet recorded in `messages`: its words (under the id the recorded
   * message will take, so they do not remount) and the working line under them. Stop returns the words to the box.
   */
  readonly acknowledged?: Readonly<{ id: string; text: string; line: string; onStop: () => void }> | null;
  /**
   * The image engine's task is open. It is the turn in progress of the same thread: the steps above it and the box
   * below it stay, and the engine's panel (the `workspaceSwitch` slot) is drawn as the Now turn's last row.
   */
  readonly taskWorkspaceActive?: boolean;
  /**
   * With the engine's task open, Activity may show in its place while the engine's panel holds a paused request (the
   * host decides). The panel stays mounted, hidden with the conversation; every other body stays the conversation.
   */
  readonly activityBesideTask?: boolean;
  /**
   * While the engine's run is live, the box's words go to its queue (the follow-up it applies at its next safe point)
   * instead of Ask's own input. Returns whether the engine took them; taken words leave the box.
   */
  readonly onEngineFollowUp?: (text: string) => boolean;
  /**
   * Present while a discarded engine result still offers Undo. A send that starts a new request calls `finish`, which
   * ends that wait and loses the result, then goes through Ask's ordinary submit: a Send card shows exactly where that
   * setup shows one for any request. `undo` brings the result back. `refusal` says why the words would start nothing.
   */
  readonly engineDiscard?: GeneralImageDiscardWait & Readonly<{ refusal: (words: string) => string | null }>;
  /** One picture is being made (`coming`) or waits for Keep; words sent over it keep it first (`askPictureWords.ts`). */
  readonly enginePicture?: GeneralImageWaitingPicture | 'coming' | null;
  /** The engine's panel shows the card that starts its request, so the box may point at it. */
  readonly engineStartShown?: boolean;
  /** That card cannot start its request, or its one picture did not come: a send puts it away and then goes through Ask's ordinary submit. */
  readonly engineNothingToStart?: GeneralImageEmptyTurn | null;
  /** The turn whose Send card closed unsent; `onReopen` shows that card again and sends nothing. */
  readonly unsentEngineTurn?: Readonly<{ messageId: string; onReopen: () => void }> | null;
  /** The live displayed progressive draft, if one is on screen right now. */
  readonly progressive?: AskProgressiveDisplay | null;
  readonly messages?: readonly AskMessage[];
  /** Stages captured words only; the host supplies fresh context and admission guards. */
  readonly onUseRequestAsDraft?: (messageId: string) => AskRequestDraftResult;
  readonly requestDraftDisabledReason?: AskRequestDraftRefusal | null;
  readonly draftReplacement?: AskDraftReplacementControls;
  /** Shares synchronous IME admission with host-owned draft actions. */
  readonly onComposerCompositionChange?: (composing: boolean) => void;
  readonly draftFocusHandoff?: MutableRefObject<AskDraftFocusHandoff | null>;
  readonly slots?: AskSlots;
  readonly composerRef?: Ref<HTMLTextAreaElement>;
  /** MAGIC1 A1: present while Ask may audition and picture the photo (an active session beside the canvas). */
  readonly photo?: AskPhotoPorts;
  /** MAGIC1 A1: Undo of the one History command the last Keep added, while it is the newest. */
  readonly onApplyToOtherPhotos?: () => void;
  /** A photo linked to a project: the Next row's Export stays quiet so the save row's button is the one filled step. */
  readonly exportQuiet?: boolean;
  /**
   * More Options' one Apply to Other Photos row while a kept look exists, wherever the person is (the Next row after Keep
   * uses `onApplyToOtherPhotos`, which holds only on the photo just kept).
   */
  readonly onApplyLookFromOptions?: () => void;
  readonly keptUndo?: Readonly<{ available: boolean; onUndo: () => void; /** That Undo ran; Ask says so once. */ undone?: boolean;
    /**
     * Ask's own Keep again put this Keep back (the editor's Redo) and no request has followed: the Keep reads as kept,
     * and the photo change that Redo made is Ask's own, never "The photo changed", while Ask reads the photo again.
     */
    redone?: boolean;
    /**
     * Ask is reading again the photo its own Keep again published, and that photo is still open: its change is Ask's
     * own while the read lasts. Once the read ends unadmitted, or another edit lands, the photo reads changed as ever.
     */
    readingOwnChange?: boolean;
    /** Undo's re-admission and draft restore are in flight; sends wait until the restored draft starts or settles. */
    restoring?: boolean;
    /** Redo of the same History step while it waits in Redo; absent, no step row offers Redo. */ onRedo?: (() => void) | null;
    /** The step rows' Undo: `onUndo`, or the editor's Undo of an earlier Ask Keep once it is on top of History. */
    onStepUndo?: () => void; stepUndoAvailable?: boolean }> | null;
}

/** Everything a host passes to `AskExperience`: the base presentation props plus its engine, project and set ones. */
export type AskExperienceHostProps = AskExperienceProps & Readonly<{
  /**
   * Given only while an engine is paired or offered and its panel is closed: opens the engine's review with the words of
   * a removal the device declined. It never sends; the person still chooses Send there.
   */
  onReviewDeclinedRemoval?: (words: string) => void;
  /** Ask's own automatic open after a send (no click); the host may hold it. Without it, `onOpenEngine` is used. */
  onAutoOpenEngine?: (words: string) => void;
  /**
   * A hand-off the host held for the latest request because the engine keeps failing; its `onOpen` opens that request
   * (and only it: `id`) in the engine. `available` once the pause has lifted: the request stays, under a line saying the
   * engine is available again. `ownsReply`: the request never reached Ask's session, so the held line is its reply.
   */
  enginePaused?: Readonly<{ id?: number; goal: string; express: boolean; available?: boolean; ownsReply?: boolean; onOpen: () => void }> | null;
  /**
   * The engine keeps failing and the host holds Ask's automatic hand-offs. Read only for a request whose route hands
   * off on its own (a declined removal), so its first settled reply (the one the transcript keeps) already leaves out
   * the optional engine clause; every other request's copy is unchanged.
   */
  engineAutoOpenPaused?: boolean;
  /**
   * The image engine's turn in progress: its live line (the host renders `AskEngineTaskLiveLine`, which reads the task)
   * takes the reply's seat, and `onStop` turns the composer's send button into Stop for the whole turn.
   */
  engineTurn?: Readonly<{ live: ReactNode; onStop: (() => void) | null }> | null;
  /**
   * Ask works on the latest request by hand (`useAskHand`): what it has to show takes the reply's seat. `strokes`: its
   * draft is on the photo; `undoes`: an Undo of its own stands there, so no earlier row offers one.
   */
  handTurn?: Readonly<{ reply: ReactNode; strokes: boolean; undoes: boolean }> | null;
  /** Browser-only refusal at a browser-lacking road; absent in the Mac app. */
  webRefusal?: Readonly<{ wish: string; sentence: string; eventId: number; reply: ReactNode }> | null;
  /** True when the last cutout stopped in standalone browser mode because the photo is opaque. */
  webCutoutRefused?: boolean;
  /** Reports a settled turn that landed on a browser-lacking road so the host shows the one browser refusal. */
  onWebRefusal?: (deadEnd: Readonly<{ messageId: string; wish: string; reason: 'cutout' | 'remove-and-fill' | 'find-by-name' | 'missing-road'; dismissDraft: boolean; simplerCutout?: boolean }>) => void;
  /** Where an on-device turn ran, for its row in the thread (`AskConversation`'s `turnRoute`); the host keeps it in memory only. */
  turnRoute?: Readonly<{ requestId: string; line: string }> | null;
  /** The draft the person just discarded, held in memory until the next request, a photo change or End Ask. */
  discardedDraft?: Readonly<{ onBringBack: () => void }> | null;
  /** The press on Go Back under the latest request (`AskMessage.goBack`). */
  onGoBack?: () => void;
  /** Where Send would take an attached image, from the host's own send decision; null whenever that is not known. */
  sendRoute?: AskReferenceRoute;
  /** Places an added image as a layer in the open photo, for where no image engine can take it. */
  onPlaceImage?: (file: File) => Promise<unknown>;
  onReviewCompoundEngine?: (words: string) => void;
  onOpenCompoundUpscale?: (words: string) => void;
  engineNeedsReconnect?: boolean;
  canReviewProject?: boolean; subjectBackgroundFailure?: string | null; /** What stopped a plain `unsupported` refusal, in words; it changes the sentence only. */ refusalCauseLine?: string | null; subjectBackgroundDraft?: boolean; subjectBackgroundEligible?: boolean; engineConnected?: boolean; imageRouteAvailable?: boolean; /** Why the image-service starting points are not offered, as one plain line; null when they are or nothing is known. */ imageRouteNote?: string | null; engineSetupOpen?: boolean; onOpenEngineStarter?: (text: string, label: string) => void; canAdmitProjectSet?: boolean; projectSetLabel?: string | null; projectScopeLabel?: string | null; setReviewOpen?: boolean; setReviewStatus?: string | null; setReviewPreparing?: boolean; /** Whether a send of these words starts a set of photos: a set never reads a click mark, so no send waits for one. */ isSetRequest?: (text: string) => boolean; onMakeConsistent?: () => void; hideEditorPanels?: boolean }>;

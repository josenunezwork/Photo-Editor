/** Human-facing, non-executing discovery starters for the automation composer. */

export const AGENT_CAPABILITY_STARTERS_VERSION =
  "agent-capability-starters-v1" as const;

export type AgentCapabilityStarterGroupV1 =
  "available-now" | "needs-your-input" | "not-yet-automated";

export type AgentCapabilityStarterContextV1 =
  | "open-document"
  | "active-layer"
  | "human-mask"
  | "human-source-document"
  | "export-grant";

export type AgentCapabilityStarterRouteV1 =
  | "local-region-review"
  | "candidate-comparison"
  | "output-export"
  | "cross-document-copy"
  | "procedure-skill-library"
  | "jobs";

export interface AgentCapabilityStarterV1 {
  readonly id: string;
  readonly group: AgentCapabilityStarterGroupV1;
  readonly title: string;
  readonly description: string;
  readonly capabilityId?: string;
  readonly taskPackId?: string;
  readonly goal?: string;
  /** A typed UI handoff. It contains neither a target nor execution authority. */
  readonly route?: AgentCapabilityStarterRouteV1;
  readonly authorityDisclosure: string;
  readonly requiredContext: readonly AgentCapabilityStarterContextV1[];
  readonly notYetReason?: string;
  readonly keywords: readonly string[];
}

export interface AgentCapabilityStarterSearchOptionsV1 {
  readonly group?: AgentCapabilityStarterGroupV1;
  readonly query?: string;
  readonly limit?: number;
}

/** A composer projection, never a command, preview, consent, grant, or capability. */
export interface AgentCapabilityStarterSelectionV1 {
  readonly starterId: string;
  readonly composerDraft?: string;
  readonly route?: AgentCapabilityStarterRouteV1;
  readonly authorityGranted: false;
  readonly executionRequested: false;
}

const MAX_SEARCH_RESULTS = 24;

function starter(value: AgentCapabilityStarterV1): AgentCapabilityStarterV1 {
  return Object.freeze({
    ...value,
    requiredContext: Object.freeze([...value.requiredContext]),
    keywords: Object.freeze([...value.keywords]),
  });
}

/**
 * Fixed discoverability copy. IDs link to the existing catalog/task-pack
 * vocabulary only; no imported task pack is evaluated or bound here.
 */
export const AGENT_CAPABILITY_STARTERS_V1: readonly AgentCapabilityStarterV1[] =
  Object.freeze([
    starter({
      id: "improve-tone-and-color",
      group: "available-now",
      title: "Improve Tone and Color",
      description:
        "Ask for a small reviewed set of non-destructive tone and color adjustments.",
      capabilityId: "non-destructive-effects",
      goal: "Improve tone and color while keeping the edit non-destructive.",
      authorityDisclosure:
        "The agent proposes typed edits. You review every change before it continues.",
      requiredContext: ["open-document", "active-layer"],
      keywords: ["tone", "color", "exposure", "contrast", "adjust"],
    }),
    starter({
      id: "organize-layer-stack",
      group: "available-now",
      title: "Organize Layer Stack",
      description:
        "Ask for a reviewed cleanup of compatible layer names, groups, and properties.",
      capabilityId: "layer-stack",
      goal: "Organize the compatible layer stack and explain each proposed change.",
      authorityDisclosure:
        "The agent only proposes compatible typed layer changes for review.",
      requiredContext: ["open-document"],
      keywords: ["layers", "groups", "rename", "organize"],
    }),
    starter({
      id: "compare-active-layer-opacity",
      group: "available-now",
      title: "Compare Active-Layer Opacity",
      description:
        "Open a local contact sheet with bounded opacity candidates for the active layer.",
      route: "candidate-comparison",
      authorityDisclosure:
        "Choosing a candidate opens its separate local review; it does not create or run a job.",
      requiredContext: ["open-document", "active-layer"],
      keywords: [
        "opacity",
        "active layer",
        "compare",
        "contact sheet",
        "70",
        "80",
        "90",
        "100",
      ],
    }),
    starter({
      id: "blur-approved-background",
      group: "needs-your-input",
      title: "Blur An Approved Background",
      description:
        "Open Local Region Review to create and approve the exact background mask.",
      capabilityId: "liquify-and-content-aware",
      route: "local-region-review",
      authorityDisclosure:
        "A person chooses and approves the mask before any local treatment can run.",
      requiredContext: ["open-document", "human-mask"],
      keywords: ["background", "blur", "mask", "region"],
    }),
    starter({
      id: "place-embedded-document-copy",
      group: "needs-your-input",
      title: "Place An Embedded Document Copy",
      description:
        "Choose a source document and review its embedded pixel copy before composing it into the current document.",
      route: "cross-document-copy",
      authorityDisclosure:
        "A person chooses the source document and reviews an embedded copy; no live link or position target is retained.",
      requiredContext: ["open-document", "human-source-document"],
      keywords: [
        "place",
        "embedded",
        "copy",
        "document",
        "mockup",
        "watermark",
      ],
    }),
    starter({
      id: "export-reviewed-run",
      group: "needs-your-input",
      title: "Export A Reviewed Run",
      description:
        "Set an approved filename pattern, format, and count before browser download requests are made.",
      route: "output-export",
      authorityDisclosure:
        "A person grants the bounded export settings and the browser still controls the download.",
      requiredContext: ["open-document", "export-grant"],
      keywords: ["export", "download", "filename", "format"],
    }),
    starter({
      id: "procedure-skill-library",
      group: "needs-your-input",
      title: "Browse Procedure Skills",
      description:
        "Open the local skill library and choose a saved procedure to review.",
      route: "procedure-skill-library",
      authorityDisclosure:
        "Loading a local skill only prepares it for review; it does not approve or run it.",
      requiredContext: ["open-document"],
      keywords: ["procedure", "skill", "library", "saved"],
    }),
    starter({
      id: "review-agent-jobs",
      group: "needs-your-input",
      title: "Review Agent Jobs",
      description:
        "Open local jobs to inspect a paused or completed reviewed run and choose whether to resume it.",
      route: "jobs",
      authorityDisclosure:
        "Opening Jobs never resumes work or grants an execution checkpoint.",
      requiredContext: [],
      keywords: ["jobs", "resume", "pause", "run"],
    }),
    starter({
      id: "heal-and-clone-retouch",
      group: "not-yet-automated",
      title: "Heal And Clone Retouching",
      description:
        "Use the local tools after choosing a source and target area.",
      capabilityId: "healing-and-clone",
      authorityDisclosure:
        "The agent cannot choose a retouch source or target.",
      requiredContext: ["open-document", "human-mask"],
      notYetReason:
        "Automated source-and-target retouch selection is not available yet.",
      keywords: ["heal", "clone", "retouch", "blemish"],
    }),
    starter({
      id: "destructive-only-run",
      group: "not-yet-automated",
      title: "Run Destructive Changes Without Reviews",
      description: "Destructive changes remain behind exact local review.",
      authorityDisclosure:
        "The trust dial never grants destructive-only automation.",
      requiredContext: ["open-document"],
      notYetReason:
        "The destructive-only trust tier is intentionally unavailable.",
      keywords: ["destructive", "automatic", "no review", "trust"],
    }),
  ]);

function terms(value: string): readonly string[] {
  return value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function searchAgentCapabilityStartersV1(
  options: AgentCapabilityStarterSearchOptionsV1 = {},
): readonly AgentCapabilityStarterV1[] {
  const limit = Number.isSafeInteger(options.limit)
    ? Math.max(1, Math.min(MAX_SEARCH_RESULTS, options.limit!))
    : MAX_SEARCH_RESULTS;
  const queryTerms = terms(options.query ?? "");
  return AGENT_CAPABILITY_STARTERS_V1.filter((item) => {
    if (options.group && item.group !== options.group) return false;
    if (queryTerms.length === 0) return true;
    const words = terms(
      [
        item.title,
        item.description,
        item.authorityDisclosure,
        ...item.keywords,
      ].join(" "),
    );
    return queryTerms.every((term) =>
      words.some((word) => word.includes(term)),
    );
  }).slice(0, limit);
}

/** Selecting a starter only fills the composer or asks the UI to navigate. */
export function selectAgentCapabilityStarterV1(
  id: string,
): AgentCapabilityStarterSelectionV1 | null {
  const item = AGENT_CAPABILITY_STARTERS_V1.find(
    (candidate) => candidate.id === id,
  );
  if (!item) return null;
  return Object.freeze({
    starterId: item.id,
    ...(item.goal ? { composerDraft: item.goal } : {}),
    ...(item.route ? { route: item.route } : {}),
    authorityGranted: false as const,
    executionRequested: false as const,
  });
}

/**
 * Project Detail's first lazy stage for the standing-brief editor.
 *
 * GR1 moved this loader out of `@/lib/automation/agent/brief/agentBriefProjectHandoff`. That module
 * is a domain contract — it compiles a brief into goal text and hands it to Agent Run — and it had
 * come to own a `React.lazy` loader for an editor that imports the handoff straight back. The cycle
 * was invisible to the layering guard because a *literal dynamic* import is not an
 * `ImportDeclaration`, so `no-restricted-imports` never saw it; `eslint.config.js` now carries
 * `no-restricted-syntax` selectors that do.
 *
 * The two stages themselves are deliberate and measured, and are preserved exactly: a prior round
 * measured +0.82 kB on the entry chunk for a direct `lazy(() => import(<editor>))` edge against
 * +0.26 kB for this two-stage route, because the direct edge inlines the editor's whole
 * dependency-name map into the importer. Project Detail therefore still reaches the editor through
 * one intermediate module — this one — and only the layer that owns that intermediate changed.
 */
export function loadAgentProjectBriefEditorV1() {
  return import('@/ui/automation/agentRun/AgentProjectBriefEditor');
}

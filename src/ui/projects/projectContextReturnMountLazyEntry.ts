/**
 * Project Detail's first lazy stage for the saved-project return mount.
 *
 * GR1 moved this loader out of `@/lib/shell/projectContextHandoff` for the same reason it moved the
 * standing-brief loader out of the brief handoff: a lower-layer contract module owned a `React.lazy`
 * loader for a UI adapter that imports the contract straight back, and the cycle was invisible to
 * the layering guard because a literal `import()` is not an `ImportDeclaration`. The handoff module
 * keeps the store, the publish/claim protocol and its validation; only the presentation loading
 * moved up.
 *
 * The two-stage first-use boundary is preserved exactly — Project Detail still reaches the adapter
 * through one intermediate module, so the adapter's dependency-name map stays out of the importer.
 */
export function loadProjectContextReturnMountV1() {
  return import('@/ui/automation/agentRun/creative/partner/context/ProjectContextReturnAdapter')
    .then(module => ({ default: module.ProjectContextReturnMount }));
}

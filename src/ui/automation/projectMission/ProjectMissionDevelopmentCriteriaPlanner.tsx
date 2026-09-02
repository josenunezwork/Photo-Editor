import {
  ProjectTargetCriteriaPlanner,
  type ProjectTargetCriteriaPlannerProps,
} from './ProjectTargetCriteriaPlanner';

/**
 * Development-only route to the Gemini criteria helper.
 *
 * ProjectMissionWorkspace reaches this module only through a DEV-guarded
 * dynamic import so a standalone or hosted production client cannot ship the
 * companion path, nonce marker, or Gemini Rule Helper implementation.
 */
export function ProjectMissionDevelopmentCriteriaPlanner(props: ProjectTargetCriteriaPlannerProps) {
  return <>
    <p className="text-[11px] leading-4 text-secondary">Optional Gemini help sends only an exact, separately reviewed sentence for local-rule interpretation.</p>
    <ProjectTargetCriteriaPlanner {...props} />
  </>;
}

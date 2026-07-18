/**
 * @deprecated IMP8 — the Projects browser overlay was folded into the Project Hub
 * as {@link ProjectsSection} (`src/ui/hub/ProjectsSection.tsx`), which drops the
 * overlay chrome (inset/z-40 wrapper, close button, own Esc handler) the hub shell
 * now owns. This file survives only as a default re-export so the still-overlay
 * `browserOpen` branch in `CanvasView` keeps compiling during wave 1.
 *
 * NOTE for imp8-04: once `CanvasView` renders `<ProjectHub>` with `ProjectsSection`
 * as its `projectsSlot` (and the `browserOpen`/`ProjectsBrowserLazy` overlay is
 * removed), delete this file and its `import('@/ui/projects/ProjectsBrowser')`.
 */
export { ProjectsSection as default } from '@/ui/hub/ProjectsSection';

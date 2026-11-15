/** Required measurements are independent of the counter baseline, which may not exist yet. */
export const REQUIRED_CENSUS_SURFACES = {
  desk1440: ['hub.landing', 'hub.Projects', 'hub.Recents', 'hub.Start', 'hub.Review', 'hub.ask', 'hub.marketplace', 'editor.essentials', 'editor.ask', 'editor.pro', 'editor.palette', 'panel.layers', 'panel.inspector', 'panel.history', 'panel.color'],
  desk1280: ['hub.landing', 'hub.Projects', 'hub.Recents', 'hub.Start', 'hub.Review', 'hub.ask', 'hub.marketplace', 'editor.essentials', 'editor.ask', 'editor.pro', 'editor.palette', 'panel.layers', 'panel.inspector', 'panel.history', 'panel.color'],
  tablet1024touch: ['hub.landing', 'hub.Projects', 'hub.Recents', 'hub.Start', 'hub.Review', 'hub.ask', 'hub.marketplace', 'editor.essentials', 'editor.ask', 'editor.pro', 'editor.palette', 'panel.layers', 'panel.inspector', 'panel.history', 'panel.color'],
  phone375: ['hub.landing', 'hub.Projects', 'hub.Recents', 'hub.Start', 'hub.Review', 'hub.ask', 'hub.marketplace', 'editor.essentials', 'editor.ask', 'panel.layers', 'panel.inspector', 'panel.history', 'panel.color'],
  short1280x560: ['hub.landing', 'hub.Projects', 'hub.Recents', 'hub.Start', 'hub.Review', 'hub.ask', 'hub.marketplace', 'editor.essentials', 'editor.ask', 'editor.pro', 'editor.palette', 'panel.layers', 'panel.inspector', 'panel.history', 'panel.color'],
};

const REQUIRED_PROBE_ARRAYS = ['tightInputs', 'truncated', 'clipped', 'small', 'lowContrast', 'unnamed', 'titleOnly', 'errors', 'collisions'];

function rawSurface(context, name) {
  const [group, key] = name.split('.');
  if (group === 'hub') return context?.hub?.[key];
  if (group === 'editor') return context?.editor?.[key];
  if (group === 'panel') return context?.editor?.panels?.[key];
  if (group === 'proPanel') return context?.editor?.proPanels?.[key];
  return undefined;
}

function measuredProbe(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && REQUIRED_PROBE_ARRAYS.every((key) => Array.isArray(value[key]))
    && Number.isFinite(value.focusables) && value.focusables >= 0
    && Number.isFinite(value.overlaps) && value.overlaps >= 0
    && typeof value.hOverflow === 'boolean';
}

function attemptedSurfaces(context) {
  return [
    ...['landing', 'Projects', 'Recents', 'Start', 'Review', 'ask', 'marketplace']
      .filter((name) => context.hub?.[name] !== undefined).map((name) => `hub.${name}`),
    ...['essentials', 'pro', 'ask', 'palette']
      .filter((name) => context.editor?.[name] !== undefined).map((name) => `editor.${name}`),
    ...Object.keys(context.editor?.panels ?? {}).map((name) => `panel.${name}`),
    ...Object.keys(context.editor?.proPanels ?? {}).map((name) => `proPanel.${name}`),
  ];
}

/** A missing or failed tour measurement cannot be laundered into a zero-counter baseline. */
export function censusCoverageFailures(report, contexts, baseline, menus, dialogs) {
  const failures = [];
  for (const key of contexts) {
    const context = report?.contexts?.[key];
    if (!context || typeof context !== 'object' || Array.isArray(context)) {
      failures.push({ context: key, line: 'required context was not visited' });
      continue;
    }
    const required = new Set([
      ...(REQUIRED_CENSUS_SURFACES[key] ?? []),
      ...Object.keys(baseline?.contexts?.[key]?.surfaces ?? {}),
      ...attemptedSurfaces(context),
    ]);
    for (const name of required) {
      const value = rawSurface(context, name);
      if (value === undefined) failures.push({ context: key, line: `${name}: required surface was not measured` });
      else if (!measuredProbe(value)) failures.push({ context: key, line: `${name}: measurement is not ok (${typeof value === 'string' ? value : 'invalid probe'})` });
      else if (value.errors.length) failures.push({ context: key, line: `${name}: page errors were recorded` });
    }
    if (context.askError) failures.push({ context: key, line: `Ask tour failed: ${String(context.askError)}` });
    if (!Array.isArray(context.errors)) failures.push({ context: key, line: 'tour page-error log was not recorded' });
    else if (context.errors.length) failures.push({ context: key, line: 'page errors were recorded during the tour' });
    if (key === 'phone375' && context.editor?.narrowPanelSheet?.closed !== true) {
      failures.push({ context: key, line: 'phone inspector drawer did not close before later measurements' });
    }
    if (key !== 'phone375') {
      for (const name of menus) {
        const value = context.editor?.menus?.[name];
        if (!value || typeof value !== 'object' || !Number.isFinite(value.scrollHeight)) {
          failures.push({ context: key, line: `menu.${name}: measurement is missing or not ok` });
        }
      }
      for (const name of dialogs) {
        const value = context.editor?.dialogs?.[name];
        if (!value || typeof value !== 'object' || !['control', 'close-button', 'outside', 'none'].includes(value.initialFocusClass)) {
          failures.push({ context: key, line: `dialog.${name}: measurement is missing or not ok` });
        }
      }
    }
  }
  if (contexts.length === Object.keys(REQUIRED_CENSUS_SURFACES).length) {
    for (const key of Object.keys(baseline?.contexts ?? {})) {
      if (!contexts.includes(key)) failures.push({ context: key, line: 'previously baselined context was not visited' });
    }
  }
  return failures;
}

/** Landing proof gates desktop findings; every finding remains available for reporting. */
export function partitionCensusFindings(findings, desktopOnly) {
  const desktop = new Set(['desk1440', 'desk1280', 'short1280x560']);
  return {
    gated: findings.filter(({ context }) => !desktopOnly || desktop.has(context)),
    informational: findings.filter(({ context }) => desktopOnly && !desktop.has(context)),
  };
}

/** A failed viewport remains a reported measurement while the other tours finish. */
export async function measureCensusContext(report, key, measure) {
  try {
    await measure();
  } catch (error) {
    const context = report.contexts[key] ?? { hub: {}, editor: {}, errors: [] };
    context.errors.push(String(error));
    report.contexts[key] = context;
  }
}

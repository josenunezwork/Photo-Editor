/** Separate mandatory qualification checks for the catalogue shop-ready rubric. */

export const REQUIRED_PILOT_IDS = [
  'v2-catalogue-mask-0180',
  'v2-catalogue-mask-0083',
  'v2-catalogue-mask-0486',
  'v2-catalogue-mask-0046',
  'v2-catalogue-mask-0131',
  'v2-catalogue-mask-0239',
  'v2-catalogue-mask-0534',
  'v2-catalogue-mask-0291',
] as const;

export const REQUIRED_WHOLE_SIBLING_POSITIVE_IDS = [
  'v2-catalogue-mask-0322',
  'v2-catalogue-mask-0602',
  'v2-catalogue-mask-0615',
] as const;

export const REQUIRED_CLONE_CONTROL_IDS = [
  'v2-catalogue-mask-0473',
  'v2-catalogue-mask-0086',
] as const;

export const REQUIRED_INTERIOR_DEFECT_IDS = [
  'v2-catalogue-mask-0083',
  'v2-catalogue-mask-0215',
  'v2-catalogue-mask-0731',
] as const;

export interface GateSummary {
  readonly scopeAndAlpha: boolean;
  readonly residualInk: boolean;
  readonly interiorCloud: boolean;
  readonly seamAndRails: boolean;
  readonly hardwareAndLabels: boolean;
  readonly hardwareColour: boolean;
  readonly edgeContinuity: boolean;
}

export interface AuditRecord {
  readonly reached: number;
  readonly unavailable?: string;
  readonly shopReady: boolean;
  readonly gates: GateSummary;
  readonly outsideWrites: number;
  readonly alphaChanges: number;
  readonly duplicatedCount?: number;
}

export interface PilotQualificationRow {
  readonly id: string;
  readonly human: boolean;
  readonly audit: AuditRecord;
  readonly generatedFinish: AuditRecord;
}

export interface SiblingQualificationRow {
  readonly id: string;
  readonly audit: AuditRecord;
}

export interface LocalQualificationRow {
  readonly id: string;
  readonly audit: AuditRecord;
}

export interface NativeHighResCase {
  readonly id: string;
  readonly pixels: number;
  readonly expectedShopReady: boolean;
  readonly requiredFailedGate?: keyof GateSummary;
  readonly auditMode?: string;
  readonly audit: AuditRecord;
}

export interface QualificationInput {
  readonly pilot: readonly PilotQualificationRow[];
  readonly siblings: readonly SiblingQualificationRow[];
  readonly local: readonly LocalQualificationRow[];
  readonly nativeHighRes: readonly NativeHighResCase[];
}

export function evaluateShopReadyQualification(input: QualificationInput) {
  const pilotById = new Map(input.pilot.map(row => [row.id, row]));
  const siblingById = new Map(input.siblings.map(row => [row.id, row]));
  const localById = new Map(input.local.map(row => [row.id, row]));

  const pilotComplete = input.pilot.length === REQUIRED_PILOT_IDS.length
    && REQUIRED_PILOT_IDS.every(id => pilotById.has(id));
  const pilotAgreements = input.pilot.filter(row => row.human === row.audit.shopReady).length;
  const pilotPos = pilotById.get('v2-catalogue-mask-0291');
  const pilot0131 = pilotById.get('v2-catalogue-mask-0131');
  const pilot0239 = pilotById.get('v2-catalogue-mask-0239');
  const pilot0534 = pilotById.get('v2-catalogue-mask-0534');
  const pilotLabels = {
    passed: pilotComplete
      && pilotAgreements >= 7
      && pilotPos?.human === true && pilotPos.audit.shopReady === true && pilotPos.generatedFinish.shopReady === true
      && pilot0131?.audit.shopReady === false && pilot0131.audit.gates.hardwareAndLabels === false
      && pilot0239?.audit.shopReady === false && pilot0239.audit.gates.interiorCloud === false
      && pilot0534?.audit.shopReady === false && pilot0534.audit.gates.interiorCloud === false
      && input.pilot.every(row => row.audit.reached >= 1 && row.generatedFinish.reached >= 1
        && !row.audit.unavailable && !row.generatedFinish.unavailable),
    cases: input.pilot.length,
    agreements: pilotAgreements,
    positive0291Passed: pilotPos?.audit.shopReady === true && pilotPos?.generatedFinish.shopReady === true,
    hardware0131Caught: pilot0131?.audit.shopReady === false && pilot0131?.audit.gates.hardwareAndLabels === false,
    cloud0239Caught: pilot0239?.audit.shopReady === false && pilot0239?.audit.gates.interiorCloud === false,
    cloud0534Caught: pilot0534?.audit.shopReady === false && pilot0534?.audit.gates.interiorCloud === false,
  };

  const siblingsComplete = input.siblings.length === REQUIRED_WHOLE_SIBLING_POSITIVE_IDS.length
    && REQUIRED_WHOLE_SIBLING_POSITIVE_IDS.every(id => siblingById.has(id));
  const siblingPasses = REQUIRED_WHOLE_SIBLING_POSITIVE_IDS.filter(id => {
    const row = siblingById.get(id);
    return Boolean(row && row.audit.reached >= 1 && !row.audit.unavailable && row.audit.shopReady === true);
  }).length;
  const wholeSiblingPositives = {
    passed: siblingsComplete && siblingPasses === REQUIRED_WHOLE_SIBLING_POSITIVE_IDS.length,
    cases: input.siblings.length,
    passes: siblingPasses,
  };

  const cloneRows = REQUIRED_CLONE_CONTROL_IDS.map(id => localById.get(id)).filter((r): r is LocalQualificationRow => !!r);
  const cloneFlagged = cloneRows.filter(row => row.audit.reached >= 1 && !row.audit.shopReady && (row.audit.duplicatedCount ?? 0) > 0).length;
  const cloneControls = {
    passed: cloneRows.length === REQUIRED_CLONE_CONTROL_IDS.length && cloneFlagged === REQUIRED_CLONE_CONTROL_IDS.length,
    measured: cloneRows.length,
    flagged: cloneFlagged,
  };

  const interiorRows = REQUIRED_INTERIOR_DEFECT_IDS.map(id => localById.get(id)).filter((r): r is LocalQualificationRow => !!r);
  const interiorCaught = interiorRows.filter(row =>
    row.audit.reached >= 1 && !row.audit.unavailable && row.audit.shopReady === false
    && (!row.audit.gates.hardwareColour || !row.audit.gates.edgeContinuity || !row.audit.gates.interiorCloud),
  ).length;
  const interiorDefectControls = {
    passed: interiorRows.length === REQUIRED_INTERIOR_DEFECT_IDS.length
      && interiorCaught === REQUIRED_INTERIOR_DEFECT_IDS.length,
    measured: interiorRows.length,
    caught: interiorCaught,
  };

  const allAudits: AuditRecord[] = [
    ...input.pilot.flatMap(row => [row.audit, row.generatedFinish]),
    ...input.siblings.map(row => row.audit),
    ...input.local.map(row => row.audit),
    ...input.nativeHighRes.map(row => row.audit),
  ];
  const outsideWrites = allAudits.reduce((sum, audit) => sum + audit.outsideWrites, 0);
  const alphaChanges = allAudits.reduce((sum, audit) => sum + audit.alphaChanges, 0);
  const writeScope = {
    passed: allAudits.length > 0 && outsideWrites === 0 && alphaChanges === 0,
    audits: allAudits.length,
    outsideWrites,
    alphaChanges,
  };

  const nativeChecked = input.nativeHighRes.filter(item => item.pixels >= 12_000_000);
  const nativePassed = nativeChecked.filter(item =>
    item.audit.reached >= 1 && !item.audit.unavailable
    && item.audit.shopReady === item.expectedShopReady
    && (!item.requiredFailedGate || item.audit.gates[item.requiredFailedGate] === false),
  ).length;
  const nativeHighRes = {
    passed: nativeChecked.length > 0 && nativePassed === nativeChecked.length
      && nativeChecked.some(item => item.expectedShopReady)
      && nativeChecked.some(item => !item.expectedShopReady),
    cases: nativeChecked.length,
    passedCases: nativePassed,
  };

  const checks = { pilotLabels, wholeSiblingPositives, cloneControls, interiorDefectControls, writeScope, nativeHighRes };
  const passed = Object.values(checks).every(check => check.passed);
  return { verdict: passed ? 'ready' as const : 'blocked' as const, passed, checks };
}

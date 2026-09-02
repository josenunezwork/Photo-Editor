/**
 * The import review card: what an admitted Procedure V3 document calls,
 * which ADR 0010 capability classes it uses, what parameter values it can
 * push, its worst-case bounds, both digests, and the free text it carries —
 * diffed, advisorily, against the importer's own operation policy.
 *
 * This card is read-only. It gates nothing, defers no review, and grants no
 * allowlist entry: the V3 workspace's own per-mutation review remains the
 * only gate. The policy comparison is shown for the importer's information
 * only — the operation policy governs the separate Agent Run surface, not
 * this one — and a digest proves only that bytes have not changed since it
 * was computed, never who sent them or that anyone reviewed them.
 *
 * `operationPolicy` is read by the caller (`ReviewedProcedureWorkspaceV3`,
 * already in the same on-demand family as `AgentRunWorkspace.tsx`, which
 * reads it today) and passed in as a plain value, rather than read here with
 * `loadAgentOperationPolicyV1`. This card is pinned into the separate
 * `agent-learn` chunk; importing the policy *store* from here risked either
 * duplicating it into two chunks or hoisting it into a shared one reachable
 * from install precache — the exact failure mode AX19 measured elsewhere.
 * Accepting the already-resolved value keeps this component a pure
 * projection with no store of its own.
 */
import { useMemo } from 'react';

import {
  buildAgentProcedureProvenanceManifestV1,
  diffAgentProcedureProvenanceAgainstPolicyV1,
} from '@/lib/automation/procedure/agentProcedureProvenanceV1';
import type { AgentProcedureV3 } from '@/lib/automation/procedure/agentProcedureV3';
import type { AgentProcedureWorkspaceAuditV3 } from '@/lib/automation/procedure/agentProcedureWorkspacePolicyV3';
import type { AgentOperationPolicyResolutionV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';
import { mapReviewedProcedureArray, joinReviewedProcedureArray } from './reviewedProcedureArrays';

export interface ProcedureProvenanceCardProps {
  readonly procedure: AgentProcedureV3;
  readonly audit: AgentProcedureWorkspaceAuditV3;
  readonly operationPolicy: AgentOperationPolicyResolutionV1;
  /**
   * A claim an imported envelope file makes about itself. Never rendered
   * directly and never a source for any value above — only compared against
   * the manifest recomputed from the admitted procedure, so a mismatched or
   * absent claim can be named without ever being trusted.
   */
  readonly declaredManifest?: unknown;
}

function opacityPercent(basisPoints: number): string {
  return (basisPoints / 100).toString();
}

function declaredManifestDiffers(
  recomputed: unknown,
  declared: unknown,
): boolean {
  try {
    return JSON.stringify(declared) !== JSON.stringify(recomputed);
  } catch {
    return true;
  }
}

export function ProcedureProvenanceCard({
  procedure,
  audit,
  operationPolicy,
  declaredManifest,
}: ProcedureProvenanceCardProps) {
  const manifest = useMemo(
    () => buildAgentProcedureProvenanceManifestV1(procedure, audit),
    [procedure, audit],
  );
  const diff = useMemo(
    () => diffAgentProcedureProvenanceAgainstPolicyV1(manifest, operationPolicy),
    [manifest, operationPolicy],
  );
  const declaredProvided = declaredManifest !== undefined && declaredManifest !== null;
  const declaredDiffers =
    declaredProvided && declaredManifestDiffers(manifest, declaredManifest);

  const visibleCopy =
    manifest.parameterRanges.visible.length === 2
      ? 'sets visibility on and off'
      : manifest.parameterRanges.visible[0] === false
        ? 'sets visibility off'
        : manifest.parameterRanges.visible[0] === true
          ? 'sets visibility on'
          : null;

  return (
    <div className="min-w-0 space-y-3" data-procedure-provenance-card>
      <p>
        Calls {manifest.tools.length} tool
        {manifest.tools.length === 1 ? '' : 's'}:{' '}
        <code>{joinReviewedProcedureArray(manifest.tools, ', ')}</code>. A
        Procedure V3 document's tool grammar is closed to exactly two tools —
        reading a bounded image measurement, and setting one layer's
        visibility, opacity, or blend mode. It has no other tool to call.
      </p>
      <div>
        <h4 className="font-medium text-[var(--text-primary)]">
          Capability classes and your operation policy
        </h4>
        {diff.gaps.length > 0 && diff.gaps[0]!.kind === 'policy-unreadable' ? (
          <p className="mt-1">
            Your operation policy could not be read, so every class below is
            shown without a policy comparison.
          </p>
        ) : null}
        <ul className="mt-1 space-y-1">
          {mapReviewedProcedureArray(diff.rows, (row) => (
            <li key={row.operationClass}>
              <code>{row.operationClass}</code> — your policy:{' '}
              {row.state ?? 'unreadable'}
            </li>
          ))}
        </ul>
        <p className="mt-1">
          Your operation policy is an Agent Run preference. It is shown here
          for comparison; this procedure still reviews every mutation before
          it runs.
        </p>
        {mapReviewedProcedureArray(diff.gaps, (gap) =>
          gap.operationClass ? (
            <p key={`${gap.kind}-${gap.operationClass}`} className="mt-1">
              <code>{gap.operationClass}</code> — your policy:{' '}
              {gap.kind === 'blocked-class' ? 'block' : 'ask'}.
            </p>
          ) : null,
        )}
      </div>
      <div>
        <h4 className="font-medium text-[var(--text-primary)]">
          Parameter ranges
        </h4>
        <p className="mt-1">
          {manifest.parameterRanges.opacityBps
            ? `Opacity ${opacityPercent(manifest.parameterRanges.opacityBps.min)}% to ${opacityPercent(manifest.parameterRanges.opacityBps.max)}%. `
            : ''}
          {manifest.parameterRanges.blendModes.length > 0
            ? `Blend modes: ${joinReviewedProcedureArray(manifest.parameterRanges.blendModes, ', ')}. `
            : ''}
          {visibleCopy ? `${visibleCopy.charAt(0).toUpperCase()}${visibleCopy.slice(1)}.` : ''}
          {!manifest.parameterRanges.opacityBps &&
          manifest.parameterRanges.blendModes.length === 0 &&
          !visibleCopy
            ? 'No layer property parameters are pushed.'
            : ''}
        </p>
      </div>
      <div>
        <h4 className="font-medium text-[var(--text-primary)]">
          Worst-case bounds and review policy
        </h4>
        <p className="mt-1">
          At most {manifest.worstCase.executions} execution
          {manifest.worstCase.executions === 1 ? '' : 's'} ·{' '}
          {manifest.worstCase.mutations} mutation
          {manifest.worstCase.mutations === 1 ? '' : 's'} ·{' '}
          {manifest.worstCase.inspections} inspection
          {manifest.worstCase.inspections === 1 ? '' : 's'} ·{' '}
          {manifest.worstCase.assertions} assertion
          {manifest.worstCase.assertions === 1 ? '' : 's'} ·{' '}
          {manifest.worstCase.reviews} required review
          {manifest.worstCase.reviews === 1 ? '' : 's'}.
        </p>
        <p className="mt-1">
          Review policy: {manifest.reviewPolicy}; assertion failure:{' '}
          {manifest.assertionFailurePolicy}.
        </p>
      </div>
      <p className="break-all">
        Source digest <code>{manifest.sourceDigest}</code>. Execution digest{' '}
        <code>{manifest.executionDigest}</code>. A matching digest proves only
        that these bytes have not changed since it was computed — it does not
        identify who sent this file, and nothing here checks a signature.
      </p>
      {declaredProvided ? (
        declaredDiffers ? (
          <p className="text-[var(--danger)]">
            This file&rsquo;s own declared provenance claim does not match
            what was recomputed from its compiled procedure. Every value
            above is the recomputed one; the file&rsquo;s own claim was not
            used for anything shown.
          </p>
        ) : (
          <p>
            This file&rsquo;s own declared provenance claim matches what was
            recomputed from its compiled procedure.
          </p>
        )
      ) : null}
      <details className="rounded border border-[var(--border)] p-2">
        <summary className="focus-ring min-h-11 cursor-pointer py-2">
          Human-authored text this file carries (
          {manifest.humanAuthoredText.length})
        </summary>
        <p className="mt-1">
          Procedure title, role labels, target-set labels, and step titles —
          the exact strings this file's colleague wrote, shown rather than
          filtered.
        </p>
        <ul className="mt-1 space-y-1">
          {mapReviewedProcedureArray(manifest.humanAuthoredText, (text, index) => (
            <li key={index} className="[overflow-wrap:anywhere]">
              {text}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

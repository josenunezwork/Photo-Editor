import type { ReferenceRoleV1 } from '@/lib/automation/studio/references/referenceFacts';
import type { StudioRoleV1 } from '@/lib/automation/studio/contracts';

/**
 * The role → reference-role allowlist, moved here from `creativeCouncil.ts:61`
 * so exactly one table exists. V1's `scopedReferences` now imports it.
 */
export const COUNCIL_REFERENCE_ROLE_SCOPE_V2: Readonly<Record<StudioRoleV1, readonly ReferenceRoleV1[]>> = Object.freeze({
  'art-director': Object.freeze(['mood', 'composition', 'image-treatment', 'avoid'] as const),
  'brand-accessibility': Object.freeze(['palette', 'typography', 'avoid'] as const),
  'image-color': Object.freeze(['mood', 'palette', 'image-treatment', 'avoid'] as const),
  'layout-type': Object.freeze(['composition', 'typography', 'avoid'] as const),
  production: Object.freeze(['composition', 'typography', 'palette', 'avoid'] as const),
});

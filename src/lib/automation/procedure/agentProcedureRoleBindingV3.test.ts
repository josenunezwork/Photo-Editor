import { beforeEach, describe, expect, it } from "vitest";

import { createDocument } from "@/model/Document";
import { createRasterLayer } from "@/model/Layer";
import { useEditorStore } from "@/state/editorStore";
import { parseAgentProcedureV3 } from "./agentProcedureV3";
import {
  confirmAgentProcedureRoleBindingV3,
  createAgentProcedureRoleCandidateSessionV3,
  executeAgentProcedureRoleMutationV3,
  revokeAgentProcedureRoleCandidateSessionV3,
  resolveAgentProcedureRoleV3,
} from "./agentProcedureRoleBindingV3";

const sourceDigest = "a".repeat(64);
const executionDigest = "b".repeat(64);

function procedure() {
  return parseAgentProcedureV3({
    version: "agent-procedure-v3",
    title: "Set visibility",
    policy: {
      review: "after-every-mutation",
      assertionFailure: "stop-for-review",
    },
    roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
    targetSets: [{ key: "subjects", label: "Subjects", roles: ["subject"] }],
    body: [
      {
        kind: "call",
        id: "hide",
        title: "Hide subject",
        tool: "gimpshop.set_layer_properties",
        target: { kind: "role", role: "subject" },
        args: { visible: false },
      },
    ],
  })!;
}
function document() {
  const layer = createRasterLayer({
    id: "private-layer-id",
    name: "Subject",
    width: 4,
    height: 4,
  });
  const value = createDocument({
    id: "private-document-id",
    name: "Private",
    width: 4,
    height: 4,
    layers: [layer],
    activeLayerId: layer.id,
  });
  value.revision = 7;
  return value;
}
async function bound(value: ReturnType<typeof document>, epoch: number) {
  const parsed = procedure();
  const session = createAgentProcedureRoleCandidateSessionV3(
    value,
    parsed,
    executionDigest,
    epoch,
  );
  if (!session) throw new Error("candidate unavailable");
  const result = await confirmAgentProcedureRoleBindingV3(
    session,
    { subject: "candidate-1" },
    parsed,
    sourceDigest,
    executionDigest,
    { getSnapshot: () => ({ document: value, documentEpoch: epoch }) },
  );
  if (!result.ok) throw new Error(result.reason);
  return result.authority;
}

beforeEach(() => useEditorStore.getState().setDocument(null));

describe("V3 native symbolic role claim", () => {
  it("revokes a candidate session through the V3 facade", async () => {
    const value = document(),
      epoch = 2,
      parsed = procedure();
    const session = createAgentProcedureRoleCandidateSessionV3(
      value,
      parsed,
      executionDigest,
      epoch,
    );
    expect(session && revokeAgentProcedureRoleCandidateSessionV3(session)).toBe(
      true,
    );
    await expect(
      confirmAgentProcedureRoleBindingV3(
        session,
        { subject: "candidate-1" },
        parsed,
        sourceDigest,
        executionDigest,
        { getSnapshot: () => ({ document: value, documentEpoch: epoch }) },
      ),
    ).resolves.toMatchObject({ ok: false });
    expect(session && revokeAgentProcedureRoleCandidateSessionV3(session)).toBe(
      false,
    );
  });

  it("commits one permitted property with closed 64-hex witnesses and a successor", async () => {
    const before = document(),
      epoch = 12;
    useEditorStore.getState().setDocument(before);
    const authority = await bound(before, epoch);
    const result = await executeAgentProcedureRoleMutationV3(
      authority,
      before,
      "subject",
      epoch,
      { visible: false },
      () => ({
        document: useEditorStore.getState().document,
        epoch:
          useEditorStore.getState().document === before ? epoch : epoch + 1,
      }),
    );
    expect(result).toMatchObject({
      committed: true,
      revisionBefore: 7,
      revisionAfter: 8,
    });
    expect(result?.commandWitnessDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(result?.invariantObservedDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(useEditorStore.getState().document?.revision).toBe(8);
    expect(useEditorStore.getState().document?.layers[0]?.visible).toBe(false);
    expect(
      result &&
        resolveAgentProcedureRoleV3(
          result.successor,
          useEditorStore.getState().document,
          "subject",
          epoch + 1,
          result.successor.generation,
        ),
    ).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(
      /private-(?:layer|document)-id|layer-\d/i,
    );
  });

  it("refuses stale object/epoch ABA and an aborted native claim without publishing", async () => {
    const before = document(),
      epoch = 4;
    useEditorStore.getState().setDocument(before);
    const authority = await bound(before, epoch);
    const clone = { ...before };
    await expect(
      executeAgentProcedureRoleMutationV3(
        authority,
        before,
        "subject",
        epoch,
        { visible: false },
        () => ({ document: clone, epoch }),
      ),
    ).resolves.toBeNull();
    expect(useEditorStore.getState().document).toBe(before);

    const second = document();
    useEditorStore.getState().setDocument(second);
    const secondAuthority = await bound(second, epoch);
    const controller = new AbortController();
    controller.abort();
    await expect(
      executeAgentProcedureRoleMutationV3(
        secondAuthority,
        second,
        "subject",
        epoch,
        { visible: false },
        () => ({ document: second, epoch }),
        { signal: controller.signal, assertActive: () => true },
      ),
    ).resolves.toBeNull();
    expect(useEditorStore.getState().document).toBe(second);
    expect(second.revision).toBe(7);
  });

  it("requires the native +1 revision and successor epoch semantics", async () => {
    const before = document(),
      epoch = 31;
    useEditorStore.getState().setDocument(before);
    const authority = await bound(before, epoch);
    const result = await executeAgentProcedureRoleMutationV3(
      authority,
      before,
      "subject",
      epoch,
      { opacityBps: 4200 },
      () => ({
        document: useEditorStore.getState().document,
        epoch:
          useEditorStore.getState().document === before ? epoch : epoch + 1,
      }),
    );
    expect(result?.revisionAfter).toBe(result!.revisionBefore + 1);
    expect(result?.successor.documentEpoch).toBe(epoch + 1);
    expect(result?.successor.revision).toBe(8);
    expect(
      resolveAgentProcedureRoleV3(
        authority,
        before,
        "subject",
        epoch,
        authority.generation,
      ),
    ).toBe(false);
  });

  it("settles a proven commit when Stop races in after native publication", async () => {
    const before = document(),
      epoch = 50,
      controller = new AbortController();
    useEditorStore.getState().setDocument(before);
    const authority = await bound(before, epoch);
    const unsubscribe = useEditorStore.subscribe((state, prior) => {
      if (
        state.document !== prior.document &&
        state.document?.revision === before.revision + 1
      )
        controller.abort();
    });
    try {
      const result = await executeAgentProcedureRoleMutationV3(
        authority,
        before,
        "subject",
        epoch,
        { visible: false },
        () => ({
          document: useEditorStore.getState().document,
          epoch:
            useEditorStore.getState().document === before ? epoch : epoch + 1,
        }),
        {
          signal: controller.signal,
          assertActive: () => !controller.signal.aborted,
        },
      );
      expect(controller.signal.aborted).toBe(true);
      expect(result).toMatchObject({
        committed: true,
        revisionBefore: 7,
        revisionAfter: 8,
      });
      expect(result?.successor.documentEpoch).toBe(epoch + 1);
    } finally {
      unsubscribe();
    }
  });
});

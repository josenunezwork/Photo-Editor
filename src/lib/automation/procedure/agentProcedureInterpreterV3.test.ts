import { describe, expect, it } from "vitest";

import {
  compileAgentProcedureV3,
  parseAgentProcedureV3,
} from "./agentProcedureV3";
import {
  createInitialAgentProcedureInterpreterStateV3,
  parseAgentProcedureInterpreterStateV3,
  runAgentProcedureInterpreterV3,
  validateAgentProcedureInterpreterStateV3,
  type AgentProcedureInterpreterStateV3,
} from "./agentProcedureInterpreterV3";
import { digestAgentProcedureReceiptV3 } from "./agentProcedureExecutionContractV3";

const BINDING_DIGEST = "d".repeat(64);

function branchSource(visible = true): unknown {
  return {
    version: "agent-procedure-v3",
    title: "Inspect and set",
    policy: {
      review: "after-every-mutation",
      assertionFailure: "stop-for-review",
    },
    roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
    targetSets: [],
    body: [
      {
        kind: "inspect",
        id: "read",
        title: "Read",
        bind: "before",
        tool: "gimpshop.inspect_image",
        args: { scope: "document", metrics: ["contrast"] },
      },
      {
        kind: "if",
        id: "decide",
        title: "Decide",
        when: {
          op: "gte",
          left: {
            kind: "inspection-value",
            variable: "before",
            metric: "contrast",
            field: "p01ToP99",
          },
          right: { kind: "basis-points", value: 1 },
        },
        then: [
          {
            kind: "call",
            id: "then-set",
            title: "Set",
            tool: "gimpshop.set_layer_properties",
            target: { kind: "role", role: "subject" },
            args: { visible },
          },
        ],
        else: [
          {
            kind: "call",
            id: "else-set",
            title: "Else",
            tool: "gimpshop.set_layer_properties",
            target: { kind: "role", role: "subject" },
            args: { visible: false },
          },
        ],
      },
    ],
  };
}

function postconditionSource(): unknown {
  return {
    version: "agent-procedure-v3",
    title: "Set and verify",
    policy: {
      review: "after-every-mutation",
      assertionFailure: "stop-for-review",
    },
    roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
    targetSets: [],
    body: [
      {
        kind: "call",
        id: "set",
        title: "Set",
        tool: "gimpshop.set_layer_properties",
        target: { kind: "role", role: "subject" },
        args: { visible: false },
        postcondition: {
          id: "verify",
          bind: "after",
          inspect: { scope: "document", metrics: ["contrast"] },
          assert: {
            op: "gte",
            left: {
              kind: "inspection-value",
              variable: "after",
              metric: "contrast",
              field: "p01ToP99",
            },
            right: { kind: "basis-points", value: 5000 },
          },
          onFailure: "stop-for-review",
        },
      },
    ],
  };
}

async function compiled(value: unknown = branchSource()) {
  const parsed = parseAgentProcedureV3(value);
  expect(parsed).not.toBeNull();
  const ir = await compileAgentProcedureV3(parsed!);
  if (!ir) throw new Error("Procedure failed to compile.");
  return ir;
}

function contrast(value: number) {
  return {
    digest: "a".repeat(64),
    values: { contrast: { p01ToP99: value } },
  };
}

describe("V3 interpreter", () => {
  it("keeps the legacy source policy at one mutation when no local milestone schedule is supplied", async () => {
    const ir = await compiled({
      version: "agent-procedure-v3",
      title: "Two legacy edits",
      policy: { review: "after-every-mutation", assertionFailure: "stop-for-review" },
      roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
      targetSets: [],
      body: [
        { kind: "call", id: "one", title: "One", tool: "gimpshop.set_layer_properties", target: { kind: "role", role: "subject" }, args: { visible: false } },
        { kind: "call", id: "two", title: "Two", tool: "gimpshop.set_layer_properties", target: { kind: "role", role: "subject" }, args: { visible: true } },
      ],
    });
    let revision = 1;
    let mutations = 0;
    const result = await runAgentProcedureInterpreterV3(
      ir,
      {
        revision: () => revision,
        inspect: async () => contrast(2),
        mutate: async () => {
          mutations += 1;
          const before = revision++;
          return {
            committed: true,
            revisionBefore: before,
            revisionAfter: revision,
            commandWitnessDigest: "b".repeat(64),
            invariantObservedDigest: "c".repeat(64),
          };
        },
        persist: () => true,
      },
    );
    expect(result.status).toBe("review-required");
    expect(mutations).toBe(1);
  });

  it("does not allow a caller to bypass one-edit review without an activation permit", async () => {
    const ir = await compiled({
      version: "agent-procedure-v3",
      title: "Four local changes",
      policy: {
        review: "human-approved-checked-local-milestones",
        assertionFailure: "stop-for-review",
      },
      roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
      targetSets: [],
      body: Array.from({ length: 5 }, (_, index) => ({
        kind: "call",
        id: `opacity-${index}`,
        title: `Opacity ${index}`,
        tool: "gimpshop.set_layer_properties",
        target: { kind: "role", role: "subject" },
        args: { opacityBps: 5000 + index },
      })),
    });
    let revision = 3;
    let mutations = 0;
    let retained: AgentProcedureInterpreterStateV3 | null = null;
    const adapter = {
      revision: () => revision,
      inspect: async () => null,
      mutate: async () => {
        mutations += 1;
        const before = revision++;
        return {
          committed: true,
          revisionBefore: before,
          revisionAfter: revision,
          commandWitnessDigest: "b".repeat(64),
          invariantObservedDigest: "c".repeat(64),
        };
      },
      persist: (state: AgentProcedureInterpreterStateV3) => {
        retained = state;
        return true;
      },
    };
    const milestone = await runAgentProcedureInterpreterV3(ir, adapter, {
      bindingDigest: BINDING_DIGEST,
    });
    expect(milestone.status).toBe("review-required");
    expect(mutations).toBe(1);
    expect(milestone.state?.checkpoint.cursor.milestone).toBe(1);
  });
  it("selects one structured branch, commits once, then requires review", async () => {
    let revision = 4;
    let mutated = "";
    const result = await runAgentProcedureInterpreterV3(await compiled(), {
      revision: () => revision,
      inspect: async () => contrast(2),
      mutate: async (role) => {
        mutated = role;
        const before = revision;
        revision += 1;
        return {
          committed: true,
          revisionBefore: before,
          revisionAfter: revision,
          commandWitnessDigest: "b".repeat(64),
          invariantObservedDigest: "c".repeat(64),
        };
      },
      persist: () => true,
    });
    expect(result.status).toBe("review-required");
    expect(mutated).toBe("subject");
    expect(result.receipts.map((item) => item.kind)).toEqual([
      "inspection",
      "branch",
      "mutation",
    ]);
    expect(result.state?.checkpoint.cursor).toMatchObject({
      revision: 5,
      milestone: 1,
      terminalRevision: 5,
    });
  });

  it("fails closed when an inspection value is unavailable", async () => {
    const result = await runAgentProcedureInterpreterV3(await compiled(), {
      revision: () => 1,
      inspect: async () => null,
      mutate: async () => null,
      persist: () => true,
    });
    expect(result).toMatchObject({
      status: "stopped",
      code: "read-unavailable",
    });
  });

  it("keeps a committed edit recoverable when checkpoint persistence fails", async () => {
    let revision = 1;
    const result = await runAgentProcedureInterpreterV3(await compiled(), {
      revision: () => revision,
      inspect: async () => contrast(2),
      mutate: async () => {
        const before = revision;
        revision += 1;
        return {
          committed: true,
          revisionBefore: before,
          revisionAfter: revision,
          commandWitnessDigest: "b".repeat(64),
          invariantObservedDigest: "c".repeat(64),
        };
      },
      persist: () => false,
    });
    expect(result).toMatchObject({
      status: "attention-required",
      code: "checkpoint-failed-after-mutation",
    });
    expect(result.state?.checkpoint.cursor.revision).toBe(2);
  });

  it("resumes a foreach at its exact next role without replay", async () => {
    const ir = await compiled({
      version: "agent-procedure-v3",
      title: "Set both",
      policy: {
        review: "after-every-mutation",
        assertionFailure: "stop-for-review",
      },
      roles: [
        { key: "first", label: "First", accepts: ["raster"] },
        { key: "second", label: "Second", accepts: ["raster"] },
      ],
      targetSets: [{ key: "both", label: "Both", roles: ["first", "second"] }],
      body: [
        {
          kind: "foreach",
          id: "each",
          title: "Each",
          targetSet: "both",
          as: "item",
          body: [
            {
              kind: "call",
              id: "set",
              title: "Set",
              tool: "gimpshop.set_layer_properties",
              target: { kind: "loop-target", variable: "item" },
              args: { visible: false },
            },
          ],
        },
      ],
    });
    let revision = 8;
    const roles: string[] = [];
    let retained: AgentProcedureInterpreterStateV3 | null = null;
    const adapter = {
      revision: () => revision,
      inspect: async () => null,
      mutate: async (role: string) => {
        roles.push(role);
        const before = revision;
        revision += 1;
        return {
          committed: true,
          revisionBefore: before,
          revisionAfter: revision,
          commandWitnessDigest: "b".repeat(64),
          invariantObservedDigest: "c".repeat(64),
        };
      },
      persist: (state: AgentProcedureInterpreterStateV3) => {
        retained = state;
        return true;
      },
    };
    const first = await runAgentProcedureInterpreterV3(ir, adapter, {
      bindingDigest: BINDING_DIGEST,
    });
    expect(first.status).toBe("review-required");
    expect(roles).toEqual(["first"]);
    expect(first.state?.checkpoint.cursor.frames).toEqual([
      { kind: "block", block: "root", nodeId: "root", index: 1 },
      { kind: "foreach", nodeId: "each", iteration: 1, role: "second" },
      {
        kind: "block",
        block: "foreach-body",
        nodeId: "each",
        index: 0,
      },
    ]);
    const second = await runAgentProcedureInterpreterV3(ir, adapter, {
      bindingDigest: BINDING_DIGEST,
      resume: retained,
    });
    expect(second.status).toBe("review-required");
    expect(roles).toEqual(["first", "second"]);
    expect(second.state?.checkpoint.cursor.frames).toEqual([
      { kind: "block", block: "root", nodeId: "root", index: 1 },
    ]);
    const complete = await runAgentProcedureInterpreterV3(ir, adapter, {
      bindingDigest: BINDING_DIGEST,
      resume: retained,
    });
    expect(complete.status).toBe("complete");
    expect(roles).toEqual(["first", "second"]);
  });

  it("completes the exact 16-receipt boundary without replaying twelve retained reads", async () => {
    const roles = ["one", "two", "three", "four"];
    const ir = await compiled({
      version: "agent-procedure-v3",
      title: "Full checkpoint boundary",
      policy: {
        review: "after-every-mutation",
        assertionFailure: "stop-for-review",
      },
      roles: roles.map((key) => ({
        key,
        label: key,
        accepts: ["raster"],
      })),
      targetSets: [{ key: "all", label: "All", roles }],
      body: [
        ...Array.from({ length: 12 }, (_, index) => ({
          kind: "inspect",
          id: `read-${index}`,
          title: `Read ${index}`,
          bind: `sample-${index}`,
          tool: "gimpshop.inspect_image",
          args: { scope: "document", metrics: ["contrast"] },
        })),
        {
          kind: "foreach",
          id: "each",
          title: "Each",
          targetSet: "all",
          as: "item",
          body: [
            {
              kind: "call",
              id: "hide",
              title: "Hide",
              tool: "gimpshop.set_layer_properties",
              target: { kind: "loop-target", variable: "item" },
              args: { visible: false },
            },
          ],
        },
      ],
    });
    let revision = 40;
    let retained: AgentProcedureInterpreterStateV3 | undefined;
    const mutated: string[] = [];
    const adapter = {
      revision: () => revision,
      inspect: async () => contrast(2),
      mutate: async (role: string) => {
        mutated.push(role);
        const before = revision;
        revision += 1;
        return {
          committed: true as const,
          revisionBefore: before,
          revisionAfter: revision,
          commandWitnessDigest: "b".repeat(64),
          invariantObservedDigest: "c".repeat(64),
        };
      },
      persist: (state: AgentProcedureInterpreterStateV3) => {
        retained = state;
        return true;
      },
    };
    for (let index = 0; index < roles.length; index += 1) {
      const next = await runAgentProcedureInterpreterV3(ir, adapter, {
        bindingDigest: BINDING_DIGEST,
        ...(retained ? { resume: retained } : {}),
      });
      expect(next.status).toBe("review-required");
    }
    expect(mutated).toEqual(roles);
    expect(retained?.checkpoint.receipts).toHaveLength(16);
    expect(retained?.environment).toHaveLength(12);
    await expect(
      runAgentProcedureInterpreterV3(ir, adapter, {
        bindingDigest: BINDING_DIGEST,
        resume: retained,
      }),
    ).resolves.toMatchObject({ status: "complete" });
    expect(mutated).toEqual(roles);
  });

  it("rejects a tampered cursor or retained inspection environment", async () => {
    let revision = 2;
    let mutations = 0;
    const ir = await compiled();
    const first = await runAgentProcedureInterpreterV3(
      ir,
      {
        revision: () => revision,
        inspect: async () => contrast(2),
        mutate: async () => {
          mutations += 1;
          const before = revision;
          revision += 1;
          return {
            committed: true,
            revisionBefore: before,
            revisionAfter: revision,
            commandWitnessDigest: "b".repeat(64),
            invariantObservedDigest: "c".repeat(64),
          };
        },
        persist: () => true,
      },
      { bindingDigest: BINDING_DIGEST },
    );
    const tampered = JSON.parse(JSON.stringify(first.state)) as {
      checkpoint: unknown;
      environment: Array<{
        values: Record<string, Record<string, number>>;
      }>;
    };
    tampered.environment[0]!.values.contrast!.p01ToP99 = 0;
    expect(
      await validateAgentProcedureInterpreterStateV3(ir, tampered, {
        revision,
        bindingDigest: BINDING_DIGEST,
      }),
    ).toBe(false);
    const rejected = await runAgentProcedureInterpreterV3(
      ir,
      {
        revision: () => revision,
        inspect: async () => null,
        mutate: async () => {
          mutations += 1;
          return null;
        },
        persist: () => true,
      },
      { bindingDigest: BINDING_DIGEST, resume: tampered },
    );
    expect(rejected).toMatchObject({
      status: "stopped",
      code: "checkpoint-invalid",
    });
    expect(mutations).toBe(1);
  });

  it("rejects a rehashed fabricated checkpoint without its private in-tab identity", async () => {
    let revision = 6;
    const ir = await compiled();
    const first = await runAgentProcedureInterpreterV3(
      ir,
      {
        revision: () => revision,
        inspect: async () => contrast(2),
        mutate: async () => {
          const before = revision;
          revision += 1;
          return {
            committed: true,
            revisionBefore: before,
            revisionAfter: revision,
            commandWitnessDigest: "b".repeat(64),
            invariantObservedDigest: "c".repeat(64),
          };
        },
        persist: () => true,
      },
      { bindingDigest: BINDING_DIGEST },
    );
    expect(
      await validateAgentProcedureInterpreterStateV3(ir, first.state, {
        revision,
        bindingDigest: BINDING_DIGEST,
      }),
    ).toBe(true);
    const forged = JSON.parse(JSON.stringify(first.state)) as {
      checkpoint: {
        receipts: Array<Record<string, unknown>>;
      };
    };
    const mutation =
      forged.checkpoint.receipts[forged.checkpoint.receipts.length - 1]!;
    mutation.commandWitnessDigest = "e".repeat(64);
    const { resultDigest: _discarded, ...receiptInput } = mutation;
    mutation.resultDigest = await digestAgentProcedureReceiptV3(
      receiptInput as Parameters<typeof digestAgentProcedureReceiptV3>[0],
    );
    expect(
      await validateAgentProcedureInterpreterStateV3(ir, forged, {
        revision,
        bindingDigest: BINDING_DIGEST,
      }),
    ).toBe(false);
    await expect(
      runAgentProcedureInterpreterV3(
        ir,
        {
          revision: () => revision,
          inspect: async () => null,
          mutate: async () => {
            throw new Error("A fabricated cursor must not reach mutation.");
          },
          persist: () => true,
        },
        { bindingDigest: BINDING_DIGEST, resume: forged },
      ),
    ).resolves.toMatchObject({
      status: "stopped",
      code: "checkpoint-invalid",
    });
  });

  it("detaches hostile parser records and never leaks a Proxy exception", async () => {
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf: () => Object.prototype,
        ownKeys: () => ["checkpoint", "environment"],
        getOwnPropertyDescriptor: (_target, key) => ({
          configurable: true,
          enumerable: true,
          writable: false,
          value: key === "checkpoint" ? null : [],
        }),
        get: () => {
          throw new Error("attacker getter");
        },
      },
    );
    expect(() => parseAgentProcedureInterpreterStateV3(hostile)).not.toThrow();
    expect(parseAgentProcedureInterpreterStateV3(hostile)).toBeNull();
    await expect(
      runAgentProcedureInterpreterV3(
        await compiled(),
        {
          revision: () => 1,
          inspect: async () => null,
          mutate: async () => null,
          persist: () => true,
        },
        { bindingDigest: BINDING_DIGEST, resume: hostile },
      ),
    ).resolves.toMatchObject({
      status: "stopped",
      code: "checkpoint-invalid",
    });

    const ir = await compiled();
    const initial = createInitialAgentProcedureInterpreterStateV3(
      ir,
      BINDING_DIGEST,
      1,
    );
    expect(initial).not.toBeNull();
    const entries = Array.from({ length: 17 }, (_, index) => ({
      kind: "inspection",
      nodeId: `read-${index}`,
      bind: `sample-${index}`,
      inspectionDigest: "a".repeat(64),
      values: { contrast: { p01ToP99: index } },
      receiptDigest: index.toString(16).padStart(64, "0"),
    }));
    let lengthReads = 0;
    const changingLength = new Proxy([], {
      get: (target, key, receiver) =>
        key === "length"
          ? lengthReads++ === 0
            ? 0
            : entries.length
          : Reflect.get(target, key, receiver),
      ownKeys: () => [
        ...entries.map((_entry, index) => String(index)),
        "length",
      ],
      getOwnPropertyDescriptor: (target, key) =>
        key === "length"
          ? Reflect.getOwnPropertyDescriptor(target, key)
          : {
              configurable: true,
              enumerable: true,
              writable: false,
              value: entries[Number(key)],
            },
    });
    expect(
      parseAgentProcedureInterpreterStateV3({
        checkpoint: initial!.checkpoint,
        environment: changingLength,
      }),
    ).toBeNull();

    const wrongKeys = new Proxy(new Array(1), {
      ownKeys: () => ["extra", "length"],
      getOwnPropertyDescriptor: (target, key) => {
        if (key === "length") {
          return Reflect.getOwnPropertyDescriptor(target, key);
        }
        if (key === "0" || key === "extra") {
          return {
            configurable: true,
            enumerable: true,
            writable: false,
            value: entries[0],
          };
        }
        return undefined;
      },
    });
    expect(
      parseAgentProcedureInterpreterStateV3({
        checkpoint: initial!.checkpoint,
        environment: wrongKeys,
      }),
    ).toBeNull();
  });

  it("checks cancellation and revision drift before terminal completion", async () => {
    const ir = await compiled({
      version: "agent-procedure-v3",
      title: "One mutation",
      policy: {
        review: "after-every-mutation",
        assertionFailure: "stop-for-review",
      },
      roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
      targetSets: [],
      body: [
        {
          kind: "call",
          id: "set",
          title: "Set",
          tool: "gimpshop.set_layer_properties",
          target: { kind: "role", role: "subject" },
          args: { visible: false },
        },
      ],
    });
    let revision = 1;
    const first = await runAgentProcedureInterpreterV3(
      ir,
      {
        revision: () => revision,
        inspect: async () => null,
        mutate: async () => {
          const before = revision;
          revision += 1;
          return {
            committed: true,
            revisionBefore: before,
            revisionAfter: revision,
            commandWitnessDigest: "b".repeat(64),
            invariantObservedDigest: "c".repeat(64),
          };
        },
        persist: () => true,
      },
      { bindingDigest: BINDING_DIGEST },
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      runAgentProcedureInterpreterV3(
        ir,
        {
          revision: () => revision,
          inspect: async () => null,
          mutate: async () => null,
          persist: () => true,
        },
        {
          bindingDigest: BINDING_DIGEST,
          resume: first.state,
          signal: controller.signal,
        },
      ),
    ).resolves.toMatchObject({ status: "stopped", code: "cancelled" });

    let revisionReads = 0;
    await expect(
      runAgentProcedureInterpreterV3(
        ir,
        {
          revision: () => (revisionReads++ === 0 ? revision : revision + 1),
          inspect: async () => null,
          mutate: async () => null,
          persist: () => true,
        },
        { bindingDigest: BINDING_DIGEST, resume: first.state },
      ),
    ).resolves.toMatchObject({
      status: "stopped",
      code: "revision-changed",
    });
  });

  it("persists an authenticated failed postcondition before review", async () => {
    const ir = await compiled(postconditionSource());
    let revision = 11;
    let persisted: AgentProcedureInterpreterStateV3 | null = null;
    const result = await runAgentProcedureInterpreterV3(
      ir,
      {
        revision: () => revision,
        inspect: async () => contrast(100),
        mutate: async () => {
          const before = revision;
          revision += 1;
          return {
            committed: true,
            revisionBefore: before,
            revisionAfter: revision,
            commandWitnessDigest: "b".repeat(64),
            invariantObservedDigest: "c".repeat(64),
          };
        },
        persist: (state) => {
          persisted = state;
          return true;
        },
      },
      { bindingDigest: BINDING_DIGEST },
    );
    expect(result).toMatchObject({
      status: "review-required",
      code: "postcondition-failed",
    });
    expect(persisted).toBe(result.state);
    expect(result.state?.checkpoint.receipts.map((item) => item.kind)).toEqual([
      "mutation",
      "assertion",
    ]);
    expect(result.state?.checkpoint.receipts[1]).toMatchObject({
      kind: "assertion",
      outcome: "failed",
    });
    expect(
      await validateAgentProcedureInterpreterStateV3(ir, result.state, {
        revision,
        bindingDigest: BINDING_DIGEST,
      }),
    ).toBe(true);
  });

  it("settles and checkpoints a proven commit when Stop arrives after publication", async () => {
    const controller = new AbortController();
    let revision = 20;
    let persisted = 0;
    const result = await runAgentProcedureInterpreterV3(
      await compiled(),
      {
        revision: () => revision,
        inspect: async () => contrast(2),
        mutate: async () => {
          const before = revision;
          revision += 1;
          controller.abort();
          await Promise.resolve();
          return {
            committed: true,
            revisionBefore: before,
            revisionAfter: revision,
            commandWitnessDigest: "b".repeat(64),
            invariantObservedDigest: "c".repeat(64),
          };
        },
        persist: () => {
          persisted += 1;
          return true;
        },
      },
      { bindingDigest: BINDING_DIGEST, signal: controller.signal },
    );
    expect(result.status).toBe("review-required");
    expect(result.state?.checkpoint.cursor.revision).toBe(21);
    expect(persisted).toBe(1);
  });

  it("retains mutation state but blocks resume when a postcondition is unavailable", async () => {
    const ir = await compiled(postconditionSource());
    let revision = 30;
    let persisted: AgentProcedureInterpreterStateV3 | null = null;
    const result = await runAgentProcedureInterpreterV3(
      ir,
      {
        revision: () => revision,
        inspect: async () => null,
        mutate: async () => {
          const before = revision;
          revision += 1;
          return {
            committed: true,
            revisionBefore: before,
            revisionAfter: revision,
            commandWitnessDigest: "b".repeat(64),
            invariantObservedDigest: "c".repeat(64),
          };
        },
        persist: (state) => {
          persisted = state;
          return true;
        },
      },
      { bindingDigest: BINDING_DIGEST },
    );
    expect(result).toMatchObject({
      status: "attention-required",
      code: "postcondition-unavailable",
    });
    expect(persisted).toBe(result.state);
    expect(
      await validateAgentProcedureInterpreterStateV3(ir, result.state, {
        revision,
        bindingDigest: BINDING_DIGEST,
      }),
    ).toBe(false);
  });
});

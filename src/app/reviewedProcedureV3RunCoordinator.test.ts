import { describe, expect, it, vi } from "vitest";
import { ReviewedProcedureV3RunCoordinator } from "./reviewedProcedureV3RunCoordinator";

describe("ReviewedProcedureV3RunCoordinator", () => {
  it("fences direct idle settlement for a detached published run", async () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const abort = vi.fn();
    const lease = coordinator.acquire(abort)!;
    lease.onExactPublication();
    lease.detach();
    expect(abort).toHaveBeenCalledOnce();
    expect(coordinator.getSnapshot().phase).toBe("settling");
    expect(coordinator.acquire(vi.fn())).toBeNull();
    lease.settle("recovery-required");
    expect(coordinator.getSnapshot().phase).toBe("recovery-required");
    lease.settle("idle");
    expect(coordinator.getSnapshot().phase).toBe("recovery-required");
    expect(coordinator.acquire(vi.fn())).toBeNull();
    await expect(coordinator.revertRecovery()).resolves.toBe("unavailable");
  });

  it("releases a detached published run only through its installed exact recovery handler", async () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const lease = coordinator.acquire(vi.fn())!;
    lease.onExactPublication();
    lease.detach();
    lease.settle("recovery-required");
    const recover = vi.fn(async () => "reverted" as const);
    expect(coordinator.installRecovery(lease.generation, recover)).toBe(true);
    await expect(coordinator.revertRecovery()).resolves.toBe("reverted");
    expect(recover).toHaveBeenCalledOnce();
    expect(coordinator.getSnapshot().phase).toBe("idle");
  });

  it("allows prepublication detach to settle idle but fences an old generation", () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const lease = coordinator.acquire(vi.fn())!;
    lease.detach();
    lease.settle("idle");
    expect(coordinator.getSnapshot().phase).toBe("idle");
    const next = coordinator.acquire(vi.fn())!;
    lease.settle("idle");
    expect(coordinator.getSnapshot().generation).toBe(next.generation);
    expect(coordinator.installRecovery(lease.generation, async () => "reverted")).toBe(false);
    expect(next.isActive()).toBe(true);
  });

  it("makes quarantine terminal for every retained lease path", () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const lease = coordinator.acquire(vi.fn())!;
    lease.onExactPublication();
    expect(coordinator.quarantine(lease.generation)).toBe(true);
    expect(coordinator.getSnapshot().phase).toBe("quarantined");
    expect(lease.isActive()).toBe(false);
    lease.settle("quarantined");
    expect(coordinator.getSnapshot().phase).toBe("quarantined");
    lease.settle("recovery-required");
    expect(coordinator.getSnapshot().phase).toBe("quarantined");
    lease.onExactPublication();
    expect(coordinator.getSnapshot().phase).toBe("quarantined");
    lease.settle("idle");
    expect(coordinator.getSnapshot().phase).toBe("quarantined");
    lease.release();
    expect(coordinator.getSnapshot().phase).toBe("quarantined");
    expect(coordinator.installRecovery(lease.generation, async () => "reverted")).toBe(false);
    expect(coordinator.acquire(vi.fn())).toBeNull();
  });

  it("runs only an opaque installed exact recovery handler", async () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const lease = coordinator.acquire(vi.fn())!;
    lease.onExactPublication(); lease.detach(); lease.settle("recovery-required");
    const recover = vi.fn(async () => "reverted" as const);
    expect(coordinator.installRecovery(lease.generation, recover)).toBe(true);
    await expect(coordinator.revertRecovery()).resolves.toBe("reverted");
    expect(recover).toHaveBeenCalledOnce();
    expect(coordinator.getSnapshot().phase).toBe("idle");
  });

  it("quarantines a published run when no exact recovery proof is installed", () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const lease = coordinator.acquire(vi.fn())!;
    lease.onExactPublication(); lease.detach();
    lease.settle("quarantined");
    expect(coordinator.getSnapshot().phase).toBe("quarantined");
    expect(coordinator.acquire(vi.fn())).toBeNull();
  });

  it("releases a mounted completion through its ordinary lease release", () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const lease = coordinator.acquire(vi.fn())!;
    lease.onExactPublication();
    lease.release();
    expect(coordinator.getSnapshot().phase).toBe("idle");
    expect(coordinator.acquire(vi.fn())).not.toBeNull();
  });

  it("uses the retained generation and makes recovery single-flight", async () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const first = coordinator.acquire(vi.fn())!; first.release();
    const second = coordinator.acquire(vi.fn())!;
    second.onExactPublication(); second.detach(); second.settle("recovery-required");
    let finish!: (value: "reverted") => void;
    const deferred = new Promise<"reverted">((resolve) => { finish = resolve; });
    expect(coordinator.installRecovery(first.generation, () => deferred)).toBe(false);
    expect(coordinator.installRecovery(second.generation, () => deferred)).toBe(true);
    const one = coordinator.revertRecovery();
    await expect(coordinator.revertRecovery()).resolves.toBe("unavailable");
    finish("reverted");
    await expect(one).resolves.toBe("reverted");
  });

  it("does not settle after a recovery handler becomes stale", async () => {
    const coordinator = new ReviewedProcedureV3RunCoordinator();
    const lease = coordinator.acquire(vi.fn())!;
    lease.onExactPublication(); lease.detach(); lease.settle("recovery-required");
    let finish!: (value: "reverted") => void;
    const deferred = new Promise<"reverted">((resolve) => { finish = resolve; });
    coordinator.installRecovery(lease.generation, () => deferred);
    const pending = coordinator.revertRecovery();
    coordinator.quarantine(lease.generation);
    finish("reverted");
    await expect(pending).resolves.toBe("unavailable");
    expect(coordinator.getSnapshot().phase).toBe("quarantined");
  });
});

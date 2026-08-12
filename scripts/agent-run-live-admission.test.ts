import { chmod, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import {
  consumeLiveBrowserEvaluationAdmissionTitle,
  createLiveBrowserEvaluationAdmission,
} from "./agent-run-live-admission";

const cleanupDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    cleanupDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("live browser evaluation admission", () => {
  it("consumes one exact title once from the wrapper-owned descriptor", async () => {
    const now = 1_800_000_000_000;
    const admission = await createLiveBrowserEvaluationAdmission(
      "one exact billed title",
      now,
    );
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(
        admission.fileDescriptor,
        now + 1,
        false,
      ),
    ).toBe("one exact billed title");
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(
        admission.fileDescriptor,
        now + 2,
        false,
      ),
    ).toBeNull();
    await admission.dispose();
  });

  it("rejects expired, malformed, and over-permissive descriptors", async () => {
    const now = 1_800_000_000_000;
    const expired = await createLiveBrowserEvaluationAdmission("expired", now);
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(
        expired.fileDescriptor,
        now + 10 * 60 * 1_000 + 1,
        false,
      ),
    ).toBeNull();
    await expired.dispose();

    const directory = await mkdtemp(join(tmpdir(), "gimpshop-live-admission-test-"));
    cleanupDirectories.push(directory);
    const malformedPath = join(directory, "malformed.json");
    await writeFile(malformedPath, "not-json", { mode: 0o600 });
    const malformed = await open(malformedPath, "r");
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(malformed.fd, Date.now(), false),
    ).toBeNull();
    await malformed.close();

    if (process.platform !== "win32") {
      const permissivePath = join(directory, "permissive.json");
      await writeFile(
        permissivePath,
        JSON.stringify({
          expiresAt: Date.now() + 1_000,
          title: "exact title",
          version: 1,
        }),
        { mode: 0o600 },
      );
      await chmod(permissivePath, 0o644);
      const permissive = await open(permissivePath, "r");
      expect(
        consumeLiveBrowserEvaluationAdmissionTitle(
          permissive.fd,
          Date.now(),
          false,
        ),
      ).toBeNull();
      await permissive.close();
    }
  });
});

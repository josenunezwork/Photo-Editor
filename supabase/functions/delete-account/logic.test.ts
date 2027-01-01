import {
  assertConfirmationEmail,
  collectUserProjectFilePaths,
  deleteAccountAndFiles,
  deleteUserProjectFiles,
  finishEarlierDeletions,
  isUnknownUser,
  normalizedEmail,
  type ProjectFilesStorage,
  sweepProjectFiles,
} from "./logic.ts";
import { HttpError } from "../_shared/http.ts";
import { assert, assertEquals } from "../_shared/test_helpers.ts";

const USER_ID = "0f891cf0-cd5d-4f4a-8420-495e6fdabf70";

interface StorageEntry {
  readonly name: string;
  readonly id: string | null;
}

// A tiny in-memory Storage double: a tree of prefixes -> child entries, paged
// exactly like the real bucket API (folders carry a null id, objects a real id).
function fakeStorage(
  tree: Record<string, StorageEntry[]>,
  options: { pageSize?: number; removeError?: string; listError?: string } = {},
): { storage: ProjectFilesStorage; removed: string[] } {
  const pageSize = options.pageSize ?? 100;
  const removed: string[] = [];
  const storage: ProjectFilesStorage = {
    list(path, { limit, offset }) {
      if (options.listError) {
        return Promise.resolve({
          data: null,
          error: { message: options.listError },
        });
      }
      assertEquals(limit, pageSize);
      const entries = tree[path] ?? [];
      return Promise.resolve({
        data: entries.slice(offset, offset + limit),
        error: null,
      });
    },
    remove(paths) {
      removed.push(...paths);
      if (options.removeError) {
        return Promise.resolve({
          data: null,
          error: { message: options.removeError },
        });
      }
      return Promise.resolve({ data: paths, error: null });
    },
  };
  return { storage, removed };
}

Deno.test("normalizedEmail trims and lowercases for case-insensitive comparison", () => {
  assertEquals(normalizedEmail("  Person@Example.COM "), "person@example.com");
});

Deno.test("assertConfirmationEmail accepts an exact case-insensitive match", () => {
  assertConfirmationEmail(" Person@Example.com ", "person@example.com");
});

Deno.test("assertConfirmationEmail rejects a mismatched confirmation", () => {
  assertMismatch(() =>
    assertConfirmationEmail("other@example.com", "person@example.com")
  );
});

Deno.test("assertConfirmationEmail rejects a non-string confirmation", () => {
  for (const value of [undefined, null, 42, {}]) {
    assertMismatch(() => assertConfirmationEmail(value, "person@example.com"));
  }
});

Deno.test("assertConfirmationEmail rejects an account with no email on file", () => {
  assertMismatch(() => assertConfirmationEmail("person@example.com", null));
  assertMismatch(() => assertConfirmationEmail("person@example.com", ""));
});

function assertMismatch(operation: () => void): void {
  try {
    operation();
    throw new Error("Expected a confirmation mismatch to be rejected.");
  } catch (error) {
    assert(error instanceof HttpError);
    assertEquals(error.status, 400);
    assertEquals(error.code, "account_deletion_confirmation_mismatch");
  }
}

Deno.test("project file cleanup recurses folders and removes every object", async () => {
  const { storage, removed } = fakeStorage({
    [USER_ID]: [
      { name: "project-a", id: null },
      { name: "project-b", id: null },
    ],
    [`${USER_ID}/project-a`]: [
      { name: "doc-1", id: "obj-1" },
      { name: "doc-2", id: "obj-2" },
    ],
    [`${USER_ID}/project-b`]: [
      { name: "doc-3", id: "obj-3" },
    ],
  });

  const count = await deleteUserProjectFiles(storage, USER_ID);

  assertEquals(count, 3);
  assertEquals(removed.sort(), [
    `${USER_ID}/project-a/doc-1`,
    `${USER_ID}/project-a/doc-2`,
    `${USER_ID}/project-b/doc-3`,
  ]);
});

Deno.test("project file cleanup pages through a large prefix", async () => {
  const entries: StorageEntry[] = [];
  for (let index = 0; index < 250; index += 1) {
    entries.push({ name: `doc-${index}`, id: `obj-${index}` });
  }
  const { storage, removed } = fakeStorage(
    {
      [USER_ID]: [{ name: "project-a", id: null }],
      [`${USER_ID}/project-a`]: entries,
    },
    { pageSize: 100 },
  );

  const count = await deleteUserProjectFiles(storage, USER_ID);

  assertEquals(count, 250);
  assertEquals(removed.length, 250);
});

Deno.test("project file cleanup deletes nothing when the user has no backups", async () => {
  const { storage, removed } = fakeStorage({ [USER_ID]: [] });
  const count = await deleteUserProjectFiles(storage, USER_ID);
  assertEquals(count, 0);
  assertEquals(removed.length, 0);
});

Deno.test("project file cleanup propagates a removal failure as a retryable error", async () => {
  const { storage, removed } = fakeStorage(
    {
      [USER_ID]: [{ name: "project-a", id: null }],
      [`${USER_ID}/project-a`]: [
        { name: "doc-1", id: "obj-1" },
        { name: "doc-2", id: "obj-2" },
      ],
    },
    { removeError: "storage backend unavailable" },
  );

  await assertProjectCleanupFailure(() =>
    deleteUserProjectFiles(storage, USER_ID)
  );
  // Best effort: the single batch was still attempted before propagating.
  assertEquals(removed.length, 2);
});

Deno.test("project file cleanup propagates a list failure without deleting", async () => {
  const { storage, removed } = fakeStorage(
    { [USER_ID]: [{ name: "project-a", id: null }] },
    { listError: "storage list unavailable" },
  );
  await assertProjectCleanupFailure(() =>
    deleteUserProjectFiles(storage, USER_ID)
  );
  assertEquals(removed.length, 0);
});

Deno.test("project file cleanup refuses a non-UUID prefix", async () => {
  const { storage, removed } = fakeStorage({});
  await assertProjectCleanupFailure(() =>
    collectUserProjectFilePaths(storage, "")
  );
  await assertProjectCleanupFailure(() =>
    collectUserProjectFilePaths(storage, "../other-user")
  );
  assertEquals(removed.length, 0);
});

async function assertProjectCleanupFailure(
  operation: () => Promise<unknown>,
): Promise<void> {
  try {
    await operation();
    throw new Error("Expected project file cleanup to fail.");
  } catch (error) {
    assert(error instanceof HttpError);
    assertEquals(error.status, 502);
    assertEquals(error.code, "account_project_files_cleanup_failed");
    assertEquals(error.details?.retryable, true);
  }
}

// A Storage double that holds what was put into it until it is removed.
function heldFiles(failures: { list: number } = { list: 0 }) {
  const held = new Set<string>();
  const storage: ProjectFilesStorage = {
    list(path, { limit, offset }) {
      if (failures.list > 0) {
        failures.list -= 1;
        return Promise.resolve({ data: null, error: { message: "busy" } });
      }
      const names = new Map<string, string | null>();
      for (const file of held) {
        if (!file.startsWith(`${path}/`)) continue;
        const [name = "", ...rest] = file.slice(path.length + 1).split("/");
        names.set(name, rest.length ? null : file);
      }
      const data = [...names].map(([name, id]) => ({ name, id }));
      return Promise.resolve({
        data: data.slice(offset, offset + limit),
        error: null,
      });
    },
    remove(paths) {
      for (const path of paths) held.delete(path);
      return Promise.resolve({ data: paths, error: null });
    },
  };
  return { held, storage, failures };
}

Deno.test("account deletion leaves no project file behind", async () => {
  const file = (name: string) => `${USER_ID}/project-a/${name}`;
  for (const step of ["first", "second"] as const) {
    const { held, storage } = heldFiles();
    held.add(file("a"));
    let isGone = false;
    const removed = await deleteAccountAndFiles({
      storage,
      userId: USER_ID,
      deleteSignIn: () => {
        assertEquals([...held], []);
        isGone = true;
        if (step === "first") held.add(file("b"));
        return Promise.resolve();
      },
      wait: () => {
        if (step === "second" && isGone) held.add(file("b"));
        isGone = false;
        return Promise.resolve();
      },
    });
    assertEquals(removed, true);
    assertEquals([...held], []);
  }
});

Deno.test("account deletion keeps the sign-in when the files cannot be removed first", async () => {
  const { storage } = heldFiles({ list: 1 });
  let signInDeleted = false;
  await assertProjectCleanupFailure(() =>
    deleteAccountAndFiles({
      storage,
      userId: USER_ID,
      deleteSignIn: () => {
        signInDeleted = true;
        return Promise.resolve();
      },
      wait: () => Promise.resolve(),
    })
  );
  assertEquals(signInDeleted, false);
});

Deno.test("removing project files outlasts a short failure and reports a lasting one", async () => {
  const wait = () => Promise.resolve();
  const short = heldFiles({ list: 1 });
  short.held.add(`${USER_ID}/project-a/b`);
  assertEquals(
    await sweepProjectFiles(short.storage, USER_ID, [0, 1], wait),
    true,
  );
  assertEquals([...short.held], []);
  const lasting = heldFiles({ list: 9 });
  assertEquals(
    await sweepProjectFiles(lasting.storage, USER_ID, [0, 1], wait),
    false,
  );
});

Deno.test("earlier deletions are finished for accounts that are gone, and for nobody else", async () => {
  const id = (last: string) => `22222222-2222-4222-8222-22222222222${last}`;
  const [gone, present, unsure, failing] = ["1", "2", "3", "4"].map(id) as [
    string,
    string,
    string,
    string,
  ];
  const { held, storage } = heldFiles();
  const kept = [present, unsure, `${gone}0`, USER_ID].map((user) =>
    `${user}/project-a/file`
  );
  for (const path of [...kept, `${gone}/a/file`, `${failing}/a/file`]) {
    held.add(path);
  }
  const completed: string[] = [], failed: string[] = [];
  await finishEarlierDeletions({
    storage: {
      list: (path, options) =>
        path.startsWith(failing)
          ? Promise.resolve({ data: null, error: { message: "busy" } })
          : storage.list(path, options),
      remove: (paths) => storage.remove(paths),
    },
    deletions: ["", "22222222", failing, unsure, present, gone].map((
      userId,
    ) => ({ requestId: `request-${userId}`, userId })),
    isSignInGone: (userId) =>
      userId === unsure
        ? Promise.reject(new Error("no answer"))
        : Promise.resolve(userId !== present),
    complete: (requestId) => {
      completed.push(requestId);
      return Promise.resolve();
    },
    recordFailure: (requestId) => {
      failed.push(requestId);
      return Promise.reject(new Error("no answer"));
    },
  });
  assertEquals([...held].sort(), [...kept, `${failing}/a/file`].sort());
  assertEquals(completed, [`request-${gone}`]);
  assertEquals(failed, [`request-${failing}`]);
});

Deno.test("only Auth's own word makes a user unknown", () => {
  assertEquals(isUnknownUser({ status: 404, code: "user_not_found" }), true);
  for (const error of [null, { status: 404 }, { code: "not_found" }, "gone"]) {
    assertEquals(isUnknownUser(error), false);
  }
});

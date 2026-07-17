import { assertConfirmationEmail, normalizedEmail } from "./logic.ts";
import { HttpError } from "../_shared/http.ts";
import { assert, assertEquals } from "../_shared/test_helpers.ts";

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

import { HttpError } from "../_shared/http.ts";

export function normalizedEmail(value: string): string {
  return value.trim().toLocaleLowerCase("en-US");
}

// Guards the irreversible deletion behind an exact, case-insensitive match of
// the signed-in email. Rejects a non-string confirmation, an account with no
// email, and any mismatch with the same 400 the client already handles.
export function assertConfirmationEmail(
  confirmationEmail: unknown,
  userEmail: string | null | undefined,
): void {
  if (
    typeof confirmationEmail !== "string" ||
    !userEmail ||
    normalizedEmail(confirmationEmail) !== normalizedEmail(userEmail)
  ) {
    throw new HttpError(
      400,
      "account_deletion_confirmation_mismatch",
      "Type the signed-in email address exactly to confirm account deletion.",
    );
  }
}

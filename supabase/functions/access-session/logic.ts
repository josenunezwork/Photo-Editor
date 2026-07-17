import { type EndpointResult, HttpError, isRecord } from "../_shared/http.ts";

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AccessAction = "claim" | "heartbeat" | "release";

export interface AccessLeaseRow {
  readonly granted: boolean;
  readonly reason: string | null;
  readonly lease_token: string | null;
  readonly seat_consuming: boolean | null;
  readonly expires_at: string | null;
  readonly free_seats_used: number;
  readonly free_seat_limit: number;
  readonly heartbeat_interval_seconds: number;
}

export function accessAction(
  body: Readonly<Record<string, unknown>>,
): AccessAction {
  const action = body.action;
  if (action === "claim" || action === "heartbeat" || action === "release") {
    return action;
  }
  throw new HttpError(
    400,
    "invalid_action",
    "action must be claim, heartbeat, or release.",
  );
}

export function leaseRow(data: unknown): AccessLeaseRow {
  const candidate = Array.isArray(data) ? data[0] : data;
  if (
    !isRecord(candidate) ||
    typeof candidate.granted !== "boolean" ||
    !(candidate.reason === null || typeof candidate.reason === "string") ||
    !(candidate.lease_token === null ||
      typeof candidate.lease_token === "string") ||
    !(candidate.seat_consuming === null ||
      typeof candidate.seat_consuming === "boolean") ||
    !(candidate.expires_at === null ||
      typeof candidate.expires_at === "string") ||
    typeof candidate.free_seats_used !== "number" ||
    typeof candidate.free_seat_limit !== "number" ||
    typeof candidate.heartbeat_interval_seconds !== "number"
  ) {
    throw new Error("The access lease RPC returned an invalid result.");
  }
  return candidate as unknown as AccessLeaseRow;
}

export function databaseFailure(message: string): HttpError {
  if (message.includes("rate_limit_exceeded")) {
    return new HttpError(
      429,
      "rate_limit_exceeded",
      "Too many access checks were requested. Wait a minute and try again.",
    );
  }
  console.error(`access lease database error: ${message}`);
  return new HttpError(
    503,
    "access_service_unavailable",
    "Access could not be checked. Try again in a moment.",
  );
}

// Translates a claim/heartbeat lease row into the endpoint response,
// including the 402 free-capacity and 409 access-denied branches, and the
// invariant that a granted lease carries a token, seat type, and expiry.
export function leaseResponse(lease: AccessLeaseRow): EndpointResult {
  if (!lease.granted) {
    const capacityReached = [
      "capacity_reached",
      "free_capacity_reached",
      "free_seat_limit_reached",
    ].includes(lease.reason ?? "");
    return {
      status: capacityReached ? 402 : 409,
      body: {
        granted: false,
        reason: capacityReached
          ? "free_capacity_reached"
          : (lease.reason ?? "access_denied"),
        checkoutRequired: capacityReached,
        activeFreeSeats: lease.free_seats_used,
        freeSeatLimit: lease.free_seat_limit,
        heartbeatIntervalSeconds: lease.heartbeat_interval_seconds,
      },
    };
  }

  if (
    !lease.lease_token ||
    !lease.expires_at ||
    typeof lease.seat_consuming !== "boolean"
  ) {
    throw new Error(
      "A granted access lease did not include a token, seat type, and expiry.",
    );
  }

  return {
    body: {
      granted: true,
      access: lease.seat_consuming ? "free" : "paid",
      leaseId: lease.lease_token,
      expiresAt: lease.expires_at,
      activeFreeSeats: lease.free_seats_used,
      freeSeatLimit: lease.free_seat_limit,
      heartbeatIntervalSeconds: lease.heartbeat_interval_seconds,
    },
  };
}

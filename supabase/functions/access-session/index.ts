import { requireUser } from "../_shared/auth.ts";
import {
  handleJsonEndpoint,
  HttpError,
  isRecord,
  readJsonObject,
  requireString,
} from "../_shared/http.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AccessAction = "claim" | "heartbeat" | "release";

interface AccessLeaseRow {
  readonly granted: boolean;
  readonly reason: string | null;
  readonly lease_token: string | null;
  readonly seat_consuming: boolean | null;
  readonly expires_at: string | null;
  readonly free_seats_used: number;
  readonly free_seat_limit: number;
  readonly heartbeat_interval_seconds: number;
}

function accessAction(body: Readonly<Record<string, unknown>>): AccessAction {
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

function leaseRow(data: unknown): AccessLeaseRow {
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

function databaseFailure(message: string): HttpError {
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

Deno.serve((request) =>
  handleJsonEndpoint(request, async (currentRequest) => {
    const body = await readJsonObject(currentRequest);
    const action = accessAction(body);
    const { supabase } = await requireUser(currentRequest);

    if (action === "release") {
      const leaseId = requireString(body, "leaseId", {
        maxLength: 36,
        pattern: UUID_PATTERN,
      });
      const { data, error } = await supabase.rpc("release_access_lease", {
        p_lease_token: leaseId,
      });
      if (error) throw databaseFailure(error.message);
      return { body: { released: data === true } };
    }

    const rpcName = action === "claim"
      ? "claim_access_lease"
      : "heartbeat_access_lease";
    const parameters = action === "claim"
      ? {
        p_client_instance_id: requireString(body, "clientInstanceId", {
          maxLength: 36,
          pattern: UUID_PATTERN,
        }),
      }
      : {
        p_lease_token: requireString(body, "leaseId", {
          maxLength: 36,
          pattern: UUID_PATTERN,
        }),
      };

    const { data, error } = await supabase.rpc(rpcName, parameters);
    if (error) throw databaseFailure(error.message);
    const lease = leaseRow(data);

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
  })
);

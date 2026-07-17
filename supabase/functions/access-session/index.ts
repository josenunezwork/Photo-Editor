import { requireUser } from "../_shared/auth.ts";
import {
  handleJsonEndpoint,
  readJsonObject,
  requireString,
} from "../_shared/http.ts";
import {
  accessAction,
  databaseFailure,
  leaseResponse,
  leaseRow,
  UUID_PATTERN,
} from "./logic.ts";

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
    return leaseResponse(leaseRow(data));
  })
);

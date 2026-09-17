#!/usr/bin/env node

// Real concurrency proof for the ten-seat admission invariant.
//
// Run only against a started local Supabase stack. The script creates twenty
// isolated users, fires twenty claim_access_lease RPCs at once, verifies that
// exactly ten are granted/seat-consuming, and deletes every generated user.
// It never prints passwords, JWTs, or Supabase keys.

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { createClient } from "@supabase/supabase-js";

// `new URL()` reports an IPv6 literal with its brackets (`[::1]`), so the
// bracketed spelling is the one a parsed URL actually presents.
const LOCAL_HOSTNAMES = ["127.0.0.1", "localhost", "::1", "[::1]"];

export const CAPACITY_SUCCESS_MESSAGE =
  "Concurrent capacity proof passed: 20 simultaneous claims, exactly 10 granted and 10 denied.";

function firstSet(env, names) {
  for (const name of names) {
    const value = env[name];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return undefined;
}

// `supabase status -o env` prints one `NAME="value"` line per parameter (the Go
// CLI hands the map to `godotenv.Marshal`, which never emits `export`), so the
// caller has to export them itself — see the CI step's `set -a`. Since the
// publishable/secret key rollout the same output also carries
// PUBLISHABLE_KEY/SECRET_KEY beside the older, still-printed
// ANON_KEY/SERVICE_ROLE_KEY. Accept every spelling, newest last, so a CLI that
// stops printing the legacy pair keeps this harness running. Never echo a
// resolved value: the message names variables only.
export function resolveCapacityEnv(env = process.env) {
  const url = firstSet(env, ["SUPABASE_URL", "API_URL"]);
  const anonKey = firstSet(env, [
    "SUPABASE_ANON_KEY",
    "ANON_KEY",
    "SUPABASE_PUBLISHABLE_KEY",
    "PUBLISHABLE_KEY",
  ]);
  const serviceKey = firstSet(env, [
    "SUPABASE_SERVICE_ROLE_KEY",
    "SERVICE_ROLE_KEY",
    "SUPABASE_SECRET_KEY",
    "SECRET_KEY",
  ]);

  if (!url || !anonKey || !serviceKey) {
    throw new Error(
      "Set SUPABASE_URL/API_URL, SUPABASE_ANON_KEY/ANON_KEY/SUPABASE_PUBLISHABLE_KEY/PUBLISHABLE_KEY, " +
        "and SUPABASE_SERVICE_ROLE_KEY/SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY/SECRET_KEY from " +
        "`supabase status -o env` (export them: `set -a; eval \"$(supabase status -o env)\"; set +a`).",
    );
  }

  const target = new URL(url);
  if (!LOCAL_HOSTNAMES.includes(target.hostname)) {
    throw new Error(
      `Refusing to run destructive capacity harness against non-local host ${target.hostname}.`,
    );
  }

  return { url, anonKey, serviceKey };
}

function isDirectInvocation() {
  const entry = process.argv[1];
  if (typeof entry !== "string" || entry.length === 0) return false;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

const invokedDirectly = isDirectInvocation();

if (invokedDirectly) await main();

async function main() {
  const { url, anonKey, serviceKey } = resolveCapacityEnv(process.env);

  const clientOptions = {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  };
  const admin = createClient(url, serviceKey, clientOptions);
  const runId = crypto.randomUUID();
  const password = `${crypto.randomUUID()}Aa1!`;
  const users = [];
  let primaryError;

  function authClient() {
    return createClient(url, anonKey, clientOptions);
  }

  try {
    const { error: leaseCleanupError } = await admin
      .from("access_leases")
      .delete()
      .not("user_id", "is", null);
    if (leaseCleanupError) {
      throw new Error(`Could not isolate local capacity rows: ${leaseCleanupError.message}`);
    }

    const { data: limitRow, error: limitError } = await admin
      .from("runtime_config")
      .select("value")
      .eq("key", "free_concurrent_user_limit")
      .single();
    if (limitError || limitRow?.value !== 10) {
      throw new Error("Local free_concurrent_user_limit must equal 10 for the race harness.");
    }

    for (let index = 0; index < 20; index += 1) {
      const email = `capacity-race-${runId}-${index}@example.test`;
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error || !data.user) {
        throw new Error(`Could not create race user ${index}: ${error?.message ?? "no user"}`);
      }
      users.push({ id: data.user.id, email });
    }

    const authenticated = await Promise.all(users.map(async (user, index) => {
      const client = authClient();
      const { error } = await client.auth.signInWithPassword({
        email: user.email,
        password,
      });
      if (error) {
        throw new Error(`Could not authenticate race user ${index}: ${error.message}`);
      }
      return client;
    }));

    const results = await Promise.all(authenticated.map(async (client, index) => {
      const { data, error } = await client.rpc("claim_access_lease", {
        p_client_instance_id: crypto.randomUUID(),
      });
      if (error) {
        throw new Error(`Concurrent claim ${index} failed: ${error.message}`);
      }
      const row = Array.isArray(data) ? data[0] : data;
      if (!row || typeof row !== "object") {
        throw new Error(`Concurrent claim ${index} returned no row.`);
      }
      return row;
    }));

    const granted = results.filter((row) => row.granted === true);
    const seatConsuming = results.filter((row) =>
      row.granted === true && row.seat_consuming === true
    );
    const denied = results.filter((row) =>
      row.granted === false && row.reason === "capacity_reached"
    );

    const { data: persisted, error: persistedError } = await admin
      .from("access_leases")
      .select("user_id")
      .in("user_id", users.map((user) => user.id))
      .eq("seat_consuming", true)
      .is("released_at", null)
      .gt("expires_at", new Date().toISOString());
    if (persistedError) {
      throw new Error(`Could not verify persisted leases: ${persistedError.message}`);
    }

    if (
      granted.length !== 10 ||
      seatConsuming.length !== 10 ||
      denied.length !== 10 ||
      persisted.length !== 10
    ) {
      throw new Error(
        "Capacity race invariant failed: " +
          JSON.stringify({
            granted: granted.length,
            seatConsuming: seatConsuming.length,
            denied: denied.length,
            persisted: persisted.length,
          }),
      );
    }

    console.log(CAPACITY_SUCCESS_MESSAGE);
  } catch (error) {
    primaryError = error;
  } finally {
    const cleanupFailures = [];
    for (const user of users) {
      const { error } = await admin.auth.admin.deleteUser(user.id);
      if (error) cleanupFailures.push(error.message);
    }
    if (cleanupFailures.length > 0) {
      const cleanupError = new Error(
        `Capacity harness cleanup failed for ${cleanupFailures.length} generated users.`,
      );
      primaryError = primaryError
        ? new AggregateError([primaryError, cleanupError], "Capacity harness and cleanup failed.")
        : cleanupError;
    }
  }

  if (primaryError) throw primaryError;
}

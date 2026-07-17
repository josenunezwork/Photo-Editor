#!/usr/bin/env node

// Real concurrency proof for the ten-seat admission invariant.
//
// Run only against a started local Supabase stack. The script creates twenty
// isolated users, fires twenty claim_access_lease RPCs at once, verifies that
// exactly ten are granted/seat-consuming, and deletes every generated user.
// It never prints passwords, JWTs, or Supabase keys.

import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? process.env.API_URL;
const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ??
  process.env.SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceKey) {
  throw new Error(
    "Set SUPABASE_URL/API_URL, SUPABASE_ANON_KEY/ANON_KEY, and " +
      "SUPABASE_SERVICE_ROLE_KEY/SERVICE_ROLE_KEY from `supabase status -o env`.",
  );
}

const target = new URL(url);
if (!(["127.0.0.1", "localhost", "::1"].includes(target.hostname))) {
  throw new Error(
    `Refusing to run destructive capacity harness against non-local host ${target.hostname}.`,
  );
}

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

  console.log(
    "Concurrent capacity proof passed: 20 simultaneous claims, exactly 10 granted and 10 denied.",
  );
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

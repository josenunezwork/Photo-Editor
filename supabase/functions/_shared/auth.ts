import {
  createClient,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";
import { requiredEnv } from "./env.ts";
import { HttpError } from "./http.ts";

export interface AuthenticatedRequest {
  readonly token: string;
  readonly user: User;
  readonly supabase: SupabaseClient;
}

function clientOptions(authorization?: string) {
  return {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    ...(authorization
      ? { global: { headers: { Authorization: authorization } } }
      : {}),
  };
}

function bearerToken(request: Request): string {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer\s+([^\s]+)$/i);
  if (!match?.[1]) {
    throw new HttpError(
      401,
      "authentication_required",
      "Sign in before using the hosted service.",
    );
  }
  return match[1];
}

export async function requireUser(
  request: Request,
): Promise<AuthenticatedRequest> {
  const token = bearerToken(request);
  const url = requiredEnv(["SUPABASE_URL"]);
  const publishableKey = requiredEnv([
    "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_ANON_KEY",
  ]);
  const authorization = `Bearer ${token}`;
  const supabase = createClient(
    url,
    publishableKey,
    clientOptions(authorization),
  );
  const { data, error } = await supabase.auth.getUser(token);

  if (error || !data.user) {
    throw new HttpError(
      401,
      "invalid_authentication",
      "Your session is invalid or has expired. Sign in again.",
    );
  }

  return { token, user: data.user, supabase };
}

export function createAdminClient(): SupabaseClient {
  const url = requiredEnv(["SUPABASE_URL"]);
  const secretKey = requiredEnv([
    "SUPABASE_SECRET_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);
  return createClient(url, secretKey, clientOptions());
}

import Stripe from "stripe";
import { requiredEnv } from "./env.ts";

let cachedSecret: string | undefined;
let cachedClient: Stripe | undefined;

export function stripeClient(): Stripe {
  const secret = requiredEnv(["STRIPE_SECRET_KEY", "STRIPE_API_KEY"]);
  if (!cachedClient || cachedSecret !== secret) {
    cachedSecret = secret;
    cachedClient = new Stripe(secret, {
      apiVersion: "2026-06-24.dahlia",
      appInfo: {
        name: "GIMPshop Web hosted control plane",
        version: "1.0.0",
      },
    });
  }
  return cachedClient;
}

export function stripeObjectId(
  value: string | { id: string } | null | undefined,
): string | null {
  if (typeof value === "string") return value;
  return value?.id ?? null;
}

export function unixTimestamp(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return new Date(value * 1000).toISOString();
}

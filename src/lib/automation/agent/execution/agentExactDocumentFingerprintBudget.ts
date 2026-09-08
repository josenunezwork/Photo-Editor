/**
 * The exact document executor fingerprints every admitted binary field before
 * and immediately before publication. Keep this limit shared with callers
 * that can prove one field alone makes exact publication impossible.
 */
export const EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES = 64 * 1024 * 1024;

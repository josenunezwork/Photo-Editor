/**
 * The two predicates every Node provider transport applies to what a vendor
 * hands back or the caller hands in: an opaque provider value (a call id, a
 * response id) is a bounded, trimmed, printable string; a cancellation is the
 * fetch layer's own abort or timeout, which the transports report as such
 * instead of as a provider failure. Shared so the Anthropic and Gemini
 * transports cannot drift on either bound.
 */
export function validOpaqueProviderValue(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.trim() === value
    && value.length <= 4096
    && !/[\p{Cc}\p{Cf}]/u.test(value);
}

export function isCancellation(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

/**
 * Shared outbound Agent Run wire budget.  This is intentionally a data-only
 * core leaf: browser transports, the local companion, and verify assembly all
 * use the same ceiling, so an individually valid image part can never make a
 * turn invalid only after it reaches a different transport.
 */
export const AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1 = 2_621_440;

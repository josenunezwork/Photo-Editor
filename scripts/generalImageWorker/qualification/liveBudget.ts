export const LIVE_MAX_INPUT_TOKENS = 400_000;
export const LIVE_MAX_OUTPUT_TOKENS = 8_192;
export const LIVE_CALL_RESERVE_MICROS = Math.ceil(LIVE_MAX_INPUT_TOKENS * 0.25 + LIVE_MAX_OUTPUT_TOKENS * 2);

/** Each attempted dispatch permanently consumes its conservative reserve, including network failures. */
export function createLiveCallReservation(allowanceMicros: number, callCap: number): Readonly<{ reserve(): boolean; readonly reservedMicros: number; readonly calls: number }> {
  let reservedMicros = 0; let calls = 0;
  return Object.freeze({
    reserve() {
      if (calls >= callCap || reservedMicros + LIVE_CALL_RESERVE_MICROS > allowanceMicros) return false;
      calls += 1; reservedMicros += LIVE_CALL_RESERVE_MICROS; return true;
    },
    get reservedMicros() { return reservedMicros; },
    get calls() { return calls; },
  });
}

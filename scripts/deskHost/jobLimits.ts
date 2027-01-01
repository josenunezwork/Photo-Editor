/** What a job may take. */
const MB = 2 ** 20;
/** Of one stage of its program. */
export const STAGE_MOST = { ms: 180_000, mb: 6000 };
/** Of its rows, in bytes as they stand in the file. `row`: 200 files under the longest names come to a third of it. `job`: 5,000 photos that tell thirty rows each come to half of it. `reply`: no less than a row. */
export const ROWS_MOST = { row: MB, job: 64 * MB, reply: MB };

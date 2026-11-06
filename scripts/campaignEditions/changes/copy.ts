export const COPY = {
  title: 'Campaign Revision',
  noOp: 'No buyer-visible changes. No artwork is included. Keep the previous delivery.',
  instructions: 'This is a partial update. Replace or add only the listed files. Keep all unlisted files from the previous delivery. Remove the files in the removal list manually; this package deletes nothing.',
  noArtifacts: 'No replacement artwork is included. Read the field changes and removal list below.',
  dates: 'A metadata-only PDF has different bytes but identical content under the narrowly checked PDF Info date comparison. Keep its previously delivered bytes.',
  proof: 'SHA-256 values identify the previous and current approved content. Approval values are fingerprints. Source paths, receipts and original photos are excluded.',
  usage: 'Usage: campaign:changes --previous RELEASE_A --current RELEASE_B --out NEW\n       campaign:changes --verify --out NEW',
  verified: 'Verified campaign revision package.',
  created: 'Created campaign revision package.',
  failed: 'Campaign revision failed.',
} as const;

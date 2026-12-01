# Reproduce the subject admission comparison

Run from the assigned worktree with Node 24.20.0 and `/bin/bash` after merging the intended main revision. The replay reads the 50 ordered original file names and hashes from `.tmp/g2learn/mailbox-results/receipt.json` and the approved method from `.tmp/g2learn/approved.role-method.json`. It reads photo files only from the named mailbox development folder.

```bash
ROLE_REPLAY_ARM=baseline npx vitest run --config .tmp/g2learnq/replay.config.ts .tmp/g2learnq/replay.test.ts
ROLE_REPLAY_ARM=strict npx vitest run --config .tmp/g2learnq/replay.config.ts .tmp/g2learnq/replay.test.ts
node .tmp/g2learnq/compare.mjs strict
```

The run writes per-photo receipts and renders review panels for newly held photos with a recovered matte. Move earlier generated outputs aside if those destinations already exist. The generated results use exclusive creation so a rerun cannot overwrite an earlier receipt.

The comparator reverses the runtime patch from `663828de9` in a temporary Git index. It loads those three sources into Vitest alongside the same merged tree used by the strict arm. Both arms call the same actual local file reader, `runProjectRoleMethodPhoto`, fallback catalogue ports, atlas and native renderer. The replay records the options passed to the atlas, whether Tier-0 frame facts exist, and whether the renderer runs. The approved method and source file SHA-256 values must match.

The three synthetic regressions should fail on that control. The focused test run checks them with the strict patch.

```bash
ROLE_REPLAY_ARM=baseline npx vitest run --config .tmp/g2learnq/negative.config.ts src/lib/automation/generalImage/projectMethodSynthesis.test.ts -t 'holds a matte'
npx vitest run src/lib/automation/generalImage/projectMethodSynthesis.test.ts src/lib/automation/generalImage/catalogueLayerRunner.test.ts scripts/catalogue/projectRoleMethodFiles.test.ts --maxWorkers 1
```

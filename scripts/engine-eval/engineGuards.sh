#!/bin/sh
# Run one offline pre-live guard inside the shared test slot.
set -eu
slot=${ENGINE_GUARD_SLOT:-"$HOME/.gimpshop-tools/scheduler/slot"}
guard=${1:-}
case "$guard" in
  packing)
    shift
    exec "$slot" run --class test -- npx --no-install vitest run \
      scripts/generalImageWorker/workerPacking.test.ts \
      scripts/generalImageWorker/service.deliveryGate.process.test.ts \
      -t 'engine wire parity|worker entrypoint packing' "$@"
    ;;
  identity)
    shift
    exec "$slot" run --class test -- npx --no-install vite-node --script scripts/engine-eval/checkMainIdentity.ts "$@"
    ;;
  neighbours)
    shift
    exec "$slot" run --class test -- npx --no-install vite-node --script scripts/engine-eval/checkNeighbourAttacks.ts "$@"
    ;;
  worker)
    shift
    exec "$slot" run --class test -- npx --no-install vite-node --script scripts/engine-eval/checkWorkerNeighbourAttacks.ts "$@"
    ;;
  ratchet)
    shift
    exec "$slot" run --class test -- npx --no-install vite-node --script scripts/engine-eval/guardRatchet.ts "$@"
    ;;
  census)
    shift
    previous=
    for argument in "$@"; do
      if [ "$previous" = '--reconstruct' ] && [ "$argument" = 'zero-hit' ]; then
        export ENGINE_GUARD_RECONSTRUCT_ZERO_HIT=1
      fi
      previous=$argument
    done
    exec "$slot" run --class test -- npx --no-install vite-node --config scripts/engine-eval/guardCensus.vite.ts scripts/engine-eval/checkGuardCensus.ts -- "$@"
    ;;
  *)
    printf '%s\n' 'Usage: npm run engine:guards -- {packing|identity|neighbours|worker|census|ratchet} [options]' >&2
    exit 2
    ;;
esac

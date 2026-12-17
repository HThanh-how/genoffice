#!/bin/bash
# before/after x two reader patterns, on the same synthetic database (see bench.mts)
B="$1"; OUT="$2"; BEFORE="$3"; AFTER="$4"
mkdir -p "$OUT"
export BENCH_TRACE=1
for scenario in A B; do
  if [ $scenario = A ]; then export BENCH_READER_HOLD_MS=12000 BENCH_READER_GAP_MS=1000; else export BENCH_READER_HOLD_MS=300 BENCH_READER_GAP_MS=700; fi
  for tree in ${TREES:-before after}; do
    if [ $tree = before ]; then export GO_ROOT="$BEFORE"; else export GO_ROOT="$AFTER"; fi
    rm -rf "$B"/run-*
    "$AFTER/node_modules/.bin/tsx.cmd" "$AFTER/apps/shell/tools/db-stall-bench/bench.mts" run "$B" --seconds 60 --new 300 --changed 300 2>&1 | grep -v "Experimental\|trace-warn" > "$OUT/$scenario-$tree.json"
    cp "$B/last-worker.log" "$OUT/$scenario-$tree.worker.log" 2>/dev/null
    cp "$B/last-stalls.log" "$OUT/$scenario-$tree.stalls.log" 2>/dev/null
  done
done
echo finished > "$OUT/DONE"

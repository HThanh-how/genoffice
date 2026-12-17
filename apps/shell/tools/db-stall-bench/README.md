# db-stall-bench

Synthetic reproduction of the main-thread database stalls of `document-memory.db` (see
`tests/document-memory-*` for the unit tests of each mechanism). It never touches a real
profile: it builds its own multi-GB database in a scratch directory.

```
GO_ROOT=<checkout to measure> tsx bench.mts build <dir> [--docs 150000] [--ballast-mb 1200] [--wal-mb 800]
GO_ROOT=<checkout to measure> tsx bench.mts run   <dir> [--seconds 60] [--new 300] [--changed 300]
./run-matrix.sh <dir> <out> <checkout-before> <checkout-after>      # both trees x two reader patterns
```

- `build` creates the real schema through `DocumentMemoryStore`, fills `documents` and the name projection, adds
  ballast (a plain table) to reach the file size, and leaves a large unmerged WAL behind (the process is killed
  without closing the database, as a crashed session leaves it).
- `run` plays the Electron main thread (store opened with the `search` role, `FreshnessCoordinator.reconcileFolder`
  over the whole corpus, a small writer every 50 ms) while a child process plays the indexing worker (write bursts,
  `compactAfterRetentionBatch`, and the periodic WAL maintenance when the checkout has it) and a reader that keeps an
  old snapshot for `BENCH_READER_HOLD_MS` every `BENCH_READER_HOLD_MS + BENCH_READER_GAP_MS`. It prints the event-loop
  delay (`monitorEventLoopDelay` plus a 10 ms probe), the WAL size, the latency of the small writes and the lock
  errors that reached the caller. `BENCH_TRACE=1` also times the store calls the reconcile makes.
- `probe-wal-read.mts` / `probe-plan.mts` time a keyset page of `documents` and print its query plan.

The same script runs against any checkout (it loads the sources from `GO_ROOT`), so before/after numbers come from
identical code paths and identical bytes (each run works on a fresh copy of the database and its WAL).

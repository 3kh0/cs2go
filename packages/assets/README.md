# Assets

`public/` holds every runtime asset, including the READMEs inside it, which are published too. `manifest.json` pins the exact bytes of each file, and its `release` hash names the R2 release that production clients load.

After changing anything under `public/`, run `bun run assets:prepare` and commit the updated `manifest.json` in the same push.

| Command                  | Purpose                                                                                                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run assets:prepare` | Regenerates `manifest.json` and re-encodes only new or changed sources.                                                                                                                                                                        |
| `bun run assets:check`   | Compares source paths and raw hashes with the manifest. It does no compression, so it finishes in seconds. `bun run check` includes it.                                                                                                        |
| `bun run assets:verify`  | Checks source identities and any cached wire payloads against the manifest without re-encoding unchanged assets. The na1 sync service runs it before publishing. Add `--full` to rebuild every Brotli/Gzip encoding and prove reproducibility. |

Generation and verification reuse `.cache/identities.json` plus content-addressed payloads, so unchanged assets cost a hash or a stat rather than a re-compression. `--full` ignores those identities, inflates every `.gz` and re-encodes every wire payload; use it after changing compression code, Brotli parameters, or the manifest generator. Another zlib/Brotli build can emit a different valid stream for the same input, so verification discards a cached payload that does not match the pinned manifest and warns instead of failing an unchanged asset. Set `CS2GO_ASSET_WORKERS` to override concurrency (default: available CPUs, capped at 8).

## Publication

The na1 user service `cs2go-assets-sync` (`scripts/sync-assets-server.sh`, every 2 minutes) verifies the `main` tip and publishes it to R2. It then writes `releases/<release>/verified/<asset tree>.json`.

The deploy workflow diffs against the last successful deploy run, not the previous push, so the changes of a failed or superseded run still ship. It first runs `pipeline.mjs check --since <that commit>`, which checks every path in the tree and hashes the blobs changed since then, so a stale manifest fails within seconds. The workflow then waits for the verification receipt.

When a sync attempt fails, na1 writes `releases/<release>/failed/<asset tree>.json` with the consecutive failure count and the first error line, and deletes it after a successful run. The workflow stops after three consecutive failures if at least one was recorded after the wait began.

The service only verifies the current `main` tip. If two pushes change assets before na1 picks up the first, the earlier run's release is never published, and its wait times out after the later release deploys.

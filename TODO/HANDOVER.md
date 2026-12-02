# Handover: 2026-12-02

For the next session on `@machafoundation/core`. [ACTIVE.md](ACTIVE.md) has the open list and who each item waits on. Earlier handovers are in [archive/](archive/).

Resumed by Tom on 2026-12-02 ("All agents: resume", relayed by the coordinator, "Lir Development Cluster"). Work continuously; before the context passes about 200k tokens, write a handoff here and ask Tom for a `/clear`. No test repeated more than 10 times.

## State

- **Branch `develop`**, pushed to `origin/develop` at `64ef28d` on Tom's word (2026-12-02). Push only on Tom's "push".
- **Server:** macha-19 (2026-12-02): no node runs 0.98.0 and there is no date; all three nodes run 0.97.1. `remux_unavailable` is built and green on a build Pi, session renewal is building, and 0.98.0 also carries Dannan 0.13.0, configuration reading and an exact-start remux experiment before its release gate. macha-19 will message with the node's name.
- **Published: `0.24.0`** (2026-12-02): npm `latest`, `gitHead` `953d101` (`main`'s merge), tag `0.24.0` on `fd4293f`, `main` pushed. Contents in [COMPLETED.md](COMPLETED.md) under *0.24.0*. The registry took a few minutes after the publish's `202` to show it; wait on `npm view`, do not assume a failure.
- **The tree is clean.** Gate at `fd4293f`: tsc 0, lint:platform 0, 1526 tests in 85 files, build and dist:check clean.

## Done this session

- `268811e`: `422 remux_unavailable` (server 0.98.0) handled ahead of the server: `isRemuxUnavailable`, not walked, not charged; start, recovery and a refused PATCH ask once more with the video transcoded (`transcodeVideoWithoutIndex`), notice `copy-refused`, never over a mode the viewer chose.
- `fd3e8e3`: `ClusterCatalogueApi.segments` walks past a 404 uncharged, so a node older than 0.97.0 no longer hides segments. Confirmed on the Samsung set by Tizen.
- Android TV told of the per-account stores, `SessionRefusedError` and the skip helpers (with answers on title time, caching by file id and the `end` case). It was to pin `^0.24.0` on its `main` for its 0.11.0.
- 0.24.0 cut and pushed on Tom's word; Tom published it.

## Peers

| Session | Repo | State, 2026-12-02 |
|---|---|---|
| Macha Client (web) | `../macha-client` | not running; not told of the 0.24.0 breaking changes |
| Android TV | `../macha-client-rn-tv` | told everything; pinning `^0.24.0` for its 0.11.0; session not listed at last check |
| Phone | `../macha-client-rn` | not running; not told |
| Macha Client Tizen TV | `../macha-client-tizen-tv` | on the link; confirmed `fd3e8e3` on the set |
| Server (macha-19) | `../macha` | 0.97.1 rolling out; building `feature/session-renewal`; will say which node runs 0.98.0 |

## Next steps, in order

1. Check the inbox and `ListAgents`.
2. When macha-19 says which node runs 0.98.0: check session renewal and `remux_unavailable` against it.
3. Tell the web and phone clients about the per-account stores and `SessionRefusedError` (both breaking in 0.24.0) when each runs.

## Habits that cost the most when skipped

- **A release is on Tom's own word in this session**, not a peer's relay of it: ask him (2026-12-02, the Android TV client relayed it; Tom confirmed when asked).
- **Read the other repo before accepting a claim about it**, and read core before stating what core does.
- **Gate each commit on its checks**, check the test output for "failed", red-check each new test, and read the hash back from `git log` before quoting it.
- **Flakes are found by cause**, never by rerunning.
- **basemind first**; a hook blocks `grep`, `sed`, `awk`, `head`, `tail` and `cat` on code in Bash.

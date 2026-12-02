# Handover: 2026-12-02 (second)

For the next session on `@machafoundation/core`. [ACTIVE.md](ACTIVE.md) has the open list and who each item waits on; it was rationalised 2026-12-02. Earlier handovers are in [archive/](archive/).

Work continuously; before the context passes about 200k tokens, write a handoff here and ask Tom for a `/clear`. No test repeated more than 10 times.

## State

- **Branch `develop`**, pushed to `origin/develop` at `64ef28d` on Tom's word (2026-12-02). Commits after it touch only `TODO/`. Push only on Tom's "push".
- **Published: `0.24.0`** (2026-12-02): npm `latest`, `gitHead` `953d101`. Contents in [COMPLETED.md](COMPLETED.md) under *0.24.0*.
- **The tree is clean.** Gate at `fd4293f`: tsc 0, lint:platform 0, 1526 tests in 85 files, build and dist:check clean. No source has changed since.
- **Nothing for core to build is blocked on Tom.** The work in hand waits on the server and the clients.

## Waiting on

- **macha-19 (server):** no node runs 0.98.0 and there is no date (2026-12-02); all three nodes run 0.97.1. It will message with the node's name. Then check session renewal and `remux_unavailable` against it (ACTIVE, *Waiting on server 0.98.0*).
- **Web and phone sessions:** neither was running on 2026-12-02. When each runs, tell it of 0.24.0's two breaking changes (per-account stores, `SessionRefusedError`), 0.23.0's `ByteUsage` cut, and 0.95.3/0.95.4 (ACTIVE, *With the clients*).

## Peers

| Session | Repo | State, 2026-12-02 |
|---|---|---|
| Macha Client (web) | `../macha-client` | not running; not told of 0.23.0 or 0.24.0 |
| Android TV | `../macha-client-rn-tv` | told everything; pinning `^0.24.0` for its 0.11.0; not running |
| Phone | `../macha-client-rn` | not running; not told |
| Macha Client Tizen TV | `../macha-client-tizen-tv` | told everything; on the link; not running |
| Server (macha-19) | `../macha` | 0.97.1 on all nodes; building 0.98.0 |

## Next steps, in order

1. Check the inbox and `ListAgents`.
2. When macha-19 names a 0.98.0 node: check session renewal and `remux_unavailable` against it.
3. When the web or phone runs: tell it what is listed above.
4. Otherwise, pick from ACTIVE's *Core to build or settle*. The standby probe is checkable now that 0.97.x is live.

## Habits that cost the most when skipped

- **A release is on Tom's own word in this session**, not a peer's relay of it.
- **Read the other repo before accepting a claim about it**, and read core before stating what core does.
- **Gate each commit on its checks**, check the test output for "failed", red-check each new test, and read the hash back from `git log` before quoting it.
- **Flakes are found by cause**, never by rerunning.
- **basemind first**; a hook blocks `grep`, `sed`, `awk`, `head`, `tail` and `cat` on code in Bash.

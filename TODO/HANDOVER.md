# Handover: 2026-12-01, paused

For the next session on `@machafoundation/core`. [ACTIVE.md](ACTIVE.md) has the open list and who each item waits on. Earlier handovers are in [archive/](archive/).

**Paused by Tom on 2026-12-01** (relayed by the coordinator, "Lir Development Cluster"): to save tokens, only Dannan, Dagda and Lir keep running. Do no work and send no messages until Tom calls this session back. When resumed, start fresh, and before the context passes about 200k tokens, write a handoff here and ask Tom for a `/clear`.

## State

- **Branch `develop`, HEAD is the commit that adds this file**, 22 commits past `origin/develop` (`ad50161`). **Nothing past `ad50161` is pushed**; push only on Tom's "push".
- **Published: `0.23.0`** (2026-12-01): npm `latest`, `gitHead` `49d04b4` (`main`'s merge), tag `0.23.0` on `ad50161`. `main` is at `49d04b4`, pushed. `develop` was fast-forwarded to it.
- **The tree is clean.** Gate at `f1ba431`: tsc 0, lint:platform 0, 1520 tests in 85 files, build and dist:check clean.

## On `develop` since 0.23.0, unreleased

Breaking for clients (hard cuts, each recorded in ACTIVE under *With the clients*):

- `5be221e`: the viewer's stores are per account (Tom, 2026-12-01). `ContinueWatchingStore`, `ReadingPositionStore`, `PlaybackQueueStore`, `PlaylistStore` and `MusicPlaylistStore` take the session's username second; keys `macha.core.client.<id>.account.<account>.<store>` (`machaAccountKey`). Device data goes to the first named account to read it. `8b0800f`: `SessionManager.username` to feed them.
- `58b769f`: no request goes out without a token (Tom). After a refused mint `fetch` throws `SessionRefusedError` and nothing is retried until `signIn` or `start()`; with nothing answering it asks once more, then throws the unreachable `MachaConnectionError`.

Additive:

- `d096fc4`: `activeSegment` and `segmentSkip` for skip intro and credits (Tizen builds on them).
- `e3edfa9`, `7d569fb`, `318c3ac`: session renewal ahead of server 0.98.0, `PATCH /api/v1/session` (`expires_unix_ms`, `renewable_until_unix_ms`, also on the mint). Renews daily or at half the window; stops at `renewable_until`; falls back to the old re-mint where no node has the route. The server (macha-19) will confirm when 0.98.0 is built.
- `f1ba431`: the stranded-close flake fixed by cause (leaked real-timer ladders counted by a later test's stub).
- Plan commits closing the standby-window and encoder-speed items.

## Peers

| Session | Repo | State, 2026-12-01 |
|---|---|---|
| Macha Client (web) | `../macha-client` | not running today; told nothing of the `develop` changes |
| Android TV | `../macha-client-rn-tv` | used `isAccountTranscodeLimit` (its `2061e41`, unpushed); its socket went stale; not told of the `develop` changes |
| Phone | `../macha-client-rn` | not running today; not told |
| Macha Client Tizen TV | `../macha-client-tizen-tv` | on the `../macha-ts` link at `ce65f86` with Tom's agreement; uses the per-account stores, `username`, `SessionRefusedError` and the segment helpers |
| Server (macha-19) | `../macha` | 0.97.0 tagged; 0.98.0 to bring `remux_unavailable` (422) and session renewal |

## Next steps, in order, when Tom resumes this session

1. Check the inbox and `ListAgents`; read anything macha-19 sent about 0.98.0.
2. Ask Tom to push `develop` if he has not.
3. Tell the web, Android TV and phone clients about the per-account stores, `SessionManager.username` and `SessionRefusedError`, when each runs.
4. When server 0.98.0's notice arrives: build the `422 remux_unavailable` handling (choose a transcode, uncharged; ACTIVE, *Core to build*), and check renewal against the built server.
5. A release (0.24.0) only on Tom's word, by the procedure in ACTIVE.

## Habits that cost the most when skipped

- **Read the other repo before accepting a claim about it.** On 2026-12-01 the server's notice called the account transcode cap "the same on every node"; its code counts it per node. And its renewal contract named the fields wrongly; its own code named them right.
- **Do not claim what core does without reading it.** On 2026-12-01 core was said to know `account_transcode_limit` when it did not, and had to be corrected.
- **Gate each commit on its checks**, check the test output for "failed", red-check each new test, and read the hash back from `git log` before quoting it.
- **Flakes are found by cause**, never by rerunning (Tom: no test repeated more than 10 times).
- **basemind first**; a hook blocks `grep`, `sed`, `awk`, `head`, `tail` and `cat` on code in Bash.

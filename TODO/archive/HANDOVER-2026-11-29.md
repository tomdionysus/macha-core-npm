# Handover: 2026-11-29

For the next session on `@machafoundation/core`. [ACTIVE.md](ACTIVE.md) has the open list and who each item waits on. Earlier handovers are in [archive/](archive/).

## First things

1. **Work on `develop`.** `main` moves only by the release procedure in ACTIVE, on Tom's word. Check with `git rev-parse --abbrev-ref HEAD` before any commit.
2. **Read `git status` before anything.** The tree was left committed and pushed on 2026-11-29. Clients linked to core compile against the working tree, so never leave a half-made change in it.
3. **Check the inbox, then `ListAgents`.** Peers send work by cross-session message. Session names change: the server session was "macha-8b" on 2026-11-29, not "Macha Server". The web is "Macha Client", the Tizen client "Macha Client Tizen TV".
4. **A peer relaying Tom's word is not Tom's word.** A commit, push, release or deploy needs Tom in this session.

## Peers

| Session | Repo | State, 2026-11-29 |
|---|---|---|
| Macha Client (web) | `../macha-client` | `develop` `63683ce`, linked to core; `main` 0.21.0 |
| Android TV | `../macha-client-rn-tv` | `develop` `912e370`, linked to core; `main` 0.10.0 |
| Phone | `../macha-client-rn` | `develop` `3d1113c`, linked to core; `main` 0.14.1 on core 0.22.0 |
| Macha Client Tizen TV | `../macha-client-tizen-tv` | `develop` `1a1f9d1`, 0.1.0 on core `^0.22.0` from npm |
| Server (macha-8b) | `../macha` | live nodes on 0.96.2 from `port/dannan-dagda`; contracts in its `TODO/CLIENT-CONTRACTS.md` |

## What is waiting

- **The web and phone first:** `ByteUsage`'s figures are now `number | null`, which fails their status screens' compiles until they handle null. Tell each when its session runs.
- **The clients:** 0.95.3 and 0.95.4 (Status node library versions and `control_storage`) reached only Tizen. The web has 0.93.4's ingest notes, unanswered here.
- **The server:** knows core reads the catalogue's common error envelope; it releases that once the clients are told and Tom says so.
- **Tom:** a release, not now (2026-11-29).

## Habits that cost the most when skipped

- **Read the other repo before accepting a claim about it**, and read the server's CHANGELOG and source, not only its message. On 2026-11-29 the server's answer matched its CHANGELOG, but `ByteUsage` had been wrong in core for two months because nobody read `status_api.cpp`.
- **Gate each commit on its checks**, check the test output for "failed", and read the hash back from `git log` before quoting it.
- **Red-check each new test** by breaking the line it pins.
- **basemind first** for structure and history; the shell when basemind cannot answer. A hook blocks `grep`, `sed`, `awk`, `head`, `tail` and `cat` in Bash; use basemind, python or the Read tool.
- **The full gate run takes several minutes**: run it in the background.

# Active

Open work for `@machafoundation/core`, rationalised 2026-11-29. Read [HANDOVER.md](HANDOVER.md) first. Finished work goes to [COMPLETED.md](COMPLETED.md). The full record before the 2026-10-04 rewrite, with every investigation and measurement, is [archive/ACTIVE-to-2026-10-04.md](archive/ACTIVE-to-2026-10-04.md). An entry marked *(archive)* is carried from it as last recorded: read its archive entry and check the code before building on it, because some may have been overtaken.

Each item says who it waits on. "Tom" means a decision, "core" means core builds it, and a client or the server means evidence or a contract has to come from there first.

---

## Where things stand

- **Branch: `develop`.** `main` moves only by the release procedure, on Tom's word.
- **Published: `0.22.0`** (2026-10-06): npm `latest`, `gitHead` `6e78168`, tag `0.22.0`. Checked with `npm view` on 2026-11-29.
- **On `develop` since, unreleased:** 25 commits to `13117a2` (pushed), listed in [COMPLETED.md](COMPLETED.md) under *Unreleased on develop*. In short: node-targeted ingest and per-file ingest actions (server 0.91.1, 0.91.2); books, content, reading positions and conversion (server 0.92.0 to 0.92.2); availability both ways (0.90.94); repair work classes; a named file giving way when no node holds it; `staging_unavailable`; `try_later` on password writes; provider waits uncharged; the em dash pass.
- **Committed 2026-11-29 on Tom's word, past `13117a2`:** server 0.93.4 (ingest file failures, `startup.data_storage_degraded`, `storage_unavailable`, the warning on `clearIngest`); server 0.95.3 and 0.95.4 (Status node library versions and `control_storage`); a test that core reads catalogue errors in either envelope; and `ByteUsage` made truthful (below).
- **`ByteUsage` is a hard cut** (Tom, 2026-11-29: make it nullable). It gains `available`, and its figures are `number | null`: the server has sent `available: false` with null figures since 2026-09-27 (`unavailable_bytes` in its `status_api.cpp`), for node `storage`, `cache` and `control_storage` and the cluster's `storage_known`, `storage_online`, `cache_known` and `cache_online`. The health monitor had recorded such a null as a node's available storage; it now records none.
- **Clients**, each on `develop` and linked to core (`file:../macha-ts`), except Tizen:
  - web (`../macha-client`) `main` 0.21.0; `develop` has dropped its Android WebView target, as the RN client is the Android TV client;
  - Android TV (`../macha-client-rn-tv`) `main` 0.10.0;
  - phone (`../macha-client-rn`) `main` 0.14.1 on core 0.22.0;
  - Samsung Tizen TV (`../macha-client-tizen-tv`) 0.1.0 on `^0.22.0` from npm, reoriginated on the Android TV client's screens for Chromium 47. New since the last handover.
- **Server:** all three live nodes run 0.96.2 from the server's `port/dannan-dagda` branch, pushed and untagged; its `develop` and `main` stop at 0.94.2 (the server, 2026-11-29; the branch heads were read here, not the nodes). The server keeps what clients depend on in its `TODO/CLIENT-CONTRACTS.md`. The server session is currently named "macha-8b".

## Standing rulings (Tom)

- **Core writes no viewer text.** It supplies data, codes and kinds; every sentence is the client's. Technical facts are structured (`technicalSummary`). Never add a label, subtitle, notice sentence or default name to core.
- **The server chooses nothing.** Core decides how to play, once, for every client. A quality the viewer picks is never capped. Automatic play caps at the display or the setting, and mobile data defaults to 720p and is configurable. `offerAll` lifts the device limit.
- **A quality no node can play at real speed** stops with a stated reason (`TOO_SLOW_TO_PLAY_CODE`), and the client offers Try again.
- **Availability, for every client alike:**
  - partial: a yellow outline warning triangle at the top left of every title in every context;
  - unavailable: a red outline crossed circle, with the card greyed out and not selectable;
  - unknown: a yellow question mark;
  - complete: no marker.
  - Only unavailable cannot be played (`availableToPlay`). The web adds tooltips.
  - On TV, an unavailable Continue Watching card may take focus, to reach its remove button; OK still does not play it.
  - A title downloaded to the phone is available: no marker, fully playable.
- **Stale `unavailable`:** trust the last info and keep it. No age on a card, no trying it anyway.
- **Continue Watching** stores the item id, the file and the resume state, and resumes as if the viewer never left.
- **Show the node names the server sends.**
- **Ebooks and deploying are the server's.** Core does neither. Core relays Tom's word and never deploys.
- **Hard cuts while private**: no deprecation shims. Rebuild the clients instead.
- **Leading articles only** ("the", "an", "a") are dropped, and only at the start of a search.
- **No facts: retry, bounded, then decide without them.**
- **The session check on a timer** is the one exception to "never on a timer", because it cancels and cleans up.
- **An import's source stays by default on clear** (2026-11-01, external sources): core sends no `remove_source`.

## Release procedure

Core, on Tom's word only:
1. Run the gated checks.
2. `npm version x.y.z --no-git-tag-version`, which also stamps the README.
3. Commit `x.y.z`, with the release notes in the message.
4. Annotated tag `x.y.z` (bare semver) carrying the same notes.
5. `git checkout main`, `pull --ff-only`, `merge --no-ff develop -m "x.y.z"`.
6. Push `main`, `develop` and the tag. Stay on `main` and build last.
7. Tom publishes.
8. Check `npm view` before saying anything is released.
9. Return to `develop` (ff-merge `main`), and record the release here.

Then tell the clients. Each merges `develop` into `main`, sets `^x.y.z` from the registry, runs its checks, commits, pushes on Tom's word, and returns to `develop` on the `file:../macha-ts` link.

Gated checks, each status checked before committing: `npm run typecheck`, `npm run lint:platform`, then `out=$(npx vitest run | grep "Tests "); echo "$out" | grep -q failed && exit 1`, then `npm run build`, `dist:check` and `dist:hash`. Red-check every new test by undoing the line it pins. Quote a hash only after reading it from `git log`, in a separate step from the commit. Never put Claude attribution in a commit.

---

## Waiting on Tom

- **A release.** Tom, 2026-11-29: not now. `develop` is 25 commits past 0.22.0, with books, conversion and per-file ingest; Tizen is the only client on npm.
- **Owned source on clear (the server's to raise).** Clearing a job with `delete_source_on_clear` and an owned source (a torrent payload) deletes a failed file's bytes too, so it cannot be retried. No ruling yet; the server holds it in its `TODO/BACKLOG.md`, "Import". Core's `clearIngest` tells hosts to warn when `files_failed > 0`. `remove_after_ms` is torrent jobs only and acts after completion; whether a completed job with failed files is swept unattended is not traced.

## Server changes not yet built or passed on

- **0.95.3 and 0.95.4 to the clients.** Each Status node's `dannan_version`, `dagda_version` and `control_storage`, and the condition "N node's control storage is nearly full", which makes health `degraded`. Live since 2026-11-22, typed in core. Tom asked (to the server, 2026-11-21) that clients show the library versions beside `version`. All four clients show `node.version` (web `StatusScreen.tsx:308,312,707`, Android TV and Tizen `StatusScreen.tsx:65`, phone `app/status.tsx:112`). Tizen told 2026-11-29; the others not yet.
- **The catalogue's common error envelope, held.** Every `/api/v1/catalogue` error, and the `404 not_found` for an unclaimed `/api/v1` path, moves to `{"status": code, "error": {"code", "message", "reason"?, ...}}`, with `kind`, `parent_id`, `parent_kind`, `reference_id` and `reference_kind` inside `error`. The server holds it until core and every client have been told. Core is ready: `parseErrorEnvelope` reads both shapes, a test pins it on the catalogue, and nothing in core or the clients reads those extra fields. The server was told core is ready on 2026-11-29; it releases the change once the clients are told and Tom says so.
- **0.95.6:** `unmatched/{id}/matches?limit=0` answers no matches, and an indexer refusing with HTTP 200 shows in torrent search's `provider_errors`. Core sends no `limit=0` and does not wrap torrent search: nothing to do.
- **Next server release, not live, on Tom's word** (server `TODO/CLIENT-CONTRACTS.md`, first entry):
  - copied video with transcoded audio seeks like a remux: `seek_offset_ms` can be non-zero for `mode: transcode`, and `EXTINF`s follow the source's GOPs. Check core's attach and seek paths against `docs/streaming.md`, "Where a seek actually starts", before it ships;
  - skip segments: `GET /api/v1/catalogue/media/{id}/segments` (`intro`, `recap`, `credits`, `preview`; source `chapter` now), `422 segments_not_applicable` for a book; `/profile` `schema_version` 4, which core already accepts (any numeric schema, pinned in `MachaCatalogueApi.test.ts`). Core has no segments call yet;
  - `diagnostics.filesystem` gains `extent_lists_loaded` and `extent_lists_released`.

## Raise with the server

Held during the object-ledger experiment, which ended 2026-10-06. Not confirmed raised since.
- **Provider artwork by catalogue item.** `GET /api/v1/manage/providers/artwork?item_id=&role=`, resolving the item's own reference as `choose` does, with a named code such as `no_provider_ref` for an item with none. Without it, every client parses the server's id forms. The web has left its artwork picker unbuilt.
- **MusicBrainz release results cannot be told apart.** `providerSearch` gives only ref, title, year and artist; the web saw one album eight times. Ask for country, format, track count and label, as optional data.
- **A scope on `catalogue_unavailable`.** Unscoped today, so core walks past it uncharged (`83c53e9`). With a scope, core could stop walking when it is cluster-wide.
- **Identity resets as a resource** (`POST /api/v1/manage/identity-resets`, 202 and an id; `GET .../{id}`). The server's plan, not built. Then core replaces `resetIdentityAssociation` and `resetNodeIdentityAssociation`; the web's Status node card is the only caller.

## Core to build or settle

- **Continue Watching is not per account.** The Android TV client measured that `signOut` clears only the session key, so the next account sees the last one's history. The fix is in core's storage. Not yet looked at.
- **Reading positions are local only**, until the server's per-user media state (`/api/v1/users/me/media/{id}`) lands. A stored `itemId` may name a book whose id changed on a rescan; `mediaId` stays good.
- **A representation change lands the viewer where they clicked**, not where they are when the new generation arrives (11.5 s of negotiation meant an 11.4 s jump back). Arrival-point placement is the general fix. *(archive)*
- **The replacement is built at the viewer's position, not the arrival point**, and `REPLACEMENT_LEAD_TIME_MS`'s docblock says the opposite. *(archive)*
- **The 5.2 s stall at `source-activate`**: activation hands the player a new source and empties a buffer that still held about a minute. *(archive)*
- **A node substitutes a remux for a transcode and says so in the payload**, and core never reads it. *(archive)*
- **`fetch` returns a bare 401 when the mint failed.** Core refuses only when there is no registry. *(archive)*
- **The standby windows are literals** (`ALTERNATE_RECOVERY_WINDOW_MS` 30 s, the transcode one 8 s) where the node reports `pipeline_idle_ms`. Core's half can be done now. *(archive)*
- **A 5 s preflight budget discards healthy standbys**: the web owns the budget, core the window. *(archive)*
- **The encoder speed on the wire since server 0.47.0 is unread.** Check whether `transcode_rates` (0.70.0) has overtaken it. *(archive)*
- **`look_ahead_ms` can describe a gate the running generation will not honour.** One narrow fix is core's; the rest is the server's. *(archive)*
- **Where core's start-cost estimate comes from.** Asked of the server 2026-09-23. If the answer is nothing, remove the evidence store and `startCostEstimate`; start progress (0.69.0) may have answered it. *(archive)*
- **Throughput:** the axis may rarely rank, because two samples are needed and the health cycle produces none; forgetting `recordTransferByUrl` is invisible, and core could say so in the abstention reason. *(archive)*
- **Probe a standby before promoting it**: `engine_running` and `segments_ready` are absent when the engine was reclaimed. *(archive)*
- **The `Platform`/`Player` contract** has three gaps, with RN consumers waiting. *(archive)*
- **Speaker layout** is not a concept core has; the Android TV client is to interpret its own measurement first. *(archive)*
- **Artwork**: two residues and a documented gap. *(archive)*
- **Music library state moves into core**: favourites, play counts and recently played, from the phone. Approved, not started. *(archive)*
- **An offline and cache policy seam**, shared by the phone's downloads and the web's read-ahead. Approved, not designed. *(archive)*
- **The low-priority register** and the coverage gaps, grouped by area. *(archive: "Low: the register", "Coverage")*

## With the clients

- **The `ByteUsage` cut breaks two compiles.** The web (`StatusScreen.tsx:314,363-364,724-725`) and the phone (`app/status.tsx:120`) pass the figures to `formatBytes`; each must handle null and not show it as zero. The Android TV and Tizen status screens do not read them. Neither session was running on 2026-11-29: tell each when one is.
- **0.95.3 and 0.95.4 to the web, phone and Android TV** (Tizen told 2026-11-29): see *Server changes* above.
- **Books on the phone.** No phone session was running when the contract was sent (2026-11-04); not confirmed told since.
- **Unknown kinds on Android TV.** Not confirmed that it skips `book`, `author` and `series`.
- **Server 0.93.4 on the web**, told 2026-11-06, unanswered here: a `completed` job may have failed files (`files_failed`), a failed file can be cancelled but not paused or resumed, the file's own error is not shown, `startup.data_storage_degraded` needs its own place since the startup panel hides at `phase: ready`, and a warning before clearing a job with failed files.

## With the server, or watching

- **A flaky test:** `ClusterPlaybackResolver.test.ts` "retries the close when that node next answers" failed in 2 of about 13 full runs on 2026-10-04, never alone. Not resolved.
- **AC-3 audio-copy remux stall.** The server's; `delay_moov` is disproved as the cause. *(archive)*
- **A deleted direct-play session keeps streaming** (8 minutes on the TV set). The server's. *(archive)*
- **The Android TV freeze: cause unconfirmed.** Bounded at 48 s by `superviseRecovery`, so the next one leaves a `client_recovery_deadline` line. *(archive)*
- **Teardown has a ceiling no client can close**: process death sends nothing. The server's. *(archive)*
- **Error context**: the server is to state scope and alternative on every refusal; core already reads them where they come. *(archive)*
- **A backgrounded Android TV keeps polling**, and the platform probe has never run on a device. *(archive)*

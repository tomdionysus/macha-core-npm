# Active

Open work for `@machafoundation/core`, rationalised 2026-12-02. Read [HANDOVER.md](HANDOVER.md) first. Finished work goes to [COMPLETED.md](COMPLETED.md). The full record before the 2026-10-04 rewrite, with every investigation and measurement, is [archive/ACTIVE-to-2026-10-04.md](archive/ACTIVE-to-2026-10-04.md). An entry marked *(archive)* is carried from it as last recorded: read its archive entry and check the code before building on it, because some may have been overtaken.

Each item says who it waits on. "Tom" means a decision, "core" means core builds it, and a client or the server means evidence or a contract has to come from there first.

## Resume here (2026-12-23)

**Tom, 2026-12-22: "You may commit and push when you need to."** Commits and pushes to `develop` here no longer wait on a question. A release still does.

**In hand:** the windowed list for very large libraries, not released. What it does and its gate counts are in `COMPLETED.md`. Next, in order:
1. Phone: switch its root's pause to `requestIdleCallback`; its commit waits on Tom's word there. It is also tracing two start-up tasks of about 260 ms of its own.
2. Core: tell Android TV the same when its session next runs (`yieldToHost`, or its own `TimeSlices`).
3. Macha: say which node serves the routes. Core then runs one contract test against it, from the cases in `CatalogueListApi.test.ts`.

A85 timings from the phone (2026-12-23; Android 12, Hermes release, 50,000 fake titles, shards built before the probe, two runs):

| What | `dist` `fc90145` | `dist` `a9b716d` | Longest task now | Pauses now |
|---|---|---|---|---|
| Grid, eight swipes, 99th percentile frame | 26 ms (0.14.1: 1050 ms) | not timed again | | |
| `refresh()` | 553 ms | 469 to 478 ms | 16 to 22 ms | 41 |
| `find('movie', 'mead')`, 1,923 hits | 559 ms | 405 to 424 ms | 15 to 17 ms | 35 to 38 |
| `find('movie', '')`, 50,000 hits | 17.7 s | 8.8 to 9.3 s | 22 ms | 777 to 820 |
| `JSON.parse` of a shard, 249,659 characters | 7.5 ms | 6.6 ms | | |
| 10,000 collator compares | | 52 ms | | |
| 50,000 reads of `performance.now()` | | 15 ms | | |

About 150 ms of the "mead" filter is work (37 pauses of 4 ms) and the rest is waiting, at about 7 ms a pause: inferred, not measured. In Node without its JIT the same filter's work is 38 ms, and 22 of them are `due()` called after every title; called every 16th, the scan falls from 28 to 8 ms. The clock itself is cheap on the A85, so whether the calls around it cost as much in Hermes is not known until it is timed. Built since: `find('movie', 'mead')` works for about 22 ms instead of 43 there, and `refresh()` 47 instead of 60.

Timed on `dist` `5a8511f` (2026-12-23, same probe, two runs): `refresh()` 402 and 424 ms, 34 and 35 pauses; `find('movie', 'mead')` 359 and 302 ms, 31 and 27 pauses; longest task 15 to 20 ms. Less than Node gained.

**The pause was most of what was left.** On React Native 0.86.3 `setTimeout` 0 waits for the next frame (`TimerManager.cpp:102`, `JavaTimerManager.kt:174`): 11.0 ms each on the A85's 90 Hz screen. `requestIdleCallback` queues an idle task on the runtime scheduler with no such wait, behind all other work. `setImmediate` is a microtask there and yields to nothing. Compared by the phone on `dist` `5a8511f`, two runs, 4 ms budget:

| What | `setTimeout` 0 | `requestIdleCallback` |
|---|---|---|
| 100 empty pauses | 1101 and 1107 ms | 2.6 and 3.5 ms |
| `refresh()` | 532 and 486 ms | 161 and 163 ms |
| `find('movie', 'mead')` | 299 and 335 ms | 106 and 100 ms |
| Longest slice, `refresh()` | 14.3 and 28.6 ms | 10.1 and 9.0 ms |
| Longest slice, `find` | 9.3 and 10.3 ms | 13.1 and 4.4 ms |
| Swiping the grid while finds loop: 99th percentile frame (18 ms with no filter) | 18 and 17 ms | 18 and 18 ms |
| The same: longest slice | 10.8 and 11.1 ms | 26.4 and 24.5 ms |

**Slices over 4 ms are not core's code**, as far as can be told from here. In Node without its JIT, core never went more than 1.7 ms without looking at the clock, and slices were 4.0 to 4.7 ms, the longest of them holding over 1 ms of garbage collection. One `find` on the A85 kept to 4.4 ms and the next took 13.1 for the same work. That leaves the phone's garbage collection, or its system giving the core to another thread: inferred, not measured. Left alone, since no frame got worse.

vitest 5 needs Node 22.12 or later to work on core; `engines` stays at 20, for those who use the package.

No list cache: the windowed list replaces it. The phone falls back to whole lists on old nodes.

**Before it**, committed and pushed on Tom's word (2026-12-22), not released: elided articles, artwork by size, the error behind `serverUnreachable`, and a fix found on the way: a refused session was reported as every node unreachable. What each does and the gate counts are in `COMPLETED.md`.

Decisions, with reasons:
- A list with no filter text is a `WindowedList`, never `find(kind, '')`: the server has it sorted already, and sorting 50,000 titles on a phone takes seconds however it is sliced.
- Work done side by side shares one pause and one budget. With a budget each, four shard readers held the thread four times as long.
- The slice stays at 4 ms. Raising it would hide slow work behind longer tasks, against Tom's ruling; make the work cheaper first.
- Titles are looked at 16 at a time between looks at the clock. That is a few hundredths of a millisecond on the A85, so the 4 ms budget still holds, with four readers side by side too.
- The pause is the client's to choose (`yieldToHost`). `requestIdleCallback` on React Native, where it is three times as fast and no frame got worse. Core's default stays `setTimeout` 0: in a browser an idle callback may wait far longer.
- Titles of Latin letters, digits and ASCII punctuation are ordered by a string `<` can compare, in the collator's own order (tested on 60,000 random pairs). Any other title goes to the collator.
- When the catalogue changes, `WindowedList` shows each page as it was until its replacement arrives, so nothing jumps or blanks. Two pages may briefly hold the same item, so a row is keyed by position.
- Only a root not seen before makes held pages stale. Nodes a sync has not reached answer an older root for a while, and each swing between the two would read the window again. `refresh()` forgets the roots seen, for a catalogue put back as it was.
- A window reads a page twice at most, so an import that changes the root with every answer cannot keep it reading.
- A page with no `root` or no `offset` is a node too old: Macha sends both on every page (2026-12-22), and without a root a move cannot be noticed.
- An A to Z strip jumps in one `WindowedList`: read one item with `titleFrom`, then `window(page.offset, n)`. The offset holds for that page's `root`; if the catalogue moves in between, the jump may land a few rows off.
- `artworkUrls` asks only for a size the node lists. A listed one exists and never changes; one not made yet is answered by another size, cached briefly. So core holds no copy of the server's six widths.
- The original error is `MachaConnectionError.original`, not `cause`. The accessors walk `cause`, and a platform's `code` would read as the server's.
- A bug in a transport still cools the node down: fetch reports a dead network as a `TypeError` too, so core cannot tell them apart. The log now shows the message.
- Search drops an elided article: the server matches within a title, so "avventura" finds "L'Avventura" (macha `src/catalogue/catalogue.cpp:59-106`).

The articles hard cut is done and pushed (`685cf19`), not released; see `COMPLETED.md`.

**Web, Android TV and Tizen have not been told of it.** Tom chose to push first and tell them later (2026-12-22). Web and Android TV are linked to `dist` and do not compile until they pass the list; Tizen has its own copy. Tell each when its session next runs. Their calls: web `AlphabetIndex.tsx`, `useAlphabetIndex.ts`, `BooksScreen`, `LibraryScreen`, `MusicScreen`, `SearchScreen`, `viewerText.ts`; Android TV and Tizen `useAlphabetIndex.ts`, `LibraryScreen`, `MusicScreen`, `SearchScreen`. The phone was sent the changes the same day.

The change, every list `readonly string[] | undefined` and last, required so a forgotten call does not compile:
- `indexedTitle(title, articles)`, `alphabetIndexKey(title, articles)`, `compareIndexedTitles(a, b, articles)`, `sortMediaByIndexedTitle(items, articles)`, `availableAlphabetKeys(items, articles)`
- `searchTerms(query, articles)`, `isSearchable(query, articles)`
- `newestYearFirst(items, articles)`, `MediaSort.order(items, articles)`, `orderMedia(items, key, sorts, articles)` (`sorts` loses its default)
- `orderBooksInSeries(books, seriesId, articles)`, `orderBooksByPublication(books, articles)`
- `new MachaMediaApi(catalogue, artworkHost?, articles?: () => list)`; `createMachaServices` hands it `catalogueShards.articles`
- `CatalogueShardCache.readArticles()`: the words alone, one request and no shard, for a client that does not filter. `find` uses the list held.
- `IGNORED_TITLE_WORDS` is deleted.

Next, in order:
1. Tell web, Android TV and Tizen as each starts; the coordinator will point them here.
2. One contract test against a real node, from the cases in `CatalogueListApi.test.ts`, when Macha says one serves the routes.
3. A view hint when a season, album or grid page opens. Macha asked for it (2026-12-22): core asks only for listed sizes, so the hint is what gets the others made. The route comes in its announcement.

**Waiting on Macha:** a node with the list routes and the artwork sizes. Both ship together, after 0.97.3 and before 0.98.0. Nothing of the sizes is built there yet, so names may move.
**Open questions:** none. A release needs Tom's own word.
**Before rebuilding `dist`:** tell the phone (its request, 2026-12-22); a rebuild lands under whatever bundle it is building through the link.

---

## Where things stand

- **Branch: `develop`**, pushed to `origin/develop` on Tom's word (2026-12-22). `main` moves only by the release procedure, on Tom's word.
- **Published: `0.24.0`** (2026-12-02): npm `latest`, `gitHead` `953d101` (`main`'s merge), tag `0.24.0` on `fd4293f`. Checked with `npm view --prefer-online` on 2026-12-02; the registry took a few minutes to show it after the publish's `202`. `develop` is fast-forwarded to `main`. Cut on Tom's word for the Android TV client's 0.11.0. Its contents are in [COMPLETED.md](COMPLETED.md) under *0.24.0*.
- **Clients move to `^0.24.0`** from the registry, each on Tom's word in its own session. 0.24.0 breaks every client twice (per-account stores, `SessionRefusedError`; see *With the clients*), and 0.23.0 broke the web and phone once (`ByteUsage`).
- **Clients**, each on `develop` and linked to core (`file:../macha-ts`), except Tizen:
  - web (`../macha-client`) `main` 0.21.0; `develop` has dropped its Android WebView target, as the RN client is the Android TV client;
  - Android TV (`../macha-client-rn-tv`) `main` 0.10.0, cutting 0.11.0 on `^0.24.0` (it said so, 2026-12-02; not checked since);
  - phone (`../macha-client-rn`) `main` 0.14.1 on core 0.22.0;
  - Samsung Tizen TV (`../macha-client-tizen-tv`) 0.1.0, built on the Android TV client's screens for Chromium 47; on the link as of 2026-12-02.
- **Server:** all three nodes run 0.97.1 (macha-19, 2026-12-02; not read from the nodes here). 0.98.0 is on no node and has no date: it carries session renewal, `remux_unavailable`, the repin to Dannan 0.13.0, configuration reading and an exact-start remux experiment, then the release gate. macha-19 will message with the node's name. The server keeps what clients depend on in its `TODO/CLIENT-CONTRACTS.md`. The server session is named "macha-19".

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
- **Leading articles only** are dropped, and only at the start of a search. The words are the server's admin-set list, everywhere (Tom, 2026-12-22; done in `685cf19`, not released).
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

Nothing open.

## Sorted, paged catalogue lists (asked 2026-12-22; in progress)

The phone found media lists slow and freezing: `MachaMediaApi` lists whole kinds (`albums()` also lists artists, `tracks()` lists tracks, albums and artists, `home()` lists every film, show, album and artist). The server's design is in its `TODO/ACTIVE.md` (2026-12-22), to land after 0.97.3 and before 0.98.0. Macha answered core's questions the same day: field names are settled unless its red tests force a change. **No node serves any of this yet**, so nothing here can be checked live.

The contract:
- **List:** `GET catalogue/items?type=&sort=title|year|added` (leading `-` for descending) `&title_prefix=&title_from=&limit=&cursor=`, answering `total` and `next_cursor`. `title_from` starts a title-sorted list at a title (the A-Z strip); any other sort is `400 bad_query`. `limit` at most 1000, `title_prefix` 256 bytes.
- **By id:** `GET catalogue/items?ids=a,b`, up to 100, full entries in the order asked, an unknown id left out.
- **Names:** `ancestors: [{id, kind, title, year}]`, nearest first, at most 4; a book's authors and series as `references: [{id, kind, title}]`. A track's `effective_artwork` already falls back to its album's.
- **Shards:** `GET catalogue/shards` gives `root`, 64 `{index, id}` and `articles`, to a `media_viewer`. `GET catalogue/shards/<id>` (SHA-256, immutable) gives entries without availability or artwork URLs, with `added_ns`. A superseded id is `404 stale_shard`: read the list again.
- **Order:** `sort_title` less a leading article, ICU, numeric; no year goes last both ways; ties by `sort_title`, then id.
- **Cursors:** `400 stale_cursor` (another ICU version) restarts the list; `400 bad_cursor` is an error.
- **Size** (Macha, live-a, 2026-12-22): 12,456 items, 16.9 MB of JSON, 3.4 MB gzipped.
- An older node pages by id and sends no `total`; core reads that as too old and asks the next.

Decided:
- **In-title filter** (Tom, via Macha, 2026-12-22): "anywhere in the title", run by core over its cached shards. The server has no contains filter.
- **Articles** (Tom, asked here, 2026-12-22): the server's admin-set list replaces `IGNORED_TITLE_WORDS` everywhere: in-memory order, the A-Z key and the leading word dropped from a search. The fixed list is deleted; with no list read, or a server without one, no words are skipped. Offline, a client may save the last list it was given and pass that (core, 2026-12-22: the phone asked for a built-in default, which Tom's ruling excludes). Until a node sends a list, "The Matrix" files under T on every client that takes the cut.
- **Additive first** (core, 2026-12-22): `movies()`, `home()` and the rest stay until a node serves the routes and the clients have switched, because the clients link to core's `dist` and no node serves the routes yet.
- **Interfaces of their own** (core, 2026-12-22): `CatalogueListApi` and `MachaMediaListApi`, rather than more methods on `CatalogueApi` and `MediaApi`. The clients' typed fakes keep compiling, and a consumer depends only on what it uses.
- **`stale_cursor` and `bad_cursor` pass to another node first, uncharged** (core, 2026-12-22): in a rolling upgrade another node may still accept the cursor. If none does, the most useful refusal is thrown, stale first.
- **How:** tests from the spec, each seen red first; bounded readers; a deadline on every call; transport and clock handed in; no release without Tom's yes.

Design (core's, built):
- **Cluster:** the page and shard calls walk with `router.find`. A node with no `total`, a 404 for the route, or `404 stale_shard` is passed over uncharged; a typed error if no node can answer.
- **Paged list:** a class handed its fetch function. It loads up to an index, holds `items`, `total` and whether it is complete, shares one load between concurrent callers, drops repeated ids, and restarts on `stale_cursor` a bounded number of times. Jumping to a letter here is a new list with `title_from`; a `WindowedList` jumps by the page's `offset`.
- **Media API** (`MachaMediaListApi`, handed a `CatalogueListApi`): mapped pages with names from `ancestors` and `references`; the home rails are three `sort=-added&limit=N` pages.
- **Shard cache:** a class handed its source, in memory only. It fetches only changed ids, a bounded number at once, replaces a shard's items wholesale, and on `stale_shard` reads the list again, bounded. The filter ignores case and accents; the hits on screen are completed through `ids=`.

## Waiting on server 0.98.0

Both built ahead of the server and released in 0.24.0. Check each against the first node to run 0.98.0.

- **Session renewal** (`e3edfa9`, `7d569fb`, `318c3ac`). Tom, as relayed by Tizen 2026-12-01 (not confirmed with Tom here): "The session should refresh on one device, until logged out, or the max session trip happens (min monthly, think its configurable)." Before this, `scheduleRefresh` re-minted with no credentials, which a cluster refusing anonymous answers 403, so a signed-in viewer met sign-in after 30 days. The contract (macha-19): `PATCH /api/v1/session` keeps the token and answers `expires_unix_ms` and `renewable_until_unix_ms` (the mint answers both too); ttl 30 days, maximum lifetime 90 (configurable, at least 30). Core renews daily (or at half the window if shorter), stops at `renewable_until`, and falls back to the re-mint where no node has the route.
- **`422 remux_unavailable`** (`268811e`). Tom, 2026-12-01: the server does not change what a client asked for. 0.98.0 removes the silent fallback to H.264 (`media_engine.cpp:2319-2329`, `allow_video_transcode_fallback`) and refuses create, PATCH and the cached-plan path with `422 remux_unavailable`, reason `unusable_keyframe_index`, scope `request`, `alternative_may_succeed: true` (server `TODO/ACTIVE.md`, `694cd87d`). Core: `isRemuxUnavailable` / `REMUX_UNAVAILABLE_CODE`; neither walks nor charges the node; on a start, a recovery or a refused PATCH it asks once more with the video transcoded and the audio as it was (`transcodeVideoWithoutIndex`), notice `copy-refused`, reason `executor-refused-copy`; never over a mode the viewer chose; standbys do not step down. Until 0.98.0, `performedMode` / `modeHonoured` stay the guard.

## Server changes not yet built or passed on

- **0.95.3 and 0.95.4 to the clients.** Each Status node's `dannan_version`, `dagda_version` and `control_storage`, and the condition "N node's control storage is nearly full", which makes health `degraded`. Live since 2026-11-22, typed in core. Tom asked (to the server, 2026-11-21) that clients show the library versions beside `version`. All four clients show `node.version` (web `StatusScreen.tsx:308,312,707`, Android TV and Tizen `StatusScreen.tsx:65`, phone `app/status.tsx:112`). Tizen told 2026-11-29; the others not yet.
- **The catalogue's common error envelope, held.** Every `/api/v1/catalogue` error, and the `404 not_found` for an unclaimed `/api/v1` path, moves to `{"status": code, "error": {"code", "message", "reason"?, ...}}`, with `kind`, `parent_id`, `parent_kind`, `reference_id` and `reference_kind` inside `error`. The server holds it until core and every client have been told. Core is ready: `parseErrorEnvelope` reads both shapes, a test pins it on the catalogue, and nothing in core or the clients reads those extra fields. The server was told core is ready on 2026-11-29; it releases the change once the clients are told and Tom says so.
- **0.95.6:** `unmatched/{id}/matches?limit=0` answers no matches, and an indexer refusing with HTTP 200 shows in torrent search's `provider_errors`. Core sends no `limit=0` and does not wrap torrent search: nothing to do.
- **0.97.x, now live:** copied video with transcoded audio seeks like a remux (`seek_offset_ms` can be non-zero for `mode: transcode`). Core's seek paths read the offset whatever the mode (`checkSeekInvariant` in `MachaPlaybackResolver.ts`, `generationLocalPosition` in `PlaybackCoordinator.ts`), but no such session has been watched against a live node. Skip segments are built (0.23.0 `bd2b04e`, 0.24.0 `d096fc4`, `fd3e8e3`); `schema_version` 4 is accepted. Core does not read `diagnostics.filesystem`, so `extent_lists_*` needs nothing.

## Raise with the server

Held during the object-ledger experiment, which ended 2026-10-06. Not confirmed raised since.
- **Provider artwork by catalogue item.** `GET /api/v1/manage/providers/artwork?item_id=&role=`, resolving the item's own reference as `choose` does, with a named code such as `no_provider_ref` for an item with none. Without it, every client parses the server's id forms. The web has left its artwork picker unbuilt.
- **MusicBrainz release results cannot be told apart.** `providerSearch` gives only ref, title, year and artist; the web saw one album eight times. Ask for country, format, track count and label, as optional data.
- **A scope on `catalogue_unavailable`.** Unscoped today, so core walks past it uncharged (`83c53e9`). With a scope, core could stop walking when it is cluster-wide.
- **Identity resets as a resource** (`POST /api/v1/manage/identity-resets`, 202 and an id; `GET .../{id}`). The server's plan, not built. Then core replaces `resetIdentityAssociation` and `resetNodeIdentityAssociation`; the web's Status node card is the only caller.

## Core to build or settle

- **Reading positions are local only**, until the server's per-user media state (`/api/v1/users/me/media/{id}`) lands. A stored `itemId` may name a book whose id changed on a rescan; `mediaId` stays good.
- **A representation change lands the viewer where they clicked**, not where they are when the new generation arrives (11.5 s of negotiation meant an 11.4 s jump back). Arrival-point placement is the general fix. *(archive)*
- **The replacement is built at the viewer's position, not the arrival point**, and `REPLACEMENT_LEAD_TIME_MS`'s docblock says the opposite. *(archive)*
- **The 5.2 s stall at `source-activate`**: activation hands the player a new source and empties a buffer that still held about a minute. *(archive)*
- **A node substitutes a remux for a transcode and says so in the payload**, and core never reads it. *(archive)*
- **A 5 s preflight budget discards healthy standbys**: the web owns the budget, core the window. *(archive)*
- **`look_ahead_ms` can describe a gate the running generation will not honour.** One narrow fix is core's; the rest is the server's. *(archive)*
- **Where core's start-cost estimate comes from.** Asked of the server 2026-09-23. If the answer is nothing, remove the evidence store and `startCostEstimate`; start progress (0.69.0) may have answered it. *(archive)*
- **Throughput:** the axis may rarely rank, because two samples are needed and the health cycle produces none; forgetting `recordTransferByUrl` is invisible, and core could say so in the abstention reason. *(archive)*
- **Probe a standby before promoting it**: `engine_running` and `segments_ready` are absent when the engine was reclaimed. *(archive)* Server 0.97.0 restarts a reclaimed pipeline on a fragment request instead of answering 404, so a promotion onto one costs a cold start rather than a failure; 0.97.x is now live, so whether the probe still earns its request can be rechecked.
- **The `Platform`/`Player` contract** has three gaps, with RN consumers waiting. *(archive)*
- **Speaker layout** is not a concept core has; the Android TV client is to interpret its own measurement first. *(archive)*
- **Artwork**: two residues and a documented gap. *(archive)*
- **Music library state moves into core**: favourites, play counts and recently played, from the phone. Approved, not started. *(archive)*
- **An offline and cache policy seam**, shared by the phone's downloads and the web's read-ahead. Approved, not designed. *(archive)*
- **The low-priority register** and the coverage gaps, grouped by area. *(archive: "Low: the register", "Coverage")*

## With the clients

- **No request goes out without a token** (`58b769f`, breaking in 0.24.0; Tom, 2026-12-01). After the cluster refused a session, `SessionManager.fetch` throws `SessionRefusedError` (status, code, `failure`), not a connection error, and the mint is not retried until `signIn` or a fresh `start()`. With nothing answering it asks once more and then throws the unreachable `MachaConnectionError`. A client that read a 401 from a library call as "sign in" should branch on `SessionRefusedError` instead. Tizen told 2026-12-01, Android TV 2026-12-02; the web and phone not yet.
- **The viewer's stores are per account** (`5be221e`, breaking in 0.24.0; Tom, 2026-12-01). `ContinueWatchingStore`, `ReadingPositionStore`, `PlaybackQueueStore`, `PlaylistStore` and `MusicPlaylistStore` take the session's `username` second (`SessionManager.username`, `8b0800f`, read with `isReady`), and a host builds new ones when the account changes. The device's existing data goes to the first named account to read it. Every client constructs these stores, so each must pass the account. Tizen told 2026-12-01, Android TV 2026-12-02 (with skip intro and credits, on Tom's word to it); the web and phone not yet.
- **Skip intro and credits** (Tizen, on Tom's word, 2026-12-01). Core's `activeSegment` and `segmentSkip` (`d096fc4`) over `catalogue.segments(mediaId)`; a skip is `coordinator.seek`. `segments` walks past a node older than the route (`fd3e8e3`, 404 uncharged); confirmed on the Samsung set 2026-12-02 with dunfaire (0.96.2) preferred. If every client fetches segments the same way, carrying them on the coordinator snapshot is the next step.
- **The `ByteUsage` cut breaks two compiles** (0.23.0, `41cbaab`; Tom, 2026-11-29: nullable, with `available`). The web (`StatusScreen.tsx:314,363-364,724-725`) and the phone (`app/status.tsx:120`) pass the figures to `formatBytes`; each must handle null and not show it as zero. The Android TV and Tizen status screens do not read them. Neither session was running on 2026-11-29 or 2026-12-02: tell each when one is.
- **0.95.3 and 0.95.4 to the web, phone and Android TV** (Tizen told 2026-11-29): see *Server changes* above.
- **Books on the phone.** No phone session was running when the contract was sent (2026-11-04); not confirmed told since.
- **Unknown kinds on Android TV.** Not confirmed that it skips `book`, `author` and `series`.
- **Server 0.93.4 on the web**, told 2026-11-06, unanswered here: a `completed` job may have failed files (`files_failed`), a failed file can be cancelled but not paused or resumed, the file's own error is not shown, `startup.data_storage_degraded` needs its own place since the startup panel hides at `phase: ready`, and a warning before clearing a job with failed files.

## With the server, or watching

- **A completed torrent job with failed files and `remove_after_ms`.** Whether it is swept unattended is not traced. The clear itself is settled (server 0.97.0, `409 failed_files_present`, core 0.23.0 `ClearOptions`, `clearFailedFiles`).
- **AC-3 audio-copy remux stall.** The server's; `delay_moov` is disproved as the cause. *(archive)*
- **A deleted direct-play session keeps streaming** (8 minutes on the TV set). The server's. *(archive)*
- **The Android TV freeze: cause unconfirmed.** Bounded at 48 s by `superviseRecovery`, so the next one leaves a `client_recovery_deadline` line. *(archive)*
- **Teardown has a ceiling no client can close**: process death sends nothing. The server's. *(archive)*
- **Error context**: the server is to state scope and alternative on every refusal; core already reads them where they come. *(archive)*
- **A backgrounded Android TV keeps polling**, and the platform probe has never run on a device. *(archive)*

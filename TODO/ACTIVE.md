# Active

Open work for `@machafoundation/core`, rationalised 2026-12-02. Read [HANDOVER.md](HANDOVER.md) first. Finished work goes to [COMPLETED.md](COMPLETED.md). The full record before the 2026-10-04 rewrite, with every investigation and measurement, is [archive/ACTIVE-to-2026-10-04.md](archive/ACTIVE-to-2026-10-04.md). An entry marked *(archive)* is carried from it as last recorded: read its archive entry and check the code before building on it, because some may have been overtaken.

Each item says who it waits on. "Tom" means a decision, "core" means core builds it, and a client or the server means evidence or a contract has to come from there first.

## Resume here (2026-12-24)

**Tom, 2026-12-22: "You may commit and push when you need to."** Commits and pushes to `develop` here no longer wait on a question. A release still does.

**The lead for a reaped source's replacement now has an estimate behind it** (2026-12-24): the time a create took on that node, recorded in `createOn`. Fakes only, never watched live. It leaves out carrying the first fragments, so it is short for a move to a node on a slow link: on 2026-09-23 such a figure gave 9.2 s where the race needed 14 to 20 s. A host's own `leadMs` still wins. A same-node replacement is not a cold link, so it should do better there; that is to be shown.

**The player contract is built** (2026-12-24, `COMPLETED.md`), on `develop` and in `dist`. The phone has two engines to put behind it; nothing real has run on it yet. Web, Android TV and Tizen TV (`TizenPlatform.ts:117`) will not compile against it until each renames `createPlayer()` to `playerFor(media)`, keeps its player instead of making one per call, destroys it itself, and passes the media to `prepare`.

Next, in order:
1. Tell web and Android TV of the contract when their sessions start. The phone and Tizen TV have been told `dist` is rebuilt, and are changing over.
2. Watch a replacement's lead live in the web client when its session starts, and tell web that a viewer who pauses *after* `play()` was given a lead is put at the new start (`handoverFallbackPositionMs` clamps to 0), which only the player can mend.
3. The rest of *Core to build or settle*, dropping what the code already does. Music library state is built and the artwork residues are closed (`COMPLETED.md`). Downloads are built too, and the phone has checked its types and tests against them; it adopts them after its launch work. In hand: the low register (below). Its coordinator entries (`08f2ffd`) and all those read and found real are done (`1954f43`, `f8d0029`, `970c02f`, and the body deadline). The playback calls with no limit are bounded too (2026-12-24, `COMPLETED.md`). The low register is finished. The five files lowest in coverage are done, and testing `hlsWalk` found two faults, mended (2026-12-24, `COMPLETED.md`). The paused-warmth fetch is mended too. The four next lowest files have been read (`src/platform`, `MachaCatalogueApi`, `MachaPlaybackFactsApi`, `MachaManageApi`); the facts file had a real fault, shared by three other calls, all mended. Coverage at `48da706`: statements 92.92%, branches 87.35%, functions 92.56%, lines 96.52%. `ClusterCatalogueApi` and `ClusterPlaybackFactsApi` have been read since, and the one fault found mended. `technicalSummary` and `books` have been read and had no fault; `PlaybackRuntime` had two, both in retry, mended (2026-12-25, `COMPLETED.md`). `MachaMediaApi` had no limit on held artwork, and `ClusterPlaybackResolver` closed an unused generation once only; both mended (2026-12-25, `COMPLETED.md`). In hand: `MachaPlaybackResolver` (84%), read once, nothing changed yet. To check, each a suspicion and not a finding: (a) `followStart` abandons a pending start on an abort or no progress, but not when a long-poll fails any other way (a dropped connection, a 5xx), so the node may go on preparing it; (b) a create accepted after its deadline is closed once, with no retry (at most 120 s of slot, `session_unused_idle_ms`); (c) the doc comment for `sessionAlive` sits over `read`. (d) comments in `ClusterPlaybackResolver.ts` (about 437) and `PlaybackCoordinator.ts` (about 371 and 462) give 30 minutes for a held slot; for a session that has never served a stream object it is 120 s, so see whether any core window for an unplayed standby is longer than that. Then: every kind of core background and loader work against law 2's new gate, that none may be starved; findings go in this plan first. `episodeNeighbours` and `musicPlaylist` had no fault; `playbackQueue` had one, mended (`COMPLETED.md`).

For Tom, not blocking: whether a change of audio track, height or container should pause as a mode switch does; whether core should remember a node's substituted transcode.

**Core matches the final 0.98.0 list contract** (`0175651`, `391a14b`, `310687a`, on `develop`; `../macha/docs/api.md` wins over this file). Tested on fakes only: the contract is built and not released, and nodes run 0.97.3. Left:
1. Run the cases of `CatalogueListApi.test.ts` against a real node. Macha will say when one runs 0.98.0.
2. Tell web and Android TV of the articles change as each session starts; Macha was told no web session is known here. Tell them of `orderedTitle` too.

**Whole lists and Home's pause: core's part is done** (2026-12-23), not released. Lists are mapped and sorted in slices (`3394a34`) and read in pages of 200 (`008a8ec`); A85 timings in `COMPLETED.md`. Home's pause at launch was the phone drawing its rails, not core: it began 1 ms after `home()` resolved. The phone mended it in its `f08c13b` (245-255 ms to 123-129, its figures). The other launch pauses are the phone's too. Its A85 runs a build of its `develop` `01174f5` on `dist` `008a8ec`, which is before `f08c13b`; Tom's S23 is on 0.14.1, with none of this.

With the clients:
- Phone: its sliced sort, launch fix and windowed Films, TV and Music grids are on its `develop`; nothing waits on core. It has `FakeCatalogueLists(count, kinds)` for measuring them (`ead6523`).
- Tizen TV: sliced sort wired, uncommitted until core is on npm; it will time its A to Z index and Search on a set.
- Android TV, when its session starts: also to pause with `requestIdleCallback` (`yieldToHost`, or its own `TimeSlices`), with a `timeout`.
- Law 2's new text is in core's docs (`COMPLETED.md`). `macha-client`'s copy is not core's to change and waits on its session. The phone's idle pauses have a `timeout` of 100 ms (its `27d90a6`, local; not yet measured on the A85). Core, not yet checked: every kind of background and loader work in core against the new gate (none may be starved).

Later, core: a view hint when a season, album or grid page opens. Macha asked for it (2026-12-22): core asks only for listed sizes, so the hint is what gets the others made. The route comes in its announcement.

`dist` is built from "Playback: an unused generation's close is retried" (2026-12-25, `dist:hash` `e3b9ae5d0bb4`), with the `refused` kind, the start-cost estimate, the player contract, the music library, downloads, the quality cap mend, the two standby mends, load and deadlines kept for every address of a node, the three mends of `f8d0029` and `970c02f`, and the body deadline. No device has a build with these.

Macha: Tom has said yes to `sort_title` following a title-only edit, in 0.98.0. A `PATCH` of `title` alone moves a `sort_title` that is empty or equal to the old title; a chosen one is kept. Written on Macha's `feature/stack-config` (`03e1f170`, with `docs/api.md`), on no live node; nothing for core to do. Nodes stay on 0.97.3 until the live inputs are done.

vitest 5 needs Node 22.12 or later to work on core; `engines` stays at 20, for those who use the package.

Decisions, with reasons:
- A small answer has one timeout for headers and body together; one that may hold a list has 30 s for its body (`LIST_BODY_TIMEOUT_MS`), a guess from a 1000-title page taken as 1 MB, since eight seconds would fail a long list still arriving on a slow link. A file has none, being any size, and ends only when its caller leaves.
- When every node is cooling, the one on the shorter cooldown step goes first, and the sticky one only among equals. Ignoring the preference altogether would let a Wi-Fi blip, which fails every probe together, move the session's node on a millisecond.
- A node's reported load ranks it for 60 s (`CAPACITY_MAX_AGE_MS`, a guess), six health cycles; then the axis abstains, and `capacity()` still answers with its time. Its stated deadlines do not expire: they are configuration, not a measurement.
- A quality cap on a remux makes it a transcode only when the node would refuse it: a bitrate cap, or a height below the source's. With the height not known the remux stands, since a recovery restates such a pair from a session the node accepted, and a re-encode would cost quality for nothing.
- A cap that turns a copy into a transcode mid-play does not pause as a mode switch does. That is Tom's open question, and his ruling was about modes.
- Core takes the download list and queue, not the web's read-ahead (Tom, 2026-12-24: "Downloads only"): whole files on disk with a saved list, and 96 MB in memory in a worker that does not load core, share almost no logic.
- Downloads are per device, not per account, as the files are (mine; the phone had it so).
- Bytes so far are not saved, only kept live: an interrupted download starts again from nothing, so a saved count would describe a file that is gone.
- A 429 or a missing session holds the queue as an unreachable cluster does, with the reason in the snapshot. Otherwise one full node fails every queued title in turn.
- A start's cost is the time its create took, and only creates count: a replacement is always a create, planning included, and a PATCH may start nothing. A create stating no production is not a sample. The media is never asked (Tom, 2026-09-23).
- With no recent sample the last old one is used. A session is reaped only after an idle window as long as the 30 minute evidence limit, so its replacement would otherwise never have one.
- `playerFor`, not `createPlayer` called more often: web and Android TV make a new engine on each call, so the old name would have leaked one per title without a word. The rename fails their build instead. The platform makes the players, so it destroys them (the IoC rule on lifecycles).
- One player per request from the platform, not one routing `Player` per host: `holdsThroughLead` and `needsProducedSource` belong to an engine, and an idle engine's events cannot leak.
- A node that answered with any status is never `transport`. The kind is corrected in core, not guarded in each client, since the web and the phone both read it.
- A replacement's lead never passes the buffer left less `REPLACEMENT_JOIN_MARGIN_MS` (2 s, a guess): a dead source fetches nothing, so a later start would never be reached. A lead cut short this way still gives the node most of its start time.
- No lead for a paused viewer, whoever asks, a host's own `leadMs` included: the old picture never plays up to the new start, so it is a skip forward. One who pauses while it is being made is asked for again at their own position.
- `WHOLE_LIST_PAGE` stays 200, from the A85's timings: 100 makes the longest task little shorter and tracks half as slow again; 500 makes tracks about 1 to 1.5 s quicker and the task about 10 ms longer, and Tom's ruling puts the thread first.
- Whole lists are paged in `MachaCatalogueApi`, not sliced after the parse: the parse is one task whatever follows it, and on tracks it alone is 80 ms. Lists under a parent, author or series stay one call, being short.
- `MachaMediaApi` requires its `TimeSlices`, second, with no default: a default would be a second budget nobody sees, and a client that forgot it would freeze quietly.
- `MediaSort` holds a comparison, not an `order` function, so the plain and the sliced sort follow the same rules. Hard cut: no client called `order`.
- A title's sort key is worked out when a comparison first needs it, so `recent` never pays for one and `year` only on ties.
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

**Waiting on Macha:** a node with the list routes and the artwork sizes. Both ship together, after 0.97.3 and before 0.98.0. Nothing of the sizes is built there yet, so names may move.
**Open questions:** none. A release needs Tom's own word.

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

The phone found media lists slow and freezing: `MachaMediaApi` lists whole kinds (`albums()` also lists artists, `tracks()` lists tracks, albums and artists, `home()` lists every film, show, album and artist). The contract is final and built (Macha, 2026-12-24): `../macha/docs/api.md`. **No node serves any of this yet**, so nothing here can be checked live.

The contract:
- **List:** `GET catalogue/items?type=&sort=title|year|added` (leading `-` for descending) `&title_prefix=&title_from=&limit=&cursor=`, answering `total` and `next_cursor`. `title_from` starts a title-sorted list at a title (the A-Z strip); any other sort is `400 bad_query`. `limit` at most 1000, `title_prefix` 256 bytes.
- **Children:** `parent`, `author` or `series` narrows a list. `sort=number` is season, disc, episode, track, or a book's index under `series`; it needs `parent` or `series`. No number goes last, a missing disc is disc 1, season 0 is first. Without `sort`: `year` for an artist's children and an author's books, `number` for any other set, `title` elsewhere. An author's books by `year` are coarser than core's order by publication date.
- **By id:** `GET catalogue/items?ids=a&ids=b&limit=`, up to 100, full entries in the order asked, an unknown id left out. `limit` may be left out; under the number of ids it is `400 bad_limit`. Any other parameter is `400 bad_query`.
- **Names:** `ancestors: [{id, kind, title, year}]`, nearest first, at most 4; a book's authors and series as `references: [{id, kind, title}]`. A track's `effective_artwork` already falls back to its album's.
- **Shards:** `GET catalogue/shards` gives `root`, 64 `{index, id}` (`id` is `null` for a shard that holds nothing) and `articles`, to a `media_viewer`. `GET catalogue/shards/<id>` (SHA-256, immutable) gives entries without availability or artwork URLs, with `added_ns`. A superseded id is `404 stale_shard`: read the list again.
- **Order:** `sort_title` less a leading article, ICU, numeric; no year goes last both ways; ties by `sort_title`, then id.
- **Cursors:** `400 stale_cursor` (other articles, or another ICU version) restarts the list; `400 bad_cursor` is an error.
- **Size** (Macha, live-a, 2026-12-22): 12,456 items, 16.9 MB of JSON, 3.4 MB gzipped.
- An older node pages by id and sends no `total`; core reads that as too old and asks the next.

Decided:
- **In-title filter** (Tom, via Macha, 2026-12-22): "anywhere in the title", run by core over its cached shards. The server has no contains filter.
- **Articles** (Tom, asked here, 2026-12-22): the server's admin-set list replaces `IGNORED_TITLE_WORDS` everywhere: in-memory order, the A-Z key and the leading word dropped from a search. The fixed list is deleted; with no list read, or a server without one, no words are skipped. Offline, a client may save the last list it was given and pass that (core, 2026-12-22: the phone asked for a built-in default, which Tom's ruling excludes). Until a node sends a list, "The Matrix" files under T on every client that takes the cut.
- **Additive first** (core, 2026-12-22): `movies()`, `home()` and the rest stay until a node serves the routes and the clients have switched, because the clients link to core's `dist` and no node serves the routes yet.
- **Interfaces of their own** (core, 2026-12-22): `CatalogueListApi` and `MachaMediaListApi`, rather than more methods on `CatalogueApi` and `MediaApi`. The clients' typed fakes keep compiling, and a consumer depends only on what it uses.
- **`stale_cursor` and `bad_cursor` pass to another node first, uncharged** (core, 2026-12-22): in a rolling upgrade another node may still accept the cursor. If none does, the most useful refusal is thrown, stale first.
- **`catalogueSortFor(key)`** (core, 2026-12-23, asked by Tizen TV): the order to page a list in for a `MediaSortKey`, so no client writes its own map. None for `relevance`.
- **`ids` goes with `limit` set to their number** (core, 2026-12-24; Macha allowed it the same day): a node before 0.98.0 ignores `ids`, and without a limit would answer its whole catalogue.
- **Refusals come in two shapes** (Macha, 2026-12-24): `{error: code, message}` from the catalogue routes, `{status, error: {code, message}}` from the page reader they share (`bad_limit`, a malformed cursor). Core reads both, pinned by tests. Macha may make them one, and will say first.
- **A whole list starts again on `stale_cursor`, at most three times, and keeps an id once** (core, 2026-12-24): lists page by title now, so new articles or a new title can move items between pages.
- **`recent` is by `added_ns`** (core, 2026-12-24), as the server's `-added`, and by `updated_ns` only where a node does not send it. So a re-catalogued title no longer moves to the top of a whole list.
- **Whole lists order and letter by `sort_title` too** (core, 2026-12-24), as the server's pages and the shard cache do. `MediaSummary.sortTitle` is there only where it differs from `title`, which in the server source read here takes a hand edit; `orderedTitle(item)` picks. Saved titles drop it. A client that letters or orders items itself must pass `orderedTitle(item)`: Tizen TV `useAlphabetIndex.ts:44`, phone `offlineLibrary.ts` (told). Before server 0.98.0 an edit that sends `title` alone leaves the old `sort_title`, so the title stays filed under its old name; from 0.98.0 the server moves one that was empty or equal to the old title. Until the nodes run it, a client that renames a title sends both fields.
- **Ties** (Macha, 2026-12-23): in `-year` and `-added` they stay in ascending title order, then id; only `-title` reverses fully. As core and its fake have it.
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
- **A change made mid-play other than a mode switch** (audio track, height, container, or core's own change) is asked for at the position when the request leaves, while the viewer plays on. The mode switch that was measured (11.5 s) no longer has the fault: core pauses at the press until the new source presents (`3d81053`). Read in `drainMutations`, not measured for the others. Whether they should pause too is Tom's: his ruling of 2026-10-07 was about modes. *(archive)*
- **Whether to remember that a node substituted a transcode for a remux.** Core reports it (`modeHonoured`, since 0.18.0) and asks for the remux again at each recovery. Remembering would pin one node's view of one title, so it is not built without deciding that. *(archive)*
- **Speaker layout** is not a concept core has; the Android TV client is to interpret its own measurement first. *(archive)*
- **The phone changes over to core's `MusicLibraryStore` and `MusicPlayCounter`** (built 2026-12-24, see COMPLETED, and in `dist`; phone). It must go on loading `macha.musicLibrary.v1.` at startup until each device has run it once.
- **The phone changes over to core's `DownloadStore` and `DownloadQueue`** (built 2026-12-24, see COMPLETED, and in `dist`; phone). Fakes only: no real transfer has run through it. It must go on loading `macha.downloads.v1.` at startup until each device has run it once.
- **The low-priority register**, checked against the code, only coverage left (2026-12-24; its own text and line numbers are of September). *(archive: "Low: the register", "Coverage")*
  - Settled, nothing to do: a catalogue that is not ready no longer cools the node (`catalogue_unavailable` is uncharged, `83c53e9`); the health probe does not rely on `no-store` (its URL is unique); `dolby_vision_profile: 0` never arrives, as the server sends the field only when it is not zero (`playback.cpp:645`, and its `streaming.md`). The 8 s transcode standby window is deliberate, with its reason at the constant, so the web's note that core "has to widen" it is out of date.
  - Still there: `MusicPlaylistStore` is superseded, but the web's `useMusicController.ts` uses it, so it goes when the web has moved.
  - The cooldown ladder's first step (0.5 s against a 10 s probe) stays, judged 2026-12-24 by reading. After a cooldown the failure count still ranks the node behind any clean one, and a failed request clears its preferred place. Only a failed *probe* of the preferred node lets it lead again after 0.5 s; that costs one attempt (8 s at most for an API read) before a request demotes it, and a longer step would let one lost probe move the session's node.
  - Read 2026-12-24 and dropped, so not to be read again: `no-store` alone in the manage and other calls (the server sends no `Last-Modified`, `Expires` or `max-age` on those answers, so a cache has nothing to reuse them by); abort signals on the acquisition and manage calls (each has its own limit, and no client has asked to cancel one); the `macha-client-bandwidth:` key (already adopted into `macha.core.` on read); `ARTWORK_ENDPOINT_TIMEOUT_MS` equal to the inner limit (either one ends the attempt and the next node is asked).
  - To tell every client with its next news: a proxy's page or a broken-off body is now a failure (next node asked, then an error), where facts said "no files", server status said "playback available", cluster status gave `undefined` and sign-out said done.
  - To tell Tizen TV with the 0.98.0 news, as it uses both: `preflightHlsSource` now ends when a body stalls, and the keep-warm of a paused remux survives a fetch that hangs. Android TV, when its session starts: a readiness probe that runs out of time says so in `detail`. Both are in `dist`, on no device.
  - Coverage measured 2026-12-24 at `48da706`, 1901 tests: the figures and the next files are under *Resume here*. Read for faults, not for the figure.

## With the clients

- **Artwork on the two TV clients** (read 2026-12-24). Neither `LazyArtwork` passes a width to `artworkUrls`, calls `noteArtworkLoaded`, or uses the hedge, so each fetches originals and waits out a silent node. The sizes matter once a node lists them (0.98.0). To tell Android TV when its session starts, and Tizen TV with the 0.98.0 news.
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

# Completed

Finished work, newest first, with the version it shipped in. Items arrive here from [ACTIVE.md](ACTIVE.md).

This is a record of what was done and what it cost to find. [HISTORY.md](../HISTORY.md) is the same story arranged by decision rather than by date, and is the better read if you want to know *why* rather than *when*.

Anything reverted or retracted stays here, marked, because knowing what was tried and abandoned is the half that otherwise disappears. That includes findings investigated and dismissed: a defect someone has already disproved is worth exactly as much as one someone has fixed, and costs the same to rediscover.

---

## Two things read and left as they are (2026-12-25)

- `prepareOn` takes another address of the node already serving. **Decision:** left so, because another address is another path, and a viewer may choose it for that. Its comment now says address, not node.
- A start's long-poll that times out is logged as the error `http-failed`. **Decision:** left so, because the limit is the node's own hold plus the transport allowance, so the node has missed an answer.

## A download holds when the device will not save its record (2026-12-25)

A store write that threw inside `DownloadQueue.run` was an unhandled rejection and left the download shown as under way. The queue now holds with the new `held: 'storage'`, clears up the partial file, and goes on at `resume()`, or when something is queued or retried. **Decision:** no retry of its own, because a full device does not clear by waiting and each attempt may fetch the whole film. A record left at `downloading` with no download under way is taken up again. `enqueue`, `resume` and `retry` still throw to the caller when their own write is refused. Also, `stop` no longer throws on a session id whose node part cannot be decoded. Four tests, each red first; suite 1927 in 98 files, build exit 0. Fakes only.

## A download asks again when the cluster had no room (2026-12-25)

Found by checking core against law 2's new gate. `DownloadQueue` held on a 429 until the host called `resume`, and none of the host's cues for that (a session, a node back, the app active) happens when a slot frees, so with the app left open a download waited for ever behind viewers. A `busy` hold now asks again every minute; `unreachable` and `signed-out` still wait for their cue. The timer is handed in: `after(ms, run)`, a new required dependency. Two tests, each seen red first. The rest passed when read: `TimeSlices` and `CatalogueShardCache`, artwork (every request goes out at once), facts (read when a host asks), logging and saved state (nothing is put off). Gate: 1923 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## A start survives a long-poll that is cut off (2026-12-25)

`MachaPlaybackResolver.followStart` said a long-poll cut by a hop nobody can see must not read as a failed start, and then failed the start on a dropped connection or a proxy's 504. It asks again once now; two in a row end the start, so a node that has gone is still left at once. A start or change ended by an error is also dropped on the node, which it was only on an abort or when progress stopped, and the failover does not wait for that request. A 404 sends none. Four tests seen red first, and one guard that was already green (the 404). Read and left: a create accepted after its deadline is closed once with no retry, as the node drops an unused session after 120 s itself; core holds an unplayed standby for 8 to 30 s, inside that. Gate: 1921 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## An unused generation's close is retried (2026-12-25)

`ClusterPlaybackResolver` gave one close, and no more, to a generation admitted after the deadline and to a standby or move that came back in another mode. If that one was lost, the node held the session, and on a one-slot node its only transcode, until the node dropped it as never used (`session_unused_idle_ms`, 120 s by default; the 30 minutes of `session_idle_ms` is for a session that has served something). All three now go through the ladder a failed session's close has: five attempts, then again when that node next answers. A lost close of an unused generation is no longer counted against the node. Three new tests, each seen red first. Two doc comments that sat over the wrong methods are back over `prepareOn` and `sessionAlive`. Read and left: a prepared alternate that `failover` turns down is closed by the coordinator's expiry timer. Gate: 1916 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## Artwork held in memory has a limit (2026-12-25)

`MachaMediaApi.artwork` kept every image it ever fetched, originals at that, until the app closed; the web and Tizen TV clients call it. It now holds 32 MB (a guess, and a constructor option), letting the image not seen for longest go first, and keeps the newest even when it is larger than the limit alone. The rest of the file was read and left: an artwork request in flight when `invalidateArtwork` is called stands, since it is normally the fresh fetch after another view's bad decode. Three new tests, two seen red first. Gate: 1913 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## Law 2 has the server's new text (2026-12-25)

`docs/principles-and-laws.md` carries macha `48cfc014`: background work always has a share, and the loader yields only down to its own. The classes of work are now set out in the client's terms, and `yieldToHost` advises a `timeout` on `requestIdleCallback`; the phone has added one to its two. Commit `f9684fb`; gate: 1910 tests and build.

## The queue index names an item in the list as given (2026-12-25)

`PlaybackQueueStore.replace` and `setItems` drop what cannot be played, then applied the caller's index to what was left, so an unplayable item ahead of the chosen one started a later track, and an edit lost the playing item's position. The index is now carried across the drop; where it names a dropped item, the next playable one is used. A client that filters its own list first sees no change. Three new tests, two seen red first. Gate: 1910 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## A retry keeps what was asked for (2026-12-25)

Two faults in `PlaybackRuntime`, found by reading it for its unrun branches.

- `retry` took its preferences from the failed session alone, so a start that failed before it had one (every node busy, say) was retried without the version, height or audio track the viewer had asked for. With no session it now uses what the latest `play` was given.
- `request.paused` stayed on the failed request, so a title opened paused was retried paused though the viewer had pressed Play, before the failure or on the failure screen. It is now dropped in both cases. A retry nobody pressed Play for still opens paused.

Five new tests: three seen red first, two that guard what was already right. Gate: 1907 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## A caller that leaves a keyframe read is let go (2026-12-24)

`ClusterCatalogueApi.keyframes` shares one request between callers and looked at a caller's signal only on entry, so one that left waited until the node answered or timed out. It now gets its abort at once; the request goes on for the others and for the cache. One new test, seen red first. Gate: 1902 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## A success that is not the node's is a failure (2026-12-24)

Four calls read a 200 that was not JSON (a proxy or sign-in page), or a body that broke off, as an answer: playback facts said the item had no files, the server status said playback was available, the cluster status gave `undefined`, and signing out reported done though no node had revoked anything. Each now fails, so the next node is asked. Facts also refuse an envelope with no `media`, which the server never sends (`docs/streaming.md`: when no file can be reported the request fails), drop a malformed entry or stream, and treat a gateway's own failure as an unreachable server. A sign-out counts on a 204, which is what the node sends (`session_api.cpp`), or on a JSON success.

Read and left alone: `platformSurface.ts` (its unrun branches are reports for hosts with parts missing), `MachaCatalogueApi` (a `PUT` sends artwork with core's absolute `url`, which the node ignores) and `MachaManageApi`. Ten new tests, all seen red first. Gate: 1901 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## A paused remux stays warm though a fetch hangs (2026-12-24)

For Tizen TV, the one client that asks for it. The next tick was set only when the playlist fetch ended, so one that hung stopped the keep-warm for the rest of the pause, and the node reclaimed the pipeline the player cannot recover from losing. The next tick is now set before the fetch, and the fetch has 8 s at most, or the interval if shorter, headers and body. `cache: 'no-store'` stays there: only React Native rewrites a signed URL for it, and no React Native client turns this on. Two new tests, both seen red first. Gate: 1891 tests in 98 files, type check, no-DOM check and build. Fakes only; no device has it.

## The HLS walk has a limit on every body, and the coverage gaps (2026-12-24)

Testing the files lowest in coverage found two faults in `hlsWalk.ts`, which both TV clients use. No device has the mend.

- **A body that stopped arriving held the walk for ever.** The limit and the caller's signal were both dropped at the headers, so a playlist or a fragment that stalled kept a preflight or a readiness probe waiting, and the caller could not leave. The body now has the walk's own limit again from the headers (8 s, or the node's hold plus 2 s): its own time, because a node may spend the first on its hold. A stalled answer is `false` from the preflight and `unavailable` from readiness, whose detail now says which address ran out of time.
- **A fragment that broke off left an unhandled rejection**, from cancelling a reader whose stream had failed.

The bounding is `fetchWithTimeout`'s, split out as `boundedFetch`: the walk must not have a host's own error reworded, nor report the cluster unreachable. Four tests of the stalls and one of the rejection were each seen red first. The other tests describe what the code already did, so were not seen red: the standard's own examples for `resolveUrl`, `Retry-After` as a date, every acquisition change sent once to one node, `statusOf` failing over and not blaming a node for a 403, the conversion wait's bounds, `isSignedIn` and `hasRole`. Gate: 1889 tests in 98 files, type check, no-DOM check and build. Fakes only.

## A refused file or artwork has a limit on its body (2026-12-24)

A file's body has no limit, and that covered a refusal's body too, so an error that stopped arriving held the call until the caller left. An answer that is not `ok` now has 8 s for its body in `fetchWithTimeout`, since it is a message and never the file. Two new tests, both seen red first. Gate: 1826 tests in 97 files, type check, no-DOM check and build. Fakes only; no device has it.

## Playback calls: every one has a limit (2026-12-24)

Read and found real: a node that never answers could hold a `start=async` create, a change, a close, an abandoned start and a facts lookup for ever, so a start or failover never reached the next node.

- **Create (`start=async`) and change:** the wait for the node's first answer is `generationAttemptBudgetMs`, its stated startup time and 4 s. What follows an acceptance is still judged by progress alone, since an elapsed limit over a whole start gave up on slow nodes that were working. Only the wait ends, as for a blocking create: a create accepted late is closed, and a change accepted late is dropped (`DELETE .../pending`) unless a newer change has been asked of that session.
- **Closes:** 8 s (`DEFAULT_REQUEST_TIMEOUT_MS`), so the failed-session ladder can try again.
- **`read`, `sessionAlive` and the long-poll:** the same figures as before, now kept by core even where the platform ignores the abort signal.
- **Facts:** 24 s a node (`FACTS_TIMEOUT_MS`), one file's default probe and transport. **A guess:** a node probes an item's files in turn, does not state its probe time, and the lookup does not know the file count, so an item with several slow files can outlast it. The next node is then asked. A walk that ends in a timeout is not retried, because a start is waiting on it.

12 new tests, 11 in `answerDeadlines.test.ts`: ten seen red without the change; the late answer to an older change, and the facts walk that is not retried, each seen red with its guard taken out. Gate: 1824 tests in 97 files, type check, no-DOM check and build. Fakes only; no device has it.

## A deadline for bodies (2026-12-24)

`fetchWithTimeout` stopped its timer, and stopped hearing the caller's abort, when the headers arrived, and every API read its body afterwards. A node that stalled mid-body left the call waiting for ever with no failover, the session mint included, and leaving a page did not stop a book that was downloading.

- It now takes a `read` function and bounds that too, and it ends the call itself where the platform ignores the signal. A body that runs out of time throws `MachaRequestTimeoutError`, so it fails over as a silent node does.
- One timeout covers the whole of a small answer (session, status, server, users). Catalogue, manage and acquisition answers have 30 s for the body. Files and artwork have no limit but the caller's.
- **Breaking, in 0.24.0:** the signature of `fetchWithTimeout`, which is exported. No client calls it (searched in all four).

13 new tests, 12 seen red first; the acquisition case first failed on a wrong method name in the test, and was not run red again once that was corrected. An older artwork test expected a cancelled call to succeed when the platform answered anyway; it now expects the cancellation. Gate: 1812 tests in 96 files, type check, no-DOM check and build. Fakes only.

## Order while every node cools, one URL normaliser, and the connection check's URL (2026-12-24)

- With every node cooling, the sticky one was walked first however long it had been failing. Cooling nodes now rank by cooldown step before the preference. A blip that fails every probe together still leaves the sticky node first.
- **Breaking, in 0.24.0:** `normalizeUrl` and `normalizeUrls` are gone; they were the same code as `normalizeBaseUrl` and `normalizeConnectionEndpoints`. No client used either; the web uses the second of the kept ones.
- `checkEndpointConfiguration` asked the bare health URL, and the server puts no `Cache-Control` on that answer. It now uses the health cycle's never-repeated URL (`src/api/probeUrl.ts`).

3 new tests: two seen red first, and the blip test, green before and after, holding the order as it was. Gate: 1799 tests in 95 files, type check, no-DOM check and build. Fakes only.

## A proxy's 5xx in the health cycle (2026-12-24)

The health cycle counted any HTTP answer as the cluster answering, so with every node gone behind a proxy the outage was never reported, and one already reported was cleared. A probe answered 5xx now reads the body, inside the request's own deadline, and applies `isGatewayConnectionFailure`: 502 and 504, or a 500 or 503 with no JSON, are no answer from Macha. A node's own 503 while starting is always JSON (`health_response` in the server, read 2026-12-24) and still counts as an answer. Either way the node is charged a failed probe, as before.

7 new tests: 6 seen red first, the starting node green before and after. The deadline was then broken once, and its test failed. Three older fakes gave a node's 503 no body, which no node sends; corrected. Gate: 1796 tests in 95 files, type check, no-DOM check and build. Fakes only.

## A node's load and deadlines, for every address it has (2026-12-24)

Two register entries in the cluster code, both real.

- Load and playback deadlines were kept only under the address the node advertises. A node configured by a LAN address was never ranked on load, and its deadlines fell back to the published floor. The health cycle now records them for every endpoint with that node's id (`EndpointRegistry.nodeEndpointIds`). An endpoint has its id once it has been asked to name itself, so the first cycle may miss it.
- So a start on a node used by its LAN address now asks with `start=async` where the node supports it, as one by its advertised name already did.
- Load never expired, and was dated by a duration clock. The registry now dates both records itself, and load older than `CAPACITY_MAX_AGE_MS` no longer ranks. `recordCapacity` and `recordPlaybackBudgets` take no `observedAt`; no client calls either.

2 new tests, both seen red first. Gate: 1789 tests in 95 files, type check, no-DOM check and build. Fakes only.

## Standbys during a failover, and after their preflight (2026-12-24)

Two register entries in `PlaybackCoordinator`, both real.

- A degradation that arrived while a failover was in flight prepared another standby, on a third node. `degradeOnEndpointEvidence` now returns before it promotes or prepares anything while `failoverPromise` is set.
- A standby whose source was replaced during its preflight was still kept. `prepareAlternate` now asks again after the preflight whether it is superseded, and stops the standby if so.
- Two more entries needed nothing: `FakePlayer.setVolume` records its level (`volumeCalls`), and `snapshot.instruction` follows a viewer's mode change (`update()` calls `reportViewerChoice`).

2 new tests, both seen red first for the expected reason. Gate: 1787 tests in 95 files, type check, no-DOM check and build. Fakes only.

## A quality cap picked during Direct Play or a remux (2026-12-24)

The web and Tizen TV pickers, on a node that lists only heights, send `{ maxHeight: 720 }` with no mode. Core sent it as it was, and by `playback.cpp:531-594` the node refuses it while a copy plays. Read, not run against a node.

- `reconcileQualityCaps` now takes what is playing and the source's height, and is applied to PATCHes (`drainMutations`, `preparePlaybackPatch`) and to a start with facts, as well as in the resolver. The change names its container and streams, and the snapshot reports a transcode, or the copy again if the node refuses.
- A remux it changes becomes a transcode that copies the audio. It used to stay `mode: remux` with `video: transcode`, which the node always refuses, and a test had pinned that.
- The register's note ("it should become a transcode") was too wide: a height cap the source already meets is legal on a remux.

12 new tests and one corrected, 8 seen red first; ten rules broken one at a time, all caught after three assertions were added. Gate: 1785 tests in 95 files, type check, no-DOM check and build.

## Downloads in core (2026-12-24)

The phone's download list and queue, reworked (Tom: "Downloads only"). Shape agreed with the phone. `DownloadStore(clientId, storage, now)` holds the records; `DownloadQueue` fetches, over the host's `DownloadFiles` (fetch, list, remove), the facts, the session calls and a clock, all handed in.

- One row per record and an index. The phone's single `macha.downloads.v1.<clientId>` is moved in on first read, and the key registry now claims that prefix.
- A file no record names is deleted once per queue, before the first download. If any record, index or old row cannot be read, or the host cannot name its other files, nothing is deleted.
- Mended against the phone's own: the file fetched is recorded (`fileId`), apart from the key; an unreachable cluster, a 429 or no session holds the queue instead of failing every item; every path that does not finish removes its partial; the queue keeps the order asked for; `fetch` must reject a response that is not a success, which the phone's media transfer does not check.
- A broken transfer does not say whether the connection went, so the queue asks the cluster for the facts again: no answer holds, an answer fails the title as `transfer`.
- Failures are a kind (`not-playable`, `session` with the server's code, `transfer`, `unknown`), never words.
- `AbortSignal.throwIfAborted` is not used: the no-DOM type check has no such method, so a host may not.
- `ParsedRow` moved out of `musicLibrary.ts` to be shared.

35 new tests, written first and seen to fail for want of the modules; then 20 rules broken one at a time. Three survived at first: one guard was redundant and went, two tests were tightened. Gate: 1773 tests in 95 files, type check, no-DOM check and build. Fakes only; no real transfer.

## Artwork residues: nothing for core (checked 2026-12-24, nothing changed)

- **A ref with no `url`, and an expired signed link.** Both leave only sources that need the session's token. Read in all four clients: the phone and Android TV send the header, and the web and Tizen TV fetch the bytes through `MediaApi.artwork`. So a saved playlist's old link still ends in a picture while a node answers. Read, not run, except that Tizen TV records the expired case as measured on its set.
- **The Blob path does not teach the host preference.** Left as it is, for the reason in the code: it fetches a different URL, so it says nothing of what the platform's cache holds.

## Music library state in core (2026-12-24)

Favourites, play counts and recently played, from the phone's own store (Tom, 2026-09-13: "the core should handle this"). Shape agreed with the phone.

- `MusicLibraryStore(clientId, account, storage, now)`, per account. Storage and clock are required, not defaulted: the older stores default them to the host, which the IoC rule forbids.
- It adopts the phone's `macha.musicLibrary.v1.<clientId>` for the first named account. The key registry now claims that prefix.
- Two rows, so a long list of favourites cannot stop a play being recorded. A favourite past the row limit throws `MachaSavedRowLimitError`.
- Play records kept: the 200 most played, and the 5,000 most recently played of the rest. By recency alone, a track played 200 times last year would leave "Most played" (the phone's point).
- Recently played is read from the play records.
- Tracks only. The phone counted films and episodes too, unintended; those it already counted are carried over, since an id does not say its kind, and `orderByIds` drops them from a list of tracks.
- `MusicPlayCounter`: 20 s actually played, once per start. The phone compared the position, so a resume counted at once, and a track on repeat-one counted once in all.

The first red was only the missing module, so 16 rules were then broken one at a time, and each turned a test red. Full suite 1739 tests in 93 files, typecheck and `lint:platform` pass. Fakes only; no device has run it.

## `look_ahead_ms` after a node's reload: no fix wanted in core (checked 2026-12-24, nothing changed)

The archive proposed keeping the old `lookAheadMs` across a same-generation PATCH, because a running generation's gate is fixed when it is made while the node reports its live configuration. But core's one use of the figure is `leadTimeMs`, which times a replacement: a new generation, made from the live configuration. The live figure is the right one there, and the proposed fix would have kept a stale one. That a node misreports its running generation is the server's.

## Two archived ideas dropped (decided 2026-12-24, nothing changed)

- **Naming a forgotten `recordTransferByUrl` in the throughput warning.** The warning is given once, at the first ranking that falls to configuration order, which is before any transfer could have been recorded. It cannot tell a host that forgot from one that has just started. Its docblock already states the duty.
- **Probing a standby before promoting it.** From server 0.97.0 a reclaimed pipeline restarts on a fragment request instead of answering 404 (nodes run 0.97.3). The probe would only foretell a cold start, and the alternative, a new session, is a cold start too. Read, not measured.

## The player contract: a player for each request (2026-12-24)

Tom ruled on 2026-12-22 that the phone adopts `PlaybackCoordinator`; the shape was agreed with it on 2026-12-24.

- `Platform.playerFor(media)` replaces `createPlayer()`. The runtime asks once per request, after the old title is closed and its player stopped. A different player gets the attached host and the last volume, and the old one is unbound; the same player is left alone.
- `Player.detach()` is gone: the platform makes its players and destroys them. `dispose()` stops and unbinds.
- `Player.needsNoSurface`: no wait for a host, and none handed over.
- `prepare(media, profile)` prepares the player that would play the media.
- A throw from `playerFor` fails the request in view.

The first red was only the missing method, so nine rules were then broken one at a time, and each turned a test red. Full suite 1720 tests in 92 files, typecheck and `lint:platform` pass. Fakes only.

## Core measures what a start costs (2026-12-24)

`createOn` records how long a create took, when the node states it has produced something, and `startCostEstimate` reads it. Past the 30 minute limit the last sample still stands. Two tests seen red (no estimate after a 4 s create; none past the limit), two guards on creates that say nothing. Full suite, typecheck and `lint:platform` all exit 0. Fakes only.

## Two archived faults found already mended (checked 2026-12-24, nothing changed)

- **The 5.2 s stall at `source-activate`.** Core defers the swap (Tom, 2026-09-17) and the web prepares the replacement on a second element. The web watched a reaped session cut over with 1,257 samples at 100 ms and no stall (its `TODO/COMPLETED.md`). A player that cannot hold two sources still empties its buffer.
- **The 5 s preflight budget.** The web raised it to 25 s, derived from the node's startup and segment holds.

## A refused write is not a lost connection (2026-12-24, on `develop`, not released)

`endpointFailure` filed every status it had no name for (400, 401, 403, 409, 422) as `transport`, and `unreachableEndpointFailure` reads that as "nothing answered". A write is terminal on one node, so its refusal comes out wrapped, and a refused one read as a lost connection. `EndpointFailureKind` now has `refused` for them. The phone had guarded against it in `isUnreachable` and reported it; the web's `viewerErrorText` has no guard, so by reading it shows "server unreachable" there when the server gave no sentence of its own. Both are mended by core alone.

Two tests, the refusal one red first. Gate: 1710 tests in 92 files, typecheck, `lint:platform`. Fakes only; `dist` not yet rebuilt.

## The documented setup names only options the host has (2026-12-24, `3a974d1`)

The README, `docs/async-storage.md` and `docs/examples/headless.mjs` passed `ephemeralStorage`, which `MachaHost` no longer has, so the README's setup did not compile. They describe `secureStorage` instead. The README's block was typechecked against `src`; the example was loaded, not run against a node.

## A reaped source's replacement starts ahead of the viewer (2026-12-24, on `develop`, not released)

It was asked for at the viewer's position with up to 26 s of buffer left, so the node had all of that to encode before the viewer could join. It is now asked for ahead, by the lead a move to that node would get, for a player with `holdsThroughLead` only, and never past the buffer left less 2 s. No lead for a seek, without an estimate, in direct play or past the title's end. If the viewer moves while it is being made, they are not held for it.

Found on the way, in moves too: a paused viewer was given a lead, and since the old picture never plays up to the new start, that was a skip forward of the whole lead. No lead is given while paused, and one who pauses while it is being made is asked for again at their own position.

The web's hold was read (`leadJoinStep` in its `WebPlatform.ts`): it cuts to the new start if the old picture stalls, which `writing-a-player.md` now asks of every such host.

Eleven tests: five red before the code, and four guards on what must not change shown red by breaking each rule in a copy; the other two (no hold, no estimate) rest on the rule moves already have. Gate: 1708 tests in 92 files, typecheck, `lint:platform`; build and `dist:check` in a copy, as the phone was building through the link. Fakes only; no lead has been watched live on this path.

**Correction, same day: the lead is never given in a real client.** It needs `startCostEstimate`, which nothing but the tests feeds. The fakes supplied an estimate, so the tests could not show it. The pause rule stands. See `ACTIVE.md`.

## The fake catalogue answers any kind (2026-12-24, on `develop`, not released)

`new FakeCatalogueLists(count, kinds)`: `count` titles of each kind given, films alone by default, so the phone can measure TV and Music at 50,000. Ids are now `<kind>-<position>`. It still has no sets (`parent`, `author`, `series`).

Gate: 1697 tests in 92 files, typecheck, `lint:platform`, build, `dist:check`. Fakes only.

## Whole lists filed as the server files them (2026-12-24, on `develop`, not released)

A title whose `sort_title` was edited sat in one place in a paged list and in another in a whole one. `MediaSummary.sortTitle` now carries it where it differs from `title`, and `orderedTitle(item)` gives the one to order and letter by. The media sorts, `sortMediaByIndexedTitle`, `availableAlphabetKeys` and the two book orders use it. Saved titles drop it. No signature changed.

A test's fixture gave items a `sort_title` that was not their title, which the server does not; mended. The 60,000-pair collator test has 60 s, since it passed its 5 s on a Mac under heavy load.

Gate: 1696 tests in 92 files, typecheck, `lint:platform`, build, `dist:check`. Fakes only.

## Core against the final 0.98.0 list contract (2026-12-24, `0175651` and the commit after it, not released)

Found by reading core against `../macha/docs/api.md`; two of them would have broken on the first 0.98.0 node:
- Named items went as `ids=a,b` with a `limit`; the server takes `ids=a&ids=b`, and beside it only a `limit` of at least their number (allowed the same day, at core's request).
- A shard that holds nothing has a `null` id, and core refused the whole shard list for it.
- Whole lists page by title now: one starts again up to three times on `stale_cursor`, and keeps an id once.
- `parent`, `author`, `series` and the sort `number` on a page; a child without a number last in `details`; the shard cache by `sort_title`; `recent` by `added_ns` where the node sends it.

The server's PUT ignores fields it does not know and keeps its own `added_ns` (read in its source), so an item sent back whole is safe.

Core reads the code from both shapes of refusal the catalogue routes use; it did already, and tests now pin it.

Gate: 1692 tests in 92 files, typecheck, `lint:platform`, build and `dist:check` pass; each new test seen red first. Fakes only: no node serves the contract yet.

## Whole lists read in pages (2026-12-23, `008a8ec`, not released)

`MachaCatalogueApi.list` with no parent, author or series reads `WHOLE_LIST_PAGE` (200) items at a time by `limit` and `cursor`, from one node. A page that fails fails the list, so the next node starts it again and no part is ever answered. A cursor that comes round again is a `502`. A node that ignores `limit` answers everything in one, as before. **Gate:** 1680 tests in 92 files, typecheck and `lint:platform`; four of the five new tests red first, the fifth (a node that ignores `limit`) held before and after. Not tested against a real node by core; the phone ran it against live macnessa:

A85, 2026-12-23, `dist` `008a8ec`, two cold starts (run 1 / run 2, ms), the meter mended to count a load's last task. Whole lists through core, at 200:

| List | Load, wall | Longest task |
|---|---|---|
| movies 672 | 545/927 | 39/35 |
| shows 147 | 108/207 | 14/22 |
| albums 787 | 676/775 | 28/34 |
| artists 155 | 596/383 | 22/16 |
| tracks 3490 | 2605/3538 | 36/41 |

Raw from the node, no core mapping, by page size (movies 1.39 million characters, 1.76 times the summaries' JSON; tracks 4.14 million):

| | Pages | Wall | Longest parse | Longest task |
|---|---|---|---|---|
| movies, no limit | 1 | 309/571 | 29/20 | 58/58 |
| movies, 100 | 7 | 561/967 | 17/13 | 26/22 |
| movies, 200 | 4 | 467/710 | 19/16 | 36/34 |
| movies, 500 | 2 | 331/514 | 15/17 | 50/52 |
| tracks, no limit | 1 | 815/1045 | 87/90 | 163/174 |
| tracks, 100 | 35 | 3603/5250 | 9/9 | 38/27 |
| tracks, 200 | 18 | 2314/3054 | 10/10 | 29/29 |
| tracks, 500 | 7 | 1389/1604 | 21/17 | 39/40 |

The sliced sort holds the thread 10 to 16 ms.

## Whole lists mapped and sorted in slices (2026-12-23, not released)

`movies()`, `albums()`, `tracks()` and the rest mapped every item in one task, and `orderMedia` sorted in another: up to 72 and 100 ms on the A85. Now `TimeSlices.map` does the mapping, `orderMediaInSlices` the sorting, both cancelled by signal, and `MachaServices.slices` is the one budget. Tracks of an album share one `musicContext`; each used to build its own.

- **Not timed on a device yet.** In Node without its JIT, on 3490 made-up tracks and a busy Mac, before the change: parse 30 ms, artwork copy 6, joins and summaries 114, sort 43.
- **Gate:** 1675 tests in 92 files on the Mac: 1674 passed, and `titleIndex`'s collator test ran past its 5 s limit with the Mac's load at about 360; it passed alone with a longer limit (8.9 s). Typecheck, `lint:platform`. The new tests were red first, but for the one of `createMachaServices`; that one, the shared context and the sliced sort were each broken on purpose and caught.

## `catalogueSortFor` (2026-12-23, `fca869b`, not released)

The order to page a list in for a `MediaSortKey`, asked for by Tizen TV, so no client writes its own map. Its test pages core's fake by each `LIBRARY_SORTS` key and compares with `orderMedia` over the whole list. **Gate:** 1657 tests in 92 files on the Mac, typecheck, `lint:platform`; four tests red first. No node has been asked.

## The title filter looks at the clock less (2026-12-23, not released)

`CatalogueShardCache.find` and the shard fold asked `TimeSlices.due()` after every title. The clock is cheap (15 ms for 50,000 reads on the A85), but the calls around it were over half of the filter's work in Node without its JIT. They now ask once every 16 titles. On the A85 the "mead" filter fell from 405 to 424 ms to 302 to 359, and with `requestIdleCallback` as the pause to 100 to 106 (`ACTIVE.md`).

- **Test changed too:** the 50,000-title test counted each clock read as work, so it could not see this. Looking at a title is now the work, and reads are counted apart.
- **Gate:** 1653 tests in 92 files on corvus-jupiter, typecheck, `lint:platform`; one test red first; seven guards broken, all caught.

### A85 timings of the filter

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

## Dependencies to their latest (2026-12-23, not released)

Tom's order of 2026-12-23, relayed by the coordinator. vitest and `@vitest/coverage-v8` 3.2.7 to 5.1.2, TypeScript 5.9.3 to 7.1.2, and everything under them. All are for development: the published package depends on nothing, so no release is needed for this.

- **Audit:** 12 vulnerable packages (4 critical, 2 high, 6 moderate) to none. The 21 advisories were in `vite`, `tinypool`, `cross-spawn`, `brace-expansion`, `source-map-js`, `glob`, `minimatch`, `semver` and `@vitest/mocker`.
- **Output:** the compiled JavaScript is the same byte for byte. Six declaration files differ, in quotes or in `unknown | undefined` written as `unknown`.
- **Tests changed, not core:** eight bare `vi.fn()` mocks state their signature, which vitest 5 asks for. One fake in `PagedList.test.ts` wrapped a mock in `vi.fn`, which vitest 5 hands back as the same mock.
- **Gate:** 1652 tests in 92 files on corvus-neptune (Node 24.23.0), typecheck, `lint:platform`, and a build with `dist:check` in a separate worktree.

## On `develop`, not released

### The shard cache made faster, from the A85's timings (2026-12-23)

- **One pause between them.** `TimeSlices.pause` is shared by all work waiting on it. Before, each of four shard readers took its own 4 ms when the host ran their timers back to back.
- **No collator for most titles.** `TitleOrderKey.plain` orders them with `<`. Listing 50,000 fake titles made 387,000 collator calls and now makes none. `normalize` is skipped for ASCII titles.
- Sorting and merging look at the clock every 8 items, not 32.
- `FakeCatalogueLists` works out when a title was added instead of building two arrays, which took 12 ms here without the JIT and is now 0.2 ms.
- Measured on a busy Mac, Node without its JIT, shards built beforehand: the longest `refresh` turn fell from 27 to 10 ms, its work from 127 to 87 ms; listing everything only from 860 to 786 ms. Not measured on the A85 yet.
- 1652 tests in 92 files, typecheck, `lint:platform`. 14 guards broken, all caught, one only after its missing test was added. The random-pair ordering test and the shared-pause test were not red before the change: the first was already true of the collator, the second needed its fake host corrected, and both were then seen to fail with their guards broken. Fakes only.

### A page says where it starts (2026-12-22)

- **`CataloguePage.offset`**, required: the position of the page's first item in the whole list, however it was asked for. Macha sends it on every page. It lets an A to Z strip jump inside a `WindowedList`. A page without it is a node too old.
- `MachaMediaListApi.page` answers `MediaPage`, which is `CataloguePage` with media items. `FakeCatalogueLists` answers `titleFrom` in the title sorts.
- 1642 tests in 92 files, typecheck, `lint:platform`. Seven tests seen red first; five guards broken, all caught, one only after its missing test was added. Fakes only.

### A windowed list for very large libraries (2026-12-22)

Asked by the phone, relaying Tom on lists of tens of thousands of titles: they load asynchronously, never lock the screen, never jump, and can be left at any time.

- **`WindowedList`**: `window(start, count)`, `item(index)`, `total`, `refresh()`, `close()`, `onChange`. Pages of 100, five kept either side, four reads at once. It reads only under the window and cancels what is no longer wanted.
- **`offset`** on `CataloguePageQuery`, and **`root`** on every page, as Macha confirmed them: `offset` is 0-based after filters; past the end is an empty page with `total`; with `cursor` it is `400 bad_query`, malformed `400 bad_offset`; any depth costs the same.
- **`TimeSlices`**: 4 ms of work, then a pause. `CatalogueShardCache` folds, filters and sorts through it. `createMachaServices` takes an optional `yieldToHost`.
- **Breaking:** `CatalogueShardCache.find` is asynchronous and takes a signal, `refresh` takes a signal, and the constructor takes the slices before the store.
- **`FakeCatalogueLists`** in `@machafoundation/core/testing`: a catalogue of any size, answered by arithmetic.
- Measured at 50,000 titles (Node, busy Mac): longest task 4.2 ms; 41 ms of work to fold, 290 ms in 71 tasks to list and sort all of it, 13 ms to filter. One 250 KB shard parsed in 1.2 ms. A parse cannot be sliced.
- 1638 tests in 92 files, typecheck, `lint:platform`. 42 guards broken, all caught, nine only after a test was added or sharpened. Fakes only: no node serves the routes.

### Elided articles, artwork by size, and what an unreachable error hides (2026-12-22)

- **A refused session no longer looks like a dead cluster (a bug in 0.24.0).** `SessionManager.fetch` throws `SessionRefusedError` or `SessionNotStartedError` before sending anything, but `fetchWithTimeout` turned both into a connection error, so a routed call failed as "no endpoint could be reached" and charged every node. Both now carry `notSent`; `requestNotSent` reads it, and the error comes back as thrown, with no walk and no charge.
- **The error behind `serverUnreachable`** is kept as `MachaConnectionError.original`, and `route-endpoint-failed` and `find-endpoint-failed` log its name and message.
- **Elided articles:** an entry ending in ' or ’ needs no space after it. `withoutLeadingArticle` serves ordering and search; it replaces the exported `isTitleArticle`, which no client used.
- **`artworkUrls(ref, width?)`** adds `w=` for the smallest listed size that covers the width, on every candidate. `ArtworkRef` gains `width`, `height` and `sizes`.
- 1602 tests in 89 files, typecheck, `lint:platform`, build, `dist:check`. Eleven tests seen red first; 30 guards broken, all caught. Fakes only: no node serves the sizes yet.

### The server's articles replace the fixed list (2026-12-22)

- **Breaking:** `IGNORED_TITLE_WORDS` is gone, and every ordering and search helper takes the list as its required last argument, so a forgotten call does not compile. `CatalogueShardCache.readArticles()` reads the words alone. The signatures are in `ACTIVE.md` until every client has moved.
- 1590 tests in 89 files, typecheck, `lint:platform`, build, `dist:check`. Tests seen red first. Twelve guards broken: eleven caught at once, the twelfth after its missing test was added. Fakes only.

### Sorted, paged catalogue lists and the in-title filter (2026-12-22)

- `5af4491`: `CatalogueListApi`, `PagedList`, `MachaMediaListApi`, `CatalogueShardCache`, mapping moved to `mediaMapping.ts`. 1572 tests in 89 files, typecheck, `lint:platform`, build, `dist:check`. 32 guards broken one by one, each caught, four only after a missing test was added.
- `1bbe19d`, the phone's four requests: `find`'s sort, `refresh(onProgress)`, `isCatalogueListsUnsupported`, `CatalogueShardStore`. 1580 tests in 89 files and the same checks. Ten guards broken, each caught, the tie-break only after its test data was fixed.
- Both pushed on Tom's word. Tested against fakes only: no node serves the routes.

## 0.24.0, published 2026-12-02 (`gitHead` `953d101`)

On Tom's word, for the Android TV client's 0.11.0. Tag `0.24.0` on `fd4293f`; the notes are in the tag. Since 0.23.0:

- **Breaking:** the viewer's stores are per account (`5be221e`, `8b0800f` `SessionManager.username`); no request without a token, `SessionRefusedError` (`58b769f`).
- Skip segments: `activeSegment`, `segmentSkip` (`d096fc4`); `segments` walks past a node older than the route (`fd3e8e3`, confirmed on the Samsung set).
- Session renewal ahead of server 0.98.0 (`e3edfa9`, `7d569fb`, `318c3ac`).
- `422 remux_unavailable` ahead of server 0.98.0: transcode the video, uncharged (`268811e`).
- The stranded-close flake, by cause (`f1ba431`).

## 0.23.0, published 2026-12-01 (`gitHead` `49d04b4`)

Since 0.22.0, newest first. Added on 2026-11-29 to 2026-12-01, past `13117a2`:

- `7fc2d45` Walk past an account at its transcode cap without charging the node (the server counts it per node; its "same on every node" comment was wrong, and the server corrected it for 0.97.0)
- `bd2b04e` Read a file's skippable segments, from server 0.97.0
- `4ad756a` Answer a clear that asks first, from server 0.97.0
- `0968d2b` Report a node's refusal of an anonymous mint, not a later address's silence (Android TV)
- `6c7f34c` Keep a paused remux pipeline warm for a player that cannot double buffer (Tizen only, Tom)
- `f66e0e2` Keep a session one node refuses while the cluster accepts it, and walk past that node (dunfaire's 401s)
- `4afac9c` Fail over to another node, not to another address of the node it left
- `760f854` Report the last position seen when a stall fires, not the one that armed it
- `41cbaab` Read server 0.93.4 to 0.95.4: ingest file failures, storage loss and nullable byte usage

To `13117a2`, pushed by 2026-11-29:

- `13117a2` Order books by free-text dates, as server 0.92.2 can send them
- `426ba54` Say whether a book's file converts by the content type it is served with
- `df74af6` Convert only MOBI-family books, to EPUB alone, as server 0.92.1 shipped
- `22c9690` Convert a book's file between formats, from server 0.92.1
- `3a730aa` Read books from server 0.92.0: kinds, content, contexts and positions
- `d35d6c6` Pause, resume and cancel one file of an ingest job, from server 0.91.2
- `9d417f2` Leave an import's source to the server's default on clear, which keeps it (Tom, 2026-11-01)
- `43e7d15` Route a file import's own page, beside a torrent's
- `7a88768` Place an ingest job on a named node, from server 0.91.1 (`submitPath(path, { nodeId })` answers `IngestAddResult`; `ingestJob(id)` answers `IngestJobDetail`; `ingestNodes(status)`; a relayed `503 node_unreachable` is not charged to the relaying node)
- `aad03e0` Say availability moves both ways from server 0.90.94
- `76ac705` Ask again after Retry-After on a password write the node answers 429 try_later
- `033f886` Name staging_unavailable from server 0.90.80
- `4b1e414` Let a named file give way when no node holds it
- `0a76fb7` Choose among an item's complete files first
- `3d81053` Pause at a viewer's mode switch and hold it until the new source presents
- `b4a549f`, `e107784`, `5a2b232` Name repair's work classes as the server does (0.90.35, 0.90.40, then 0.90.39, which undid the rename)
- `d3ede66` Say what clearing an item's metadata does from server 0.90.25
- `0c0d936`, `4432767` Remove every em dash; restore `basemind.toml` and `.codegraph/.gitignore`, which that pass broke
- `fd231c3` Type a torrent job's ingest node and swarm, from server 0.90.20
- `e34c22a` Say how long until a provider may answer, and charge no node for it
- `790412e` Record 0.22.0 as published

## 2026-10-04 to 2026-10-06: the experiment closed, and the work that closed it

- **Merged down, 2026-10-06.** Tom: "merge everything down into develop please and remove the experiment branches". `experiment/object-ledger` merged `--no-ff` as `5860da4`, pushed, and deleted locally and on origin. It carried slow management reads held at their node (`f794364`), availability on items, summaries and facts (`495353a`, `1251cb2`, `22e0620`), and a walk charging a node only for its own failure (`83c53e9`).
- **Built 2026-10-06 on Tom's "Yes do all":** title files (`30c2ec8`: `unmatchFile`, `deleteFilePath`, `deleteFileContent`, server 0.90.15); facts retried in the lookup at 250 ms and 1 s (`cf4343a`); paused start (`852514e`); the flaky close test run out on fake timers (`5a354e7`); `secureContext` from `location.protocol` (`2f247c0`).
- **Built 2026-10-05 on Tom's "Build everything":** read back through the writer for 5 s (`19492f2`); the artwork hedge (`3a8a5fe`); mixed content (`573435a`); storage keys under `macha.core.` (`a237296`); management writes on 30 s with a timed-out write uncharged (`340b8ae`); `metadata_unavailable` (`a984240`) and `media_engine_unavailable` (`728230a`) uncharged.
- **Ruled 2026-10-04 and built:** saved playlists as slim entries (`347afd2`); leading articles only (`77ca994`); the session check on a timer (`fec3a7a`); no facts, retry bounded then decide (`0b9b108`); release tracks and repair pace wrapped (`74bb006`, `e864856`). TV card links are the TV client's.
- **0.22.0 published** 2026-10-06 (`gitHead` `6e78168`).

## 2026-09-23: built and withdrawn, and believed and disproved

Nothing shipped; `0.18.0` is still the whole answer to "what is released", and what was built and kept is in ACTIVE. This entry holds the other half: work built and taken out the same day on Tom's ruling, and three things believed and disproved, so none is rebuilt or re-believed at the same price.

**Tom's ruling, which governs all of the withdrawn work: no zero- or one-byte media checks.** *"The one byte check sounds like a filthy brittle hack. No."* and *"one-byte request - we're not doing this."* It reaches the web client's own readiness probe too. **The standby preflight's 64 KB read of the first segment stays**: *"it is reasonable to request initial media from a node you're about to failover to."* The line is readiness asked of the media: ask the session route instead, which states it.

**`probeSourceReadiness` (`9885730`, reverted in `629e89c`).** A `bytes=0-0` range on a progressive source, meant to let the Android TV client read a status its player never surfaces. Rejected before anything called it. **What replaced it:** an unclassified fatal now asks `sessionAlive()` before charging the node (`2bcce57`, in ACTIVE): the session API, not the stream.

**Core's start-cost estimator (`d58375a`; CORS fix `07bd029`, reverted in `5ca3661`; probe removed in `38d0524`).** After each create and relocating PATCH, core polled `probeHlsReadiness` on the first fragment and recorded request-to-ready per node and kind. It worked mechanically and was verified live: samples recorded, and the second move into a node read `leadSource: estimate`. It was also blocked on web until `noStoreFetch`, because core's `Cache-Control` / `Pragma` headers are not in the nodes' CORS allow-list. **Its figure was also the wrong quantity:** gbni-1 read 4.2-5.3 s while the race needed 14-20 s. The lead it drove, 9.2 s, lost where a 24.6 s host lead held. The lead on `moveTo`, `holdsThroughLead` and the evidence store survive; see ACTIVE.

**Believed and disproved:**
- ***"A `bytes=0-0` 206 answers before the segment is whole."*** Proposed by the web client to explain the short figure. False from the server's own source at `eea4795`: `MediaSegmentStore::publish_segment` publishes whole segments, with init always first, and `produced_media` advances in the same locked step. The same reading is what made `production.produced_ms > 0` a sound readiness signal (`3e611b8`).
- ***"gbni-1 is slow to start."*** It answered every fragment in 0.1-0.35 s. The lost joins were transfer: a cold connection from the fi-1-site client delivered its first fragments at 0.28-0.57 MB/s against a 0.63 MB/s stream. **The client sits on fi-1's LAN, and gbni-1 is across the WAN from it.** Every gbni-1 figure from that client has to be read that way.
- ***Two relayed versions of one ruling.*** Tom's decline of a server-stated start figure reached core as *"core's job"* from the server session and as *"the client measures"* from the web client. Core asked Tom rather than pick one. His answer (core measures, a host may override) was neither version. **A relayed ruling is a paraphrase until the person confirms it.**

**And three wrong commit hashes sent to peers** (`26c7ec7`, `ff5b7e4`, `1b9ef1c`), each corrected within a minute. The `dist` hash was right every time, because it was read from output. Quote a hash only from `git log` after the commit lands, never in the same batch as the commit.

---

## 0.18.0: a session closes on the strength of its id, and a failure keeps the evidence it arrived with

**The first publish since `0.14.0`, and it carries everything tagged in between.** `0.15.0`, `0.16.0` and `0.17.0` exist as annotated tags on this repository and were never published; from a client's side there is `0.14.0` and then this. Published 2026-09-21 by Tom from `a3b40ca`, which is what the tag points at and what npm records as `gitHead`; the tarball's `dist` hashes `ff5d065c5da7` by `npm run dist:hash`, byte-identical to a build of the tagged tree, and every other published file matches the tag. 1020 tests in 65 files, typecheck, `lint:platform`, `build` and `dist:check` all clean at the cut. **All three client trees pin `^0.18.0` on `main`** and carry `file:../macha-ts` on `develop`, read from each tree's `main:package.json` and `develop:package.json` on 2026-09-23 rather than taken from a message.

**It was cut twice, and the first time was wrong.** `e42b9a9` merged and tagged `0.18.0` on the morning of 2026-09-21 on a reading of "get this out the door"; `cc93243` put the number back (*"0.17.0 is not finished. It was tagged and merged as 0.18.0 on my reading of 'get this out the door', and that was wrong: the work is still in test, nothing was published, and the number had no business moving"*) and deleted the tag here and on the remote. The evening cut spent the number after the gate was run rather than assumed, and `0.17.0` was deliberately left at `c3d840b` rather than moved forward over the thirty commits behind it. **A tag that has been published cannot move; a tag that has not is still only a name**, and which of those a tag is has to be read off the registry, never off `git tag`.

**Nothing was ever closed, and the cause was one silent return.** Zero `DELETE`s reached the busiest node all day (57 creates on fi-1 since 13:00) across four clients each leaking by a different route, while `ClusterPlaybackResolver.stop()` looked a session id up in an in-process map and returned a resolved promise when it was missing: no request, no log. A missing entry is the ordinary case (the map dies with the process, a failover replaces it), and it cached what the id already states, since core mints `${endpoint.id}::${nodeSessionId}`. `stop()` and `sessionAlive()` now recover provenance from the id, so a host that persists what it was handed can hand it back and have it closed. An untracked close never charges and never throws, because it cannot tell an outage already paid for from a process that died, so its outcome is not evidence.

**The per-account cap is counted per node, and core refused to walk on it.** `sessions_held_by_locked` iterates that node's own map; there is no cluster total. Core had adopted the server's own comment, *"identical on every node in the cluster"*, about a hundred lines from the loop that disproves it, and three clients adopted core. A viewer was refused outright with a node with room beside them. Correcting the walk alone would have been worse: the charge was gated on the same predicate, so walking would have recorded a failure against every healthy node. **`failureBlamesEndpoint` is now the one charge gate, and all five charge sites ask it**; per-title and account-scoped are siblings, neither about the node. Three questions, three answers: route with `retryableEndpointFailure`, blame with `failureBlamesEndpoint`, tell a viewer with `isAccountSessionLimit`. A capacity refusal on a pinned path (`update`, `stop`) is no longer charged either: the node is full, not unwell, and nothing there can walk. `standby-preparation-refused` at warn, carrying `accountAtSessionLimit` by name, is what makes a cap number set too low findable rather than a silent end to seamless failover. **Core holds no cap number and must never hold one**; written into `endpointFailure.ts` beside the code set.

**A viewer choosing a node is not evidence about the node.** `recordSuccess` moved the sticky endpoint *and* fabricated a health record, so the web client's node selector had subclassed the registry rather than lie through the only door. `prefer` moves the preference and asserts nothing, ignores an unknown id, and does not outrank readiness. `moveTo` and `prepareOn` make "serve this from that node" expressible (create there, promote, release here), where before a client closed and restarted for a measured 13.2 s gap.

**The whole recovery is bounded, and the freeze it was built against is still unexplained.** `releaseWithin` races the close a regeneration waits on against the node's own attempt budget and proceeds either way; `superviseRecovery` bounds the entire `buildReplacement` at twice that budget plus head-room, ending in the ordinary failover with `client_recovery_deadline` and releasing a replacement that lands late rather than orphaning it. `generation-regenerate` and `session-regenerated` moved to warn. Three tests reproduce the hang as a timeout rather than an assertion. **What this does not claim:** the Android TV freeze's mechanism survived a five-way elimination by both sessions with no candidate standing, and the re-run recovered in 1.2 s without ever exercising the bound. The entry stays open in ACTIVE.

**A failure reaches the host with its evidence intact.** `hlsWalkTargets` throws `HlsManifestUnavailableError` with the URL and status instead of returning `[]` (**the one breaking change** for a host calling that primitive directly), so a reaped session's `404` is classifiable as `not-found` and the node that answered honestly is not charged. `410 generation_superseded` maps to `not-found` rather than a seventh kind, because a new kind would land behind every existing host's `default` branch and condemn a node through the fix for it. `playbackFailureCode`, `playbackFailureStatus` and `playbackFailureDetail` walk the chain so no client parses a message or re-walks `cause`; the unknown-generation throw is typed so they can read it. `.message` on a wrapped failure read *"Macha endpoint http://10.35.1.50:7438 failed: Macha playback request failed: …"* (two of core's envelopes and a node address), and three clients showed exactly that to somebody before `playbackFailureDetail` existed. `source-failure-unclassified` at debug names the endpoint about to be charged on evidence the host never classified.

**A recovery restates the transforms the chooser picked.** Recovery was handed `completePreferences(session)` (mode and caps and no `video`/`audio`), so under the rule that naming `mode` restates the whole transform, a `video: copy` generation was rebuilt elsewhere as a full HEVC-to-H264 re-encode, taking the new node's only transcode slot to re-encode a stream the television decoded natively. `withRestatedTransforms` restates from the instruction, never the session echo; `recoverWithPreferences` gives up the copies exactly once on a `400` that asked a node to copy, because the naive fix trades a silent transcode for a terminal failure; `interchangeableGeneration` compares per-stream transforms. Confirmed against server source and on hardware: replacement kept the copy, `running_video_transcode_pipelines` 0 on both nodes, 7.2 s inside the buffer.

**Core reads the node, and where it cannot it takes the floor the node guarantees.** `pipeline_idle_ms` travels from `/api/v1/status` through the health monitor onto the session's budgets, for a node core may fail over to before it has created anything there; the standby window is the lesser of what it is for and what the node allows. The `session_idle_ms` dependency in `drainAbandonedReleases` was **deleted rather than re-pointed at the wire**: a `DELETE` for a dropped session answers `404`, which is success, so the expiry check was an optimisation dressed as a boundary, and core's `1_800_000` against a server-validated minimum of `30_000` was up to sixty times over. `ALTERNATE_RECOVERY_WINDOW_MS` went from the default `30_000` to the `10_000` floor `config_base.cpp` refuses to start a node under. `streamProtocol.ts` stopped saying the node cannot state these; it does, and a file whose purpose is to stop private restatement must not tell its reader to hardcode. The encoder speed is read (`PlaybackSession.production`, `productionRate()`, `outpacesPlayback()`), and nothing decides on it yet. `performedMode` and `modeHonoured` report what the node actually did beside what was asked.

**Identity is not membership, and saying it the wrong way deleted the cluster.** An endpoint reached by any address other than the one a node advertises kept no `nodeId`, so one machine reachable two ways was two nodes: counted twice, offered twice in a selector, a failover moving to the box it just left. Advertisements now match by authority through `URL.origin` (hand-spelled `protocol`/`hostname` failed `lint:platform`, correctly), and an endpoint matching nothing is asked which node it is, once, after the probe walk. Then `identifyUnclaimedEndpoints` announced what it learned through `applyAdvertisement`, which states the *whole* of membership: three nodes collapsing to one on the cycle after discovery, found from a television signing itself out. `claimNodeId` attaches an id and changes nothing else. Learning that one address is `gbni-1` says nothing about whether the others exist.

**The runway is re-read at the decision point, not trusted from a snapshot two round trips old.** `spentSince` ages the reported cover only while playing, `emptyBufferIsEvidence` distrusts a dying element's zero during a recovery, `readAheadBytes` gives Direct Play its second buffer. Both RN clients checked their adapters against the moved event contract and were clean; the web client found it had never emitted `readAheadBytes` on 453 of 748 titles and wired it. Status discovery records through the probe variants and leaves authority alone, so a status timeout no longer un-sticks the node the viewer's media is flowing through. `close()` awaits its own recoveries and carries `keepalive` onto the sessions they built. The session manager has a `generation` counter where a boolean could not say which lifecycle a promise belonged to. The health loop survives a storage write throwing, and `notify()` isolates listeners. Success bodies are checked through one `envelopeArray` and a malformed one throws the family's typed `502 invalid_response`, retryable on purpose. `find` reports absence versus partial failure through `onAbsence`, and `readMediaProfile` says at warn when a chooser decision was made on an incomplete answer.

**Smaller, each real:** `isMachaStorageKey`'s comment told hosts to do the wrong thing and is pinned by six tests asserting false for host-owned keys; adopt-on-read's dependence on the host's hydration filter is stated in three places and tested; the README seeding snippet no longer defeats discovered-endpoint persistence; `setBootstrapEndpoints([])` removes the key and a stored empty list reads as absent; `ClusterPlaybackFactsApi` carries the per-title guard; `PlaybackStopOptions.endpointAlreadyCharged` stops both promotion paths charging a node twice; `signIn` states the stop-playback obligation `signOut` had; the `/api/v1/users` comment says why the legacy envelope stays; `continueWatching` drops a bad entry rather than the list; the configuration self-heal cannot delete what it just read; `EndpointHealthMonitor` checks its abort after the status call; the headless example passes what the monitor actually takes; a dead ternary in `MediaTechnicalProfile` and a lying header in `PlaybackStatus` are gone. Three `FakePlayer`s became one at `src/testing/FakePlayer.ts`, and **`detach()` now stops**: it ships on the `./testing` export and a client asserting against the old double will see it. `npm run dist:hash` exists because three sessions computed three hashes of one `dist` in a day. The agent tooling is out of the package and its config is in it.

**For a host, the changes that are not additive:** `hlsWalkTargets` throws where it returned `[]`; `FakePlayer.detach()` stops; `PlaybackEvent.forwardBufferMs` has a contract: a zero during a recovery without `buffering` is not believed; `Player.subscribeFailure` carries the obligation not to tear the presentation down on `not-found`, opt-in with the kind.

**What this release does not close, so nobody reads it as closing them:** the Android TV freeze's cause; the AC-3 audio-copy remux stall, which is server-side and whose one proposed mechanism was disproved by experiment; the orphan reclaim seam, built on the television and waiting on Tom to wire; `moveTo`, which has no caller until live runs are allowed; and a clean-cluster re-run of the day's measurements, which were taken against nodes no `DELETE` had reached. Whether the published artefact has since been exercised against a node is the clients' to report, and this file does not know.

---

## 2026-09-21: five things believed, and disproved the same day

Nothing had shipped by the time this was written on 2026-09-21; `0.18.0` went out that evening and is the entry above. What belongs here is the other half this file exists for: **findings investigated and dismissed.** Five were relayed between sessions as established and were not, and each was caught only because somebody opened the file rather than taking the summary. Recording them so nobody rediscovers them at the same price.

**`delay_moov` does not cause the AC-3 remux stall. It is the fix for it.** Relayed by core to three clients as the mechanism: the flag is set on every fMP4 output, an AC-3 copy never parses a packet, so `moov` is never written. The comments it cited say the opposite: *"delaying it until the first packets are seen is what makes an AC-3 or E-AC-3 stream copyable into fMP4 at all"*, and *"without it the header write fails Invalid argument (the 503s of 2026-09-07)"*. The inconsistency was visible without running anything: if a copy never parsed, the 2026-09-07 fix could not have worked, because it works by waiting for exactly that packet. **Then disproved by experiment** on es-1 against the same libavformat: AC-3 copy with the flag works, 2.3 MB out; without it, *"Cannot write moov atom before AC3 packets."* In macha's own configuration both codecs write zero bytes at header time identically and both produce a first fragment on the first flush. The stall is real and its cause is not known.

**`max_sessions: 8` was never true of these nodes.** Relayed as live configuration and used to declare a cap test blocked. It is the *compiled default* (`config.hpp:502`), while all three nodes set `64` explicitly, read from `/etc/macha/macha.yaml` over ssh with file size, md5 and line numbers printed beside the values, and the service confirmed to have loaded that file two minutes after it was written. `account_session_limit` was reachable the whole time.

**A fresh sign-in does not yield an anonymous session.** Reported by the television, reproduced twice, retracted the same evening. The screen taken for a post-sign-in locked state is `LockedSettings`, which the login screen's own *Server settings* button opens, and an anonymous role-less session is precisely what exists **before** signing in, so the symptom is equally consistent with the sign-in never having happened. `adb input text` had been dropping fields. **A symptom identical to the default state costs nothing to produce and proves nothing.**

**The read-ahead Service Worker answers an open-ended range perfectly well.** Reported by the web client as never answering `Range: bytes=0-`, relayed to the server. The probe had awaited `arrayBuffer()` on a 1.76 GB body and aborted at ten seconds. Read properly from the stream: 206 in 46 ms.

**Core was never `0.18.0`.** Tagged, merged to `main` and pushed on a reading of "get this out the door"; Tom: *"We're still 0.17.0; it's not complete, we were testing it."* Tag deleted locally and on the remote, both branches returned, nothing published at any point. **It became `0.18.0` that evening, on purpose and after the gate**; see the entry above. The morning's fault was spending the number before the work was proven, not the number itself.

**The shape they share, and it is the lesson rather than any instance:** each arrived as a summary of something somebody else had read, and each was accepted because it fitted the symptom. The dist-hash disagreement is the same failure wearing different clothes: two sessions exchanged numbers all day that could never have matched, because one hashed every file and the other only `*.js`, and a number does not look like something that needs verifying. It is now `npm run dist:hash`, a command rather than a convention.

---

## 2026-09-21: a defect introduced and caught the same evening

**Identity was announced as membership, and deleted the cluster.** `identifyUnclaimedEndpoints` reported what it learned through `applyAdvertisement`, which states the *whole* of membership and drops whatever it is not told about. Handed one identified address it deleted every discovered endpoint beside it: three nodes collapsing to one on the cycle after discovery.

Found from a symptom, not from the code: a television signed itself out across an upgrade it had no reason to, and named `nodeId` population as the only change capable of causing it while explicitly not claiming the mechanism. Reproduced in three lines. Fixed in `76d94ba` with `claimNodeId`, which attaches an id and changes nothing else, and a test that pins the distinction by asserting what the membership call would have done instead.

Kept here because the code is correct now and the reasoning is the part worth not rediscovering: **learning that one address is `gbni-1` says nothing about whether the other nodes still exist, so it cannot be expressed as a membership statement.**

---

## Nothing arrived here on 2026-09-20, and that is the point

Twelve commits landed on `develop` that day and **none of them shipped**, so none of them belongs here yet: this file records what a client could have, and a client can only have what npm holds. `0.14.0` is still the whole answer to "what is released".

What was built is in [ACTIVE.md](ACTIVE.md), each item marked *BUILT on `develop`, unreleased* with the tests that pin it: the runway re-read, advisory status routing, `close()` awaiting its own recoveries, the session-manager generation, the health loop surviving a full store, success-envelope validation, `find`'s absence reporting, the fake-player merge, the already-charged close, and six from the low register. **They move here when a release carries them, with the version, and not before.** **They have: every one of them shipped in `0.18.0` on 2026-09-21 and is in that entry.** Moving them early is the exact mistake that re-opened the seek-invariant entry: work recorded as done, then re-opened by a later session that could not find it, having been filed under a release it never went out in.

---

## Checked and dismissed: from the 2026-09-12 review

Four findings that did not survive contact with the evidence. Recorded because each looked right, and the reasoning that killed them is the part worth keeping.

**A capability expiry unit mismatch: not a defect.** `expiredCapability` parses `exp` from a signed artwork URL and compares it against `Date.now()`. If the server signed `exp` in *seconds*, as JWT does, every real capability would read as already expired: the re-hosting would never fire, `artworkUrls` would return exactly what it returned before, and the feature would be green in tests and absent in production. The tests could not catch it, because both construct their own URLs in milliseconds.

It is milliseconds. Settled from the server source (`unix_ms()` is a `duration_cast<milliseconds>`, the TTL field is declared `std::chrono::milliseconds`, and verification compares the two with no conversion on either side), and then on the wire, by running core's own parse over 41 live capability URLs: all thirteen digits, all live, all within the 24-hour default TTL. **The gap was real even though the answer was not:** nothing pinned the unit, and a test now does. A digit-count normalisation was deliberately *not* added, because a format that changes units should break loudly rather than be absorbed.

**"Three components should use the host clock": wrong, and acting on it would have caused a silent bug.** The original finding read as a consistency tidy-up. Two of the three must never move. `MachaHost.now()` is a *duration* clock (`performance.now()`, arbitrary origin, restarting near zero every run), so `EndpointBandwidth`, which persists `updatedAt` and compares it after a restart against a six-hour window, would have had its cutoff go negative and every stored record read as fresh forever. `expiredCapability` compares against an instant another machine signed, which that clock cannot express at all. Both were correct as written. The rule now lives beside the `now()` declaration with its three cases; see `0.8.0`.

**"Two endpoint normalisers disagree": wrong, they are identical.** `normalizeUrl` and `normalizeBaseUrl` are the same four lines under two names, verified across trailing slash, doubled slash, whitespace, `/`, empty, a path, mixed case and a trailing-slash query, with zero disagreements. The real finding is duplication that could drift, which is a much weaker claim needing a different fix. Both this and the clock item came from inferring a difference from two names instead of reading both bodies, and both were caught by client sessions rather than here.

**The standby carriage gap is latent, not live.** `prepareAlternate` does not restate the served container, which looked like the same silent-starvation bug one door over. But `prepareAlternate` has exactly one caller, the coordinator, and the client that would have been bitten does not use the coordinator at all. Downgraded to a trap to close before something starts preparing alternates without one. The unreleased change's claim that the fix "reaches every consumer" was right about `failover` and overstated about the standby path.

---

## 0.14.0: core reads the node's deadlines instead of guessing them

**Core held three compiled-in guesses at server configuration and computed against them.** That is a parallel server model, which the shared principles forbid, and it was already costing viewers: `GENERATION_ATTEMPT_BUDGET_MS` was 12,000 against nodes entitled to 15,000, so core abandoned a working node three seconds inside its own entitlement, **every time, by construction**. Measured on the web client: a first fragment ready at 11,672 ms, the generation `DELETE`d 1.4 s after it landed, and the identical 4K HEVC software encode started again on another node while the viewer got a failure screen instead of a wait. The cluster did the work twice and the viewer got neither.

Server `0.46.2` reports `startup_timeout_ms` and `segment_timeout_ms` per node on the cluster status payload, which already arrives every ten seconds for discovery and capacity, and which describes nodes core has never talked to. **So the figures cost no new request and are available before first contact**, which is exactly what a failover target needs. Every deadline descending from those two now reads the node's figure: the attempt budget, the HLS walk deadline, the `Retry-After` fallback, and the stall watchdog. **Absence never shortens a deadline**, and the node's number is law for that node including when it asks for *less*. Core adds only `ENDPOINT_TRANSPORT_ALLOWANCE_MS`: the distance between them, the one term no node can report about itself, documented as a guess with `recordLatency` named as its successor.

The figures reach hosts on `PlaybackSource.budgets`, so they arrive at `play()` and `preflightSource()` without four client adapters changing a signature, and they travel with the thing they describe. Minor rather than patch because `GENERATION_ATTEMPT_BUDGET_MS` was **removed from the public surface**: it had no consumers left and was documented as wrong, and leaving it exported invites someone to add it to the derived figure and get a number nobody intended.

**The seek contract, implemented at last.** `macha/docs/streaming.md` had specified three flat fields (`seek_ms`, `seek_offset_ms`, `seek_requested_ms`, with `seek_ms + seek_offset_ms == seek_requested_ms` exact) since server `0.46.0`. Core read `seek_ms`, derived its own local position as `intent - seekMs`, and never attached at the offset. The derivation agrees when the requested position is still the current one and diverges silently otherwise. Measured on the web client, remux, a 2464.462 s title: core reported the generation origin as 733.68 s against a real origin of 715.56 s: **18.12 s out, constant across 52 s of samples, with the displayed playhead ahead of the picture.** A control seek in the same run with `seek_offset_ms` zero agreed to within the readout's resolution, so **core's error was exactly `seek_offset_ms`**.

The viewer-visible shape is what Tom reported as *"odd jumping around the timeline, no user interaction"*: every generation carries a different offset (0, 449 ms, 1810.8 ms, 4779 ms, 8933 ms, 9293.9 ms and 18.12 s measured across one cluster), so the reported position lurches by the *difference* between the old offset and the new one on every automatic regeneration. Nobody touches anything and the timeline moves.

**A seek and a recovery reach a host identically and want opposite treatment.** Both arrive as `play(source, positionMs)` with the same shape, so a host able to replace a source invisibly did so for both. Right for a reap or a failover, where the whole point is that the viewer never sees it; wrong for a seek, where the viewer asked to go to 47:00 and watched 17:40 for fourteen and a half seconds while the clock read 46:58. **No inference separates them**, so `Player.play` takes a `PlaybackTransition`: `continue` for a reap, failover or quality change, `relocate` for a seek. Optional, absent means `relocate`, so a host that ignores it stays correct and only a host that can hide the change needs to know when it should.

**The overshoot branch was kept rather than deleted, and the reasoning is the valuable part.** The server session said to delete `activationPosition`'s "generation starts after the requested position" fallback outright, because the `0.46.0` contract makes it unreachable. Rejecting was tried and **livelocked**: a node aligning *forward* is deterministic, so asking again for the same position returned the same unusable generation for ever, measured at 147 negotiations in 33.3 s, every `serverSeekMs` identical, nothing ever activating, the node taking four requests a second for its trouble. So the branch survives, gated on `seekOffsetMs`: a node that reports it cannot have overshot, and one that does not is a pre-`0.46.0` node that may still snap forward, for which taking the generation's own origin is the only terminating behaviour.

**The failure chain reaches hosts intact, and the decision went against composing in core.** `terminalRecoveryError` leads with the failure that *started* the recovery; leading with the walk's last refusal named a node the session had never been on, and a day of diagnosis went to the wrong machine on the strength of that line. But *what ended it* is the other half and must survive, so the ending failure is appended at the tail of the `cause` chain rather than only onto an empty `cause`. The earlier form silently discarded it whenever the originating error already carried one, which `PlaybackSourceError` does by construction. **Core supplies context; the host decides what a viewer sees**: nothing here composes viewer-facing prose, because presentation is the host's and picking which half matters is exactly the judgement that does not belong in core.

897 tests in 64 files.

---

## 0.13.1: four faults a seamless host made visible

**A host that replaces a source without tearing the old element down does not change source when `play()` is called. It changes source when `play()` resolves, up to nine seconds later.** Every fault here is core assuming those are the same instant, or budgeting as though replacing a source were cheap. None was visible before such a host existed, and every one was measured in the running client rather than reasoned about here.

**The position froze permanently after a handover.** `seekIntentActive` exists to stop the transient zero/paused events a source emits while attaching from dragging the viewer back to the start of the film, and it was released by exactly one condition: the player arriving within 1.5 s of the position core nominated. A host that cuts at the point the outgoing element actually reached never arrives there, so the latch was never lowered and `intent.positionMs` stayed pinned at the new generation's origin **for ever**. Measured: eleven consecutive samples identical to six decimal places while the element advanced ten seconds and its buffer ran eighty further ahead. The drawn gap between playhead and buffer *grew*, because the player evicted behind a playhead that was not moving. It silently poisoned every later seek, which is the whole history of "seeking outside the buffer is unreliable". A handover that abandoned and fell back to the old teardown path tracked correctly, and that accidental control is what isolated it. The latch now also releases on the player demonstrating it is tracking.

**The outgoing element's buffer was drawn through the incoming generation's origin.** `streamOffsetMs` switched when `play()` was *called*, so for the whole handover window core described the element that was playing using the coordinates of the one that was not. Measured: a buffer of `[0, 120.703]` drawn at 2407.7 s when its own generation began at 1772.8 s, ten minutes to the right of the media it described, while the incoming element had buffered nothing at all. Presentation now waits for the cut; ownership still moves at call time, because core owns the session from the moment it asks for it and teardown must close the right one.

**Those two are not independent, and the order matters.** With the position latched, the offset error showed as a gap between playhead and buffer. Fixing the latch alone would have made playhead and buffer wrong *together*: the gap closing while the readout stated a position ten minutes out, and a seek taken in that window starting from it. **A visible fault traded for an invisible one**, which is the worse direction and is only obvious if you fix them in the right order.

Bumped but never tagged at the time; it reached npm inside `0.14.0`.

---

## 0.13.0: a 404 is about one session, not the node that answered it

**`streaming.session_idle_ms` is thirty minutes and erases any session whose client has stopped asking for media. A paused client is exactly that.** hls.js fills its bounded forward buffer, hits `maxBufferLength` and stops requesting, so the session survives about a minute of pause and then the reaper's clock runs unopposed. **A pause longer than the budget is a certainty, not a risk.** The viewer comes back, their cache plays out, and they get a failure screen.

Three defects, and only the middle one was load-bearing. Nothing revalidated the session across a pause. **A `404` on a playback route was read as a bad node**: `playbackFailureKindForStatus(404)` returned `stream`, `stream` is endpoint evidence, and `failover()`'s first act is `recordEndpointFailure`, so a node that had merely forgotten one session was charged for answering honestly and dropped from the candidate list. That is what turned a recoverable condition into a terminal one. And the walk then reported **the last endpoint it tried** rather than the one that failed: the session was on es-1, the screen read `Macha endpoint http://10.35.1.50:7438 failed`: fi-1, a node that had never held the session.

`PlaybackFailureKind` gains **`not-found`**, which is not endpoint evidence. Named for what the node said rather than what it means, **because the adapter genuinely cannot know**: measured on one node in one run, a reaped session and a fragment past the end of a live plan both answer `404` with the identical code `not_found`, differing only in one word of English in a message the fragment loader never sees. Classification has to be on the status, and the status is ambiguous, so `PlaybackResolver.sessionAlive()` asks the owning node, pinned, recording nothing either way. A `404` is the answer; anything else throws, because *"I could not find out"* is not *"it is gone"*.

**The measurement that changed the design.** The client expected ~32 s of buffered cover to recover inside. What it measured is better: hls.js topping up its buffer *during the pause* hit the reaped session and reported the first `404` **3.7 seconds before the viewer pressed play**, with 62.8 s of buffer still ahead of them, on the degradation channel, which core already had. Core was being told, on the right channel, at the right moment, and doing the wrong thing with it. So the branch sits in `degrade()` **before** the endpoint-evidence guard, deliberately not gated on paused state, because a paused viewer is precisely who this happens to.

**It must not be a keepalive, and that is the trap.** The transcode entitlement is held by the session rather than the pipeline, so polling to hold a paused session open pins the node's only video transcode slot for as long as the tab is open. The reaping is correct behaviour; what core owes is to notice on the way back.

**Activation is deferred, on Tom's call.** The first shape recovered correctly and still cost the viewer 5.16 s of spinner: activation handed hls.js a new MediaSource while the element still held a minute of playable video, so the whole margin the design exists to exploit was discarded one step before it was used. Tom, 2026-09-17: *"The assumption is they're not watching anything else, so it's ok to hold the slot. Just make sure it gets cleaned up if they close the media before the buffer expires."* Core had recommended deferring the whole regeneration instead, to avoid holding the slot; **his reasoning retires that objection rather than overruling it, and it generalises**: the slot is held for the viewer whose session was reaped, who is the same viewer who would otherwise be occupying it. Nobody is kept out of anything they were using. The 8 s standby window is about a *speculative* session on a *second* node, which is a different question with a different answer.

`HELD_REPLACEMENT_SWAP_FLOOR_MS` is 30 s, raised from 15 by Tom before it had failed anything, and it is a budget rather than a preference: it must cover the new source's first fragment arriving, and a node near the production frontier may hold that request for `SERVER_SEGMENT_HOLD_MS` before answering at all. **The two errors are not symmetric**: too low and the viewer stalls, which is the whole fault; too high and some buffer that could have been played is discarded, which nobody can see.

**Two faults found by running it, not by reading it.** `regenerate()` releases the old session from the resolver's ownership map, which is what `sessionAlive()` resolves an endpoint through, so **a session that has been replaced could no longer be probed at all**, and hls.js retrying the dead source for ~30 s eventually went fatal, reached the probe, threw `has no endpoint provenance`, was read as "could not find out", and went to failover, which released the held replacement on its way past. The viewer lost 82 s of playable video. Fixed by refusing to probe while a replacement is held or being built. And **the channel does not decide when to replace a dead source; the runway does**: a terminal `not-found` used to build immediately, which under the new `subscribeFailure` contract is wrong, because an adapter reporting that kind leaves the element alone and the fatal arrives with the buffer intact. A player conceding before the lead is reached would have forced an immediate build every time and the deferral would never once have happened.

**The obligation is written onto `Player.subscribeFailure` rather than left to be inferred:** an adapter reporting `not-found` must not tear the presentation down on it. Opt-in and arriving with the kind, so a player that never classifies `404`s is unaffected and still correct. **Core owns telling the viewer when there is no replacement**, through `failTerminal` and the runtime's stop; the adapter does not have to manufacture a failure by tearing down, and should not, because doing so pre-empts a recovery that may still be seconds from ready.

Verified live against `es-1` on 2026-09-17: paused at 222 s with 62.1 s of cover, session deleted on the node, resumed. `session-reaped-regenerating` and `session-regenerated` both carry the same endpoint id, which is the whole claim. `alternate-preparation-start` 0, `source-failover-start` 0, `session-liveness-unknown` 0. First 404 to new session created: **3.44 s**, position preserved, the on-screen clock running 3:42 to 4:52 continuously.

---

## 0.12.0: what a host's storage owes core, said where it is read

**Four of Tom's five decisions of 2026-09-15**, shipped together because two of them require every client to change.

**`SessionManager.fetch()` and `signIn()` refuse rather than sending a request that can only 401.** Before `start()` and after `stop()` they throw `SessionNotStartedError`, a `MachaConnectionError`, so an existing offline fallback catches it, but **explicitly not evidence that any node is unreachable**. Breaking for anyone who inspected the 401 they used to get back. The Android TV client surveyed its own exposure before implementation and reported zero: no literal `401` anywhere in its tree and no `.fetch(` call sites at all.

**A failed facts lookup is retried within a budget instead of being cached for the life of the generation**, and the instruction carries `factsError`. Core holds playback while it retries, bounded, and if the bound is reached it fails with a message saying the client could not read the file's details. **It does not guess and it does not present a lookup failure as a corrupt file.**

**Core wires throughput itself, and the axis abstains out loud: built, then rebuilt once.** `createMachaServices` attaches the store and installs the recorder, every time, for every host. There is no constructor parameter, no `setTransferRecorder`, no `clientId` option; the first version had all three as escape hatches and Tom's reading was right, that was the host still doing the wiring with extra steps. The store is keyed by an id core **reads and never mints**. The one thing a host does is feed bytes core cannot see (media) through `EndpointRegistry.recordTransferByUrl`, which is additive.

**`MachaClientConfiguration` resolves the host on use rather than capturing it at construction**, which had left a module-scope instance pinned to a memory map for the life of the process, the defect that made the central fix necessary in the first place.

**`MACHA_STORAGE_KEY_PREFIXES` loses `macha.volume.v1.`.** `0.11.0` removed `VolumeStore`, so core neither writes nor reads it and the list means the keys core owns today. `runtime/storageKeys.ts` records it as retired and deliberately absent. `macha-client-progress:` stays by contrast, because core still *reads* it. **`MachaHost.storage` states the obligation it always had**, and `isMachaStorageKey` now says what it does and does not answer; its doc comment had told hosts to do the wrong thing, and following it would have dropped `macha.clientId.v1` at hydration on both React Native clients, giving a fresh client id on every cold start and orphaning Continue Watching, the queue, the playlists and the music library. **A larger version of the incident that function exists to prevent.**

**Decision 4, one storage key convention, was blocked rather than built** and remains open: the obvious target names collide with keys the phone client already owns, and the migration would overwrite them. See ACTIVE.md.

All three clients returned GO against the published tarball: the web client from a fresh clone with no `macha-ts` on disk, the phone client at 100 tests, the Android TV client at 166 tests with the Hermes bundle byte-identical between working tree and fresh clone.

**The release's central fix stayed unverified, and no automated check can verify it.** The `memoryStorage` capture typechecked, bundled and passed a green suite while a viewer lost their configured endpoint on every restart. A green suite says nothing about whether the getter actually fixed it; that needs a device session on a television. Recorded here because it is the clearest case this project has of **a test suite being structurally incapable of the failure it is standing in for**.

---

## 0.11.0: artwork stops renaming itself, and volume leaves core

**Artwork URLs stop varying the one field that is not the content.** The path is already the SHA-256 of the bytes and the signature covers the id and expiry and **never the host**, so every component was a content address except the origin, and the origin varied by accident: candidates were ordered by the *streaming* preferred endpoint, and the capability in a catalogue payload is absolutised against whichever node answered that read. A pre-emptive swap therefore renamed every poster, and the platform HTTP cache (which keys on the whole URL, and which core neither owns nor can re-key) re-downloaded bytes it already held.

Measured, not reasoned: one swap, then 29 posters re-fetched at 2.7–3.0 s each. Same artwork id, same `?exp&sig`, three hosts, byte-identical: 3 ms from disk cache on the node already held, 923 ms over the wire on another. **The bytes were in the cache the whole time.** Keep the irony, it is the argument: the swap is chosen *for throughput*, and "this node is faster" says nothing about whose artwork this viewer's browser already holds.

`ArtworkHostPreference` gives artwork its own sticky host, persisted, independent of streaming; `MediaApi.noteArtworkLoaded` feeds it. **Not a cache and not a choice of node**: it orders URLs the cluster already offered, so a host that is down or cooling off contributes no candidate and ordinary failover applies untouched. Preference follows success only. Sticky rather than deterministic on purpose: a canonical host would change every key at once when the node set changed and fail every poster when that node was down, losing the warm cache exactly when it is needed. **The goal is warmth, not determinism.** Verified live by the web client: after the fix, a reload issued *zero artwork requests at all*: not cache hits, no requests.

**`VolumeStore` removed.** Zero consumers inside the package, and `PlaybackRuntime.setVolume` forwarded to the player without ever reading it, already disconnected. It could not be universal either: core's own Samsung platform returns 1 from `initialVolume` because the television owns volume. A browser-page preference in a package whose whole claim is that it assumes no browser. Both real consumers took a local copy first, so no build broke at any point.

Kept, and the distinction is the lesson: `Platform.initialVolume?`, `Player.setVolume?` and `PlaybackRuntime.setVolume`. **Applying a volume and persisting one share a word and nothing else.** This plan twice said otherwise and scheduled the runtime method for deletion alongside a store it never touched; both clients caught it from opposite ends: one by reading the code, one by pointing at a hook that passes the *effective* level to the runtime and the *stored* level to the store, four lines apart. Written onto the method.

**The build compiles to a staging directory and renames it into place.** Every client resolves this package through a `file:` link and reads `dist` live. Emitting in place left orphans that `dist:check` is structurally blind to: it compares mtimes of files that *exist*, so a vanished source is the one case it cannot see. Emptying `dist` first made the window *worse*: a client watched its whole suite collapse to "45 files failed / no tests" and went looking for a breakage in its own tree first. Staging plus an atomic `rename` closes both instead of trading one for the other, and a failed compile leaves `dist` untouched.

**The package is called `@machafoundation/core` everywhere at last**: 17 places said `@macha/core`, including both `dist-check` failure messages (read only by someone already blocked, naming a package that did not exist) and a `package-lock.json` that disagreed with its own manifest.

**Comments corrected where they had been measured false rather than merely aged:** the artwork churn is the host and not the signature; the capability expiry bound is a *relationship* (always more than one TTL, at most two) rather than "24 to 48 hours", because the bucket *is* the TTL and a hard-coded figure would quietly rot on a reconfigured cluster; and a re-minted session must not be assumed able to browse.

720 tests in 59 files.

---

## 0.10.0: one account model, no special anonymous

The type was called `AnonymousSession` and was the type of **every** session, including one minted from a username and password. **That one wrong word produced four defects**, and correcting it made the model simpler rather than more elaborate: one `Session`, one mint, one storage policy, and one question after any re-mint: *did the account change?*

Tom's principle, which is the whole release: the account an empty credential set authenticates is special in exactly three places, all server-side: it cannot be renamed or deleted, it has no password, and it can mint with no credentials where a deployment allows it. **In every other respect it is just another account with variable roles, and core enforces none of those edge cases.** A client reflecting them in its UI reads the server's per-record `mutable`, never a name comparison: right for that account, right for root, right for whatever is protected next.

- **Renamed, hard cut, no aliases:** `Session`, `mintSession`, `mintSessionAnyNode`, `validateSession`, `validateSessionAnyNode`.
- **The cache keeps the whole session.** `cacheSession` had always written `username` and `roles`; `loadCachedSession` parsed them and threw them away, so a restored session was structurally indistinguishable from a freshly minted anonymous one and core could not tell after a reload that it had ever been signed in. *That single gap explained three items this file had been treating separately.*
- **One storage policy through `MachaHost.secureStorage?`**, optional, falling back to persistent `storage`, with **every** session going there rather than only a credentialed one. `ephemeralStorage` removed: `SessionManager` was its only reader, and a seam nothing reads would let a host set it expecting session behaviour and get none. Key moved to `macha.session.v1`, free exactly once, because moving out of tab-lifetime storage already forced one fresh mint everywhere.
- **`lastIdentityChange`** reports when a session stops belonging to the account it belonged to, **as a comparison rather than a special case**. Core records `from`, `to`, `when` and says nothing about what it means: a 401 does not distinguish an expiry from a revoke from a `credential_generation` bump. Signed-in→anonymous is reported; anonymous→anonymous is not; a node too old to state a username reports nothing rather than inventing a sign-out.
- **`signOut()` revokes server-side and does not mint a replacement.** Forgetting a token is not signing out. Local state clears first and unconditionally, then the revoke runs and its failure is **not** swallowed.
- **A ready session is published *with* the session, not ahead of it.** `settle()` ran at the top of `adopt()`, so the first notification carried `isReady === true` with no token and no roles, indistinguishable from a session granted nothing, which is how a privileged viewer lands on a login screen. **Predicted by a client from the shape of its own three-state gate before it had written any code.**
- **Storage keys exported and documented** (`MACHA_STORAGE_KEYS`, `isMachaStorageKey`), after a client filtered its store on one of core's two undocumented key conventions and silently lost every session on every cold start.
- **The refusal walk is unchanged, by decision.** On a 403 during mint, credentials present stops the walk because the table is replicated; credentials absent continues, because allow-anonymous is per-node configuration and one stale node must not speak for the cluster.

Also in this release: **`hlsWalk`** absorbs both HLS manifest walks from two clients over one shared target primitive, fixing a non-manifest answer that destroyed promotable standbys (an inability to *measure* reported as a failure) and a 5 s deadline that sat *below* the server's 6 s segment hold, so a node producing its first fragment could never pass. **`EndpointHealthMonitor.probeNow()`** for an off-cycle probe. **`PlaybackQueueStore` and `ContinueWatchingStore`** made safe for a reactive caller. **The stall watchdog** no longer condemns a node whose timeline just moved under it: a re-based buffer high-water mark on any discontinuity, a re-arm after `suspend()`, and a budget comment that had claimed the margin made a hold safe.

**Verified on hardware**, which nothing else in the release was: a Blackview A85 against the live cluster: cold start, sign in, **force-stop, relaunch, still signed in.**

---

## 0.9.0: liveness without a role, and a failover that stops trusting what it replaced

Every P0 from the 2026-09-12 review is closed in this release, along with the whole of the session-state work four client sessions asked for on 2026-09-13.

**Breaking, for consumers:** `validateAnonymousSession` and `validateAnonymousSessionAnyNode` return the session record (`CurrentSession | undefined`) rather than a boolean; `UserRole` gained `view_status`, which breaks any exhaustive `Record<UserRole, …>` until the client adds the member; `EndpointCandidate` gained a required `ready`; and `ConnectionCheckResult` gained a required `unconfirmed`. Behaviourally: liveness moved to `/api/v1/health`, teardown after a failover belongs to the resolver alone, and the endpoint ranking cascade is an order rather than a comparator, so candidate order can differ from 0.8.1 given the same evidence.

**The session lifecycle owns roles, and there is nothing to retry.** Re-reading what a session may do was the one part of the lifecycle living outside `SessionManager`, and the web client's failure showed why that matters: it fetched roles once per API identity, and failover changes the preferred endpoint *inside* the registry without changing that identity, so nothing ever re-asked. One transient failure left roles unknown for a whole run, and unknown means "show everything", so the viewer got a full navigation where every section failed on touch.

The fix turned out not to need the backoff loop the client had built. Roles already arrive with the token on **both** paths: the mint response states them, and `validateAnonymousSession` was making exactly the request that returns them and discarding the body. So it now returns the session record instead of a boolean, the warm-reload path adopts the roles it already paid for, and `SessionManager.roles` is populated on every path that produces a token. There is no separate fetch to fail, so there is nothing to retry.

`undefined` is unknown and an empty array is a session granted nothing, kept apart the whole way down and fed to `sessionPermits`/`sessionLockedOut`. A node that does not state roles leaves it `undefined` forever, which is the permissive answer and the right one. Adopting a token that states no roles leaves a known answer alone rather than overwriting it with `undefined`; that would turn a session granted nothing back into a session permitted everything. Losing the token clears it, because a session that no longer exists says nothing about what it could do.

**What a role list means is core's answer now.** `sessionPermits(roles, role)` and `sessionLockedOut(roles)`, both written independently in two clients before they were written here, which is the argument for their being policy rather than presentation. If two clients disagree about what a role list means, the same account behaves differently on a television and a phone, and nobody finds that quickly because neither client looks wrong on its own.

Unknown is `undefined` rather than a separate `known` flag, so it cannot be forgotten at a call site: a caller holding roles it has not fetched gets the permissive answer by construction. **Unknown is not none**: a session record still in flight, or from a node too old to have the route, must never read as a session with no privileges, or navigation empties for everyone the moment one node is slow. And an empty array is a real mintable state since 0.38.4, not an error: removing `media_viewer` from the anonymous account is how a registered-users-only deployment is configured. Collapsing the two puts a login wall in front of a viewer whose only problem is a slow node, which one client built and removed before it shipped.

**The liveness fallback cannot be keyed on 404, and the reason is better than the one I first wrote.** Authentication runs before routing, so a node too old to have `/api/v1/health` never reaches the part that would report the route missing: it answers **401**. A 404-only fallback would have fired on every node except the single one in the field that needs it. Confirmed against the server source after the original comment cited a measurement attributed to the wrong node.

**`view_status` is a role.** Added to `UserRole` and `USER_ROLES` for server 0.38.5, which gates `/api/v1/status` and `/api/v1/status/*` behind it. It gates the *diagnostic* view (node roster, per-node capacity, who is being asked for what) and nothing else: liveness is `/api/v1/health`, which needs no session and no role and is what this package probes, so health, ranking and failover do not depend on a viewer holding it. `USER_ROLES` is now derived from a `Record<UserRole, true>`, so a role added to the type and forgotten in the array fails the build instead of becoming a role that exists and is invisible in every client's picker.

**`SessionManager` says why there is no token.** `authorization()` returning `undefined` with `isReady` settled `true` said the same thing whether the cluster refused to mint or nothing answered, and those need opposite handling: a refusal deserves a login, being away from home deserves a notice over what is already on screen and a retry. Three client sessions asked for this on the same day, in three shapes, having each built something on the guess and removed it again; the Android TV one had a login wall whose condition re-evaluated on every notification, so a network blip mid-film would have replaced a playing film with a sign-in screen.

`lastMintFailure` is the fact core already had and was discarding: `reason` (`refused` or `unreachable`), plus the `status`, `code` and `message` where a node gave them. Cleared the instant a session is adopted and published through the existing `subscribe()`, so a consumer reacting to a notification never acts on a reason already resolved. `isReady === false` still answers the third state, "still asking". Not a new lifecycle.

**The liveness probe falls back on a refusal, not only on a 404.** Measured on the live cluster by two client sessions: one node answers `401` to a tokenless `/api/v1/health` and `403` to a role-less one, while serving the old route. Treating only `404` as "this route cannot answer" left that node permanently ungraded (no latency samples, no pre-emptive swap) for running a build that gates liveness. Any answer that is not a liveness answer now falls through to the old route once. The fallback is no better for a role-less session, since the old route needs `media_viewer` too; it is a fallback because it is *different*, and a node that refuses both ends up ungraded rather than condemned.

Probing unauthenticated was considered and dropped on the evidence: the node that gates liveness refuses it either way, so it buys nothing there, and it would route around the transport a host injects through `auth`.

**Liveness moved off the routes that became privileged.** Server 0.38.5 gates `/api/v1/status` behind a new `view_status` role, and the catalogue routes already needed `media_viewer`, so every probe core made for *liveness* was about to be answered `403` for a session the cluster had granted nothing, and `probeKnownEndpoints` recorded any non-ok answer as a probe failure, which would have left every node permanently ungraded, taking latency sampling and the pre-emptive swap with it. `GET /api/v1/health` needs no session and no role; `LIVENESS_PATH` is the single copy of it in the package.

Three call sites moved, and the P0 connection-gate lockout is fixed as a consequence: `checkEndpointConfiguration` now asks the liveness route and reports **any** HTTP answer as reached, with `unconfirmed` naming the ones that answered without a 2xx. A 401 is an answer, and requiring `response.ok` against nodes that all answer 401 unauthenticated is why a fresh install could not be configured at all.

The probe now distinguishes what each answer actually says, rather than success from everything else: 2xx is health with a latency sample, a 5xx is the node stating it is *not* serving (`503 starting`, `503 failed`) and is recorded as a probe failure, no answer at all is a probe failure, and a 404 or any other status records **nothing in either direction**: reached, nothing learned. A 404 also falls back to the old route once, because one node is stranded on 0.38.1 and would otherwise be a second-class node for having an old build.

`validateAnonymousSession` asks `GET /api/v1/session` instead of the catalogue: a session's own record is the one thing it can always ask about, because the answer is about the asker. A role-gated probe would have classified every cached token dead on every reload for a role-less viewer, having been told nothing about the token at all.

Checked and **not** changed: an auth refusal already never demotes an endpoint. `endpointRouting.ts:160` throws before `recordFailure` for anything `retryableEndpointFailure` rejects, and `endpointFailure.ts:73` admits only 429 and 5xx. The React Native client had measured this on a device (`probe-cycle` holding at `reachable: 3, known: 3` while every call was refused), and the code agrees with the measurement.

**A refusal stops being reported as an unreachable cluster.** Three client sessions reported the same gap on the same day, each with different evidence, and two had built and removed a dangerous workaround for it. Three fixes, all in the mint path:

*The server's error envelope is parsed.* `mintAnonymousSession` read `record.message` off the top level, but Macha answers `{ error: { code, message } }`, so every refusal degraded to status plus `statusText`, and `statusText` is empty on React Native's fetch, so a wrong password reached a viewer on a device as *"Could not start a session: 401"* while the server's own sentence sat unread in the body. It now goes through `parseErrorEnvelope`, which `MachaUsersApi` already used for exactly this, and `SessionAuthError` carries the `code`. That code is load-bearing, not diagnostic: `anonymous_disabled` is how a deployment says "this cluster requires an account".

*An anonymous refusal is one node's configuration, not the cluster's verdict.* `mintAnonymousSessionAnyNode` threw on the first 401/403 without asking anyone else, justified by credentials being checked against a replicated table: true for a sign-in, false for an anonymous mint, where 403 means "this node does not allow anonymous". The Android TV client watched one stale node answer 403 mid-deployment while the rest would have minted happily. Taking one node's word for the cluster is the thing this package exists not to do. Now: refusal with credentials is final, refusal without them walks on, and the refusal is only reported once every node has given it.

*`mintNow` no longer publishes an unreachable cluster for a refusal.* A node that answered 403 in forty milliseconds has been reached and has stated a policy; `isGatewayConnectionFailure` one file over draws this distinction for every other request in the package.

Still open, and the thing all three clients actually asked for: nothing exposes *why* there is no token. See ACTIVE.md; the shape is a decision rather than a defect.

**Two ways a failover still trusted what it had given up on.** Both found by auditing the batch above against the thing this package is for, rather than by a failing test.

*The exclusion relaxation only worked in a two-node cluster.* It relaxed when the candidate list was **empty**, which is a different question from whether anything usable is left: with three nodes, one cooling down from failed health probes keeps the list non-empty, so the recovery walked to the endpoint already known to be unwell, failed, and gave up while a node that recovered an hour ago sat excluded and idle. It now relaxes when nothing outside the exclusion is **ready**. That needed `EndpointCandidate.ready`, because `retryAt` is a reading of the registry's own clock and no caller can compare against it: `MachaHost.now()` is a duration clock with an arbitrary origin. Talked myself out of adding that field the first time; it was the whole fix. Nothing waits for a cooldown: an attempt that fails costs one request, and waiting on a timer is not a trade this package makes.

*A source being replaced could still move the resume point.* Dropping its errors fixed the fatal screen and left the assumption in place: the element goes on emitting, and one reporting zero as it tears down became the position the replacement was activated at. Now forward-only while a failover is in flight: real progress through the buffered tail moves the resume point, nothing a dying source says moves it back, and a viewer seek is exempt. It is **not** stopped or unsubscribed, which was the other candidate fix and the wrong one; its buffered tail is what covers the gap, including on clients whose hardware cannot do seamless failover at all. The test reads `+0` against the old code, so the hazard was real rather than theoretical.

**The exclusion set stops retiring nodes for the rest of the film.** `failedGenerationEndpoints` only ever grew (cleared by `resolve()` and nothing else), so on a long item it eventually named every node. Two nodes and a two-hour film: A blips at minute ten, B at minute ninety, the candidate list is empty, and the viewer gets a bare `No untried Macha playback endpoint remains`, terminal, while A has been probed healthy for eighty minutes. When the set would leave nothing, `failover` now collapses it to the one endpoint that must never be chosen: the one being failed away from this second. Everything else has had a cooldown, and probably a successful probe, since it last misbehaved, and the registry's ordering already puts anything out of cooldown ahead of anything still in it. Standby preparation is deliberately not relaxed: its exclusion holds the endpoint in service, and relaxing it would prepare a rescue on the node the rescue exists to escape. A consequence worth having on its own: there is now always an endpoint left to try, so what reaches the viewer is a real node's real failure rather than a sentence about bookkeeping.

**One failure, one record, and one teardown policy.** `failover` recorded the endpoint failure once, then the fire-and-forget `stop()` hit the same dead node, threw, and recorded it again; because `stop()` deletes the map entry only on success the session survived, so the coordinator's superseded cleanup DELETEd it again, recorded a third time, and retried with backoff: another record per attempt. One observation walked a cooldown ladder meant for a node failing repeatedly.

`releaseFailedSession` now calls the node resolver directly, so nothing is charged for the close, and drops the map entry *before* the first attempt rather than after a success: the session is abandoned whether or not the node ever acknowledges it. It carries its own retry ladder: five attempts over about half a minute, bounded because nothing can cancel those timers, with the give-up logged rather than swallowed.

The coordinator's deferred cleanup is deleted, decided with Tom. The resolver is the only layer all four clients pass through (two call `failover` directly and never build a coordinator), and the deferral was protecting nothing, since the lease being held belongs to the node that just stopped serving. `promoteReadyAlternate` closes the primary it abandons directly, as the silent direct promotion already did. The integration test now asserts the surviving policy specifically: the DELETE lands as the session is abandoned, with no buffered evidence on the replacement asked for first.

**The standby path restates the carriage too, and a mismatched standby is refused.** `withServedSegmentContainer` ran only on `failover`'s fresh-create branch, so a replacement built after the fact asked for the right container and one prepared in advance did not: the same defect through whichever door nobody looked at. `prepareAlternate` now applies it, and `failover` no longer accepts a prepared alternate on endpoint id and `mediaId` alone: a standby whose mode differs, or which reports a different served container while both are transformed, is refused and a fresh generation is created instead. An unreported container is deliberately not a mismatch: a node that does not say what it served gives no grounds to throw away a rescue that is built and ready. Nothing is closed on that path: the coordinator already stops every alternate that is not the session it activates, and a second owner would be worse than the gap.

Latent rather than live when it was found (`prepareAlternate` has one caller and the client that would have been bitten does not use it), and closed on that basis: before something starts preparing alternates without a coordinator, not after.

**The no-facts fallback asks for the host's container.** `instructedPreferences` fell back to `{ ...preferences, mode: 'transcode' }` with no `container`, though `segmentContainer` needs neither the profile nor the node's operations to decide one. A Samsung host with `preferSegmentContainer: 'mpegts'` whose facts lookup failed therefore got transcode with no carriage stated, the node defaulted to fMP4, and failover's `withServedSegmentContainer` faithfully restated fMP4 into every replacement: the silent starvation 0.6.3 already paid for once. `segmentContainer` is now exported and called on that path, and the container is reported on the instruction as well as sent. Carriage is decided by the host and the device alone, which is exactly why a failed facts lookup has no business changing it.

**A retry is seeded from the instruction, not the server echo.** `PlaybackRuntime.retry()` rebuilt its preferences from `session.preferences`, which is wrong twice over. The echo carries no `container`, so the retry asked for no carriage: the same fault as above, one layer up. And its concrete `mode`, arriving as `initialPreferences.mode`, is indistinguishable from a mode the viewer picked: `chosenByViewer: true` was reported to the host for a decision the chooser made, the chooser was skipped on the retry, and the one-shot 400 downgrade in `resolveInstructed` was disabled along with it. A chooser-made decision now retries as `choose` (it should be made again, since a retry usually lands on a different node and the instruction is the thing in question), and only a mode the viewer actually picked is restated, with its carriage. Three tests, all red first.

**A second failure from a dying source no longer discards the recovery.** `failNow` started a failover only when none was already running and otherwise fell through to `failTerminal`. But the old source is neither stopped nor unsubscribed while the replacement is negotiated, so it keeps emitting: a fatal error starts the failover POST, the element plays out its buffered tail and reports `ended` short of duration one to three seconds later, `onPlayerEvent` correctly reads that as a premature end, and the second failure (same source, same outage) went terminal. The coordinator then closed and the freshly created replacement was discarded by the disposed path, so the viewer got the fatal screen with a working node seconds away. An endpoint-retryable failure arriving while a failover is in flight is now logged and dropped, which is the posture `promoteReadyAlternate` already takes for a degradation in the same window.

The test sends two failure signals from one dead source, which nothing did before. Against the old code it fails in the exact shape described: the replacement is built and playing, and `fatalError` is set anyway.

**A generation admitted after the deadline is closed rather than stranded.** `awaitWithEndpointDeadline` rejects at 12 s and deliberately leaves the POST running (cancelling it would tell the node nothing about whether to keep the work), but the late success was then dropped on the floor: never recorded, never returned, never closed. The idempotency key is no help, because sessions are node-local and the retry lands elsewhere. So the slow node the deadline exists to route around was the one left holding a session, on a one-slot node its only transcode slot, until `session_idle` reclaimed it half an hour later. The deadline now hands the late value back to the caller, which closes it against the node that admitted it, using the node-local id, the only identifier that node has ever heard of. It is never recorded as endpoint evidence in either direction: the node did nothing wrong, and the attempt that timed out has already charged it.

**The ranking comparator is an order again.** Every measured axis compared pairs against a threshold inside `sort`, and threshold indifference is not transitive: at 20/65/110 ms against the 50 ms floor, A ties B and B ties C while A beats C. `sort` handed a cycle returns whatever its implementation returns, so the same three nodes with the same evidence produced a different head depending only on the order they were typed in, the WAN node winning, with `selectionAxis()` reporting that no measurement had decided it. Reproduced before the fix, and the test that reproduces it now sits in the suite.

The measured axes are now successive filters: each keeps whatever is within threshold of the best value *still in contention* and puts the rest behind it, re-running the same axis on those so the tail stays ordered rather than becoming a discard. The best is taken within the surviving pool, never globally, so a node in a failure cooldown with the fastest link cannot rank a healthy one behind it. The axes that were already a total order (availability, sticky, the cooldown deadline, the failure count) stay a plain sort key, which is what they always were. `selectionAxis()` is now read off the ranking that produced the list instead of recomputed from the top two afterwards, so it can no longer disagree with the order it describes.

Four tests, all with three endpoints, which is the reason this was invisible: a threshold compared pairwise is only an order when there is one pair, and every existing registry test used two. One of the four is the reproduction and was red before the fix; the other three pin the new behaviour: same head and same axis whichever order the three are configured in, an ordered tail, and the surviving-pool rule.

**Session minting has a deadline.** `mintAnonymousSession` and `validateAnonymousSession` called bare `fetch` with no signal, and they are the one path the whole application waits on: `SessionManager.fetch` holds every request on `inFlight` through bootstrap and through a 401 re-mint. Nothing above could impose the deadline either: a `fetchWithTimeout` wrapped around one of those callers composes a controller the mint never sees, so a node that died without an RST left a half-open socket that cost the OS timeout, per candidate, with the client frozen behind it. Both now go through `fetchWithTimeout` at `DEFAULT_REQUEST_TIMEOUT_MS`, which makes that constant's doc claim true for the first time; it now names this path, because a mint is not part of the layer the comment described.

Three tests, all confirmed red first, and red in the shape that matters: against the old source they do not fail, they hang until the harness kills them. A mint into a black hole now ends as a `MachaConnectionError` at the deadline, the any-node walk reaches the second node and charges the first with a failure, and the warm-reload validation gives up on the same deadline instead of becoming the slowest thing in a reload.

---

## 0.8.1: the first tests on the accounts work

**`signIn` has coverage.** The three users modules shipped in 0.8.0 with no test file at all. This is the first of it, on the credential path: that credentials go out on the same route as an anonymous mint and the username the server names is kept, that a refused password does **not** mark the node unhealthy and does not walk to the next node, and that a node which cannot answer at all still walks.

The middle one is a review finding caught before it could bite: `mintAnonymousSessionAnyNode` charged every error to the endpoint, so a wrong password would have cooled down every node in the cluster in turn and then reported the cluster unreachable. A refusal is an answer, and answering is what a healthy node does.

Also: the review record narrowed the bootstrap-lockout finding to callers of `checkEndpointConfiguration` after the phone client showed its own probe already accepts a 401, and gained two items the accounts work exposed: the two clients now disagreeing about how `logout()` and `signOut()` compose, and the undocumented obligation to stop playback before changing identity.

## 0.8.0: accounts, and the defects a review found

**The probe cache-buster no longer restarts every page load.** `cacheBustedProbeUrl` took its value from `machaHost().now()` (`performance.now()` on a browser, so near zero on every load), and the first probe of a load fires at a fixed point in startup. Measured on the running web client: two consecutive reloads gave 744 and 571. A few hundred integers wide, re-entered from the beginning each time, so a cache could answer a probe for a node that is gone and report a dead node healthy. Now the wall clock plus a counter, the counter because two endpoints in a cycle are probed in the same millisecond. The latency half stays monotonic; they are different clocks for different jobs.

**`MachaHost.now()` says what it costs to get wrong.** The declaration already said "for measuring durations only" and that did not stop two people in one day, so the consequence now sits beside it with the three cases: the bandwidth freshness window that would silently stop existing, the signed capability expiry a from-arbitrary-origin clock cannot express, and the cache-buster above, which is the same confusion running the other way.

**`checkPlatformSurface` probes the three built-ins `titleIndex` is built on**: `Intl.Collator` with `sensitivity`/`numeric`, `String.prototype.normalize`, and `\p{M}`. Hermes has shipped `Intl` partially, and a partial `Intl` **degrades to a wrong sort order rather than throwing**, so nothing else would ever report it; on a TV the casualty is the alphabet-jump strip, which is the navigation affordance itself. Each probe asserts a specific answer rather than presence, because presence is what a partial implementation has.

**Promotion on degradation closes the primary it walked away from.** `promoteReadyAlternate` passed a fresh record to `beginSupersededCleanup`, which acts only on the record it already owns, so the call was a no-op and nothing on that path ever closed the promoted-from session. A node counts a session against `max_video_transcodes` until `session_idle`, 30 minutes, so every promotion on a one-slot node stranded the slot. The comment added the same day claiming *"every path here that abandons one calls `resolver.stop()`"* was false for this path when it was written. Found by review, reproduced before fixing: after two degradations and a promotion, `resolver.stop` had zero calls. The test that should have caught it asserted only the play call.

**A refused seek no longer pins intent.** On a stream with `canSeek: false` the guard sat *below* the intent mutation, so `positionRevision`, `seekIntentActive` and the intent/event patch all ran before the refusal. `onPlayerEvent` then ignored real positions until within 1.5 s of a target the player would never reach: `seekBy` built on the phantom, a failover asked the next node to start there, and the runtime recorded it as `startPositionMs`. `rollbackUnfulfilledSeek` never ran because no mutation was ever queued. The return value and the notice are unchanged, so no client needs to do anything.

**Failover closes the session it walks away from.** `ClusterPlaybackResolver.failover` recorded the endpoint failure, created a replacement, and abandoned the old session without a `DELETE`. A node counts a session against `max_video_transcodes` from admission until `session_idle` (30 minutes), so failing away from a node that is alive but slow closed it to every other viewer's transcode for half an hour. Never awaited: a slow node is exactly where failover fires. Found by the phone client; the decision to abandon is made in the resolver, so closing belongs there.

**Failover asks for the carriage the failed generation was served with.** `withServedSegmentContainer` uses `output.container` (what the node *served*) rather than what the instruction asked for. A PATCH seeds from existing preferences and inherits the container; **creation does not**, defaulting to `fmp4`, and `failover` falls through to `create`. Placed in the resolver rather than the coordinator so it reaches every consumer, not the three that drive a coordinator.

**A transcode standby is held for 8 s, not 30 s.** Prices the window by what the standby costs the node: a transcode holds the only video slot, remux and direct hold a session record and nothing anyone is competing for.

**`SERVER_SEGMENT_HOLD_MS` and `playbackFailureKindForStatus` have one home.** The server's 6 s hold existed as a comment, a test literal and a client constant: three declarations of one server fact. `MEDIA_STALL_TIMEOUT_MS` is now expressed *against* it rather than as a number. The 500/503/404 mapping was specified in prose and implemented once per player, in JavaScript and in Kotlin, putting wire knowledge inside platform adapters.

**`checkPlatformSurface()` and `missingRequiredSurface()`**, from the Android TV client. Probes what a host actually provides at runtime, since the compile gate only proves what core reaches for. Never throws; names the member; `required` derived from one list rather than a boolean per probe.

**`formatPlaybackTime`.** All three clients had a copy and agreed on the entire visual contract; they differed only on non-finite input. The web client recommended against its own version: *"the rule is a good one, it just does not apply to a branch that has never rendered."*

**Documents.** `HISTORY.md` written; README cut to 133 lines and several false claims fixed, including a dev-dependency list, a bullet count, and "no browser globals".

---

## 0.7.0: stall detection, and the DOM out of core

`MediaStartWatchdog` and `MediaStallWatchdog`, ported from the web client where they were written and measured. Deliberately **not** wired into `PlaybackCoordinator`: a derived stall would be a second source feeding `degrade()` on the one platform that already has a degradation channel, and promotion reloads the element where Direct Play's byte-level swap does not. The 17 ms seamless web failover therefore cannot change, by construction rather than by measurement.

`DOMException` removed from twelve call sites. It is a browser global, not an ECMAScript one, and `signal.reason ?? new DOMException(...)` meant the fallback almost never ran on the web and *always* ran on React Native, so the one platform that could not evaluate it was the one that always reached it.

`PlaybackRuntime.attach/detach` widened from `HTMLElement` to `PlaybackHost`.

Both of those compiled and passed the whole suite while being wrong, so the boundary became mechanical: `tsconfig.nodom.json` plus `types/platform-neutral.d.ts`, run as `lint:platform` and part of `build`.

The health probe busts its own URL, because `cache: 'no-store'` sends a directive on a browser, rewrites the URL on React Native and **does not exist at all** on Tizen 3, where a cached `catalogue/status` would let a dead node report healthy.

## 0.6.4: the manual bearer token removed

`apiToken`/`setApiToken` and `checkEndpointConfiguration`'s `bearerToken` argument gone; the pre-save ping is deliberately unauthenticated. `fixedBearerToken` kept (it is `NO_AUTH`'s definition and the test double across ten suites), with its documentation corrected so nobody reintroduces a configuring caller.

**Reverted before shipping:** a storage sweep for the abandoned `macha-api-token` key. The rule was right and the situation was not: Macha has not shipped, so no viewer has ever typed one. It would have put a permanent migration in two repositories to clean up data that was never created.

## 0.6.3: failover restates the segment container

Tom's. `container` is not among a session's confirmed preferences, so rebuilding from those dropped it and every replacement node handed a Samsung set fMP4 where it had asked for MPEG-TS. Each silent starvation was charged to a healthy node until the candidate list emptied, surfacing as "no untried endpoint remains" with three working nodes.

## 0.6.2: `memory_total_bytes`

Display only, and the comment says so: ranking on total memory would prefer a large thrashing machine to a small healthy one, which is the axis voting for the wrong node. Available memory was considered and declined: on Linux it is mostly page cache and swings without meaning, on a cluster whose entire workload is serving large files.

## 0.6.1: promote a ready standby

`degrade()` returned early whenever an alternate existed, so every failure after the first was discarded without even being logged, and the only consumer of the standby ran on terminal failure, roughly sixty seconds away behind a player's retry budget. Measured: ready at 267 ms, discarded unused at 30 s, rebuilt from scratch at 63 s.

**Retracted afterwards:** the theory that a standby aged past the node's reclaim interval and promoted onto a dead session. The reporter's own measurement killed it (promoted in 3 ms, so it cannot have aged into anything), and the two server clocks are independent: `pipeline_idle` reclaims the engine, `session_idle` erases the session. An aged standby is a live session with a cold engine. That standby was dead and the cause is still unknown.

## 0.6.0: `api_endpoint`, capacity-aware routing, cancellable reads

Endpoint ranking stopped falling through to the order endpoints were typed into a config file. `api_endpoint` replaced `api_host`/`api_port`, deleting the scheme-inference machinery rather than improving it. `AbortSignal` on reads cancels the *walk*, not just the attempt in flight. `not-ready` added for a fragment a node has not produced yet. `artworkUrls` returns sources that say whether they need a header, rather than strings that do not.

## 0.5.0 and earlier

Carriage: preferring a segment container, reading back what was served, telling a manifest from a direct hand-off, and source failure reasons. `0.3.0` moved the playback decision from the server into the client, which is the idea most of this package is arranged around. See [HISTORY.md](../HISTORY.md).

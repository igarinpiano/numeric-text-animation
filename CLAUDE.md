# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`numeric-text-animation` is a zero-dependency vanilla-JS library (single file: `src/index.js`) that animates a text/number element's value with a SwiftUI `numericText`-style per-character slide, motion blur, and cross-fade. It ships as ESM, CJS, and a minified IIFE for `<script>`/CDN use.

## Commands

```sh
npm install
npm run build   # node build.js — esbuild bundles src/index.js → dist/ (esm, cjs, iife+min), with sourcemaps
npm run dev      # same build, but --watch
```

There is no test suite and no lint config in this repo — don't invent `npm test`/`npm run lint` commands or assume CI runs them. Verify behavior by exercising the demo pages in a browser (see below).

Publishing to npm is manual only: GitHub Actions workflow `.github/workflows/npm-publish.yml` is `workflow_dispatch`-only (no push/tag trigger) and uses OIDC Trusted Publishing, not a token. Run it on `main` once `package.json` has the new version: after a successful publish its `tag` job pushes a lightweight `v<version>` tag on the published commit, so nobody has to push the tag by hand. If the version is already on npm it skips publishing and only makes sure the tag is on the commit npm recorded (`gitHead`), so it is safe to re-run; it refuses to move a tag that points elsewhere. It builds `dist/` from source as part of the publish job, so `dist/` does not strictly need to be committed up to date for a release to work — but it currently is committed, so keep it in sync with `src/` when you change source (`npm run build`) rather than leaving it stale.

## Local preview / manual testing

Demo pages (`demo/index.html`, `demo/stress.html`) import `../src/index.js` directly via a native ES module `<script type="module">`, so they must be served over HTTP, not opened as `file://`:

```sh
python3 -m http.server 8123   # from repo root
# http://localhost:8123/demo/index.html   — live demo: drag the big number, tune every option, copy the code
# http://localhost:8123/demo/stress.html  — retarget/interruption stress test w/ blur/fade/duration sliders
```

**Gotcha:** `python3 -m http.server` sends no `Cache-Control` header, so the browser can silently serve a stale cached `src/index.js` after an edit. Hard-reload, or serve with a handler that sends `Cache-Control: no-store`, or cache-bust ad-hoc probes with `import('/src/index.js?v='+Date.now())`.

`demo/index.html` uses the device's own fonts (SF Pro / SF Mono on Apple devices via `system-ui` / `ui-monospace`); the one web font, Big Shoulders Display, loads only when its "Condensed" display option is chosen. Keep it that way. `demo/index.html` on GitHub Pages imports the repo's own `../src/index.js` (not the jsdelivr CDN build), so the published demo reflects whatever is on the Pages-published branch at the last Pages rebuild — it does not track the npm/CDN release.

Because animation state depends on `requestAnimationFrame`/WAAPI timelines, a backgrounded tab/window pauses the document timeline and throttles timers — don't trust time-based animation observations made while the page isn't foregrounded. For deterministic frame inspection, drive a `track`'s animation clock manually (`anim.currentTime = ms`, then read `getComputedStyle(track).transform`) rather than waiting on wall-clock timers.

## Architecture

Everything lives in **one class**, `NumericText` in `src/index.js`. There is no framework, no build-time codegen, no other source modules — read this file top to bottom to understand the whole library.

### The core animation model: keyed-token diffing + FLIP + WAAPI

1. **Tokenize.** `.set(value)` formats the value to a string (`_format`), then splits it into keyed character tokens:
   - `parseNumeric` keys by decimal place (`d3`, `d2`, ... for integer digits counting from the decimal point, `sp{place}` for thousands-separator commas, `dt` for the decimal point, `df1`, `df2`... for fractional digits). Keys are stable across values of different lengths so digits that represent "the same place" diff correctly even when the number of digits changes (e.g. 999 → 1000).
   - `parseNumeric` gives a leading minus sign its own key (`sg`) so it never slides into a digit (-5 → -15).
   - `parseTime` (for `type: 'time'`, value = seconds, formatted `M:SS` / `H:MM:SS`) keys by place from the right: `s0`, `s1` seconds, `m0`, `m1` minutes, `h0`... hours, `cm`/`ch` for the colons, `sg` for a minus sign — so 10:00 → 9:59 and 1:00:00 → 59:59 line up the same places.
   - `type: 'string'` is keyed *against the previous value* in `_animate` (`alignStrings(old, new)`), not per string: both are cut into runs of digits and runs of anything else, runs are matched by LCS preferring the rightmost matches (a digit run matches any digit run, other runs only identical text), matched digit runs are keyed by place from the right (`m{k}d{place}`), matched text keeps its keys (`m{k}c{i}`, so it stays put) and whatever lies between two matches rolls — except that what both sides of it start and end with keeps its keys and stays (`g{k}p{i}` from the start, `g{k}s{i}` from the end; the middle is keyed by position, `g{k}c{i}`). '2–3限' → '4限': 3→4 rolls, '2–' leaves, '限' stays; 'Starts in' → 'Ends in': 'Start' → 'End' rolls, 's in' stays. Letters shared only in the middle are not matched, so unrelated words don't keep stray letters standing. Because the keys depend on the pair, `_animate` re-keys `_slotMap` (its slots are in old-token order) to the old tokens' keys before measuring. `parseString` (run-based keys) is only used by the static `_render`.
2. **Diff old vs new** by key to find which characters actually changed (a slot's `_ch` differs from the new token's). A slot whose character is unchanged is left as it is (any animation it still has keeps running); `staticSlot` builds the plain slots of the first and the final `_render`.
3. **Each place in the row is a slot (`.nt-slot`) holding glyph layers (`.nt-face`).** The glyph a slot shows sits in flow (`slot._face`, `slot._ch`); glyphs on their way out get `.nt-out` (absolutely positioned over it) and remove themselves when their animation finishes. When a character changes, the glyph on screen leaves (translateY towards `-dir × travel`) and a new layer comes in (from `+dir × travel` to 0), each with its own WAAPI animations — together they look like one odometer reel, but either can be redirected alone. `springFrames(dir, travel, from)` gives both halves of the spring (from = 1 coming in, 0 going out); without `bounce` it is a plain ease. Travel per `clip` mode (`TRAVEL`): 1em for `'hard'`/`'soft'`, 0.55em for `'none'`. Direction (`dir`, `up`) is global for numeric types, `time` included (whole value increased vs decreased) but per-character for `type: 'string'` (compares code points, since strings have no single "increased/decreased"). `.set(value, { direction: 'up' | 'down' })` overrides both: every changed character (and every leaving ghost) moves that way.
   - `clip` (default `'none'`) is a `data-nt-clip` attribute on the container, styled in `injectStyles`: `'hard'` = `overflow:hidden` on every slot (the pre-0.5 look, glyphs at rest clipped too); `'soft'` = a mask on every slot reaching 0.45em above and below the line (`mask-clip: no-clip`, so the slot's box — and the row's baseline alignment — is unchanged; an earlier padding/negative-margin version broke baseline alignment); `'none'` = no clipping, and cross-fade is forced on (`fade || clip === 'none'`) since unclipped layers would otherwise show both glyphs. `.configure({ clip })` changes it for later animations.
4. **Horizontal repositioning uses FLIP**: because digit counts and glyph widths change, static and animated slots may shift horizontally. Positions are measured *before* the DOM is rebuilt (`oldX`), then the new layout is measured, and the deltas are played as WAAPI `translateX` animations from old→0.
5. **Width tweening**: the target width of each slot is measured with only the glyph it ends on in flow (glyphs going out are absolutely positioned and don't count), and the tween starts from its live width, so a narrowing and a widening glyph animate symmetrically.
6. **Characters that appear or disappear change the row's width smoothly.** Every slot tweens from the width it has on screen to the width of the glyph it ends on, so a new key's slot grows from 0. A key that is gone turns its slot into an in-flow `.nt-ghost` at its old place (`_before` = the next old key that survives), whose glyph leaves while the slot shrinks to 0 and then removes itself; an invisible zero-width-space layer (`.nt-strut`) keeps a ghost on the text's baseline. Ghosts still leaving keep their place across later rounds.
7. **Motion blur + cross-fade** are separate WAAPI animations on each layer (a blur pulse, opacity 1→0 out / 0→1 in), started together with the slide.

`.set()` with a value whose formatted string equals the current one is a no-op (keeps running animations untouched). `observe()` only reacts when a bare text node appears directly inside the element (an external `textContent` write) — the library's own renders only add `<span>`s, and reacting to them used to feed every glyph layer back in as the value (NaN). `_animate` skips measuring slots that are no longer connected (they were wiped by that external write) and lets such a slot keep its own width instead of growing from 0.

### Interruptibility — the part most bugs live in

Calling `.set()` again while a previous transition is still animating must never snap, and the newest value must always end fully visible. With independent layers that comes from reusing what is on screen rather than rebuilding it:

- **Slots are reused.** A key present before and after keeps its slot element, and with it every layer still coming in or going out (their animations keep running; the row is put in order with `insertBefore`, moving only what has to move). Only new keys get new slots. A slot whose character didn't change this round is left alone entirely, so a glyph still settling its spring just finishes.
- **A glyph redirected mid-flight starts from exactly where it is.** In the measure pass `_animate` reads the live computed transform, opacity and filter of every glyph about to be replaced (`glyphState`), then sends it out from that state with a plain ease (no spring, no restart) while the new layer comes in with a plain ease too and no stagger delay (`redirect`). Glyphs already going out are not touched.
- **A glyph that has only just started coming in takes the newer character in place** (`morph`: redirected less than min(100 ms, 0.4 × duration) after it started, by `slot._since`) and carries on with its animation, instead of being sent out for yet another layer that fades in from nothing again — otherwise a fast stream of updates (a quick drag over a date strip) kept the changing places nearly invisible until it stopped.
- **Layers are capped:** at most 2 going out per slot (`MAX_OUT`); beyond that the oldest, by then nearly faded, is removed at once, so a burst of updates can't pile up layers.
- An animation **generation counter** (`this._gen`) is bumped on every `_animate()` call. The deferred clean-up `setTimeout` only calls `_render(newVal)` (the final static DOM) if `this._gen` still matches the generation it captured — so a stale timer can never clobber a newer animation.
- **Measure all, then cancel.** Slot positions (`oldX`), live widths (`widthNow`) and glyph states are all read before any slot's FLIP or width animation is cancelled: cancelling a width tween reflows every slot to its right, which would corrupt measurements not yet taken.

If you touch `_animate`, preserve the ordering: **measure all → cancel slot FLIP/width tweens → reuse/create slots and put the row in order → swap glyph layers → measure target widths, lock start widths → measure FLIP deltas → start every WAAPI animation synchronously** (not after a `requestAnimationFrame`) — so the handles exist the instant `.set()` returns and an immediate next `.set()` always finds live state to read.

To see rapid-update behaviour, step frames deterministically (pause every animation and advance `currentTime` by 1/60 s per screenshot, with Playwright's fake clock for the timers) rather than recording wall-clock video.

### Public API surface — do not invent options

`README.md`'s "Using with AI coding assistants" section (and the constructor JSDoc in `src/index.js`) is the authoritative list of constructor options (`type` — `integer`/`decimal`/`time`/`string`, `decimals`, `bounce`, `stagger`, `duration`, `adaptive`, `minDuration`, `blur`, `fade`, `clip` — `none`/`soft`/`hard`, `pre`, `suf`), instance methods (`.set(value, { direction? })`, `.value` getter, `.configure()` — which only accepts `bounce`/`stagger`/`duration`/`adaptive`/`minDuration`/`blur`/`fade`/`clip`, not `type`/`decimals`/`pre`/`suf`), and static methods (`NumericText.autoInit()`, `NumericText.observe()`). Keep `README.md`, the constructor JSDoc, and actual behavior in sync when adding/renaming an option — this file is copy-pasted verbatim by users into other AI assistants as a source of truth, so drift here is user-visible breakage.

### Build output

`build.js` uses esbuild to produce three artifacts from the single `src/index.js` entry point, all with sourcemaps: `dist/numeric-text-animation.js` (ESM), `dist/numeric-text-animation.cjs` (CJS), `dist/numeric-text-animation.min.js` (minified IIFE, global `NumericText`, for `<script>`/CDN use). The npm package ships both `dist/` and `src/` (`files` in `package.json`). These are committed to the repo — regenerate with `npm run build` after editing `src/index.js`, don't hand-edit `dist/`.

## Running the tests

```sh
npm ci
npm run typecheck     # tsc over the plugin sources
npm run test:unit     # vitest: lib/power-store, lib/settings-sync, lib/power-stats, lib/radio-group and the server RPC (tests/unit)
npm run test:browser  # all tests/*.browser.js fixtures, end to end
npm run test:browser -- paste-ordnance  # only fixtures whose filename contains a filter
npm test              # unit + browser
```

`npm run test:browser` runs `scripts/run-browser-tests.mjs`. It bundles the fixture
with esbuild into `dist/test-site` (`npm run build:test`), serves it on
`127.0.0.1:9146` (the URL the fixtures hard-code), runs every `*.browser.js` file
through BetterWright with a dedicated `power-mode-tests` profile, and stops the server
afterwards, including on failure and on SIGINT/SIGTERM. It exits non-zero if any
fixture fails, if port 9146 is taken, or if BetterWright's browser is missing.
Arguments filter the fixtures by filename substring (any match runs); a filter
that matches nothing fails the run. The summary prints each fixture's wall-clock
time and marks it `SLOW` above 22 s.

BetterWright's `run` CLI stops a fixture after a fixed 30 seconds, and neither a
flag nor an environment variable changes that. Keep each fixture well under the
limit; when one is marked `SLOW`, split it into several fixtures (each with its
own copy of the harness, since fixtures cannot import shared code), as was done
for `paste-ordnance`.

First run on a machine: `npx betterwright setup` downloads the managed Chromium.
If Chromium aborts with "The SUID sandbox helper binary was found, but is not
configured correctly" (common in containers and on recent Ubuntu), run with
`BETTERWRIGHT_CHROMIUM_ARGS=--no-sandbox npm run test:browser`.

BetterWright 2.9.1 cannot parse a snippet that starts with `await`, so the runner
runs a copy of each fixture with a leading declaration (written to `dist/snippets`).
The fixtures themselves are untouched and also run with `betterwright run` directly
once the site is served.

### CI

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`:

- `checks`: typecheck, test-site build and unit tests.
- `browser`: `betterwright setup` then `npm run test:browser` with
  `--no-sandbox`. BetterWright needs no sign-in, profile or external service, only the
  download of its managed Chromium.
  - The managed Chromium in `~/.betterwright/chromium` is cached with
    `actions/cache`, keyed on the runner OS and architecture and on the
    `betterwright` version locked in `package-lock.json` (the Chromium release is
    pinned inside that package). Setup still runs on a cache hit: when the cached
    install receipt matches it logs `BetterChromium already installed` and
    downloads nothing, and when it does not match it downloads again, so a stale
    cache heals itself. On a miss the cache is saved right after setup succeeds,
    even if a fixture fails later.
  - The GitHub release download sometimes fails (504) or stalls, so setup is
    retried up to 4 times, each attempt bounded to 180 s, with 15, 30 and 45 s
    pauses. Downloads are staged and swapped in, so a failed attempt leaves no
    partial install. The job fails only after the last attempt.

## Fixtures

The test advances animation frames deterministically. It checks that typing and
paste keep viewport panels fixed, existing editor translations survive shake,
text protection softly fades only near the caret on both rendering layers,
all six themes clear their canvases after idling, visual settings and disable
clear stale pixels immediately, streaming leaves virtualized rows in place, resizing during shake keeps panels
anchored, and disposal restores host styles. The fixture
includes a fixed terminal and sidebar and a translated timeline row.
Terminal input (including Space, deletion, paste, and Enter) must retain its
positioning and focus without emitting effects or changing scroll position.

`paste-ordnance.browser.js` covers paste ordnance (#8): the `pickOrdnance` tier
table and lucky-drop limits, milestones crossed by combo jumps, paste-length capture
in `<textarea>`, `<input>` and contenteditable (paste event, `InputEvent.dataTransfer`,
drops), the fallback for editors that cancel the native paste, empty and terminal
pastes, staggered detonations, skins kept across a mid-flight theme switch, the timer, pending and
particle caps under ten rapid 300k pastes, the singularity pull, `lightning`,
`screenShake` and `sound` off, and disabling and re-enabling during an event. It
uses the `setOrdnanceRandom` and `ordnanceDebug` test seams.
`paste-ordnance-themes-a.browser.js` (neon, fire, matrix) and
`paste-ordnance-themes-b.browser.js` (sakura, cyberpunk, retro) sweep every
theme × tier: its slam title, that it draws, the timer and particle caps, and
clean canvases with the dim and event lock released afterwards. The sweep was
split out to keep each fixture well under BetterWright's 30-second limit.

`haptics.browser.js` covers mobile vibration: crossing a combo milestone and
losing a 25+ streak each vibrate with their pattern, ordinary keystrokes do not,
and `haptics: false` silences them. It captures patterns through the `setVibrate`
test seam instead of calling `navigator.vibrate`.

`paste-counting.browser.js` checks full character totals for clipboard paste,
drop, null-data OS insertions, bulk text/replacement events and rich editors
that cancel native paste. Pastes count once even when the editor emits
`insertText`; bulk input leaves typing-speed records unchanged. Terminal input
and undo/redo stay excluded.

`ime-composition.browser.js` replays a composition (`compositionstart`,
`insertCompositionText` updates for `nihongo`, `compositionend`) in the Chrome,
Firefox (trailing input after `compositionend`) and Safari
(`deleteCompositionText` and `insertFromComposition` before it) event orders on
the `<textarea>` and the contenteditable. Updates add no characters, deletes or
WPM; the commit adds exactly 4; the combo rises once per update in every order.
It also covers a next composition or a plain character arriving in the same
task as the commit (counted once each), a cancelled composition, composing over a selection, flying
letters for the new character only (through the `ordnanceDebug().glyphs` seam),
burst and best WPM from commits only, and unchanged plain typing, paste and
deletion. Synthetic events cannot drive an OS IME, so real IMEs still need a
manual check.

`agent-scroll.browser.js` covers scrolling a chat while an agent runs: history
prepended above the known rows (with no gesture), a row remounted as a new element
with the same id, rows mounted above the known tail or before an end spacer, and a
far jump that replaces every known row all add nothing. A new row after the known
tail earns first-mount credit. During a wheel window, text streaming into a known
row still counts while a new tail row only sets a baseline. `scroll` events alone
do not hold the window open, scroll keys open it unless typed into an editor, and
a scrollbar drag holds it until the pointer is released.

`settings-pickers.browser.js` covers the Intensity and Theme pickers as radio
groups (#48). It mounts `SettingsPickers` from `app.tsx` between a "Before" and an
"After" button and checks that Tab and Shift+Tab stop once per group, on the selected
option; that arrows (Shift allowed), Home and End move focus and selection together,
wrap at both ends, update the settings store and never scroll the page; that
Alt/Ctrl/Meta+arrows are ignored; that each group leaves the other alone; that
clicking still selects; and that arrows continue from the focused option after a
remote settings change. Role queries (`radiogroup` by name, `radio` by name and
checked state) stand in for the screen-reader check; a manual VoiceOver/NVDA pass
is still pending.

`thread-switch.browser.js` covers lingering effects after thread navigation (#17):
twelve timeline swaps with streaming text while the agent starts and stops leave
no canvas, bloom, vignette or HUD residue once activity ends; a render frame that
throws mid-draw (injected through `drawImage`) clears both canvases instead of
freezing its last frame; and an animation started right after a swap still draws.
Findings: thread switching alone did not reproduce on current main (#5's idle
clear covers it, but its tests never swap rows). The reproduced cause is the
throwing frame, which ended the loop without clearing, fixed in `frame()`.

`agent-attribution.browser.js` covers agent attribution (#12) through
`syncAgentThreads`: a background thread finishing leaves the visible word count,
`bestAgentWords` and finale alone, two simultaneous finishes show one finale for
the visible thread, concurrent turns keep separate counts, a visible-thread change
in the same update as a finish credits buffered rows to the old thread, an unknown
route credits only a sole running thread, and threads that vanish start over. Run
it with the other browser tests (`betterwright run --no-daemon tests/agent-attribution.browser.js`).

`stats-multiwindow.browser.js` covers stats shared across windows (#10). The runner
exposes one page per script, so the two "windows" are same-origin iframes: each loads its
own copy of the engine bundle (separate module state), and they share `localStorage`,
`navigator.locks` and `storage` events like two windows of one browser profile. It checks
that overlapping flushes keep both windows' counters, bests, themes and unlocks, that a
threshold crossed only by the merged total unlocks once and notifies once, that repeated
flushes never double-count, that a reset propagates and a stale window with unsent activity
(or a flush racing the reset, or one queued before it) cannot restore old stats while later
activity still counts, that a legacy document without an `epoch` keeps its numbers and is
not rewritten by merely loading, and that clearing storage empties other windows.
It also exercises collection progress and pins, remote collection resets, a stale
window with storage events suppressed, repeated overlapping flushes, and the
no-Web-Locks fallback. Unit regressions cover legacy storage deletion, collection
deltas and reducer rebasing, blocked storage, and synchronous lock grants. The
suite polls for `storage` events instead of sleeping because delivery is asynchronous.
Run it with `betterwright run --no-daemon tests/stats-multiwindow.browser.js`.

Limits: the locks serialise flushes across windows, but the teardown flush
(`flushPowerStatsSync`, used on dispose and `pagehide`) has to be synchronous, so it
reads, merges and writes without the lock and keeps a small residual race. Two windows
unlocking the same achievement in the same instant, before either flush lands, are
deduplicated at the locked flush (the notification waits for it); a teardown in that
window can drop a pending notification, though the unlock itself is kept. A test cannot
force interleaving inside two processes' synchronous `localStorage` calls.

`agent-toggle.browser.js` covers the timeline's clamped content and command
preview expansion controls (#24), including streaming interleaved with expansion
and collapse, another row, and an unrelated control.

`night-owl.browser.js` covers Night Owl (#11) with a controllable local clock
(`Date.now()` and `new Date()` stay consistent): typing unlocks it from 00:00
inclusive to 04:00 exclusive (00:00:00.000, 03:59:59.999 yes; 04:00:00.000,
23:59:59.999 no); daytime typing followed only by nighttime agent activity,
theme changes or other stats mutations does not unlock it; a nighttime deletion
or paste does not count as typing; and an existing unlock is preserved. Run it
with the other browser tests (`betterwright run --no-daemon tests/night-owl.browser.js`).

`reduced-motion.browser.js` covers reduced motion (#13) with a controllable
`matchMedia` stub: the OS value is followed until an explicit override is saved,
overrides (true and false) win over OS changes and persist, legacy or untrusted
saved values parse to "follow the OS", tier 7–9 pastes, combo milestones, typing
and power-on produce no body/editor shake and no `.pm-flash`, an OS flip
mid-event releases live shakes and flashes, normal effects return when reduction
is off, and disposal removes the listener. Lightning is gated in `bolt()` but not
asserted directly.

`combo-feedback.browser.js` covers the COMBO LOST slam (a 25+ streak that ends under the record; short combos stay quiet), a clutch save and its counter, the next-milestone line on the HUD, the record crown, callout, margin and fireworks, a two-paste chain, and the unlock banner, which appears with particles on and never with them off. It uses real timers and takes about twenty seconds.

`docs-counts.test.mjs` checks that the README's feature list matches the code: the
achievement badge count, one theme name per `THEME_IDS` entry, and the ordnance table's
tiers and combo bumps against `ORDNANCE_COMBO`. It needs only Node:

```sh
node --test tests/docs-counts.test.mjs
```

## Achievement collection (#32)

Node 24+ runs the pure reducer and adapter contract suites without a test runtime:

```sh
npm run test:achievements
npm run typecheck
bb plugin build
```

The tests exercise positive paths for **all 32** new IDs, plus boundary, replay,
provenance, failure, timing and submission-order cases. `achievement-input.test.mjs`
models trusted IME events to verify commit-once behavior; native IME is not driven
by the guarded browser API. The browser suite verifies that unknown-timing
`keyboard.insertText` does not silently become manual typing.

`npm run build:test` (and so `npm run test:browser`) already builds this fixture into `dist/test-site`. To build it by hand alongside the engine fixture above:

```sh
npm exec --yes --package=esbuild -- esbuild tests/achievements-entry.tsx --bundle --format=iife --global-name=AchievementTest --alias:sonner=./tests/toast-stub.ts --alias:@get-bb/plugin-sdk/app=./tests/achievement-sdk-stub.ts --outfile=/tmp/power-regression/achievements.js
cp tests/achievements.html dist/app.css /tmp/power-regression/
betterwright run --no-daemon tests/achievements.browser.js
betterwright run --no-daemon tests/achievements-persistence.browser.js
betterwright run --no-daemon tests/achievements-feedback.browser.js
```

The fixture mounts the production gallery and input adapter. SDK hook stubs keep
it independent of a signed-in BB; canonical event fixtures go through the real
agent adapter and reducer, including split-word streaming. It covers compact
container layout, two panes, a contenteditable replacement editor, excluded queued
editors/Settings/terminal, real key input, submit→clear→reply, one-use handoffs,
Human/Agent/Together/hidden unlocks, secret-safe rendering, all 19 old IDs/dates,
legacy/new pins, titles, reset, and content-free persistence. Feedback checks one
coalesced gallery-action toast, OS reduced motion, particles-off and pending-toast
cancellation on reset. Native IME event modeling and live host provider delivery
are distinct verification levels; the latter has not been exercised by this fixture.

In a restricted filesystem, set `BETTERWRIGHT_HOME` to a fresh `/tmp` directory
and use npm's `--cache /tmp/power-mode-npm-cache` option.

# EasyEyes Studio (beta)

A live editor for EasyEyes experiment tables: **the same compiler, running
while you type, instead of after you upload.** Same spreadsheet format, same
validation checks, same glossary, same export files — only the feedback loop
moved from minutes (edit in Excel → zip → upload → read errors → repeat) to
milliseconds.

## Status: beta — a Studio tab that compiles and previews

The studio lives inside the compiler page (title "EasyEyes Studio" with a
beta marker; the Compiler tab is unchanged), opened from the **Studio**
navbar tab (between Media and Hiring on every site page) or directly:

```
https://easyeyes.app/compiler/studio
```

The host serves the compiler page for that path (a 200 rewrite in
`netlify.toml`; the dev server's `historyApiFallback` does the same), and
`App.js` opens the panel when the path ends in `/studio`. Because the page's
assets are relative, the canonical form has no trailing slash. The
pre-release `?studio=1` flag still works and is rewritten to the path.

It follows the Media panel's pattern exactly: the tab is a plain link so it
works from any page before the bundle loads; once React is running
`source/App.js` takes the click over and opens the panel without a reload.
The studio is a lazy webpack chunk — nothing is downloaded until it is opened.
Once opened it stays mounted (hidden) while the compiler is showing, and the
compiler stays mounted while the studio is showing, so switching back and
forth loses nothing; Media and Studio close each other.

**Compile** (signed in, no table errors) writes the table to a
`<name>.csv` File and hands it — together with any resource files dropped in
the studio — to the compiler's `Table.compileFiles(files, "studio")`, the same
entry the Compiler tab's drop zone uses (`Table.onDrop` → `compileFiles(files,
"compiler")`): resources are saved to `EasyEyesResources`, the table is
compiled, uploaded to Pavlovia and set to RUNNING. The checks and the steps are
the compiler's own; what differs is the `"studio"` source, which turns on the
Studio-only optimizations and, once a runtime is published, the thin experiment
repository (both below). The button is plainly "Compile" (no icon); the
progress dialog it opens carries the Studio's beta stamp, which is what tells
a Studio compile apart from the Compiler tab's. The studio then shows the compiler view,
where any compile errors and the upload/run steps appear. Whatever the
compiler was showing — the Run page of an experiment just compiled, a previous
experiment — a Studio compile or local run first resets it to a fresh table step
(`App.resetCompilerForNewExperiment`). Missing resources do not disable
Compile (see Resource awareness below); the compile reports them exactly as
the Compiler tab would.

**One progress dialog, not the step dialogs.** The Compiler tab shows a
compile as a sequence of dialogs — "Compiling ...", "Preparing files ...",
"Uploading ...", "Activating ..." — each with a spinner. A Studio compile shows
one dialog for the whole compile — checks, upload, activation
(`source/studio/fastCompileProgress.ts`, content styles in
`fastCompileProgress.css`). It is a SweetAlert2 dialog like every other on the
page — the same popup, fonts, radius, backdrop and green loader ring
(`source/css/components.scss`) — so it looks native; the content is what
differs: "Compile" with the Studio's beta stamp, the seconds counting
up (large, the one thing that shows how fast this is) and a quiet one-line status
("Checking the experiment", "Uploading", "Starting on Pavlovia"…). On "Ready"
the loader stops, the seconds turn green, and after under a second the dialog
closes on the Run page. It is driven by the phases the pipeline already
records for Sentry and timing (`recordCompilerPhase`, `recordUploadPhase`,
`markCompilePhase`), which `compileMode.onCompilePhase` now also delivers to
listeners; no new reporting was added to the pipeline. The `singleProgressUi`
optimization in `compileMode.ts` (Studio-only, like the others) makes the
pipeline skip opening its dialogs (`dropzone.ts`, `Table.js`,
`gitlabUtils._createExperimentTask_uploadFiles`, `Running.js`) and turns its
retitles (`manuallySetSwalTitle`, the upload's step reports) into no-ops so
they cannot overwrite the Studio's dialog. Error dialogs are untouched: they
replace the progress dialog (SweetAlert2 shows one dialog at a time), and a
failed phase (validation errors, an upload failure) ends the progress dialog
without closing whatever error dialog took its place. If a passing notice
(e.g. a discarded file) took the screen for a moment, the progress dialog
returns with the next phase. If the experiment sets
`_pavloviaPreferRunningModeBool` FALSE, the compile stops at the Upload step
for the scientist to name the project and click Upload: the dialog steps aside
(`Upload.js` records `upload-awaiting-confirmation`) and returns when the
upload starts, and the paused time is not counted. A local run's compile uses
the same dialog, titled "Run locally", ending as the experiment's tab opens.

**Download source** produces `<name>.raw.source.zip`, the uncompiled archive
the compiler accepts like any `*.source.zip`. Signed in, the Studio's files
(the csv plus the resources dropped there) go through the compiler's own
pre-compile export, `exportStudyBeforeCompiling`
(`threshold/preprocess/exportBeforeCompile.ts`, the Compiler tab's "Select file
to download raw source"): every resource the table names is added from the
scientist's EasyEyesResources — fonts, forms, texts, sounds, images, code,
with `~tilde` values resolved through the phrases file — and files dropped in
the Studio win over same-named repository copies. So the archive holds the
table and all its resources, wherever they came from, like the source download
after a compile. Export errors are shown in a dialog (`App.downloadSourceFromStudio`).
Signed out, the Studio packages the table and the dropped files itself
(`exporters.ts`), which is all it can reach.

**Run locally** (the preview; signed in, no errors) runs the experiment right
away in a new tab, with nothing uploaded. The files go through the very same
`Table.compileFiles` → `handleDrop` → `handleTable` → `preprocessExperimentFile`
as a compile, so validation is identical; the compile then stops before
`setRepoName`/upload. The files a compile would commit — minus the runtime —
are staged in a Cache under `/compiler/preview/<id>/` (`source/studio/preview.ts`)
and a service worker (`preview-sw.js`, scope `/compiler/preview/`) serves that
folder, falling back to the deployed runtime at `/compiler/threshold/` for
`js/threshold.min.js`, the WASM, the models and so on. The preview therefore
runs the exact runtime a compiled experiment would; outside Pavlovia the
runtime is in its local mode (as with `npm run examples`): data is offered as a
download at the end and nothing reaches Pavlovia. The runtime reads its
glossary/phrases pins from the URL's first two path segments, `compiler/preview`,
which the preview pins to the current versions. Typical cost: the ~3 s of
validation. If validation fails, the placeholder tab closes and the compiler
view comes forward with the errors.

**Studio-only speed optimizations.** A compile started from the studio is
tagged `"studio"` (`threshold/preprocess/compileMode.ts`), which turns on,
inside that shared pipeline: the preamble's independent round trips
(glossary/phrases version probes, resource listing, project list,
EasyEyesResources lookup) running concurrently; the runtime files fetched
concurrently and cached per deploy for the page session; requested resources
read concurrently; metadata round trips overlapping the work they used to
precede (the project list not waited for before validation, corpus texts read
during the preamble, the repo-name search started before validation, the
phrases pin and project-list refresh together, the upload's files prepared
while the repository is created, the data-folder count not delaying
activation); the first Pavlovia readiness check after 1 s instead of 5 s and
then every 0.4 s for a while; and the single progress view in place of the
step dialogs (above). With those, what is uploaded does not change,
and every failure still stops the compile where it did. A compile started from
the Compiler tab runs exactly as before. To give every compile an
optimization, change its entry in `COMPILE_OPTIMIZATIONS_FOR` from `"studio"`
to `"all"`.

**Thin experiment repository (hosted runtime).** The one Studio optimization
that changes what is uploaded (`hostedRuntime` in `compileMode.ts`,
implemented in `threshold/preprocess/hostedRuntime.ts`). A classic compile
copies the whole EasyEyes runtime — `js/*.js`, their source maps, the
face-tracking `models/`, ≈17 MB identical for every experiment — into each
experiment's repository; that copy is most of the upload and of Pavlovia's
clone on activation. A Studio compile commits the experiment's own files plus
only the small runtime files the page looks up relative to itself
(`index.html`, `coi-serviceworker.js`, `js/threshold.css`, the generated
`js/experimentLanguage.js`, the images, the multiple-display page,
`recruitmentServiceConfig.csv`, the licenses — ≈170 KB), and its `index.html`
loads the runtime from an immutable npm version on jsDelivr — the
remote-calibrator pattern, automated:

```
https://cdn.jsdelivr.net/npm/@easyeyes/runtime@<version>/
```

At the end of the Netlify runtime build (`threshold` `netlify:website` →
`publish:runtime`, i.e. `threshold/server/publishRuntime.ts`), the built
runtime is published as an npm version and `runtime-release.json` is written
next to `index.html` (served at `/compiler/threshold/runtime-release.json`)
naming the package, version, fingerprint, per-file integrity hashes and the
deploy that built it. npm versions are immutable and never expire; jsDelivr
mirrors npm permanently and serves every file with
`Access-Control-Allow-Origin: *`, byte for byte. Versions are
`1.<YYYYMMDD>.<secondOfDay>` (UTC) so they read as dates and sort
chronologically. Identical runtimes share a version: the step fingerprints the
files and, when a published version already has that fingerprint (dist-tag
`fp-<hash>`, also recorded in the package's `package.json`), reuses it instead
of publishing again — most deploys change the website or the compiler, not the
runtime.

The step is inert until the build environment has an npm automation token in
`EASYEYES_RUNTIME_NPM_TOKEN` (Netlify → Site configuration → Environment
variables; the `@easyeyes` npm organization must exist, or set
`EASYEYES_RUNTIME_PACKAGE` to another name, e.g. `easyeyes-runtime`). Without
it, it logs one line and exits 0; with it, a failure is logged and the site
deploy continues — it can never break a build.
`EASYEYES_RUNTIME_PUBLISH_DRY_RUN=1` runs everything except the upload
(`npm publish --dry-run`) for a trial.

At compile time the compiler reads its own `runtime-release.json` (the same
origin the classic path fetches the runtime files from) and, before using the
CDN, checks that the bytes jsDelivr serves hash to what the build recorded.
**Until the token is set there is no release file, and a Studio compile
uploads the classic full copy exactly as the Compiler tab does** — the thin
repository switches on by itself with the first published deploy. An
experiment compiled from a published runtime runs that runtime for as long as
npm exists — the guarantee the copy in the repository gave. Two things make
the page work from the CDN:

- The two module scripts (`js/first.min.js`, `js/threshold.min.js`) get
  absolute URLs, `crossorigin="anonymous"` and Subresource Integrity hashes
  (`sha384-…`) that the compiler computes from the very bytes jsDelivr
  serves; a byte that differs and the browser refuses the script. Everything
  the runtime imports itself (`./easyeyes_wasm.js`, `./index.js`, the source
  maps) resolves relative to those scripts, so it comes from the host too.
- remote-calibrator asks for the face-tracking models relative to the page
  (`./models/…`). A small router, the first script in `<head>`, sends
  `fetch()` calls for `models/` to the host and leaves every other request —
  `conditions/`, fonts, forms, `CompatibilityRequirements.txt`, … — alone.
  It also records the runtime on `window.EasyEyesRuntime`.

Each thin repository carries `EasyEyesRuntime.json`: the runtime URL, npm
package and version (`npm pack @easyeyes/runtime@<version>` fetches the exact
files), the runtime's fingerprint and publication date, the deploy that built
it (id, branch, commit, context), the integrity hashes and the list of hosted
files — everything needed to re-host or freeze the runtime (copy the hosted
files in, restore the relative script paths). `CompatibilityRequirements.txt`
keeps recording the published deploy's date as it always has.

The release file is re-read on every compile (it is tiny, same-origin) so a
new publication is picked up at once; the fetched and hashed runtime is cached
per version for the page session (the two scripts hashed, the small files
fetched — about 1 s cold; the Studio starts it on mount so a compile finds it
ready). Every resolution is verified: if jsDelivr is not serving the version
yet, a served byte differs from what the build recorded, the page does not
look like the runtime's `index.html`, or any committed runtime file is missing
on the CDN, the compile silently uploads the classic full copy instead.
Re-compiling into an existing repository removes the old copied runtime files
as part of the usual replace commit. Note for local development: a dev server
has no release file, so a Studio compile from `localhost` always uploads the
full copy.

The per-phase timing (`compileTiming.ts`) is the one entry already set to
`"all"`, so a Compiler-tab compile and a Studio compile can be compared like
for like; it only records performance marks and adds `elapsedMs` to the Sentry
compile breadcrumbs. Its console table is commented out in
`printCompileTiming` for both paths — uncomment it there while measuring.

### Open past experiment

Signed in, the toolbar has "Open past experiment…": a picker of the
scientist's compiled experiments — the same list as the Compiler tab's
"Select compiled study" (`user.projectList`, page 1; further pages with "Show
more", and a search that asks Pavlovia too, `gitlabSearch.ts`). Picking one
reads the experiment table the compile committed to the root of its
repository — `<name>.csv` as text, or an `.xlsx` upload stored under its own
name as JSON rows (`readXLSXFile` in `fileUtils.ts`; `repoTableToMatrix` in
`fileImport.ts` turns either back into the grid's matrix) — and names the
Studio's table after the experiment. The Compiler tab only runs a past
experiment; here it is opened for editing, and compiling it makes a new
experiment (the compiler picks a free name, exactly as when the same table
is dropped twice) — the past experiment is never changed. Repositories
without a table in the root (not made by the compiler) are reported, not
opened. Everything is in `pastExperiments.ts` and
`components/PastExperimentsModal.tsx`; App builds the api once per signed-in
User (`studioPastExperiments`). Resources are still checked against
EasyEyesResources, not the past repository's copies.

### EasyEyes Assistant (beta)

Architecture, component map, turn sequence, and how to add a recipe or a
knob: [`assistant/ARCHITECTURE.md`](assistant/ARCHITECTURE.md). What
follows is the summary.

Local run without the Netlify CLI: put `ANTHROPIC_API_KEY=…` in
`website/.env`, then in one terminal
`cd website/netlify/functions/studio-assistant && npm install && npm run dev`
(`dev-server.ts` hosts just this function on :8888, the port
`easyeyesBaseUrl.ts` probes) and in another the usual compiler dev server
(`docs/experiment`: `npm start`). Development defaults to the public compiler RTDB,
so no environment override is needed. Open
`http://localhost:5500/?studio=1`, sign in on the Compiler tab, open the
assistant. `netlify dev` from `website/` also works but boots every
function and the webpack server together.

Working name — Denis to pick the final one. It is a plain string in the
pane header (`AssistantPanel.tsx`), the button's title/aria-label, and the
first line of `prompt.ts` `INSTRUCTIONS`, so renaming is a three-place edit.

An "Assistant" button at the right end of the Studio's title row (which
stays pinned as the page scrolls) opens a chat pane along the right edge,
from under the Studio's toolbar to the bottom of the window; the same button
closes it.
A teaching callout under the button (speech bubble
"New — describe your study in plain English…" plus two bounces of the
button) is built but switched off: `NUDGE_ENABLED` in `AssistantPanel.tsx`;
the plan is to trigger it from state (first visit, table errors) rather than
a timer. A strip under its header shows what was last clicked in the grid — a
row (parameter name click) or a cell (`Column D · fontName`, with its value).
The same selection travels to the model in each message's `studio_state`
("selected in the grid: cell font in column D"), so "change this cell" has a
referent. The scientist describes an experiment ("letter crowding, two
eccentricities, 40 trials each") or a change ("make column D the mirror of
C on the left"), and the assistant edits the grid. Everything is in
`assistant/`; nothing in `threshold/` changes.

The design is **interpret, don't type**: the model reads the scientist's
ask and emits a compact specification; deterministic TypeScript in
`builder/` turns it into the table. A full study used to be ~2 000 tokens of
`edit_table` operations written by the model (30–40 s a round, timeouts); now
it is a ~150-token spec and a build that takes milliseconds, so a study
appears in a few seconds and an edit in one round.

- **Recipes** (`builder/recipes/`): known-good study shapes —
  `letter-crowding`, `letter-acuity`, `repeated-letters`, `reading`,
  `rsvp-reading`, `color-management` (the display's color-management
  parameters — `_needColorSpace`, `_needColorFloat16Bool`,
  `_screenDitherBool`, `_screenMeasurePrecision`, `_screenColorCheckBool` —
  on, with letter acuity at fixed low contrasts on mid gray; the spec's
  `colorSpace` / `highPrecision` / `measurePrecision` / `colorimeter` /
  `backgroundGray` also work on every other recipe), `sound-threshold`
  (a target sound, alone or in a masker, QUEST on `targetSoundDBSPL`,
  loudspeaker calibrated; modeled on InformationalMaskingMelody),
  `questionnaire`. A recipe is one file: metadata and
  keywords (so the model can pick it), default conditions, and two pure
  functions, `experiment(spec)` for the experiment-wide rows and
  `condition(c, spec)` for one condition's cells (positions, QUEST priors
  such as the Bouma-based `crowdingGuessDeg`, flanker direction legal at that
  position). House rule: a recipe is the ideal parameter set for its kind
  of study — every value comes from a bundled example study
  (`threshold/examples/tables`: RsvpAndCrowding, AcuityNearAndFar,
  readingExperiment, InformationalMaskingMelody) or is a glossary default written out because a
  scientist expects to see and tweak it there; values rarely touched (QUEST
  beta/delta, response modes) are left to the glossary. Each recipe carries a
  `rationale` — one clause per non-obvious choice ("DHKNORSVZ is the Sloan
  letter set") — that the builder puts in its summary so the assistant can
  explain the table, not just produce it. `_calibrateDistance` is always
  written, `paper` unless the spec says otherwise. Adding a study type is
  adding a recipe file and registering it in `recipes/index.ts`; the
  prompt, the `build_study` tool and the tests that compile every recipe
  pick it up automatically.
- **Spec** (`builder/spec.ts`): `StudySpec` is what the model writes —
  `recipe`, `conditions` (`eccentricityDeg` + `side`, or `xDeg`/`yDeg`,
  `trials`, `font`, `durationSec`, `threshold`…), `blocks`
  (`interleaved`/`separate`/explicit), `questionsBefore`/`questionsAfter`,
  `calibration`, `forms`, `language`, `viewingDistanceCm`, and an escape
  hatch `set` for any glossary parameter. The JSON schema is the tool's
  input schema, so a malformed spec is refused before it reaches the builder.
- **Builder** (`builder/build.ts`): `buildStudy(spec)` → `TableState`:
  resolves positions, assigns blocks, appends question blocks, derives
  condition names (`crowding 5deg left`), infers `fontSource` from the file
  name, and writes only the parameters the recipe produced (experiment-wide
  values collapse to one row). Its summary spells out the block structure so
  the model does not "fix" what is already right.
- **Knobs** (`builder/knobs.ts`): the deterministic skills behind
  `apply_knobs` — one per kind of ask: `set_eccentricity`, `set_trials`,
  `set_blocks`, `add_condition`, `remove_condition`, `mirror_conditions`,
  `set_font`, `set_character_set`, `set_duration`, `set_threshold`,
  `set_spacing_direction`, `set_viewing_distance`, `set_calibration`,
  `set_display` (color management on any table; a precision test brings
  `_needColorFloat16Bool` with it, as the compiler requires), `set_sound`
  (`needSoundOutput` is set in every condition because the compiler wants
  one value per block), `add_questions`, `set_forms`, `set_participant_id`, `set_language`,
  `set_recruitment`, `set_about`, `rename_condition`, and `set_for_all` for
  anything else. Each knob owns the EasyEyes rules for its edit: moving a
  target to the fovea switches `spacingDirection` from radial to horizontal
  and re-derives the QUEST guess; switching a condition's threshold to
  `spacingDeg` sets `spacingRelationToSize` to ratio; `set_blocks separate`
  renumbers; columns are addressed by letter or condition name. Several
  knobs go in one `apply_knobs` call, structural (add/remove/mirror) before
  values, each seeing the table the previous left.
- **The model never writes the grid.** Beyond `build_study` and
  `apply_knobs` it has `lookup_parameters` / `search_parameters` over the
  live glossary, `get_table`, `list_resources` (EasyEyesResources + dropped
  files), `ask_user`, `set_experiment_name`, and — for the odd cell no knob
  covers — `start_from` and a slimmed `edit_table` (`tools.ts`, Anthropic
  tool-use format). A parameter name not in the glossary is refused with
  near matches, so invented parameters cannot land.
- **Every edit is validated before the model answers.** Every table-changing
  tool returns the compiler's verdict on the resulting table —
  `runValidation` + `checkResources`, the same checks the sidebar shows — and
  the instructions require errors to be fixed before replying. In practice
  the builder and knobs produce clean tables (`studioBuilder.test.js`
  compiles every recipe, spec variant and knob under the real validator and
  glossary), so the checks are a safety net rather than a repair loop.
- **Build first, ask after.** A study is built with the recipe's defaults
  (e.g. Roboto Mono from Google) and the question — a `.woff2` on file, a
  consent form's exact name — comes after the table is on screen, only when
  the answer cannot be inferred. `ask_user` ends the turn with a question
  (and option buttons); the scientist's next message is the tool's result.
- **Visible and reversible.** A built study reveals cell by cell down and
  across the grid (`reveal` in `Grid.tsx`, staggered by row and column,
  capped so a long table still finishes in about a second); an edit lights
  the touched rows in a wave (`RowFlash`) and scrolls to the first. Each
  reply that changed the table carries an "Undo these changes" button that
  restores the table and name from before that turn, and the model is told
  on the next message.
- **Prompt** (`prompt.ts`): a short instructions block and a reference
  block — the recipes with their fields and examples, the spec fields, the
  knobs with their arguments, the template names, and every glossary
  parameter on one line (type, default, allowed values, first sentence) —
  marked for prompt caching since it is identical turn to turn. The Studio's
  state (name, table as csv, current checks, what is selected in the grid)
  travels with each of the scientist's messages in a `<studio_state>` block.
- **Speed.** Because the model's output is now small, the server defaults
  are `STUDIO_ASSISTANT_EFFORT=medium` and `STUDIO_ASSISTANT_THINKING=adaptive`
  (`off` and `low`/`high`/`xhigh`/`max` remain available): a build round is
  2–5 s including thinking, a full new study 8–12 s wall clock with its
  summary, an edit 5–8 s. The dev server logs tokens in/out per call so slow
  rounds can be diagnosed.
- **Hedge against slow thinking** (`api.ts` `callAssistantHedged`). The
  relay is a Netlify function with a hard 60 s wall (55 s upstream timeout),
  and now and then the model decides to think for longer than that. Since
  the tools are deterministic, a thought-free round gives an equally usable
  answer in a few seconds, so if a round has not answered after 15 s
  (`HEDGE_AFTER_MS`) the Studio starts a second request with `mode: "fast"`
  (the function sends effort `low` and thinking `disabled` for that call —
  a client can only ask for less than the site's setting, never more) and
  takes whichever reply arrives first, aborting the other. The hedge is
  silent: the scientist sees one "Working" row throughout. Errors
  before the hedge fires (sign-in, rate limit, Stop) stay final; a normal
  round that hits the wall after it fired is covered by the fast one. Cost:
  one extra cache-read call on slow rounds only.
- **Loop** (`useAssistant.ts`): call → run tool_use blocks → append
  tool_results → call again, up to 16 rounds a turn; thinking blocks are
  passed back verbatim as the API requires. Cancel/error truncates the model
  transcript back to the turn's start so it never holds a tool_use without
  its result.
- **Relay** (`netlify/functions/studio-assistant`): the browser composes the
  whole request and sends it with the scientist's Pavlovia access token;
  the function verifies the token against GitLab (`/api/v4/user`, cached
  ten minutes), rate-limits per client and per account, caps payload,
  messages, tools and `max_tokens`, adds the server-side key and relays to
  the Anthropic Messages API (`claude-sonnet-5` by default). Environment:
  `ANTHROPIC_API_KEY` (required — without it the drawer reports the
  assistant as not configured), `STUDIO_ASSISTANT_MODEL` (optional),
  `STUDIO_ASSISTANT_EFFORT` (optional: `medium` default, `low`, `high`,
  `xhigh`, `max`, or `off` for models without the parameter),
  `STUDIO_ASSISTANT_THINKING` (optional: `adaptive` default, or `off`). Signed
  out, the drawer explains that signing in on the Compiler tab is needed.

Known limits of this first version: replies are not streamed (a typing
indicator shows while a round runs; a round is one model call, under the
function's 60 s limit — the hedge above keeps slow rounds from surfacing as
timeouts); the rate limiter is per function instance; resource files can be
named but not uploaded from the chat.

## What it does

- **Imports** any existing experiment `.csv` / `.xlsx` (identical parsing to
  the compiler: first sheet → CSV → PapaParse, with Excel's phantom empty
  columns trimmed), a past compiled experiment's table from Pavlovia (see
  above), or starts from the bundled example tables / templates.
- **Live validation** — every keystroke (debounced) runs the compiler's
  `TABLE_CHECKS` plus the block-presence check and `~tilde` resolution. Error
  and hint text is the compiler's own HTML, including "did you mean…" and
  column letters. These are the table checks; the compile itself additionally
  runs the checks that need the network or file contents (web/Adobe fonts,
  font shaping and language support, corpus lengths, Prolific fields, …).
  Two small pieces of the compiler's pre-validation are mirrored rather than
  imported and must be kept in step by hand: `mirrorPreprocess` in
  `validation.ts` (main.ts's row pre-cleaning: `%` rows, blank rows, trailing
  blank columns, trimmed names) and `toLanguageCode`
  (`convertLanguageToLanguageCode` in `compatibilityCheck.js`, which is too
  heavy a module to import).
- **Type-aware cells** — booleans and categorical parameters become
  dropdowns populated from the glossary; defaults show as placeholders;
  underscore parameters are editable only in column B; `%`-commented rows are
  skipped, not flagged.
- **Columns by letter, and a "%" for columns** — value columns are headed
  "Column C", "Column D", … (the compiler's error messages name cells the same
  way; "condition" means something else in EasyEyes). Each header has a `%`
  like the rows' comment toggle: it sets `conditionEnabledBool` FALSE in that
  column (adding the row, alphabetically, if the table has none; clearing the
  cell and removing an all-blank row when re-enabled), which is the compiler's
  own way of dropping a column before validation and compile
  (`filterDisabledConditionsFromParsed` in `main.ts`). The live checks apply
  the same filter, with the compiler's column mapping so messages still name
  the spreadsheet's letters. Skipped rows and columns (commented rows,
  disabled columns — also those with `conditionTrials` 0) are tinted a very
  light pastel red across their whole length (`--off-bg`), and **Export xlsx**
  writes the same fill and muted italic text into the workbook (`buildXlsx` in
  `exporters.ts`, via ExcelJS — the compiler's own styled-xlsx writer — loaded
  as a separate chunk on first use by `excel.js`, since SheetJS's community
  build cannot write fills). The colour is presentation only: the `%` and the
  `conditionEnabledBool` cells carry the state, so re-importing the file
  restores the tint.
- **Parameter autocomplete and catalog** — the strip above the grid: type a
  name for glossary suggestions (super-matching parameters such as
  `questionAndAnswer@@` are added as the next free numbered instance), or
  browse the glossary grouped into topic categories derived from the naming
  conventions (`categories.ts`), with "For <targetKind>", "For reading" and
  "For sound" groups pinned on top. Click an entry to read its full
  description; clicking a row in the grid shows the same in the sidebar.
- **Resource awareness** — the table announces which files it needs, found by
  the compiler's own resource discovery (`preprocess/utils.ts`: fonts with
  `fontSource=file`, forms, reading corpora and foils, images, impulse and
  frequency responses, sound and image folders, code, the phrase
  spreadsheet), and the compiler's own missing-file checks
  (`experimentFileChecks.ts`) run live against the pool a compile would have
  — the user's EasyEyesResources lists plus files dropped here. Their
  messages appear under the checklist as "what the compiler will report";
  they never disable Compile, so a scientist can compile with resources still
  missing and get the same errors the Compiler tab would give. (Image-folder
  contents and target sound lists need GitLab and are checked only at
  compile time; here their folders are checked by name.) Tilde values
  (`~symbol`) resolve from the phrase file
  `_languagePhrasesSpreadsheet` names, sourced as the compile sources it
  (`selectPhraseSource`): a file of that name dropped here, otherwise the
  copy in the signed-in user's EasyEyesResources `phrases/` folder
  (`fetchPhraseFileFromResources`, via App's `fetchStudioPhraseFile`), in
  the language chosen by `_language` (mirroring
  `convertLanguageToLanguageCode`). Live checks wait while that file is
  being read, so a slow read never shows up as tilde errors.
- **Round-trip export** — `.xlsx`, or Download source: a `.raw.source.zip`
  with the table and all its resources (see above) that the current upload
  step accepts unchanged.

## What it reuses (no forks, no mocks)

| Piece                 | Source                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Table model           | `threshold/preprocess/experimentTable.ts`                                                                                 |
| All validation checks | `threshold/preprocess/validateExperimentTable.ts`                                                                         |
| Block check           | `threshold/preprocess/experimentFileChecks.ts`                                                                            |
| Tilde resolution      | `threshold/preprocess/resolveTildeValues.ts`                                                                              |
| Phrase-file parser    | `source/components/parsePhraseFile.ts`                                                                                    |
| Phrase file from repo | `threshold/preprocess/gitlabUtils.ts` (`fetchPhraseFileFromResources`)                                                    |
| Past experiments      | `gitlabUtils.ts` (`getProjectsPage`), `gitlabSearch.ts`, `fetchAllPages.ts`, `fileUtils.ts` (`getTextFileDataFromGitLab`) |
| Resource discovery    | `threshold/preprocess/utils.ts` (get\*List/Names)                                                                         |
| Resource checks       | `threshold/preprocess/experimentFileChecks.ts`                                                                            |
| Language names        | `threshold/components/readPhrases.js` (`EE_LanguageEnglishName`)                                                          |
| Glossary              | `threshold/parameters/glossaryRegistry.ts` (live)                                                                         |

The glossary is the compiler page's own live registry (`glossaryApi.js`
prefetch), not a snapshot. Because the registry can be re-initialized with a
newer version mid-session, every derived list (`suggestibleEntries`,
`getCategories`, …) is computed on demand and memoized per glossary version
(`memoByVersion` in `glossary.ts`) — never at module scope.

## Layout notes

- All styles are scoped under `.ee-studio` (`styles.css`) so nothing leaks
  into the compiler's stylesheets, and design tokens are CSS variables on that
  root element.
- The site shell caps `<main>` at 960px (`docs/uni.css`); `App.js`
  (`syncStudioMenu`) adds `main.ee-studio-wide` while the Studio is showing
  to get full width for the grid.
- Layout: title row, toolbar (experiment name · New/open… · Open existing
  csv/xlsx · Open past experiment… when signed in · Export xlsx · Download
  source · Run locally · Compile), then the
  workspace — the editor on the left (the add-parameter strip, then the grid)
  and the sidebar on the right (parameter definition when a row is selected,
  Compiler checks, Upload resources).
- The editor is nearly a viewport tall (`.editor`, `100vh − 100px`), so the
  page scrolls only past the navbar/title/toolbar and then the grid fills the
  screen; the grid scrolls inside `.grid-wrap` with its header row and first
  column frozen (sticky `th`/`td.col-param`; the corner cell has the highest
  z-index). The sidebar is `position: sticky`, so the definition of the
  clicked parameter and the checks stay beside the grid however far the
  page is scrolled.
- The Run locally button is orange, Compile green (EasyEyes button idiom); the
  local run's placeholder tab shows a centered italic "Preparing preview…".
- The example tables are bundled as text via the `.csv` → `asset/source`
  rule in `webpack.config.js` (`modules.d.ts` types those imports).

## Development

Run the compiler dev server as usual from `website/docs/experiment`
(`npm start`; it must be on port 5500 for the Pavlovia OAuth redirect) and
open `http://localhost:5500/compiler/studio`. The `/compiler/studio` rewrite
is dev-server configuration (`webpack.config.js`), so a running server must be
restarted to pick it up. `npm run check:ts` type-checks the studio together
with the rest of the app. On `localhost` the resource lists come from the
signed-in user's real EasyEyesResources, as on the Compiler tab.

# Prolific group validation evidence

Implemented on `fix/prolific-group-validation` and integrated into `fix/prolific-recruitment-settings-follow-up` on 2026-12-06 across Threshold, Compiler, and Website. This change includes the existing uncommitted workspace-access prerequisite. The workspace-level plan and TODOs remain in `tasks/prolific-group-validation/` outside these Git repositories.

## Behavior

Table supplies an explicit access boundary to preprocessing. A selected project with configured groups checks workspace access first. Nonmembers receive the existing request/recheck controls; submitting a request does not resume compilation. After membership is confirmed, the scientist must compile again. Disabled access configuration retains scientist-authenticated reads; an outside result is allowed only after the access service verifies scientist visibility.

Preprocessing clears copied project/group fields, reads the current project before group validation, and resolves both names in one fresh logical lookup. It rejects malformed, incomplete, deleted, duplicate-ID, or ambiguously matched group data. Only a complete valid list establishes absence. Safe stage/status details distinguish read rejection from missing groups.

Resolved IDs live in a WeakMap outside saved configuration. They belong to the experiment, credential, exact project, and normalized names. App preserves them through upload completion only when this context matches. Draft creation reuses them or checks access and resolves fresh, checks the context again before POST, and never silently drops configured group actions. Existing draft IDs still open directly. Token/account replacement and failed or replaced compilation invalidate transient results. No metadata request starts on token load; there is no timed metadata cache.

`preprocessExperimentFile` now awaits parsing, preparation, and the result callback. This makes completion and rejection observable at the mounted Table boundary and prevents a second callback after callback failure.

## Provider evidence and limits

The starting integrated Website handler already used flat `workspace_id`, but ignored `project_id`. The proxy now reads the selected project's workspace under the scientist token and never falls back after that lookup fails. Its scoped pagination is bounded and rejects inconsistent counts or unsafe next links. Filter-set and unrelated proxy routing remain unchanged.

The current [Prolific group-list documentation](https://docs.prolific.com/api-reference/participant-groups/get-participant-groups) still shows `filter[workspace_id]` (checked 2026-12-06). Flat `workspace_id` is preserved as the existing compatibility construction and asserted by fixtures. These tests do not prove provider acceptance or diagnose the reported live 400. No approved test account/project credentials were supplied for authenticated member/nonmember reproduction or a query-format comparison. That live diagnosis remains blocked. No real access email, invitation, or Prolific draft was sent in verification.

## Acceptance evidence

All entries below describe local fixture evidence, unless marked blocked. Browser requests use shared transport and persistence fixtures; catalog downloads and upload/activation completion are controlled boundaries. The integration exercises real Table, preprocessing, App's upload-completion handoff, Running, and draft payload construction; it does not verify Pavlovia upload or activation against a live service.

| Matrix | Boundary, event, and assertion                                                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1     | Metadata resolves both case-insensitive names once; App handoff retains both IDs; draft payload includes both actions without a second group read. Integrated browser assertion verifies request count and payload. |
| G2–G3  | Mounted Table stops nonmembers before groups. Browser request/recheck uses fixture membership changes and explicit compilation retry; request submission is not membership.                                         |
| G4     | Complete missing-group roster yields parameter-specific errors. Malformed data cannot establish absence.                                                                                                            |
| G5     | Proxy, metadata, and draft tests cover HTTP errors and malformed/incomplete reads; no silent empty success or draft POST.                                                                                           |
| G6     | Prepare-start regression clears copied omitted values; WeakMap context tests reject changed configuration.                                                                                                          |
| G7     | App invalidates results on credential/account changes; draft tests resolve for current context.                                                                                                                     |
| G8     | Controlled delays in mounted Table, metadata, Running, and browser tests reject replaced account/input/attempt results. Pre-POST guard regression detects an unwanted POST when inverted.                           |
| G9     | Saved config without transient state checks access and resolves fresh for creation.                                                                                                                                 |
| G10    | Existing study IDs open with no replacement draft POST or group read.                                                                                                                                               |
| G11    | No names means no group request. Missing explicit project retains account-workspace fallback.                                                                                                                       |
| G12    | Draft rejection surfaces the error, preserves configured actions, and never repeats POST automatically.                                                                                                             |
| G13    | Access dialog close and recheck tests prevent background mail/continuation; failed compile clears transient resolution; retry reads fresh.                                                                          |
| G14    | Fixture 400 preserves stage/status and blocks compilation. Authenticated deployed reproduction and exact live cause remain blocked.                                                                                 |
| G15    | Exact browser project query and provider-facing selected-project workspace URL are asserted independently. Explicit-project failure never falls back.                                                               |
| G16    | Access policy tests cover member/nonmember/outside/disabled/unavailable and malformed results.                                                                                                                      |

## Verification

Starting refs were Website `f060e0ad`, Compiler `0cdf144`, and Threshold `eb6d0b59`. Threshold implementation is commit `6774ffd680dafe60f68e1a7f6064cfff7d2f6a58`; Compiler pins that commit. Website commits `da756915`, `0880056d`, and `a09f199e` restore access prerequisites and repair the selected-project metadata contract. The final parent gitlinks identify the integrated Compiler/Website revisions.

Verified with Node 24:

- Website: `npx tsx --test netlify/tests/prolific-upstream.test.ts netlify/tests/prolific-access.test.ts netlify/tests/prolific-access-delivery.test.ts netlify/tests/prolific-access-runtime.test.ts` — 23 tests passed (10 proxy contract tests, 13 access/delivery/runtime tests).
- Website: `npm run test:functions-runtime` — 4 native runtime tests passed.
- Compiler: `npm test -- --runInBand` — 61 suites / 906 tests passed.
- Compiler: `DEPLOY_ID=local-prolific-group-validation FIREBASE_DATABASE_URL=https://easyeyes-e2e.firebaseio.com npm run build` — TypeScript and production webpack build passed, with three bundle/performance warnings.
- Browser: the combined Prolific actions, group validation, and warning-placement suites passed 22 tests. The final group suite passed 6 cases after adding input replacement and browser-error/screenshot assertions. This covers 23 distinct browser cases. The six group cases are member compile-to-draft, blocked nonmember, HTTP 400, account replacement, request/recheck/explicit retry, and input replacement while an earlier lookup is pending. Screenshots were rendered and inspected; Chrome DevTools also confirmed the mounted fixture with no console errors on initial load.
- Threshold: `CI=true npm test -- --runInBand` — 388 suites and 5,505 tests passed; 3 suites / 9 tests failed; 126 tests remained pending under existing conditions. The failures reproduce independently at `eb6d0b59`: seven ignored simulation snapshot cases, one uninitialized-phrases instruction test, and one color-pipeline source-regex test. No new skips or tracked snapshot edits were introduced. Original ignored simulations were retained.
- Threshold: `SENTRY_AUTH_TOKEN='' npm run build` — Rust, TypeScript, Vite, and manifest checks passed. The final build disabled source-map uploads.
- Scoped formatting checks and `git diff --check` passed. Commit hooks also run TypeScript and formatting checks where configured.

Baseline results were preserved in `/tmp/prolific-threshold-baseline-tests.log`, `/tmp/prolific-threshold-baseline-tests-compiler.log`, and `/tmp/prolific-threshold-baseline-sim-final.log`; final results in `/tmp/prolific-threshold-final-tests.json`, `/tmp/prolific-compiler-final-full.log`, `/tmp/prolific-compiler-final-build.log`, `/tmp/group-browser-final.log`, and `/tmp/group-browser-six.log`. These local logs are supporting execution artifacts, not repository dependencies. The temporary baseline worktree was removed.

Local build success, pushed branches, preview deployment, live provider reads, and participant behavior are separate outcomes. No preview or production behavior is inferred from these local tests.

## Recruitment follow-up integration — 2026-12-06

The requested integration preserves Website `95ee2f16` and Compiler `68bf024` history. Compiler merges the lifecycle implementation from `96e63e4`; Threshold remains at `6774ffd680dafe60f68e1a7f6064cfff7d2f6a58`, also named `fix/prolific-recruitment-settings-follow-up`. PsychoJS has no corresponding remote branch and retains its existing commit.

Merge resolution keeps strict previous-study name resolution, complete approved-participant requirements, selected-project screener scope, fail-closed screener lookup, submission-progress error reporting, and uncertain draft-write guidance. Group lookup uses the compilation-scoped resolver and reuses validated IDs. Missing groups retain parameter-specific draft errors. The selected-project screener/group integration test now includes the required access check and asserts both scoped metadata URLs.

Regression verification first exposed the missing parameter context and outdated access fixture. After correction, all 927 Compiler tests passed. Inverting the active-context guard made the G8 draft test fail; the original source was restored before final checks. No test skips or snapshot updates were introduced. Existing browser snapshots and the generated compile-to-draft screenshot were inspected.

Live provider diagnosis, deployed preview behavior, and real email/invitation/draft operations remain unverified. This integration does not change that boundary.

Final integration verification used Node 24.23.0: Compiler 61 suites / 927 tests passed; the two Prolific browser suites passed all 22 cases; Website passed 30 proxy/access/delivery tests and 4 native runtime tests. Compiler and Threshold builds passed, with the Compiler's three existing bundle warnings. Threshold full tests completed with 388 passing suites and 3 failing suites containing the same 9 documented baseline failures (seven ignored simulation snapshots, the instruction test, and the color-pipeline source contract). Threshold's metadata suite passed. No baseline failures were hidden or modified.

Current integration logs are `/tmp/prolific-follow-up-node24-{compiler,build,browser,website,runtime,threshold-full,threshold-build}.log`; the merge regression and mutation logs are `/tmp/prolific-follow-up-focused.log` and `/tmp/prolific-follow-up-mutation.log`. The final commits and parent gitlinks can be read from the matching branch history. No merge into production or manual deployment was performed.

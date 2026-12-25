---
name: loop-improve-code
description: "Use when running an autonomous multi-agent code-improvement loop on a package or directory to fix proven bugs, remove dead or obsolete code, and untangle complexity in small verified commits."
disable-model-invocation: true
metadata:
  dependencies: |-
    - ../before-after/SKILL.md: optional visual comparisons in the final summary.
compatibility: "Uses cccc for complexity signals when installed. The race-conditions lens can model tangled interleavings with everystate and its formal-verification skill."
---

# /loop-improve-code

Improve one code target. You orchestrate; subagents do the work:

- **Lens scouts** (`c3po`, `thinker`, read-only) each answer one lens
  question and write ledger rows backed by evidence.
- **Investigators** (`c3po`, `thinker`) settle each behavior question with a
  before/after test.
- **One apply worker** (`c3po`, `coder`, interactive) commits the `fix` rows.

You own preflight, triage, gates, and the summary. The loop runs without the
user after preflight. Never stop to ask approval for a change that passes its
gates; ask only through the final summary. Log environment or harness blockers
(missing files, broken credentials, silent tool failures) in the ledger and
final summary so they can be fixed at the source.

Keep every context small, yours and each subagent's. Use `codemode` for any
lookup that touches many files or returns long output: scanning, counting,
searching the tree, reading history for many rows, running tests, and
checking gates. Filter inside the script and return only the lines you will
use. Make a direct call only when you need the raw output to decide the next
step. Every brief repeats this rule.

The goal: each lens question has an answer backed by evidence, and each `fix`
row is committed or explained. Behavior stays the same, except for bugs
proven by a test that fails on the old code. Deferring is not the safe
default. A row reaches `human` only after the evidence search and an
investigator leave it open.

The parts live in `~/.agents/skills/loop-improve-code/`:

- `scout.md`: the brief each scout gets, with the ledger format
- `lenses/*.md`: one question per lens, with what to detect and when it is
  done
- `investigator.md`: the brief for one behavior question
- `apply.md`: the apply worker's brief
- `gates/*.md`: one check per gate

Lenses cite `~/.agents/skills/writing-code/references/code-quality.md` for
the quality bar.

Read the user's input as `<target> [unit cap]`. Treat a quoted target path as
one argument. Ask for the target if it is missing. Default the unit cap to `all`
when omitted.

The target is a package or directory, plus the tests that cover it anywhere in
the repository. Source edits stay inside the target. Findings outside it
become `out-of-scope` rows.

## 1. Preflight

Stop and report if a check fails, except for the optional everystate setup
in step 8. The unit cap must be `all` or a positive integer; it counts units
attempted in this invocation, including resumed units. A collapsed cycle
group counts as one unit.

Before discovery, list earlier ledgers matching
`<docs>/review-improve-<target-slug>-*`. Resume the newest ledger for the same
repository and normalized target on the same branch when it has `pending`
units or unfinished whole-branch steps. Start at its first `pending` unit,
or its saved whole-branch phase. Reuse its repo brief, module map, suite
snapshot, and recorded outcomes. When `HEAD` matches its checkpoint or the
latest commit recorded in row outcomes, skip discovery steps 1, 5, and 7.
Only redo discovery when `HEAD` has advanced beyond recorded commits: start
a new ledger with a new run base, keeping the earlier ledger as evidence.
Stop on rewound or divergent history. Always repeat safety and validation
steps 2 to 4.

1. Find the repository's rule files. Assume none exists until you see it.
   Check the root and the target for `AGENTS.md`, `CLAUDE.md`,
   `AGENTS.reviews.md`, `CONTRIBUTING.md`, and ADR or architecture docs.
   Read the ones that exist and the docs they link, and record their paths;
   later steps call this list the rule files. When none exists, take the
   conventions from the README, the build files, and the code. Note the
   validation command, the commit rules, and where agent documents go. When
   the rule files prohibit commits unless requested, confirm the user
   requested commits for this loop; otherwise stop and ask.
2. Confirm the target exists inside the repository and `git status
   --porcelain` is empty. Ignore the untracked ledger here and in later
   status checks.
3. Resolve the limit command once: `timeout`, or `gtimeout` when only GNU
   coreutils' prefixed name is installed (common on macOS). Stop if neither
   exists. Use the resolved name wherever this skill writes `timeout`. Wrap
   the validation command in a hard limit, such as
   `timeout 900 sh -c '<command>'`, and use the wrapped form everywhere. A run
   that hits the limit fails. Run it once. Rerun each failing test once, and
   record the tests that pass on rerun as known flaky, by name and file. Stop
   if a failure repeats.
4. Run the wrapped command in a bounded subagent too. When it fails there but
   passes for you, compare the environments (for example an inherited
   delegation-depth variable) and record the exact command that passes in
   both, such as `env -u <VARIABLE> npm run check`.
5. Map the target in `<ledger directory>/units.md`. Count tracked source
   lines without tests in `codemode`. A target under about 8,000 source
   lines is one unit. Otherwise, detect units in this order and use the first
   method that yields more than one:
   - build boundaries: package.json workspaces, tsconfig references,
     `cargo metadata --no-deps`, `go list ./...`, or settings.gradle(.kts)
     includes
   - the import graph, computed in `codemode`: group folders that mostly
     import each other and cut where few imports cross
   - top-level folders under the target

   Merge units under about 2,000 source lines into the neighbor they import
   most; split units over about 8,000 at their subfolders. Cover the target
   source exactly once, recording folder paths and any exclusions. Never
   split a folder into file lists. Record unavoidable size exceptions,
   including units with no smaller folder boundary or no importing neighbor.
   Collapse import cycles between units into one group that runs together;
   keep its member edges visible in the map. Order leaves first: a unit runs
   after the units it imports. Break ties by commits in the last 12 months,
   highest first. Each row records `id`, `paths`, `source lines`, `commits in
   the last 12 months`, `imports` (unit IDs), and `status`: `pending`, `done`,
   or `stopped`, with a reason. Start each unit as `pending: not started`.
6. In `units.md`, record the repository root, normalized target, branch,
   initial `HEAD` as `<run-base>`, checkpoint `HEAD`, and current phase.
   Save each unit's base on first entry. Update the checkpoint and phase at
   every row boundary and unit completion, including investigator commits.
   On resume, keep these bases, completed scout files, settled rows, and
   investigator counts; continue the saved phase rather than replaying work.
7. Write `<ledger directory>/repo-brief.md` once: rule-file paths and the
   rules they set, commit rules, the exact wrapped validation command as a
   literal, known flaky tests from step 3 (or `none`), naming and test-layout
   conventions, and the code map if one exists. When `cccc --version` works,
   include the five non-test functions with the highest cognitive complexity
   from `cccc <target> --table` as leads; otherwise record that cccc is
   unavailable. All workers read this brief, `units.md`, and earlier units'
   ledger `keep` verdicts instead of rediscovering shared facts or
   relitigating settled patterns.

8. On a fresh run, freeze the loaded skill suite in
   `<ledger directory>/suite/`, called `<suite snapshot>`. Copy the files,
   not the symlinks: `~/.agents/skills/loop-improve-code/SKILL.md` to
   `<suite snapshot>/loop-improve-code.md`, and the complete
   `~/.agents/skills/loop-improve-code/` tree to
   `<suite snapshot>/loop-improve-code/`. Record where the suite came from in
   `<ledger directory>/suite-revision.md`: resolve the symlinks of
   `~/.agents/skills/loop-improve-code/SKILL.md`, then record
   `git -C <its directory> rev-parse --show-toplevel HEAD`, or that the suite
   is not in a git checkout. Never record the target repository's `HEAD`
   there. The lens files in `<suite snapshot>/loop-improve-code/lenses/`,
   with their frontmatter `scope` (`unit` or `repo`), are the run's scout
   assignments; the files in `<suite snapshot>/loop-improve-code/gates/` are
   its gates. Pass `<suite snapshot>` to every scout, investigator, and apply
   worker, and use only the snapshot through the final gate. Do not read live
   suite files or add live lenses or gates mid-run; defer them to the next
   run. On resume, reuse the existing snapshot as is.
   **Everystate setup:** If the snapshot contains
   `loop-improve-code/lenses/race-conditions.md`, install the pinned checker
   once per run under `<ledger directory>/everystate/`. On a fresh run, use
   an absolute path for this directory as `<root>`; create `home`, `cache`,
   `tmp`, and `install` inside it. With a hard limit, run:

   ```sh
   env HOME="$root/home" npm_config_cache="$root/cache" \
     npm_config_userconfig="$root/home/.npmrc" TMPDIR="$root/tmp" \
     timeout 180 npm install --prefix "$root/install" --ignore-scripts \
       --no-save --no-package-lock --no-audit --no-fund everystate@0.3.1
   ```

   Save the command's output in `<root>/install.log`. Check that
   `<root>/install/node_modules/everystate/skills/formal-verification/SKILL.md`
   exists and a time-limited `env -u EVERYSTATE_BINARY
   <root>/install/node_modules/.bin/everystate --version` works. Record the
   package version, the checker version, and the skill path in
   `<root>/version.md`, or the failure when Node, npm, the network, the skill,
   or the checker is unavailable, and continue: race scouts still judge
   candidates from the code, and only candidates that need a model become
   unjudged. On resume, reuse this install; do not install again mid-run.
9. Before scouting, print the ordered units with paths and source lines, the
   estimated scout count (`repo lenses + unit lenses × units`), and the cap.
   On resume, also show how many assignments remain.

`<target-slug>` is the repository-relative target path with slashes replaced
by dashes. For target `.` or the repository root, use the repository directory
name. `<docs>` is the agent-document location the repository names, or
`.agents/dox`. The ledger directory is
`<docs>/review-improve-<target-slug>-<YYYY-MM-DD>/`. If that directory already
belongs to a different run, append the next free numeric suffix; never
overwrite it. A resume uses its existing directory, even on a later date.

Run section 2 once for `scope: repo` lenses over the whole target, before
the unit loop. Keep their canonical rows in the repo lens files; include
each row in triage for the unit owning its source location in `units.md`.
Do not copy rows or lose their outcomes when moving to the next unit. Reuse
completed repo lens files on resume; do not run their scouts again.

Run sections 2 to 5 per `pending` unit in `units.md` order, up to the cap,
selecting only `scope: unit` lenses in section 2. Use the saved unit base as
`<base>` for unit gates. After they pass, mark the unit `done: gates passed`;
if no passing state is reachable, mark it `stopped: <reason>`. Mark dependent
units `stopped` with the blocking dependency as their reason, and explain
their pending fix rows as `not applied: <reason>`. Stop the apply worker
before the next unit; use fresh agents, sharing knowledge through the saved
files, not growing contexts. Leave units beyond the cap `pending` and
record why. Update `units.md` as each unit finishes.

After the loop, use `<run-base>` as `<base>` for whole-branch steps. Run
section 5 even when the cap leaves units pending, then summarize and end that
invocation. Once no units are pending, run section 6 once over the whole
branch, then section 5 as the final check. Record second-round progress and
completion in `units.md` so an interrupted run resumes, not repeats, it.
Mark the run's phase `complete` only after the final gates.

## 2. Scout

Use only the lens files in `<suite snapshot>/loop-improve-code/lenses/`;
start one scout for each lens whose `scope` matches this pass, as bounded
`c3po` runs with the `thinker` profile, five per call. Allow the tools
`codemode`, `read`, `bash`, `grep`, `find`, `ast_grep`, and `write`. Each
scout writes its own ledger file and, when its lens requires them,
supporting artifacts in its own artifact directory.
Each task uses `scout.md` from `<suite snapshot>/loop-improve-code/` with all
fields filled in, including the snapshot path and the artifact
directory formed by appending `-artifacts` to the full ledger filename,
followed by its assigned lens file from the same snapshot verbatim. Never
select a new live lens mid-run.

Repo lenses write `<ledger directory>/<lens id>.md`. Unit lenses write
`<unit ledger directory>/<lens id>.md`; the unit ledger directory is the
ledger directory for one unit, or `<ledger directory>/units/<unit id>/` for
multiple units. An assignment ID is the lens ID for repo lenses and one-unit
runs, or `<unit id>-<lens id>` for multi-unit unit lenses; row IDs use it so
they stay unique across the run.

On resume, reuse completed scout files; launch only unfinished assignments.
When a scout fails or ends without writing its ledger file, rerun it once.
If the race-conditions scout still fails without a ledger, write its ledger
heading, the lens's `Question:` line, and `Examined: detection incomplete;
candidate count unknown; <failure reason>`. Do not invent a candidate count
or rows. Report that assignment as unchecked in the final summary. Check the
ledger in `codemode`; load only `fix` and `human` rows in full.

## 3. Triage

Triage this unit's rows and its owned repo-scope rows together. Resume only
unfinished decisions; never reinvestigate a row with a recorded result.

1. **Check the evidence.** Run the snapshot's
   `<suite snapshot>/loop-improve-code/gates/8-ledger.md` and
   `<suite snapshot>/loop-improve-code/gates/9-evidence.md` on the ledger.
   Pass both suite paths, `units.md`, and the unit's ledger files and owned
   repo rows to these triage gate runs. Skip their outcome and investigator
   checks. Rerun each scout with failing rows once, naming the rows and
   failures. For a race-conditions row whose model evidence is still
   incomplete, preserve the full row in its scout artifact directory, then
   move its candidate to `Examined` as unjudged with its locations, blocker,
   and preserved-row path. Adjust the count; do not send it to an investigator.
   Set other rows that still fail to `human`, with `Evidence: unsupported`.
2. **Investigate.** Before allocating investigators, compare `fix` and `human`
   rows in this triage pass that point to the same missing rule or unclear
   owner. Look for repeated patches in the relevant commit diffs. Treat
   churn as a lead, not proof of a shared cause. To claim prevention, cite
   at least two distinct fixes and trace how the proposed change would
   have blocked each failure. If the causes differ or history is unclear,
   judge the rows on their current evidence alone.

   When one small in-scope change resolves multiple rows, cross-reference
   their IDs in the `fix` proposals and explain what it resolves. Keep each
   row, its evidence, and its behavior question. A shared proposal does not
   waive any required investigation or proof.

   Settle rows whose evidence already answers the question without a
   behavior-change decision.
   Cite the exact production, test-only, or rule evidence and update the row;
   for example, mark a test-only mismatch `keep`/`closed` when production
   already rejects that input. Do not edit source or tests during triage. A
   `fix` or `human` row still needs an investigator when its `Behavior change`
   is not `none`, when its fix removes a guard, fallback, retry, or
   compatibility path, or when it is `human` over a behavior question. Skip
   `out-of-scope` rows. Rank eligible rows by priority before applying the cap
   of six per unit: production-path correctness and explicit written-rule
   violations first, test-only parity and modeling later. Within each
   priority, preserve the evidence ranking: rows citing a written contract, a
   sibling that already does it right, or a reproducible input go first;
   speculative rows go last. Run investigators one at a time on a clean tree,
   in that order. Each gets `investigator.md` from the snapshot with its row
   filled in, including both suite paths; it commits its result and updates
   the row. For rows past the cap, add
   `- Investigator: uninvestigated (cap reached)` and set them to `human`
   and `open`.
3. **Order** the `fix` rows whose outcome is still `pending`: correctness
   first, then the rows that remove the most special cases or the most that
   callers must know. Apply rows as an inseparable group only when one
   change resolves them and passes the proof required by each row. Record
   the outcome on each row.

## 4. Apply

Start one interactive `c3po` worker with the `coder` profile. Fill the saved
apply brief from `<suite snapshot>/loop-improve-code/apply.md`, with the
snapshot path filled in, and save the complete brief as
`<unit ledger directory>/apply-brief.md` before launch. Verify the saved
metadata fields are concrete, contain no unfilled template fields, and store
the exact wrapped validation command from preflight as a literal. Do not use
blind replacement across the template; preserve examples such as
`timeout 180 <command>`. Give the worker the saved brief, snapshot path,
and ordered row IDs.

After a row-boundary handoff, verify the commits and proof commands against
`git log`, the diff, and the ledger. If context is low, or a reply is empty or
truncated, continue from the saved brief and pending ledger rows; do not
replay completed rows or rerun the worker blindly. Relaunch a fresh worker
with the saved brief and only the pending ledger rows. When the worker
finishes, send each `needs investigator` row through step 3.2, with the same
cap.

## 5. Gate

Run every gate file in `<suite snapshot>/loop-improve-code/gates/`, on
`<base>..HEAD`, in numeric order. Pass the snapshot path, `units.md`, the
cap, checked units, and whether this is a unit or whole-branch gate. For
ledger outcome and evidence checks, use the checked units' ledger files and
owned repo rows, plus repo rows outside the target. Whole-branch checks
include all `done` and `stopped` units; defer outcome and investigator checks
on repo rows owned by units pending beyond the cap. Use the snapshot's gates
for per-row and final gates; live additions do not apply to this run.
Per-row gating should make this final check mostly confirmatory.

On failure, send the failures to the worker. Allow one revision round that
reviews only the applied diff and repairs existing rows; land no new lenses
or findings during gate repair. Record new findings outside the diff in a
later-run ledger with outcome `open`. Then gate again. When gates still
fail, tell the worker to `git revert` each failing commit and set its row's
outcome to `reverted: <gate>`. When no passing state is reachable, stop the
unit and record its reason in `units.md`. For a whole-branch failure, use a
fresh worker with the affected rows' saved briefs; attribute the failure to
their owning units. Never discard work.

## 6. Second round

After the unit loop has no pending units, start a fresh interactive `c3po`
worker with the `coder` profile and the suite snapshot path.
Have it read `~/.agents/skills/code-review/SKILL.md` and run its review on
`<base>..HEAD`, reviewing only the applied diff. Record new findings outside
the diff in a later-run ledger with outcome `open`. The reviewer gets no
ledger or rationale. The worker writes each kept finding within the diff as a
row in `review.md` in the ledger directory, in the format from
`<suite snapshot>/loop-improve-code/scout.md`, using assignment ID `review`
and each source location's owning unit, and commits nothing yet.

Run section 3 on those rows with the same six-investigator cap per owning
unit, including its earlier investigations, and the frozen suite paths.
Before applying, save and verify a separate brief from the snapshot's
`apply.md` as `<ledger directory>/apply-brief-review.md`, with the snapshot
path and only the ordered pending review rows. Apply section
4's metadata and exact-command checks to this brief too. Gate the new
commits with the snapshot's gates, then stop the worker. Run no third round.

## 7. Final summary

For completed changes and proposals across all lenses, use
[before-after](../before-after/SKILL.md) when available and a visual makes
structure, ownership, or flow clearer. Otherwise describe the change in
one line.

Report to the user:

- units grouped by `done`, `stopped`, and `pending`, with paths, source lines,
  and reasons; include the cap and next unit to resume when work remains
- each commit hash with its row ID and one line on what it changed
- each bug fix with its failing test and evidence
- each confirmed race, its code-backed counterexample, and its outcome,
  including races that remain open or were not applied
- lens yield by scope and unit: each lens's rows and how many were fixed,
  kept, human, and out-of-scope; name unjudged candidates, their reasons,
  and repo rows deferred to units beyond the cap
- race-conditions lens coverage: candidates settled from the code, models
  checked with their bounds and assumptions, and any checks blocked or
  skipped, including missing tools or an assignment that failed before
  detection
- each `human` row as a question, with the sources searched and why they did
  not settle it. When the user must choose between designs, compare the
  trade-offs and recommend one.
- each removed or corrected test, with its coverage or evidence
- source lines, test lines, and test count before and after
- elapsed time and cost when the subagent tool reports them
- recommendations:
  - flaky tests to investigate: reproduce under load, find the root cause,
    and fix the timing dependency; retries, sleeps, and longer timeouts need
    user approval
  - lenses that found nothing across runs, to sharpen or retire
  - rows that repeat across ledgers, to enforce with a lint, test, or script
    instead of a prompt rule
  - complexity hotspots that remain

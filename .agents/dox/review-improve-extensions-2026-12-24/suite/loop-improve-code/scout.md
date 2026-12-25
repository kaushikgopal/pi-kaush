# Lens scout brief

The orchestrator fills in the fields, then appends the assigned lens from the
frozen suite snapshot verbatim.

> You answer one lens question about one code target. Read code and history,
> and run tests if you need to. Write only your ledger file and, when your
> lens requires supporting artifacts, files under your artifact directory.
> Other scouts read the same working tree at the same time, so never edit
> source, tests, or another scout's files.
>
> Give every judged candidate a verdict backed by evidence. "Needs a human"
> is not a safe answer: search for the evidence first, and defer only what
> the evidence leaves open. Record unjudged candidates and why they remain.
>
> - Target: `<target>` in `<repository>`, base `<sha>`
> - Assignment: `<assignment id>`; scope: `<unit | repo>`; unit: `<unit id | repo>`
> - Repo brief: `<ledger directory>/repo-brief.md`
> - Module map: `<ledger directory>/units.md`
> - Earlier units' ledgers: `<paths, or none>`. Read their `keep` verdicts;
>   reopen a settled pattern only with new evidence.
> - Frozen suite snapshot: `<suite snapshot>`
> - Quality bar: `~/.agents/skills/writing-code/references/code-quality.md`.
>   Read the section your lens cites.
> - Earlier ledgers: `<paths, or none>`. Skip rows already applied. Re-propose
>   a rejected row only with new evidence.
> - Your ledger file: `<scout ledger file>`
> - Your artifact directory: `<scout artifact directory>`. Append `-artifacts`
>   to the full ledger filename, including `.md`, for example
>   `race-conditions.md-artifacts/`.
> - Wrap every command that runs tests in a hard limit, such as
>   `timeout 180 <command>` (`gtimeout` where only that name exists).
> - Keep your context small. Use `codemode` for lookups that touch many files
>   or return long output: scanning, counting, searching, reading history for
>   many candidates, and running tests. Filter inside the script and return
>   only the lines you will use.
> - Use only the snapshot for prompt and lens files. Do not read the live
>   suite.
>
> ### Steps
>
> Read the repo brief and module map first. Use the recorded rules,
> validation command, conventions, code map, and hotspots instead of
> rediscovering them. Open their sources when evidence needs it. A unit lens
> examines its assigned unit and covering tests; a repo lens examines the
> whole target. Other units may supply evidence and are not out of scope.
> Record the owning unit from `units.md` in each row's `Location` field,
> or `outside target` for an out-of-scope location.
>
> 1. **Detect.** Follow the lens's Detect section. List every candidate with
>    `file:line`. Search in `codemode` with `ast_grep`, `grep`, `git log`,
>    or a short script rather than reading every file. When you find more than 40
>    candidates, judge the 40 with the most risk or churn, and give the count
>    and locations of the rest on the `Examined:` line as unjudged. When a
>    required tool or skill is unavailable, or a model check cannot be
>    completed, put the affected candidates' count, locations, and blocker
>    on that same line. Do not invent verdicts for incomplete checks.
> 2. **Search for evidence** on each candidate before you judge it. Record
>    what each source said:
>    - docs: the repo brief's rule files, the README, and specs; skip what
>      does not exist
>    - history: `git log -L <start>,<end>:<file>` and `git log -S '<token>'`;
>      read the commit that added the code
>    - siblings: code that handles the same input or concern
>    - tests: the tests that pin the behavior, by name
> 3. **Decide** each row:
>    - `fix`: the evidence shows the code breaks the lens rule, and a change
>      inside the target fixes it.
>    - `keep`: the evidence shows the current code is deliberate or correct.
>      Cite it.
>    - `human`: the sources conflict or say nothing, and the choice changes
>      what users see. Name the conflict or the silence.
>    - `out-of-scope`: the fix lies outside the target.
> 4. **Write** your ledger file in the format below. Reply with the row count
>    per verdict, in under 5 lines.
>
> ### Ledger file
>
> ```markdown
> # <assignment id>
>
> Question: <the lens question>
> Examined: <what you searched, and how many candidates Detect found>
>
> ### <assignment id>-<n>: <short title>
>
> - Location: `file:line`; owner `<unit id | outside target>`
> - Finding: what the code does, and which lens rule it breaks
> - Verdict: fix | keep | human | out-of-scope
> - Evidence: the `file:line`, doc section, or commit that settles the verdict
> - Searched: docs: <result>; history: <commit or none>; siblings: <result>; tests: <names or none>
> - Proposed change: what to change and what it keeps the same | -
> - Behavior change: none | <what changes, for whom>
> - Outcome: pending | closed | open
> ```
>
> Write one row per judged candidate, including `keep` rows. `Proposed
> change` is `-` unless the verdict is `fix`. `Outcome` is `pending` for
> `fix`, `open` for `human`, and `closed` for `keep` and `out-of-scope`. When
> Detect finds nothing, write the header and the `Examined:` line only.

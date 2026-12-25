# bundle-size

Question: Does the target ship avoidable bytes in its built bundle, package, or client assets?
Examined: No build step exists (packages ship TypeScript source as-is, loaded by Pi), so the size command is `npm pack --dry-run --json` per enabled extension, run for all 15; outputs in `bundle-size.md-artifacts/pack-<pkg>.json`. Baseline packed/unpacked bytes: tool-call-markers 59,752/196,591; content-layout 17,301/57,745; footer-minimal 11,550/35,220; inline-identifier 12,799/45,301; simple-subagents 131,578/485,537; agent-mode 10,045/32,635; welcome-screen 139,772/185,727; btw 10,375/30,970; verbatim-compaction 40,245/157,031; better-read-edit 108,428/439,611; gemini-decisions 8,792/28,180; activity 5,881/16,998; working-indicator 2,902/6,617; intercom-hotkey 2,339/4,684; reload-hotkey 1,957/3,732. Every package uses a `files` allowlist, and no tests, maps, or runs ship. Non-source imports across all `src/` trees are only Pi peer packages, `typebox`, `@pi-kaush/pi-model-profiles`, and `@pi-kaush/decision-compaction`. There are no third-party runtime deps in the target, so duplicate versions and tree shaking do not apply (there is no bundler). I inspected every file over 12 KB plus all asset, bench, example, and fixture files. Detect found 7 candidates. All 7 are judged and none are unjudged. Unrelated non-size note: `pi-simple-subagents` imports `typebox` (2 sites) but does not list it in `peerDependencies`.

### bundle-size-1: Static 111 KB ranged-read-tail bench fixture

- Location: `extensions/pi-better-read-edit/bench/fixtures/ranged-read-tail.json:1`; owner `U7-bre-bench`
- Finding: The descriptor stores a 2,400-line generated log twice (`files` and `expectedFiles`, 52.8 KB each), taking 110,927 B unpacked and about 12.9 KB gzipped. That is 25% of the package's unpacked size. A deterministic generator (as `large-delete` uses, `bench/fixtures.mjs:19-47`) could produce the same bytes.
- Verdict: keep
- Evidence: `bench/fixtures.mjs:68` hashes the raw descriptor file into `descriptorSha256`. `bench/verify.mjs:146` fails a published bundle with "descriptor sha256 drifted" when that hash changes. Three published bundles pin this fixture: `bench/published/2026-09-12T07-23-33-742Z`, `…08-45-26-058Z`, and `…21-20-00-454Z` (`manifest.json`). Rewriting the descriptor would break verification of those published results, so the static bytes are part of the reproducibility contract.
- Searched: docs: `bench/README.md` documents byte-exact fixtures; history: `0a52fcb` added the fixture as a static map; siblings: the `large-delete` generator; tests: `bench/tests/fixtures.test.mjs` (generator math, materialization)
- Proposed change: -
- Behavior change: none
- Outcome: closed

### bundle-size-2: Bench harness ships in the npm tarball

- Location: `extensions/pi-better-read-edit/package.json:26-32`; owner `U5-bre-src`
- Finding: `files` ships `bench/*.mjs`, the fixtures, the READMEs, and `Makefile`, about 280 KB unpacked that the extension runtime never loads.
- Verdict: keep
- Evidence: `extensions/pi-better-read-edit/README.md:187` says "The harness ships in the npm package too, so installed users can `npm run bench`". `README.md:197` says the tarball ships "only the bench runtime, fixtures, and READMEs — never the tests or generated runs". `scripts/check-package.mjs:41` pins that list.
- Searched: docs: README Bench section; history: `afcb9d4` (add reproducible A/B benchmarks); siblings: no other package ships a bench; tests: `package:check` (`scripts/check-package.mjs`)
- Proposed change: -
- Behavior change: none
- Outcome: closed

### bundle-size-3: Welcome-screen WebP shipped but unused by the package

- Location: `extensions/pi-welcome-screen/package.json:26`, `extensions/pi-welcome-screen/assets/pi-welcome.webp`; owner `U3-modes`
- Finding: The 121,194 B WebP (3001×900) is 87% of the 139,772 B tarball. `src/` never references it. The README embeds it via an absolute `raw.githubusercontent.com` URL (`README.md:5`), so npm renders the image without the tarball copy.
- Verdict: human
- Evidence: Commit `9110669` says "Include the WebP in the reviewed package payload", an explicit intent. `scripts/check-package.mjs:14` pins it. Commit `b9b84ac` later refreshed it, growing it from 45 KB to 121 KB. No consumer of the packaged copy exists, so the sources conflict: stated intent versus zero runtime or README use. Dropping it from `files`, or re-encoding it smaller, changes what npm users download and needs the owner's call.
- Searched: docs: README, CHANGELOG; history: `9110669`, `4511108`, `b9b84ac`; siblings: no other target package ships images; tests: `package:check` file list
- Proposed change: -
- Behavior change: Removing it shrinks the tarball by about 121 KB. README rendering is unchanged because it uses an absolute URL.
- Outcome: open

### bundle-size-4: Transitive `yaml` (≈1.3 MB installed) via pi-model-profiles

- Location: `extensions/pi-simple-subagents/package.json` dependencies, `extensions/pi-agent-mode/package.json` dependencies; owner `outside target` (`extensions/pi-model-profiles/src/index.ts:17`)
- Finding: agent-mode and simple-subagents depend on `@pi-kaush/pi-model-profiles`, which depends on `yaml@^2.4.0` (installed `node_modules/yaml` 2.9.0, 1,276 KB). That makes `yaml` the largest install-weight contributor for target users.
- Verdict: out-of-scope
- Evidence: The `yaml` import lives in `pi-model-profiles`, which `units.md` excludes as not enabled.
- Searched: docs: units.md exclusions; history: `b1dc8f3` (share machine-local model profiles); siblings: no target package imports `yaml`; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### bundle-size-5: agent-mode lazily imports a declared hard dependency

- Location: `extensions/pi-agent-mode/src/index.ts:279`; owner `U3-modes`
- Finding: `@pi-kaush/pi-model-profiles` is a regular dependency, yet it loads by dynamic `import()` with a "missing library" fallback.
- Verdict: keep
- Evidence: The lazy load is deliberate and documented. The comment at `src/index.ts:277-278`, `README.md:58`, and `CHANGELOG.md:11` all say a missing library should degrade only profile support. Commit `b1dc8f3` added the import and the dependency together. It also keeps profile parsing off the startup path.
- Searched: docs: README, CHANGELOG; history: `b1dc8f3`; siblings: simple-subagents imports it statically (`src/_profiles.ts:11`, `src/subagent.ts:39`); tests: agent-mode tests (not individually needed for this verdict)
- Proposed change: -
- Behavior change: none
- Outcome: closed

### bundle-size-6: simple-subagents ships `examples/`

- Location: `extensions/pi-simple-subagents/package.json` `files`; owner `U2-subagents`
- Finding: Two example agent files ship (2,414 B total).
- Verdict: keep
- Evidence: `extensions/pi-simple-subagents/README.md:266` directs users to `examples/agents` (a read-only `reviewer` and a plan-only `architect`), so they are user-facing docs.
- Searched: docs: README; history: none needed; siblings: none; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### bundle-size-7: verbatim-compaction ships `settings.json`

- Location: `extensions/pi-verbatim-compaction/package.json:28`; owner `U4-compaction`
- Finding: Ships a 446 B package-level `settings.json`.
- Verdict: keep
- Evidence: The runtime reads it: `src/settings.ts:49` loads `PACKAGE_SETTINGS_PATH` as the first settings layer.
- Searched: docs: README; history: none needed; siblings: none; tests: verbatim-compaction Bun settings tests
- Proposed change: -
- Behavior change: none
- Outcome: closed

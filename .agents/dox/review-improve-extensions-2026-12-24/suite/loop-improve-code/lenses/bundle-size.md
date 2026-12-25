---
id: bundle-size
scope: repo
bar: Boundaries, Simple, not easy
---

# Bundle size

Question: Does the target ship avoidable bytes in its built bundle, package,
or client assets?

## Why

Shipped weight slows startup, downloads, and parsing for every user. Avoidable
bytes usually come from a handful of concrete causes: heavy dependencies pulled
in for a single helper, duplicate library versions, barrel files that defeat
tree shaking, eagerly imported optional features, or unoptimized assets bundled
by default.

## Detect

1. Check if the target produces a bundle, build artifact, or published
   package. When a safe build/analysis command exists in the repo (such as
   `vite build`, `esbuild --metafile`, `webpack --json`, `rollup`, `size-limit`,
   `npm pack --dry-run`, `cargo bloat`, or Go binary size), run it with a hard
   time limit (`timeout 180 ...`) in `codemode` and save outputs in your
   artifact directory.
2. Inspect the biggest contributors and target code for:
   - heavy dependencies imported for a tiny utility that stdlib or a lighter
     existing repo dependency handles
   - duplicate packages or multiple versions bundled together
   - namespace/wildcard imports or barrel re-exports that block tree shaking
   - large optional features, locales, or dev-only code bundled eagerly
   - unminified, uncompressed, or unused assets included in the shipped output
3. Do not edit build configs or source during scouting; do not guess byte
   savings when no build/analysis command can confirm them.

## Evidence that settles it

- measured artifact/bundle size output or exact import graph with `file:line`
- the specific dependency, barrel, or asset driving the bytes
- proof that replacing, splitting, or removing it preserves runtime behavior
  and public exports

## Verdicts

- `fix`: concrete in-target change reduces shipped weight without changing
  public surface or runtime behavior (cite measured bytes or exact import
  chain).
- `keep`: the size is intentional or required (cite platform, compatibility,
  or runtime reason).
- `human`: reducing size requires swapping/dropping a dependency, changing
  bundle config outside the target, or altering lazy-loading/loading UX.
- `out-of-scope`: the bloat originates in a package or build config outside
  the target.

## Done when

`Examined` lists whether a build/size command was available and run, the
baseline sizes recorded (or blocker), and each contributor inspected.

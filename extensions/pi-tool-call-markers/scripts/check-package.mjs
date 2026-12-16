import { execFileSync } from "node:child_process";

const output = execFileSync(
  "npm",
  ["pack", "--dry-run", "--json", "--ignore-scripts"],
  {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
  },
);
const [pack] = JSON.parse(output);
const files = pack.files.map(({ path }) => path).sort();
const expected = [
  "CHANGELOG.md",
  "LICENSE",
  "README.md",
  "package.json",
  "src/bash-block.ts",
  "src/codemode-calls.ts",
  "src/container-hooks.ts",
  "src/index.ts",
  "src/info-visibility-state.ts",
  "src/info-visibility.ts",
  "src/muted.ts",
  "src/prompt-shell.ts",
  "src/question-block.ts",
  "src/sanitize.ts",
  "src/thinking-block-merger.ts",
  "src/thinking-rail.ts",
].sort();

if (JSON.stringify(files) !== JSON.stringify(expected)) {
  console.error("Unexpected npm package contents:");
  console.error(files.join("\n"));
  process.exit(1);
}

console.log(
  `Verified ${pack.filename}: ${files.length} reviewed files, ${pack.size} bytes packed.`,
);

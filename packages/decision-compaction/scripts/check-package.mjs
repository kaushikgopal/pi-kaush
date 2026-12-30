import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = fileURLToPath(new URL("..", import.meta.url));
const repositoryDirectory = resolve(packageDirectory, "../..");
const libraryName = "@pi-kaush/decision-compaction";
const neuralyzerName = "@pi-kaush/pi-neuralyzer";
const consumers = ["pi-btw", "pi-verbatim-compaction"];

execFileSync("npm", ["run", "build", "--workspace", libraryName], {
  cwd: repositoryDirectory,
  stdio: "inherit",
});

const temporaryDirectory = await mkdtemp(
  join(tmpdir(), "decision-compaction-install-"),
);
try {
  const tarballDirectory = join(temporaryDirectory, "tarballs");
  const projectDirectory = join(temporaryDirectory, "project");
  const userConfigPath = join(temporaryDirectory, "npmrc");
  const globalConfigPath = join(temporaryDirectory, "global-npmrc");
  await Promise.all([
    mkdir(tarballDirectory),
    mkdir(projectDirectory),
    writeFile(userConfigPath, "", { mode: 0o600 }),
    writeFile(globalConfigPath, "", { mode: 0o600 }),
  ]);
  const env = {
    ...process.env,
    npm_config_cache: join(temporaryDirectory, "npm-cache"),
    npm_config_global: "false",
    npm_config_globalconfig: globalConfigPath,
    npm_config_userconfig: userConfigPath,
  };
  const pack = async (directory) => {
    const manifest = JSON.parse(
      await readFile(join(directory, "package.json"), "utf8"),
    );
    const [metadata] = JSON.parse(
      runNpm(
        [
          "pack",
          "--offline",
          "--ignore-scripts",
          "--json",
          "--pack-destination",
          tarballDirectory,
        ],
        directory,
        env,
      ),
    );
    assert.equal(metadata.name, manifest.name);
    assert.equal(metadata.version, manifest.version);
    return {
      manifest,
      metadata,
      tarball: join(tarballDirectory, metadata.filename),
    };
  };

  const library = await pack(packageDirectory);
  assert.equal(library.manifest.name, libraryName);
  assert.deepEqual(
    library.metadata.files.map(({ path }) => path).sort(),
    [
      "LICENSE",
      "README.md",
      "dist/index.d.ts",
      "dist/index.js",
      "package.json",
    ].sort(),
    "Unexpected library tarball contents.",
  );
  const extensions = [];
  for (const consumer of consumers) {
    const extension = await pack(
      join(repositoryDirectory, "extensions", consumer),
    );
    assert.equal(extension.manifest.name, `@pi-kaush/${consumer}`);
    extensions.push(extension);
  }
  // The offline install has an empty cache, so consumers' other runtime
  // dependencies are packed from the workspace too.
  const supporting = [
    await pack(join(repositoryDirectory, "extensions", "pi-model-profiles")),
    await pack(join(repositoryDirectory, "node_modules", "yaml")),
  ];
  const neuralyzerConsumers = extensions.filter(
    ({ manifest }) => manifest.dependencies?.[neuralyzerName],
  );
  if (neuralyzerConsumers.length > 0) {
    // Pack the copy a declaring consumer resolves, as Node would at runtime.
    const neuralyzerManifest = neuralyzerConsumers
      .map(({ manifest }) => {
        try {
          return createRequire(
            join(
              repositoryDirectory,
              "extensions",
              manifest.name.replace("@pi-kaush/", ""),
              "package.json",
            ),
          ).resolve(`${neuralyzerName}/package.json`);
        } catch {
          return undefined;
        }
      })
      .find(Boolean);
    assert.ok(neuralyzerManifest, `${neuralyzerName} is not installed.`);
    supporting.push(await pack(dirname(neuralyzerManifest)));
  }
  await writeFile(
    join(projectDirectory, "package.json"),
    JSON.stringify({
      name: "decision-compaction-install-smoke",
      private: true,
    }),
  );
  runNpm(
    [
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--omit=peer",
      library.tarball,
      ...extensions.map(({ tarball }) => tarball),
      ...supporting.map(({ tarball }) => tarball),
    ],
    projectDirectory,
    env,
  );

  const realProjectDirectory = await realpath(projectDirectory);
  const realRepositoryDirectory = await realpath(repositoryDirectory);
  const installedLibrary = join(projectDirectory, "node_modules", libraryName);
  for (const name of [
    libraryName,
    ...extensions.map(({ manifest }) => manifest.name),
  ]) {
    const directory = join(projectDirectory, "node_modules", name);
    assert.ok(
      !(await lstat(directory)).isSymbolicLink(),
      `${name} must not be a symlink.`,
    );
    const installedPath = await realpath(directory);
    assert.ok(installedPath.startsWith(`${realProjectDirectory}${sep}`));
    assert.ok(!installedPath.startsWith(`${realRepositoryDirectory}${sep}`));
  }
  const installedLibraryManifest = JSON.parse(
    await readFile(join(installedLibrary, "package.json"), "utf8"),
  );
  assert.equal(installedLibraryManifest.name, libraryName);
  assert.equal(installedLibraryManifest.version, library.manifest.version);

  // npm ls fails if a consumer's declared range does not accept the installed version.
  runNpm(
    ["ls", libraryName, "--all", "--json", "--omit=peer"],
    projectDirectory,
    env,
  );
  if (neuralyzerConsumers.length > 0) {
    runNpm(
      ["ls", neuralyzerName, "--all", "--json", "--omit=peer"],
      projectDirectory,
      env,
    );
  }
  const expectedEntry = await realpath(join(installedLibrary, "dist/index.js"));
  for (const extension of extensions) {
    const directory = join(
      projectDirectory,
      "node_modules",
      extension.manifest.name,
    );
    const manifest = JSON.parse(
      await readFile(join(directory, "package.json"), "utf8"),
    );
    assert.equal(manifest.name, extension.manifest.name);
    assert.equal(manifest.version, extension.manifest.version);
    assert.ok(
      manifest.dependencies?.[libraryName],
      `${manifest.name} must declare a runtime dependency on ${libraryName}.`,
    );
    const probe = join(directory, "check-package-probe.mjs");
    await writeFile(
      probe,
      `import { compactContext } from ${JSON.stringify(libraryName)};\nif (typeof compactContext !== "function") throw new Error("compactContext must be a function");\nprocess.stdout.write(import.meta.resolve(${JSON.stringify(libraryName)}));\n`,
    );
    const resolved = execFileSync(process.execPath, [probe], {
      cwd: projectDirectory,
      encoding: "utf8",
      timeout: 60_000,
    });
    assert.equal(
      await realpath(fileURLToPath(resolved)),
      expectedEntry,
      `${manifest.name} must resolve the packed library.`,
    );
    if (manifest.dependencies?.[neuralyzerName]) {
      const guard = `${neuralyzerName}/guard`;
      await writeFile(
        probe,
        `import { createRequire } from "node:module";\nimport { guardV1 } from ${JSON.stringify(guard)};\nconst require = createRequire(import.meta.url);\nif (typeof guardV1 !== "function" || typeof require(${JSON.stringify(guard)}).guardV1 !== "function") throw new Error("guardV1 must be a function in ESM and require");\nprocess.stdout.write(JSON.stringify([import.meta.resolve(${JSON.stringify(guard)}), require.resolve(${JSON.stringify(guard)})]));\n`,
      );
      const [esmEntry, requireEntry] = JSON.parse(
        execFileSync(process.execPath, [probe], {
          cwd: projectDirectory,
          encoding: "utf8",
          timeout: 60_000,
        }),
      );
      const installedNeuralyzer = await realpath(
        join(projectDirectory, "node_modules", neuralyzerName),
      );
      for (const entry of [fileURLToPath(esmEntry), requireEntry]) {
        assert.ok(
          (await realpath(entry)).startsWith(`${installedNeuralyzer}${sep}`),
          `${manifest.name} must resolve the packed neuralyzer guard.`,
        );
      }
    }
  }
  console.log(
    `Verified ${library.metadata.filename} and both consumer tarballs outside the workspace.`,
  );
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}

function runNpm(args, cwd, env) {
  try {
    return execFileSync("npm", args, {
      cwd,
      env,
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      timeout: 60_000,
    });
  } catch (error) {
    const detail = [error.stderr, error.stdout]
      .map((value) => value?.toString().trim())
      .filter(Boolean)
      .join("\n");
    throw new Error(
      `npm ${args[0]} failed${detail ? `:\n${detail.slice(-4000)}` : `: ${error.message}`}`,
    );
  }
}

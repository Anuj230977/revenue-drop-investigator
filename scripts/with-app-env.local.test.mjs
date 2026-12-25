import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { projectRoot, resolveWindowsCommand, spawnSpec } from "./with-app-env.mjs";

const execFileAsync = promisify(execFile);
const WRAPPER = join(projectRoot(), "scripts/with-app-env.mjs");

test("Windows batch shims are resolved through PATHEXT", () => {
  const dir = mkdtempSync(join(tmpdir(), "rdi-shim-"));
  const shim = join(dir, "tool.cmd");
  writeFileSync(shim, "@echo off\r\n");
  const env = { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
  const resolved = resolveWindowsCommand("tool", { platform: "win32", env, cwd: dir });
  assert.equal(resolved.toLowerCase(), shim.toLowerCase());
  const spec = spawnSpec("tool", ["--version"], { platform: "win32", env, cwd: dir });
  assert.match(String(spec.command).toLowerCase(), /cmd(\.exe)?$/);
  assert.deepEqual(spec.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.match(spec.args[3], /tool\.cmd/i);
  assert.match(spec.args[3], /--version/);
  assert.equal(spec.options.windowsVerbatimArguments, true);
});

test("POSIX commands are spawned unchanged", () => {
  const spec = spawnSpec("node", ["-v"], { platform: "linux", env: {}, cwd: tmpdir() });
  assert.equal(spec.command, "node");
  assert.deepEqual(spec.args, ["-v"]);
  assert.deepEqual(spec.options, {});
});

test("the wrapper launches the local vite binary", async () => {
  const { stdout } = await execFileAsync(process.execPath, [WRAPPER, "vite", "--version"], {
    cwd: projectRoot(),
  });
  assert.match(stdout, /vite\/\d+/);
});

test("the wrapper preserves a failing exit code and applies overrides", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [WRAPPER, process.execPath, "-e", "process.exit(7)"], {
      cwd: projectRoot(),
    }),
    (err) => err.code === 7,
  );
  const { stdout } = await execFileAsync(
    process.execPath,
    [WRAPPER, process.execPath, "-e", "process.stdout.write(String(process.env.VITE_AUTH_ENABLED))"],
    { cwd: projectRoot(), env: { ...process.env, VITE_AUTH_ENABLED: "true" } },
  );
  assert.equal(stdout, "true");
});

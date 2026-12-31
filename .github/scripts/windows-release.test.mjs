import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./windows-release.mjs", import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "yamodsync-release-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const put = (path, value) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), value);
  };
  const commit = (subject, path, value) => {
    put(path, value);
    git("add", "--", path);
    git("commit", "-m", subject);
    return git("rev-parse", "HEAD");
  };
  git("init", "--initial-branch=main");
  git("config", "user.name", "Release Test");
  git("config", "user.email", "test@example.com");
  git("config", "core.autocrlf", "false");
  git("config", "commit.gpgsign", "false");
  commit("Initial version", "mod/VERSION", "1.2.0\n");
  const base = commit("Initial desktop source", "mod/src/player.ts", "original\n");
  git("tag", "mod-v1.2.0");
  const run = (event = "push", type = "branch", name = "main", published = git("tag", "--list")) => {
    put(".git/test-output", "");
    put(".git/published", published);
    execFileSync(process.execPath, [script], {
      cwd,
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: event,
        GITHUB_REF_TYPE: type,
        GITHUB_REF_NAME: name,
        GITHUB_OUTPUT: join(cwd, ".git/test-output"),
        RELEASE_CHANGES: join(cwd, ".git/changes.md"),
        PUBLISHED_WINDOWS_TAGS: join(cwd, ".git/published"),
      },
    });
    return {
      output: Object.fromEntries(readFileSync(join(cwd, ".git/test-output"), "utf8").trim().split(/\r?\n/).map((line) => line.split("="))),
      notes: readFileSync(join(cwd, ".git/changes.md"), "utf8"),
      embedded: readFileSync(join(cwd, "mod/VERSION"), "utf8").trim(),
    };
  };
  return { git, put, commit, run, base };
}

test("increments the latest Windows version, embeds it, and selects only Windows commit notes", (t) => {
  const { git, commit, run } = fixture(t);
  git("tag", "mod-v1.2.9");
  git("tag", "mod-v1.2.10");
  git("tag", "mod-v1.2.99-beta");
  git("tag", "unrelated-v7.0.0");
  commit("Update server deployment", "deploy/version.properties", "7.0.1\n");
  commit("Improve desktop playback", "mod/src/player.ts", "improved\n");
  commit("Docs only", "README.md", "updated\n");
  const { output, notes, embedded } = run();
  assert.deepEqual(output, { build: "true", publish: "true", version: "1.2.11", tag: "mod-v1.2.11" });
  assert.equal(embedded, "1.2.11");
  assert.equal(notes.trim(), "- Improve desktop playback");
});

test("does not re-release the same Windows source after porting an already published commit", (t) => {
  const { git, commit, run } = fixture(t);
  git("switch", "-c", "maintenance");
  const shipped = commit("Published desktop fix", "mod/src/player.ts", "fixed\n");
  git("tag", "mod-v1.2.1");
  git("switch", "main");
  commit("GitHub configuration", ".github/workflows/release.yml", "# config\n");
  git("cherry-pick", "-x", shipped);
  assert.equal(run().output.build, "false");
  commit("New fix for Windows", "crates/bridge/src/lib.rs", "// new\n");
  const { notes, output } = run();
  assert.equal(output.tag, "mod-v1.2.2");
  assert.equal(notes.trim(), "- New fix for Windows");
});

test("skips an out-of-order run and a rerun of an already tagged commit", (t) => {
  const { git, commit, run } = fixture(t);
  const older = commit("Older Windows change", "mod/src/player.ts", "one\n");
  commit("Newer Windows change", "mod/src/player.ts", "two\n");
  git("tag", "mod-v1.2.1");
  assert.equal(run().output.build, "false");
  git("switch", "--detach", older);
  assert.equal(run().output.build, "false");
});

test("manual builds never publish and an explicit tag embeds its exact version", (t) => {
  const { git, commit, run } = fixture(t);
  commit("Update shared playback", "crates/core/src/lib.rs", "// new\n");
  git("tag", "mod-v2.0.0");
  assert.equal(run("workflow_dispatch").output.publish, "false");
  const { output, embedded, notes } = run("push", "tag", "mod-v2.0.0");
  assert.equal(output.publish, "true");
  assert.equal(output.tag, "mod-v2.0.0");
  assert.equal(embedded, "2.0.0");
  assert.equal(notes.trim(), "- Update shared playback");
});

test("starts from mod/VERSION if there are no Windows tags and never publishes pushes outside main", (t) => {
  const { git, run } = fixture(t);
  git("tag", "-d", "mod-v1.2.0");
  assert.equal(run("push", "branch", "maintenance").output.publish, "false");
  assert.equal(run().output.tag, "mod-v1.2.0");
});

test("reuses a tag reserved by a failed upload and only ignores a release once published", (t) => {
  const { git, commit, run } = fixture(t);
  commit("New fix for Windows", "crates/bridge/src/lib.rs", "// new\n");
  git("tag", "mod-v1.2.1");
  const retry = run("push", "branch", "main", "mod-v1.2.0\n");
  assert.equal(retry.output.tag, "mod-v1.2.1");
  assert.equal(retry.output.publish, "true");
  assert.equal(retry.notes.trim(), "- New fix for Windows");
  assert.equal(run().output.publish, "false");
});

test("ignores changes exclusively in integration tests", (t) => {
  const { commit, run } = fixture(t);
  commit("Test only", "crates/bridge/tests/test.rs", "// test\n");
  assert.equal(run().output.build, "false");
});

test("a minor version bump takes precedence over the next automatic patch", (t) => {
  const { commit, run, git } = fixture(t);
  git("tag", "mod-v1.2.14");
  commit("Select the minor release", "mod/VERSION", "1.3.0\n");
  commit("New desktop identity", "mod/src/player.ts", "new UI\n");
  assert.equal(run().output.tag, "mod-v1.3.0");
  git("tag", "mod-v1.3.0");
  commit("Next fix", "mod/src/player.ts", "updated UI\n");
  assert.equal(run().output.tag, "mod-v1.3.1");
});

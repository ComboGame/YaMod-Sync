import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

// Keep in sync with the push paths in release.yml. These are build inputs, not
// the workflow, notes template, or version assigned by the release runner.
const crates = ["bridge", "core", "proto", "relay"].map((name) => `crates/${name}`);
const paths = [
  "mod/src", "mod/branding", "mod/package.json", "mod/bun.lockb", "mod/tsconfig.json", "mod/vite.config.ts",
  ...crates, "Cargo.toml", "Cargo.lock", ...crates.map((path) => `:(exclude)${path}/tests`),
];
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const isWindowsTag = (tag) => tag.startsWith("mod-v") && versionPattern.test(tag.slice(5));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const gitLines = (...args) => git(...args).split(/\r?\n/).filter(Boolean);

function isAncestor(older, newer) {
  const result = spawnSync("git", ["merge-base", "--is-ancestor", older, newer], { stdio: "inherit" });
  if (result.status !== 0 && result.status !== 1) throw result.error ?? new Error("git merge-base failed");
  return result.status === 0;
}

function changesSince(tag) {
  // A release from another branch may be carried forward as a cherry-pick.
  // Exclude patch-equivalent commits so the same change is not listed again.
  return gitLines("log", "--no-merges", "--format=- %s",
    ...(tag ? ["--right-only", "--cherry-pick", `${tag}...HEAD`] : ["HEAD"]), "--", ...paths);
}

const { GITHUB_EVENT_NAME: event, GITHUB_REF_TYPE: refType, GITHUB_REF_NAME: refName,
  GITHUB_OUTPUT: output, RELEASE_CHANGES: changesFile, PUBLISHED_WINDOWS_TAGS: publishedFile } = process.env;
const versionFile = "mod/VERSION";
const local = readFileSync(versionFile, "utf8").trim();
if (!versionPattern.test(local)) throw new Error("mod/VERSION must contain a version like 1.2.3");
const tags = gitLines("tag", "--list", "mod-v*", "--sort=-version:refname").filter(isWindowsTag);
const published = new Set(readFileSync(publishedFile, "utf8").split(/\r?\n/));
const latest = tags.find((tag) => published.has(tag));
let version = local;
let build = false;
let publish = false;
let changes = [];

if (event === "workflow_dispatch") {
  build = true;
} else if (event === "push" && refType === "tag") {
  if (!isWindowsTag(refName)) throw new Error(`Not a stable Windows release tag: ${refName}`);
  version = refName.slice(5);
  const previous = tags.slice(tags.indexOf(refName) + 1).find((tag) => published.has(tag));
  changes = changesSince(previous);
  build = publish = true;
} else if (event === "push" && refType === "branch" && refName === "main") {
  const atHead = new Set(gitLines("tag", "--points-at", "HEAD"));
  const tagged = tags.some((tag) => atHead.has(tag) && published.has(tag));
  const changed = !latest || git("diff", "--name-only", latest, "HEAD", "--", ...paths) !== "";
  if (!tagged && changed && (!latest || !isAncestor("HEAD", latest))) {
    // A rerun after a publishing failure can reuse the tag reserved by its
    // first attempt, provided it has not been overtaken by a higher tag.
    if (atHead.has(tags[0])) {
      version = tags[0].slice(5);
    } else if (tags.length > 0) {
      const [major, minor, patch] = tags[0].slice(5).split(".");
      const next = `${major}.${minor}.${BigInt(patch) + 1n}`;
      // An explicit version bump (e.g. 1.3.0) is a floor for automatic builds.
      const parts = next.split(".").map(BigInt);
      const diff = local.split(".").map((n, i) => BigInt(n) - parts[i]).find((n) => n !== 0n);
      version = diff > 0n ? local : next;
    }
    changes = changesSince(latest);
    build = publish = true;
  } else {
    console.log("Skipping release: this Windows source is already released or superseded.");
  }
}

if (build) writeFileSync(versionFile, `${version}\n`);
writeFileSync(changesFile, `${changes.join("\n")}\n`);
appendFileSync(output, `build=${build}\npublish=${publish}\nversion=${version}\ntag=mod-v${version}\n`);

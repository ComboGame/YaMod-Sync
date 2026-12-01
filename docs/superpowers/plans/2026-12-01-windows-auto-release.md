# Windows Auto-Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Publish a new Windows installer with the next patch version and commit notes when a push to `main` changes Windows build inputs.

**Architecture:** Fetch tags and full history in the existing Windows workflow. A small Git-backed script resolves the version, skips already released code, and generates the list of changes. Write the resolved version into `mod/VERSION` on the runner before bundling, then publish the installer and checksum under the matching tag.

**Tech stack:** GitHub Actions, Git, Node.js, Bun, GitHub CLI.

**Spec:** Approved in chat: keep `main` as the release branch; preserve separate Android behavior; first restore the already-published Windows `1.2.1` changes from `701b052`.

## Checks and execution order

- [x] Restore `701b052` on `main`; confirm the Windows source then matches `mod-v1.2.1`.
- [x] Test the release planner with temporary Git repositories: divergent release tags, incrementing patches, identical Windows source, re-runs, stale runs, notes, manual and tag builds.
- [x] Wire the planner into `release.yml`; serialize Windows releases, keep manual artifact-only builds and Windows tags, and exclude configuration-only pushes.
- [x] Run the planner tests, lint the workflow (except `queue: max`, which GitHub documents but the installed linter does not recognize), build the desktop UI, and review the diff. Confirm with live GitHub release metadata that unchanged Windows source is not published twice.

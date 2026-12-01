# Windows Discord and Playback Access Implementation Plan

> **For agentic workers:** Use `subagent-driven-development` or `executing-plans`; test each workstream before implementation and verify the combined result. Do not commit or push without approval.

**Goal:** Keep Discord activity accurate across Windows app pages and explain confirmed account-specific playback denials without changing access to music.

**Architecture:** Discord reads actual local playback from the Sonata facade instead of the rendered player bar. Room playback keeps the existing source and relay rules; distinguish explicit access denial from an unverified loading failure.

**Tech stack:** Electron, TypeScript, React, `@xhayper/discord-rpc`, Rust bridge, Playwright.

**Spec:** Approved scope in chat: Discord settings and reliability from the reference, plus clear feedback when a track is not available to the current account. A subscription bypass is out of scope.

## 1. Discord activity

- [x] Pin renderer behavior with fixtures: active local music is reported on the Wave homepage without `PLAYERBAR_DESKTOP`; paused, loading, promotional and unconfirmed tracks are excluded. Use a typed projection from `mod/src/mod/features/yandex-sync/sonata.ts` in `mod/src/mod/features/discord-RPC/discordRPC.ts`. Reuse existing player state, taking timing and metadata from the same observation.
- [x] Cover the publisher in `mod/src/mod/main/discord-rpc.ts` with a fake RPC client: initial activity, rapid track change, pause and opt-out clear once, seek corrects timestamps, and one retry survives repeated connection failure signals. Await RPC calls, serialize updates and preserve the currently installed dependency.
- [x] In `mod/src/mod/features/ui/components/discord-rpc.tsx`, add independent «Открыть трек» and short-status display settings (app, track, artist), preserving existing defaults and the separate project link. Verify live setting changes in the mod UI and both buttons disabled. Keep shared links to public track/project URLs only.

## 2. Playback access feedback

- [x] Inspect the installed client and existing `controller.ts`/Sonata load and play paths for an explicit, track-specific denial signal. Recognize `available: false` on the current room music entity; a timeout, generic error or missing metadata is not evidence of an access denial. Do not log request URLs with credentials or raw account data.
- [x] Test explicit denial for the active room track, ambiguous failure, late denial for an old track and recovery on the next track. Surface a local-only message in the room UI when a denial is proven; use generic wording for ambiguous failures. Do not change relay permissions, skip a track for the group, or add alternative audio sources.
- [x] Align the Windows join form and README: guests may enter without Plus; a subscribed user starts Wave, and guests only hear tracks their account can play.

## Acceptance

- [x] Run targeted Discord and room tests, Rust bridge tests, Windows renderer/main/preload build checks, and `git diff --check`.
- [x] Inspect rendered settings and room states with Playwright at 1280×800 and the minimum Windows window width (768×800), including status selection, both buttons disabled and local playback errors.
- [x] Resolve final independent review findings: recover silently closed Discord transports, clear potentially published activity after a lost response, and stop the retired transport's timers.
- [ ] If accessible, verify the Wave homepage with real playback and Discord Desktop, and test a room with an authorized account without Plus. Report which results were simulated versus verified with live accounts.

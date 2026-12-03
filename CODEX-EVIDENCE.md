# WatchSynq · Codex evidence pack

WatchSynq lets people in an invite-only room watch the same video and keep talking while they watch. Reviewers can [open the app](https://watchsynq.live) or follow the [local setup and two-person demo](README.md).

| Stage | Evidence |
| --- | --- |
| Understand | The README describes the problem from both sides of a room. A host starts playback and a guest needs to follow pauses, seeks and queue changes. |
| Plan | The [project instructions](AGENTS.md) assign focused code changes and diff review to Codex and QA and deployment to Arun. |
| Build | The [playback implementation](src/room/playback.ts) and [continuity logic](src/room/playbackContinuity.ts) show how the app handles shared playback. |
| Test | The repository includes [companion playback cases](tests/companion-playback.test.mjs) and [continuity cases](tests/playback-continuity.test.mjs). This pack records the test sources only. |
| Review | During submission preparation, Codex inspected Git state and checked the project instructions before publishing them. |
| Document | The README covers installation, Supabase configuration and a host-and-guest walkthrough. Codex assembled this pack by inspecting the repository. |
| Ship | Arun supplied the live deployment linked above. Codex used Git to publish the project instructions to the public repository. |
| Automate | The playback tests encode repeatable checks. Execution in a scheduled workflow is unverified. |

## Model and capabilities

Codex (GPT-6) used shell-based repository inspection, Git and browser form interaction for submission preparation. Earlier implementation sessions have no verified per-stage model or reasoning-effort settings in the records reviewed for this pack.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

Use the repo-local workflow audit skill at `.agents/skills/routeflow-workflow-audit/SKILL.md` when explicitly requested or when checking for similar issues after a user-facing fix.

## Shared agent guidance

Read [CLAUDE.md](CLAUDE.md) for Routeflow's live project rules. Its opening `@AGENTS.md` points back here. Use the shared source so changes to project rules apply to both agents.

- Search the repo for an existing solution first. Prefer the smallest complete change and check affected callers, tests, fixtures, and docs. Preserve validation, tenant scoping, RTL, accessibility, and offline behavior. For genuinely new functionality, review the dependency and self-hosting criteria in `CLAUDE.md`.
- For UI work, read `docs/mobile-first-principles.md` and, for guided actions, `docs/tap-flow-principles.md`. Check Bencho before designing a new interaction, then reuse HeroUI and the shared shell. Verify role gates, mobile reachability, Persian copy, tutorials, and demo fixtures. Use a disposable database for browser checks and run `npm run check:mobile` before committing UI changes.
- Follow `docs/github-workflow.md` for labels, milestones, and batch PR conventions when GitHub work is authorized. Claude's tool names and auto-commit/push hook are specific to its client. External writes follow the user's authorization for the current task.
- Run the Skeletons action only when a change affects the rendered UI layout. Add `<!-- routeflow-ui-changed -->` to the pull request description for those changes. Leave the marker out for motion-only, behavior-only, and version changes.
- Keep `TODO-REPORT.md` local and ignored. Record completed work, gaps, and next steps as described in `CLAUDE.md`.

## Preline migration

Use the selected Preline blocks and demo background and accent colors on migrated routes. Use native elements first, and consult the [WAI-ARIA 1.3 Working Draft](https://www.w3.org/TR/wai-aria-1.3/) and [ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/patterns/) for semantics and keyboard behavior. Verify focus and announcements in the running app.

Use the [migration source index](docs/preline-migration.md) to find the demo, its Routeflow consumer and the component that owns overlay focus. Keep the pilot palette scoped with `data-preline-demo`.

## Project history

Start with `docs/decisions.md` for product decisions and `docs/roadmap.md` for current status. For older context, consult `docs/roadmap-archive.md` and the relevant topic in `docs/archive/handoffs/`, then verify it against the current code. ZooCode's archived pocket-content plan is `docs/archive/zoocode-plan-2026-10-05-pocket-content.md`. Its implementation notes are historical and its tool restrictions and dependency pins are superseded.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

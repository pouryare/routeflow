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

## CI checks that reach beyond feature tests

Use [the CI workflow](.github/workflows/ci.yml) as the source of truth for the checks on a ready PR. Several repository-wide rules run inside the PostgreSQL unit suite. A feature test, typecheck, or browser smoke test can pass while one of these rules fails. The CRM workspace in PR #159 exposed the first four cases below.

| When changing | What to do | Checks to include |
| --- | --- | --- |
| Persian tutorial steps | Update the visible text and its diacritised `say` in the same change. Keep the same words in both, use `lib/tutorials/content/say.ts` or inline `say`, and remove unused narration entries when replacing steps. Keep step targets present in the UI and use the appropriate advance mode for typing and selection. | [Narration](tests/tutorials-say.test.ts), [targets](tests/tutorials-targets.test.ts) |
| A tenant-owned table or field | Register new tenant-owned tables in `lib/database/tenantTables.ts`, add the migration's RLS policy, and scope reads and writes to the organization and any applicable group or role. Regenerate `lib/database/pg-schema.d.ts` with `npm run db:pg:types` against a freshly migrated disposable database, then verify it with `npx kysely-codegen --verify` against that same database. | [Schema](tests/tenancy-schema.test.ts), [readers](tests/tenancy-readers.test.ts), [writers](tests/tenancy-writers.test.ts), [routes](tests/tenancy-routes.test.ts), and CI's PostgreSQL doctor |
| Dates people see or enter | Use `faJalaliDate` for displayed dates and `faJalaliDateTime` for displayed timestamps that include time, both from `lib/jalali.ts`. Use the existing Shamsi picker that fits the flow. Keep ISO values for storage and API requests. | [Jalali dates and pickers](tests/no-gregorian-dates.test.ts) |
| Buttons, action links, or headings | Give actions the matching shared `Icon` from the icon map, including buttons with dynamic copy. Check the icon for each known verb and keep accessible names for icon-only controls. Use `SectionHead` for styled section headings and keep heading levels, focus, and ARIA label references intact when replacing markup. | [Action icons](tests/button-icons.test.ts), [button accessibility](tests/button-a11y.test.ts), [section headings](tests/section-headings.test.ts) |
| Migrations and server changes | Run `npm run db:pg:lint` and `node scripts/check-migrations.mjs`. Use the `rf: expand-only` or `rf: contract` marker that reflects compatibility with the previous release. A fresh migration, matching generated types, and a clean doctor run cover different failure modes. Run the syntax checks for changed server or release scripts shown in CI. | Migration lint and classification, schema verification, and PostgreSQL doctor in CI |
| Shared code and page queries | Match CI's two TypeScript checks, lint, and architecture ratchet for relevant changes. Check a production build and page timings when changing page data loading, queries, or build behavior. Check list and detail queries for repeated queries per row. | `npm run typecheck`, `npm run typecheck:ts7`, `npm run lint`, `npm run check:architecture`, and `npm run perf:smoke` |

Run the applicable checks together after implementation when the task is a batch. With `DATABASE_URL` pointed at a disposable PostgreSQL instance, use `npm test -- --maxWorkers=2` for the CI unit suite, or pass the relevant test paths after `--` for a focused run. Report which ran. For changed interactions, exercise the real mobile and desktop entry points, including keyboard focus, back or close behavior, and overlays competing for the bottom of the screen.

When the Skeletons workflow pushes a capture commit, fetch the PR branch and incorporate the bot commit before pushing a fix. Compare the failed job's head SHA with the current PR head when diagnosing results. The capture and ordinary CI jobs have separate results. Evaluate CI on the final head before merging when merge is in scope.

Before tagging, confirm which requested changes this version ships. Check that the intended implementation commits or their merged changes are present in the exact commit being tagged. A local or pushed feature branch alone does not place its changes in a release. State any requested work that is deferred or excluded before publishing.

## Preline migration

Use the selected Preline blocks and demo background and accent colors on migrated routes. Use native elements first, and consult the [WAI-ARIA 1.3 Working Draft](https://www.w3.org/TR/wai-aria-1.3/) and [ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/patterns/) for semantics and keyboard behavior. Verify focus and announcements in the running app.

Use the [migration source index](docs/preline-migration.md) to find the demo, its Routeflow consumer and the component that owns overlay focus. Keep the pilot palette scoped with `data-preline-demo`.

## Project history

Start with `docs/decisions.md` for product decisions and `docs/roadmap.md` for current status. For older context, consult `docs/roadmap-archive.md` and the relevant topic in `docs/archive/handoffs/`, then verify it against the current code. ZooCode's archived pocket-content plan is `docs/archive/zoocode-plan-2026-10-05-pocket-content.md`. Its implementation notes are historical and its tool restrictions and dependency pins are superseded.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

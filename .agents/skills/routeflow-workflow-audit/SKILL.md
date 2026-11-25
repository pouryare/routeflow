---
name: routeflow-workflow-audit
description: Audit Routeflow user journeys for dead ends, wasted effort, lost work, and unclear outcomes. Use on request or after a user-facing fix to look for the same pattern across workflows.
---

# Routeflow workflow audit

Start with the user's job, the roles involved, and the result that proves it is complete. The default first journey is customer selection → order and discount → approval and planning → delivery → payment and reconciliation. Include first-time setup, stock, and historical imports where they affect completion. Follow other workflows when the request or evidence points there.

1. Trace all in-scope entry points and applicable roles in code. Follow UI state and navigation through server validation, persistence, downstream status, and the next person's handoff. Check mobile quick flows and desktop forms where both exist.
2. Prioritize dead ends. Check missing prerequisites, disabled actions without explanations, permission mismatches, empty states, and handoffs with no clear owner or next step. Prefer inline creation for simple prerequisites where authorized. For complex setup, preserve the draft and provide a way back.
3. Check how much effort it takes to finish. Look for retyping, repeated searches, inaccessible controls, unclear defaults, Persian/RTL or money/date entry issues, misleading titles, duplicate alerts, and notifications that strand the user away from their task.
4. Check recovery. Trace validation failures, ambiguous saves, retries, duplicate submissions, browser back/refresh, and stale records. Check that orders, stock, receivables, and reports agree. For imports, distinguish master data, opening balances, and historical transactions.
5. Search for sibling workflows with the same component, endpoint, or failure pattern. Confirm whether the issue applies before expanding a fix.

Use code review as the baseline across all in-scope workflows and roles. Run targeted tests and desktop or mobile smoke checks with isolated test data when behavior depends on interaction, layout, navigation, or persistence. Label code-confirmed, runtime-verified, and unverified findings distinctly.

Fix clear, reversible UI defects locally when the task permits edits. For a read-only audit, report findings. Ask before changing permissions, accounting rules, or business policy. Prioritize blockers and risk of lost work, then frequent friction. For each finding, record the role, route, trigger, impact, source, recommended next step, and verification.

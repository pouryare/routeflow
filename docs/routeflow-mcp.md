# RouteFlow MCP

RouteFlow serves stateless Streamable HTTP at `/api/mcp`. The server accepts JSON requests and returns JSON tool results. It does not expose a writable database connection. The tool list reflects the current credential's permissions and RouteFlow role.

## Connect a client

1. The owner enables integrations in Data Administration. Staff can copy the configured MCP address in Security Settings. Clients with explicit bearer-header support can use a scoped RouteFlow key from that page.
2. Configure the canonical URL, such as `ROUTEFLOW_MCP_ORIGIN=https://mcp.example.com`. Configure public OAuth clients in `ROUTEFLOW_MCP_CLIENTS` as a JSON array with `id`, `name`, `redirectUris`, and optional `defaultScopes`. Redirects match exactly. When a client omits scopes, its defaults apply. If no defaults are configured, the account grants only customer and order reads.
3. For a dedicated public origin, set `ROUTEFLOW_MCP_COMPANY_SIGN_IN=1`. The gateway asks for the company's registered RouteFlow address and sends staff to that address for sign-in and consent. The company website handles the existing login flow. The admin host keeps its existing sign-in rules. The gateway serves only MCP, OAuth discovery and token exchange, and the company sign-in handoff.
4. The client discovers authorization through `/.well-known/oauth-protected-resource/api/mcp` and uses Authorization Code with S256 PKCE. Tokens are bound to the canonical MCP resource, the user, company, role and OAuth client. Access tokens last one hour. Refresh tokens rotate and expire at most 30 days after consent. Revoking the connection in Security Settings or Data Administration also revokes refresh.

For Caddy, point the dedicated name at the same RouteFlow origin using HTTPS and preserve the request's Host header. For a TLS proxy such as Cloudflare, bypass caching and interactive browser challenges on the MCP and OAuth paths. Keep company addresses registered and reachable from staff browsers. Leave the handoff flag unset for a single-company host that already supports direct staff sign-in. Loopback HTTP is available for local staging with the handoff flag unset.

The OAuth client registration is static. Onboard each connector with its documented client ID, callback and required scopes, then test discovery, consent, tool calls and refresh on the intended account before granting write capabilities. Connector listings and vendor account availability are separate from the RouteFlow release.

## Use the tools

| Permission | Tools |
| --- | --- |
| `customers:read` | Find customers, read dated notes, list lapsed follow-up candidates |
| Any integration scope | Verify connection identity with `get_my_profile` |
| `drafts:sales` | Find active products and pricing, submit contact and ordinary order drafts, track approvals for your drafts |
| `orders:read` | List recent visible orders and explain orders and associated delivery, return and refund records |
| `finance:reconcile` | Compare receivable balances as of a date, inspect receipts and order allocations, list finance and expiry exceptions |
| `operations:read` | Trace stock by product, warehouse or batch, find suppliers, inspect effective catalogue prices and historical supplier quotes |
| `payroll:read` | Inspect historical staff assignments and explain commission accrual and period payouts |
| `history:notes` | Save an evidenced, retryable historical CRM note |
| `history:sales-preview` | Preview historical sales, prepare an owner review, and read the resulting order IDs |
| `history:proposals` | Prepare owner-reviewed receipts, allocations, returns, refunds, stock changes, commission rates, and staff assignments. Draft contacts, orders, and purchases with the company owner’s key. Queue unresolved evidence or currency questions. Look up a saved workbook currency using its stable source key. |

Read the returned tool schema and keep money in its recorded currency. Correction inputs with monetary amounts specify the original amount and confirmed rial or toman. Sale preview fields ending in `Toman` take whole toman. Business dates are Gregorian days in Tehran.

A correction preview rolls back its trial writes. Posting goes through the owner inbox in Data Administration, rechecks the business rules, and saves the result so a retry returns the original record IDs. Approving a contact draft creates a CRM lead. Approving an order draft creates an ordinary order in Draft status, ready for the normal confirmation workflow. Approving a purchase draft posts the purchase and its stock and accounting effects. Prices and packaging are checked again before an order is created. Include the supplier invoice reference when it is available. Allocation changes apply to the current receipt breakdown. An as-of receivable balance is calculated from dated journal entries and does not infer previous allocation states. The reconciliation tool can show a discrepancy and its recorded movements. A missing document remains a review question until there is supporting evidence.

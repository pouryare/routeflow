# RouteFlow MCP staging pilot

RouteFlow serves stateless Streamable HTTP at `/api/mcp`. The server accepts JSON requests and returns JSON tool results. It does not expose a writable database connection. The tool list reflects the current credential's permissions and RouteFlow role.

## Connect a client

1. The owner enables integrations in Data Administration. A user can create an API key with the required permissions in Security Settings. Clients that support explicit headers can send it as a bearer token.
2. For OAuth, set `ROUTEFLOW_MCP_ORIGIN` to the canonical HTTPS origin of the intended environment. Loopback HTTP is supported for staging. Configure the public clients and their exact callbacks in `ROUTEFLOW_MCP_CLIENTS`, a JSON array of objects with `id`, `name`, and `redirectUris`.
3. The client discovers authorization through `/.well-known/oauth-protected-resource/api/mcp`, uses Authorization Code with S256 PKCE, and sends the canonical `/api/mcp` URL as the resource in both requests. It requests only the scopes it needs. The person signs into RouteFlow and consents. The resulting token is scoped to MCP, expires in one hour, and can be revoked in Security Settings or Data Administration.

Static OAuth client registration is supported. Refresh tokens, dynamic registration, and third-party client-specific compatibility are pending. The staging endpoint is loopback-only.

## Use the tools

| Permission | Tools |
| --- | --- |
| `customers:read` | Find customers, read dated notes, list lapsed follow-up candidates |
| `orders:read` | Explain orders and associated delivery, return and refund records |
| `finance:reconcile` | Compare receivable balances as of a date, inspect receipts and order allocations, list finance and expiry exceptions |
| `operations:read` | Trace stock by product, warehouse or batch, inspect effective catalogue prices and historical supplier quotes |
| `payroll:read` | Inspect historical staff assignments and explain commission accrual and period payouts |
| `history:notes` | Save an evidenced, retryable historical CRM note |
| `history:sales-preview` | Preview historical sales, prepare an owner review, and read the resulting order IDs |
| `history:proposals` | Prepare owner-reviewed receipts, allocations, returns, refunds, stock changes, commission rates, and staff assignments. Draft contacts, orders, and purchases. Queue unresolved evidence or currency questions. Look up a saved workbook currency using its stable source key. |

Read the returned tool schema and keep money in its recorded currency. Correction inputs with monetary amounts specify the original amount and confirmed rial or toman. Sale preview fields ending in `Toman` take whole toman. Business dates are Gregorian days in Tehran.

A correction preview rolls back its trial writes. Posting goes through the owner inbox in Data Administration, rechecks the business rules, and saves the result so a retry returns the original record IDs. Approving a contact draft creates a CRM lead. Approving an order draft creates an ordinary order in Draft status, ready for the normal confirmation workflow. Approving a purchase draft posts the purchase and its stock and accounting effects. Prices and packaging are checked again before an order is created. Include the supplier invoice reference when it is available. Allocation changes apply to the current receipt breakdown. An as-of receivable balance is calculated from dated journal entries and does not infer previous allocation states. The reconciliation tool can show a discrepancy and its recorded movements. A missing document remains a review question until there is supporting evidence.

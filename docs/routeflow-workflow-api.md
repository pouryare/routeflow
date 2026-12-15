# RouteFlow workflow API

Use a company API key as `Authorization: Bearer <key>`. The key is bound to its issuing staff member, their company and current role. The company owner enables integrations and grants privileges through Security Settings. The workflow API uses existing validation, role checks, approval rules and database scoping. An MCP OAuth token continues to work on the MCP endpoint with its advertised tools.

## Discover and call operations

- `GET /api/v1/workflows/catalog` lists the versioned methods and paths the credential has permission to request. A record must also be visible to the staff member.
- Paths under `/api/v1/workflows` mirror the corresponding app API workflow unless the operation is listed separately below. Mirrored routes use the same request fields and response shapes as the app.
- Send `Idempotency-Key` with every mutation except `step-up` and `keys/rotate`. Use a new value for each intended action and reuse the same value and request bytes for retries. Reusing the same key with different contents returns 409. JSON is the default write format. The workbook preview and import accept their existing multipart file form. For a multipart retry, keep the original encoded body and content type, including its boundary.
- Staff verify with their authenticator in RouteFlow when issuing a key. For rotation by API, `POST /api/v1/workflows/step-up` exchanges an authenticator code for a key-bound ten-minute token. Send it as `X-RouteFlow-Step-Up` on the rotation request. Other workflow calls authenticate with the scoped bearer key.
- Review proposals, including historical sales, with a separately scoped owner key through the versioned approval endpoints. Historical policies, fiscal period checks and the underlying proposal revalidation still apply.

| Method and relative path | Purpose |
| --- | --- |
| `POST customers` | Create a lead or existing customer. Supply `name`, optional `phone`, `address`, paired `lat` and `lng`, and optional `kind` of `lead` or `customer`. RouteFlow assigns the ID and customer code. |
| `PATCH crm/businesses/[id]` | Edit the record through the CRM service. |
| `POST customers/[id]/archive` and `POST customers/[id]/restore` | Close or reopen a customer while preserving their records. |
| `PATCH sales/orders/[id]/draft` | Edit an ordinary draft with optional `notes` and optional replacement `lines`. Lines use `productId`, `packagingId` and `packs`. RouteFlow sets the price from the catalogue for the order date. |
| `POST sales/orders/[id]/discard` | Cancel an unposted draft through the order state machine. |
| `GET` or `POST accounting/suppliers` | List active suppliers or create a supplier with `name` and optional `phone` and `notes`. |
| `POST sales/stock/movements` | Record an adjustment, count, sample, write-off or transfer for today. Supply `kind`, `facilityId`, `productId`, `quantity`, `reason`, optional `batchId`, and `destinationId` for a transfer. |
| `POST accounting/journals/[id]/reverse` | Reverse a manual journal with `reason` as an owner. For journals created by a sale, payment or purchase, use the source workflow. |
| `POST proposals/contact`, `POST proposals/order`, `POST proposals/purchase`, `POST proposals/correction`, `GET proposals/[id]`, `GET proposals/history/[id]` | Stage a proposal and read its decision and resulting record IDs. These use the same payloads and preview rules as the MCP tools. |
| `GET events?after=0` | Read company event IDs, types, record IDs and dates, with a continuation cursor. |
| `GET keys`, `PATCH keys/[id]`, `DELETE keys/[id]`, `POST keys/rotate` | List, rename, revoke or rotate the caller’s API keys. Rotation requires step-up, replaces the current key at its existing expiry, and returns the replacement once. |
| `GET records/[target]/[id]/purge-preview` | Check dependencies and receive a short-lived confirmation if deletion is available. |
| `DELETE records/[target]/[id]/purge` | Permanently delete an eligible record. Send `confirmation` and `reason` with an owner key that has `records:purge`. |

## Permanent deletion

Only company owners can issue keys with `records:purge`. The privilege must be chosen separately and is excluded from OAuth grants. The confirmation is tied to the issuing key, owner, record and previewed state. Deletion locks and rechecks the record, records the reason in the audit log and publishes offline deletion markers. A linked sale, payment, journal, stock history, or other dependent record can block erasure. Supported targets are customers, contacts, suppliers, products, reminders and visit plans. Use cancellation, archive or reversal when a record must remain part of business history.

For customer records with business history, a signed-in company owner can use the CRM purge. Select one record or choose all company records, including leads and closed profiles. The preview shows the affected sales, payments, journal and stock records. Confirmation binds to the preview and the deletion runs as one transaction. Records shared with customers outside the selection can block it. The audit trail is kept and linked stored media enter the normal storage deletion lifecycle. Legacy van stock debits that lack a delivery-stop reference can only be attributed at company level.

## Webhooks

An installation operator configures exact HTTPS callbacks in `ROUTEFLOW_WEBHOOK_DESTINATIONS`, a JSON object keyed by destination name. Each entry names one `organizationId` and one `url`. The API accepts names from that list.

- `POST webhooks` takes `destination` and an array of event `kinds`. `GET webhooks` lists subscriptions.
- Use a key with `events:write` to read `GET webhooks/[id]/signing-secret`. Verify the hex `X-RouteFlow-Signature` against HMAC-SHA256 of the raw body, using the disclosed hex secret decoded as bytes.
- The worker delivers signed events with retry and at-least-once semantics. Deduplicate by `X-RouteFlow-Event`. `GET webhooks/[id]` shows recent attempt counts and delivery status. `DELETE webhooks/[id]` revokes delivery.

## Files and reports

The catalog includes reports, exports, historical sales previews and approvals, and workbook preview and import. Large exports continue to use the app’s existing export-job workflow where available. For multipart imports, send the workbook as `file`; the same validation and historical protections used by the owner UI apply.

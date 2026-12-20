# MockGateway discovery findings

Researched: 19 December 2026. Purpose: inputs for MVP 2 discovery, before choosing behavior or writing the specification. No application architecture, pricing, purchase policy or feature scope is approved by this report.

## Evidence boundary

The supplied [gateway-specific documentation](https://mockgateway.com/mock-payment-gateways/razorpay-rtnzio/docs) redirected to sign-in in the parent session. Its configured contract has not been read. The supplied URL identifies the intended slug as `razorpay-rtnzio`; that does not prove the gateway retains its original template settings.

The [public Context7 index](https://context7.com/websites/mockgateway) was inspected in the parent session. Context7's connector is not connected and its query tools have not been used. The current official public documents below are the primary sources for these findings. No credentials were read, no payment requests were made and no gateway settings were changed during this research. A later authenticated probe (20 December 2026) is recorded under [Authenticated probe of the configured gateway](#authenticated-probe-of-the-configured-gateway-20-december-2026-ticket-43).

## Confirmed public API capabilities

The service origin is `https://mockgateway.com`. Its common interface provides:

| Operation | Path |
| --- | --- |
| Initialize | `POST /api/pg/{slug}/init` |
| Verify | `GET /api/pg/{slug}/verify/{paymentId}` |
| Exchange OAuth credentials | `POST /api/pg/{slug}/oauth2/token` |

Authentication is gateway-configured: Bearer, Basic, API key header, API key query parameter or none. OAuth tokens can also be used. Request fields and response bodies can be template-specific; generic examples do not establish this gateway's contract. Verification accepts the internal or advertised provider-shaped identifier. Default responses include a checkout URL/payment ID at initialization and payment status, amount and currency at verification. Init, verify and token calls share 120 requests/minute per IP. Idempotent initialization is available only when a header has been configured for that purpose. Hosted checkout and result URLs are browser pages, not authenticated API operations. [Official API reference](https://mockgateway.com/docs/gateways/init-and-verify-endpoints)

Template details are available in the gateway's Integration, Schema, Scenarios and Settings tabs. Field names, auth and identifiers differ by template. Settings contains webhook and redirect configuration; the dashboard also offers an API collection export. A template is provider-shaped, which does not establish compatibility with a real provider's SDK. [Template guide](https://mockgateway.com/docs/gateways/create-from-a-template)

## Money units and payment completion

Amount units cannot be inferred from the generic endpoint. The quickstart explicitly documents minor units for Stripe and says other templates differ. The Razorpay gateway's amount unit and precision therefore remain unknown until its schema or generated documentation is inspected. [Quickstart](https://mockgateway.com/docs/getting-started/quickstart)

MockGateway does not transfer real funds. Its Advanced failure testing models selected failure paths, not the whole bank/provider system. An HTTP error can accompany a successful recorded payment. Browser timeout simulation and actual delayed API requests are separate mechanisms. [Failure-testing overview](https://mockgateway.com/docs/advanced-failure-testing/overview)

The Razorpay template distinguishes authorization and capture. A late transition can be `authorized`, still classified as pending. Its documented lifecycle tests include disputes, but standalone reversal support is listed for other templates and refund problems are currently hidden. Some dispute information may exist in events while verify retains the successful payment state. These are simulator capabilities, not guarantees about the selected gateway configuration or the real provider. [After-payment changes](https://mockgateway.com/docs/advanced-failure-testing/after-payment-changes)

## Webhook delivery and authentication

A webhook configuration selects a receiver URL, method and authentication/headers; it must then be attached to a gateway separately. Options include custom API-key headers and Basic authentication. With Advanced failure testing disabled, deliveries happen once and failed deliveries are logged without automatic retries. With it enabled, eligible refused deliveries can receive three further attempts. A receiver must be publicly reachable or connected through local forwarding. [Webhook setup](https://mockgateway.com/docs/webhooks/create-a-webhook)

With Advanced failure testing, `X-MockGateway-Event-Id` identifies an event across duplicates/retries and `X-MockGateway-Delivery-Id` identifies an attempt. Authorization and capture are distinct events. Failed eligible deliveries retry after 10, 30 and 60 seconds from successive failures; duplicate copies can have their own retry chains. Acknowledgment requirements can be template-specific. These simulator timings are not a production provider contract or guaranteed delivery. [Retry and identity reference](https://mockgateway.com/docs/advanced-failure-testing/webhook-retries-and-ids)

Razorpay is among the templates supporting authorization/capture pairs and wrong-signature webhook testing. The docs require provider-specific verification against the raw payload and configured signing credentials, but this public page does not establish the selected gateway's signing header, credential source or signature format. Static webhook authentication and payload signing must be investigated separately. [Webhook failure reference](https://mockgateway.com/docs/advanced-failure-testing/webhook-failures)

## Local development

The official guide documents `mockgateway-cli` (Node 18+) and a separately generated CLI token. A listener forwards deliveries to a local HTTP endpoint; its printed receiver URL must be assigned to the webhook configuration. Listener URLs survive restart but may be released after 30 days of inactivity. CLI credentials are separate from payment credentials. No installation or login was performed. [Local webhook guide](https://mockgateway.com/docs/webhooks/receive-on-localhost)

## Available failure evidence for later validation

| Area | Documented capabilities |
| --- | --- |
| Checkout | Recorded outcome followed by 500; outage before completion; buyer timeout; buyer never returns; slow bank; template-specific decline reasons. Browser errors do not establish whether the payment was recorded. [Checkout failures](https://mockgateway.com/docs/advanced-failure-testing/checkout-failures) |
| Status lookup | Temporary verify 5xx errors or a stale pre-outcome snapshot; recovery after the configured count/window. Arrival time alone cannot establish which observation is newer. [Status failures](https://mockgateway.com/docs/advanced-failure-testing/status-check-failures) |
| API transport | Gateway-wide create/verify faults: 429, 5xx, HTML bodies and bounded delays. Create faults can occur before or after payment creation; an error after creation does not imply no payment exists. Shared-gateway fault controls need test isolation. [API faults](https://mockgateway.com/docs/advanced-failure-testing/api-call-faults) |
| Delivery | Late, duplicate, missing, out-of-order and forged webhooks, subject to compatible template/outcome and configuration. [Webhook failures](https://mockgateway.com/docs/advanced-failure-testing/webhook-failures) |

These are available research inputs, not a committed acceptance-test suite. No scenario has been executed against this gateway.

## Authenticated probe of the configured gateway (20 December 2026, ticket #43)

Credentials came from `.env.local` (`MOCKGATEWAY_API_KEY` and `MOCKGATEWAY_API_SECRET`, 20 alphanumeric characters each, no whitespace or quotes; `MOCKGATEWAY_WEBHOOK_SECRET` blank). No credential value appears here, in fixtures or in logs. About 20 requests were made, well inside the 120/minute limit. No payment was created.

| Request | Result |
| --- | --- |
| `POST /api/pg/razorpay-rtnzio/init`, no credentials | `401`, Razorpay-shaped error (below) |
| Same, with `Authorization: Basic base64(key:secret)`, `Basic base64(secret:key)`, `Basic base64(key:)`, `Bearer key`, `Bearer secret`, `Bearer key:secret`, `X-API-Key: key`, `X-API-Key: secret`, `?api_key=key`; empty body and an INR body `{"amount":30000,"currency":"INR","receipt":"..."}` | `401`, same body every time |
| `GET /api/pg/razorpay-rtnzio/verify/pay_doesnotexist`, Basic key:secret | `401`, same body |
| `POST /api/pg/razorpay-rtnzio/oauth2/token`, Basic key:secret, `grant_type=client_credentials` | `401`, same body |
| `POST /api/base/razorpay-rtnzio/v1/orders`, Basic key:secret | `404` `{"success":false,"message":"No matching endpoint for POST /v1/orders on gateway 'razorpay-rtnzio'"}` |
| `POST /api/pg/razorpay-zzzzzz/init` (unknown slug) | `404` `{"error":"Gateway not found"}` |
| `GET /mock-payment-gateways/razorpay-rtnzio/docs` | `302` to `/login` |

The refusal body (recorded in `tests/fixtures/mockgateway/recorded-init-invalid-credentials.json`):

```json
{"error":{"code":"BAD_REQUEST_ERROR","description":"The api key/secret provided is invalid","source":"NA","step":"NA","reason":"NA","metadata":{}}}
```

What this establishes:

- The `razorpay-rtnzio` gateway exists (an unknown slug answers `404 Gateway not found`, this one `401`).
- Its error responses use a template error envelope `{"error":{"code","description","source","step","reason","metadata"}}`, not MockGateway's default `{"error","message"}`.
- The supplied key and secret are refused under every documented scheme, including the OAuth token exchange that MockGateway accepts regardless of the configured scheme. So the credentials themselves are wrong, stale, regenerated, or belong to another gateway; a `401` cannot tell which. Auth runs before body validation, so no request or response field could be discovered.
- There is no provider-style `/v1/orders` path for this gateway under `/api/base/`.

Nothing else about the contract could be established. In particular it is still unknown which scheme the gateway uses, its init fields, amount unit, response fields, statuses, redirect behaviour and idempotency header.

### Adapter state

`lib/payments/mockgateway/` holds the server-only adapter (`initPayment`, `verifyPayment`, `checkVerifiedPayment`, `authenticateWebhook`). It is driven by a contract descriptor (`contract.ts`, `CONFIGURED_CONTRACT`) whose unknown parts are `null`, with `confirmed: false`. The adapter is off unless `MOCKGATEWAY_ENABLED=true` **and** the descriptor is complete and confirmed. Today it is off with reasons `contract_unconfirmed` and `contract_missing:auth|amountUnit|init|verify|statuses|checkoutOrigins`. Contract tests replay the recorded `401` and `404` above. Success paths use clearly labelled *controlled* fixtures in MockGateway's publicly documented default shape. Those test adapter mechanics only, and are not the configured gateway's contract.

Webhooks are optional. The adapter authenticates a delivery by comparing a custom header we choose, `X-Chore-Swap-Webhook-Secret`, with `MOCKGATEWAY_WEBHOOK_SECRET` in constant time. This is MockGateway's own documented "custom API-key header" webhook option, not a provider signature. It deduplicates by `X-MockGateway-Event-Id` when present, else by a SHA-256 of the raw body. The payload is only a hint: the receiver must re-verify the payment server-side. With the secret blank, webhooks are disabled and purchases reconcile through verify only. Static header authentication gives no payload signature or replay protection; deduplication and re-verification cover that. **Provisional**: this stays until the gateway's real webhook contract (signature scheme and payload) is recorded; then the receiver must check the provider's signature instead. Until then it fails closed (503 without the adapter or secret, 401 for a wrong header).

### To enable the adapter (account holder, in the MockGateway dashboard)

1. **Credentials.** On the gateway's Integration tab, copy the current API key (and secret, if shown) into `.env.local`. Regenerate them if unsure. Note the **auth scheme** shown there (Basic, Bearer, API-key header or query, and the header or parameter name).
2. **Schema.** From the Schema tab or the API collection export, record (redacted): the init request fields for amount, currency and merchant reference; the **amount unit**; the init response fields for the payment ID and checkout URL; the verify response fields; and **every status value**, saying which means captured/paid and which means authorized only.
3. **Idempotency.** In Settings, configure an idempotency header (for example `Idempotency-Key`) and note its name. Without one, a timed-out init cannot be safely retried.
4. **Redirects.** In Settings, set the return URL to the app's purchase status page and note the method and query fields it appends. The app treats a return only as a signal to verify.
5. **Webhooks (optional).** Create a webhook pointing at the future receiver (`POST /api/payments/mockgateway/webhook`, built in a later ticket). Use authentication "custom header", name `X-Chore-Swap-Webhook-Secret`, and a value of at least 32 random printable characters with no commas. Put the same value in `MOCKGATEWAY_WEBHOOK_SECRET`, then attach the webhook to the gateway. Record one redacted delivery payload so `webhook.paymentIdPath` can be filled in.
6. **Scenarios.** List the enabled outcomes (success, failure, cancel, authorize-only) and whether Advanced failure testing is on. It controls `X-MockGateway-Event-Id` and retries.

A developer then fills in `CONFIGURED_CONTRACT` from that evidence, records redacted init and verify fixtures, and runs `npm run smoke:mockgateway`, which initialises and verifies one simulated payment (2 requests). Then they complete the printed checkout URL with a success scenario and rerun with `MOCKGATEWAY_SMOKE_PAYMENT_ID` to see a `paid` verdict. Only then set `confirmed: true` and `MOCKGATEWAY_ENABLED=true`.

## Confirmed contract (20 December 2026, after new credentials)

With regenerated credentials the gateway accepts **Basic** auth (`key:secret`). Recorded with test payments completed by the account holder on the hosted checkout page (simulated money):

| Part | Finding |
| --- | --- |
| Init | `POST /api/pg/razorpay-rtnzio/init` with `{amount, currency, notes}` returns a Razorpay-style `payment_link`: `id` = `plink_…`, checkout page in `short_url` (origin `https://mockgateway.com`). |
| Amount | Paise (`30000` = ₹300), echoed as `amount`. |
| Reference | `reference_id` and `receipt` are ignored (the gateway generates `reference_id`), but `notes` are stored and echoed: our order reference goes in `notes.order_ref`. |
| Verify | `GET /api/pg/razorpay-rtnzio/verify/plink_…` returns the same link object. |
| Statuses | `created` before payment, `captured` after a success scenario, `failed` after a failure scenario. `authorized` (template authorize-only) is treated as not paid. Any other value is unknown and never unlocks. |
| `amount_paid` | Unreliable: it shows the full amount on unpaid links, so it is never read. |
| `payments` | `null` even after capture: the link id is the payment identity. |
| Redirect | `callback_url` in the request is ignored; the buyer returns to the app manually (the Pro page's "Refresh status" verifies). |
| Idempotency | No header configured: a timed-out init stays "uncertain" and is resolved by verify or manual review. |
| Webhooks | Deliveries reach the receiver (`BackendSimulator-WebhookTest/1.0`); the payload is not recorded, so an event only prompts a server-side verify. |

`CONFIGURED_CONTRACT` in `lib/payments/mockgateway/contract.ts` holds this contract with `confirmed: true`; `npm run smoke:mockgateway` passes (new link pending, captured link paid). Recorded shapes are replayed in `lib/payments/mockgateway/configured.test.ts`. The scheduled reconcile runs daily from `vercel.json` (Hobby plans allow daily crons only); user refresh and webhooks cover the normal path.

## What remains unknown, and minimum evidence needed

As of 20 December 2026 all of the items below are still open. The supplied credentials were refused, so the API itself revealed nothing beyond the error envelope. Obtain the authenticated generated documentation or a redacted API collection/configuration export. Do not put API keys, passwords, CLI tokens or webhook credentials into research notes. The evidence should establish:

1. **Authentication:** exact scheme, header names, credential roles and whether a separate secret is required.
2. **Initialization:** required and optional fields, amount units/precision, currency, merchant reference/metadata support and request validation.
3. **Response:** actual payment identifier and checkout URL fields, error envelope and supported correlation values.
4. **Verification:** real response examples for pending, authorized, captured/paid, failure and cancellation; whether the payable identity is an order or payment; any capture operation required.
5. **Redirects:** configured callback URL rules, method, query/body fields, and treatment of cancellation or no browser return.
6. **Idempotency:** configured header name, replay behavior, expiry/retention and changed-body behavior. Public docs only establish basic repeated-request support.
7. **Webhooks:** attached configuration, event payload examples, auth headers, signing credential source/format, raw-body requirements, acknowledgment, and whether event IDs appear in normal mode too.
8. **Enabled scenarios:** exact outcomes, advanced-testing setting and capture/dispute variants offered by this gateway.

Price, currency selection, free/Pro features, entitlement duration, member-sharing rules, refund/reversal policy and acceptable recovery time are product decisions. Gateway documentation cannot settle them.

## Discovery completion boundary

Payment discovery is complete when the gateway contract above is documented with redacted examples and the product decisions have owners and answers (or explicit deferrals). Until then, the separate API-secret and webhook-secret environment placeholders are optional slots, not confirmed provider requirements. The existing preparation document contains implementation proposals; those remain proposals for the future specification.

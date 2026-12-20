# MockGateway discovery findings

Researched: 19 December 2026. Purpose: inputs for MVP 2 discovery, before choosing behavior or writing the specification. No application architecture, pricing, purchase policy or feature scope is approved by this report.

## Evidence boundary

The supplied [gateway-specific documentation](https://mockgateway.com/mock-payment-gateways/razorpay-rtnzio/docs) redirected to sign-in in the parent session. Its configured contract has not been read. The supplied URL identifies the intended slug as `razorpay-rtnzio`; that does not prove the gateway retains its original template settings.

The [public Context7 index](https://context7.com/websites/mockgateway) was inspected in the parent session. Context7's connector is not connected and its query tools have not been used. The current official public documents below are the primary sources for these findings. No credentials were read, no payment requests were made and no gateway settings were changed during this research.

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

## What remains unknown, and minimum evidence needed

Obtain the authenticated generated documentation or a redacted API collection/configuration export. Do not put API keys, passwords, CLI tokens or webhook credentials into research notes. The evidence should establish:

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

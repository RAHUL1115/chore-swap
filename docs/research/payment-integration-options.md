# Household Pro: payment integration options

Status: discovery notes, prepared 19 December 2026 for [issue #27](https://github.com/RAHUL1115/chore-swap/issues/27). These are candidate approaches and questions for later specification work. No proposed flow, interface, data model or acceptance check below is an approved requirement. See [MVP 2 discovery](mvp2-discovery.md) for the full investigation and [gateway research](mockgateway.md) for primary-source payment facts.

Scope update: the paywall, premium offering and gamification belong to Part 2. Retain this payment investigation for that part; it does not block Part 1 core/finance discovery. Whether gamification is a paid feature remains open.

## Documentation and verified configuration

- [Gateway-specific documentation](https://mockgateway.com/mock-payment-gateways/razorpay-rtnzio/docs): redirects unauthenticated requests to sign-in. Its configured authentication, schemas and scenarios have not been inspected.
- [Context7 MockGateway index](https://context7.com/websites/mockgateway): public documentation snippets inspected. The Context7 connector is not yet connected; its tools have not been used.
- [Current API reference](https://mockgateway.com/docs/gateways/init-and-verify-endpoints).
- [Template configuration](https://mockgateway.com/docs/gateways/create-from-a-template).
- [Webhook configuration](https://mockgateway.com/docs/webhooks/create-a-webhook).
- [Local webhook forwarding](https://mockgateway.com/docs/webhooks/receive-on-localhost).
- [Webhook identity and retries](https://mockgateway.com/docs/advanced-failure-testing/webhook-retries-and-ids).

MockGateway simulates payment outcomes; it does not collect real payments. The current scope is a simulated Household Pro purchase.

| Setting | Prepared value or remaining action |
| --- | --- |
| `MOCKGATEWAY_BASE_URL` | `https://mockgateway.com` (service origin, not an API path) |
| `MOCKGATEWAY_SLUG` | `razorpay-rtnzio`, from the supplied gateway URL |
| `MOCKGATEWAY_API_KEY` | Account holder enters it in `.env.local`; never expose it in browser code |
| `MOCKGATEWAY_API_SECRET` | Leave blank until the gateway's Integration tab confirms whether it is needed |
| `MOCKGATEWAY_WEBHOOK_SECRET` | Leave blank until the webhook authentication mechanism is configured |

These proposed names are documented here for Part 2. Git ignores `.env.local`. Keep `.env.example` aligned with the active settings in [the environment test](../../tests/env.test.ts) and update both when payment integration ships.

Common API paths:

```text
POST https://mockgateway.com/api/pg/razorpay-rtnzio/init
GET  https://mockgateway.com/api/pg/razorpay-rtnzio/verify/{paymentId}
```

The public examples use Bearer authentication, but gateways can use Basic authentication or other schemes. Templates can also change request and response fields. Do not assume that the generic examples describe this gateway, or that the real Razorpay SDK can be pointed at these endpoints unchanged. Confirm amount units, response identifiers, checkout URL, terminal statuses and authentication from the gateway-specific docs before implementing its adapter.

## Proposed application flow

1. Any current Member of a real INR Household starts a purchase. Check the Account's active membership on the server. Reject Demo households and already-unlocked Households.
2. Create a local purchase attempt before calling the gateway. Store Household, payer Account and Member, product version, price, currency, and a snapshot of the participating Members and proposed shares. Snapshot membership when starting checkout, subject to product agreement.
3. Initialize payment from the server with the configured credentials and server-owned price. Persist its provider identifier before returning the validated hosted checkout URL. Never accept price or Household entitlement from the browser.
4. The browser visits hosted checkout. Returning to the application only starts a status check; a return URL or browser success message cannot unlock Pro.
5. A server status check verifies the stored payment identifier. Require the configured captured/paid terminal status, matching identifier, expected amount and currency before finalization. Confirm the exact status mapping from this gateway; an authorization alone is insufficient.
6. Finalize in one database transaction: record the verified purchase, grant the Household entitlement, and record the Pro shared expense once. Verification and webhook processing must converge on this same operation.
7. A webhook or a bounded reconciliation job recovers purchases where the browser never returns. An unavailable provider or uncertain init response remains pending for investigation/reconciliation; do not immediately create a replacement payment.

Pro belongs to the Household and survives the purchasing Member’s departure. See [Adminless Households](../adr/0001-adminless-households.md). Shared expense allocation and settlement tracking are separate from payment to the gateway; never charge other Members automatically.

## Proposed implementation boundaries

- `lib/payments/`: server-only provider adapter, configuration, response validation and status normalization. Keep template-specific formats here.
- Authenticated checkout and status Route Handlers: verify current authorization; use stored purchase ownership for lookups. Apply same-origin protections to checkout creation.
- Webhook Route Handler: validate the configured authentication before processing, then verify the associated payment server-to-server. Only process identifiers already linked to a local purchase. Do not give it general browser-accessible write permissions.
- Database migration: purchase attempts, Household entitlements, webhook inbox and shared-expense records. Restrict reads by Household and sensitive purchase fields by role. Finalization needs trusted server authority; browser callers must not be able to mark purchases paid.
- UI: offer details, Member checkout, pending confirmation, failure/cancellation, and purchased state. Gate Pro capabilities on the server as well as in the UI.

Use unique constraints for provider payment identifiers, event IDs when available, one entitlement per Household, and one purchase-linked shared expense. Coordinate concurrent purchase attempts. The provider only deduplicates init requests if its gateway has an idempotency header configured; confirm its name before relying on it.

## Webhook setup and recovery

Proposed receiver: `POST /api/payments/mockgateway/webhook`. It does not exist yet. After implementing it, create a webhook in MockGateway and attach it to this gateway in Settings; those are separate actions.

The receiver needs a reachable HTTPS URL or local forwarding. MockGateway documents `mockgateway-cli` and a CLI token for local development; no CLI has been installed or token created. Keep CLI credentials separate from payment API credentials.

Choose the receiver's authentication to match the provider configuration. A webhook secret is not automatically an API secret or a signing secret. Confirm the actual mechanism and header names before coding verification.

Normal delivery is once without automatic retry. With Advanced failure testing enabled, eligible failures can be retried and duplicate deliveries can be simulated. Persist an event's processing and resulting database changes together, or save a durable inbox before acknowledgment. Use event identity for deduplication and delivery identity for diagnostics. A recovery job must still check unresolved purchases because delivery is not guaranteed. Respect the shared init/verify/token limit of 120 calls per minute per IP; use bounded backoff and timeouts.

## Decisions still needed

- Gateway Integration/Schema details: auth, request fields, amount units, checkout and verify response formats, final statuses, redirect behavior and idempotency support.
- One-time Pro price and currency; included features, duration, updates and usage limits.
- Membership snapshot policy if Members join or leave during checkout, and what happens if two Members’ purchases both succeed.
- Shared-expense behavior and storage: equal default shares, deterministic remainder allocation, editable shares, purchasing Member as Payer, manual settlements. This subsystem does not exist yet.
- Deployment callback URL, webhook authentication and an interval/owner for reconciliation.
- Refund, reversal and dispute behavior; do not silently remove paid access without an explicit policy.

## Acceptance checks for implementation

- Signed-out, former Member and cross-Household purchase attempts fail; browser price changes have no effect.
- A verified captured/paid outcome grants access and creates exactly one purchase-linked expense; failed, pending, cancelled and merely authorized outcomes do not.
- Wrong amount, currency, payment ID or malformed verification response never unlocks Pro.
- Duplicate webhook deliveries, concurrent status checks and refreshes do not duplicate finalization or the shared expense.
- Closing the browser, losing a webhook and provider timeouts can be recovered through verification/reconciliation.
- Invalid webhook authentication is rejected. Retriable processing failure is not acknowledged before durable storage.
- Pro remains attached to the Household after the Payer leaves, and all Members retain their existing privacy boundaries.
- Logs contain correlation identifiers and outcomes without API keys, webhook credentials or unnecessary personal data.

Preparation does not include live API calls, payment attempts, database migrations or changes to gateway settings. End-to-end validation remains pending until the gateway-specific contract and product decisions above are resolved.

# Payments

Checkout waits for the gateway to **confirm** a charge before an order is marked paid.

```mermaid
sequenceDiagram
  participant App
  participant Checkout
  participant Gateway
  App->>Checkout: checkout(cart)
  Checkout->>Gateway: charge(total)
  Gateway-->>Checkout: pending
  Gateway-->>Checkout: confirmed
  Checkout-->>App: order paid
```

| Status | Meaning | Retry |
|---|---|---|
| `pending` | Waiting for the bank | — |
| `paid` | Charge confirmed | No |
| `failed` | Card declined | Yes |

> [!NOTE]
> Test cards are listed in `docs/testing.md`.

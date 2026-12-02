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

## Retries

A failed charge is retried with exponential backoff:

```ts
export const retry = async (fn, tries = 3) => {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (i + 1 === tries) throw e;
      await sleep(2 ** i * 500);
    }
  }
};
```

- Card declines are **not** retried.
- Gateway timeouts are retried up to 3 times.
- Every attempt is logged with the order id.

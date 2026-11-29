#!/bin/bash
# The storefront demo repository the Git and Files screens read (real git, fixed dates).
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; R="$1/storefront"; rm -rf "$R"; mkdir -p "$R"; cd "$R"
git init -q -b main; git config user.name "Alex Chen"; git config user.email alex@example.com; mkdir -p src docs public
c(){ export GIT_AUTHOR_DATE="$1" GIT_COMMITTER_DATE="$1"; git add -A; git commit -q -m "$2"; }
w(){ mkdir -p "$(dirname "$1")"; printf "$2" > "$1"; }
cp "$HERE/payments.md" docs/payments.md
w README.md '# Storefront\n\nThe Acme web shop.\n'; c 2026-11-12T10:00 "Initial storefront"
w vite.config.ts 'export default {};\n'; c 2026-11-13T09:30 "Set up Vite"
w src/product.ts 'export const product = (id) => id;\n'; c 2026-11-14T11:15 "Product page"
git checkout -q -b feat/accounts; w src/auth.ts 'export const signIn = (email) => email;\n'; c 2026-11-15T10:20 "Sign in with email"
w src/reset.ts 'export const reset = (email) => email;\n'; c 2026-11-16T16:45 "Password reset"
git checkout -q main; w src/header.ts 'export const header = () => null;\n'; c 2026-11-17T09:05 "Fix header layout on small screens"
export GIT_AUTHOR_DATE=2026-11-18T12:00 GIT_COMMITTER_DATE=2026-11-18T12:00; git merge -q --no-ff feat/accounts -m "Merge feat/accounts"; git branch -q -D feat/accounts
w src/orders.ts 'export const orders = [];\n'; c 2026-11-19T14:30 "Order history"
w src/i18n.ts 'export const t = (k) => k;\n'; c 2026-11-20T10:00 "Translate the cart page"
w src/cart.ts 'export const total = (c) => c.items.reduce((s, i) => s + i.price * i.qty, 0);\n'; c 2026-11-21T09:00 "Cart model"
w src/catalog.ts 'export const products = [];\n'; c 2026-11-22T14:20 "Product catalog"
w src/search.ts 'export const search = (q) => q;\n'; c 2026-11-24T11:05 "Search products by name"
w src/shipping.ts 'export const shipping = (t) => (t > 50 ? 0 : 4.99);\n'; c 2026-11-26T09:12 "Free shipping over \$50"
git checkout -q -b feat/coupons; w src/coupons.ts 'export const coupon = (c) => (c === "SAVE10" ? 0.1 : 0);\n'; c 2026-11-27T15:40 "Add coupon codes"
w src/coupons.test.ts 'test("SAVE10", () => {});\n'; c 2026-11-27T17:10 "Test coupon codes"
git checkout -q main; w src/tax.ts 'export const tax = (t) => t * 0.08;\n'; c 2026-11-28T08:05 "Cart totals"
export GIT_AUTHOR_DATE=2026-11-28T10:00 GIT_COMMITTER_DATE=2026-11-28T10:00; git merge -q --no-ff feat/coupons -m "Merge feat/coupons"; git branch -q -D feat/coupons
w package.json '{ "name": "storefront", "version": "1.4.0", "scripts": { "dev": "vite", "test": "vitest run" } }\n'; c 2026-11-28T11:30 "Bump vite to 6.2"
git update-ref refs/remotes/origin/main HEAD
git checkout -q -b fix/checkout
w src/checkout.ts 'export async function checkout(cart, gateway) {\n  const { total } = cart;\n  const order = { total, status: "pending" };\n  const charge = gateway.charge(total);\n  return { ...order, status: "paid" };\n}\n'
w src/checkout.test.ts 'test("pays once per order", async () => {});\n'; c 2026-11-29T08:50 "Add checkout test"
w src/checkout.ts 'export async function checkout(cart, gateway) {\n  const { total } = cart;\n  const order = { total, status: "pending" };\n  const charge = await gateway.charge(total);\n  await charge.confirmed();\n  return { ...order, status: charge.status };\n}\n'
git add src/checkout.ts
printf '\n## Payments\n\nSee docs/payments.md.\n' >> README.md

# Subscriptions through Media Assets

Run `bun run db:generate` and `bun run db:deploy` to update a local installation. Run `bun run demo:core --publishing` for a disposable database. Open the printed URL and select a module on the right to verify records after a chat action. Stop the demo with Ctrl+C to discard its data.

## Commerce (M30–M34)

- **Subscriptions** copy a recurring price into a plan for a contact. Trial and billing dates use UTC. Pause, resume and cancellation change the simulated plan. Billing dates do not trigger charges.
- **Coupons** restrict a fixed or percentage discount by product, validity window and usage limit. The demo's STUDIO10 gives 10% off eligible kits.
- **Orders** capture line prices in a draft. Two $25 Sketch kits receive a $5 discount. The California demo rule adds $4.50 to the discounted subtotal for a $49.50 total. Submission rechecks stock and coupon eligibility and freezes the totals. Cancellation restores reserved stock.
- **Refunds** reserve unallocated payment credit during review. Try allocating the entire $25 demo deposit while its $5 refund is pending. Only $20 is available. Rejection releases the hold. Execution records the refund once.
- **Tax Rules** match regions and product categories. Inclusive tax is part of the price. Exclusive tax increases the total. Check the breakdown before submitting an order.

## Publishing (M35–M39)

- **Websites** group pages, menus and SEO defaults. Edit the Studio journal draft, check its local preview and publish to replace the live snapshot.
- **Funnels** link ordered landing pages. Open [Studio tour](http://127.0.0.1:5198/api/showcase/funnels/tour) during the demo and follow Next to Finish in the same browser. Check the funnel metrics for a goal conversion on that revision.
- **Landing Pages** combine sections and optional published form previews. Form controls are read-only. Withdraw dependent funnels before withdrawing a linked page.
- **Blogs** support authors, categories, SEO and scheduled publication. The first request at or after the scheduled time makes the post visible.
- **Media Assets** store small local uploads up to 128 KiB. Expiring links identify a specific asset version. Remove draft and published references before replacing or deleting an asset.

Publication serves local previews. Payments and refunds use synthetic records.

## Verification

Run `bun run check:release`. The [commerce tests](../backend/tests/shop.test.ts) cover totals, stock, credits and state transitions. The [publishing tests](../backend/tests/publishing.test.ts) cover preview rendering, scheduling, funnel sessions and asset access. The release check also executes every registered handler and builds the frontend.

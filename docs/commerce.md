# Products through Payments

Run `bun run demo:core --commerce` after setup. The demo runs in a new temporary database, populates synthetic records and removes the workspace on Ctrl+C. The demo fixture approves its own synthetic operations. Normal chat uses the application's confirmation cards.

## Verify the demo in five views

| View | Inspect | Expected result |
| --- | --- | --- |
| Products | Studio notebook | 18 base units and a separate Navy variant with 8 units |
| Prices | Retail and Monthly club | USD 12.50 default one-time price and USD 9.50 monthly with a seven-day trial |
| Quotes | Studio starter pack | Four Navy notebooks at USD 12.50 give USD 50. A 10% discount gives USD 45. The converted quote links to its invoice. |
| Invoices | Studio starter pack | USD 45 issued, USD 15 applied, USD 30 balance and an open request for that balance |
| Payments | demo-declined and demo-retry | One simulated failure and one success. The successful attempt has a receipt and zero unapplied funds. |

Use the right-hand module sidebar to inspect state. Return to the same chat with Back to chat. Refresh a module after chat completes. Prices store integer minor units. For USD, 3000 means USD 30.00. Discounts use basis points, so 1000 means 10%.

## Continue the example in chat

1. “Get the Studio starter pack invoice. Show the open request ID, its amount and currency. Do not make changes.”
2. “Record a successful simulated payment for that open request, amount 3000 USD minor units, reference demo-final.” Check the review card and confirm. The request is now paid. The invoice balance stays USD 30 until allocation.
3. “Allocate the full demo-final payment to that invoice.” Verify the contact, payment, currency and invoice before approving. The invoice should show paid with zero due.
4. “Generate the simulated receipt for demo-final.” Review Payments. Repeating receipt generation returns the same receipt.
5. “Remove the allocation for demo-final from that invoice.” Confirm to restore the USD 30 balance and USD 30 of unapplied credit. This does not refund or charge anyone.

## State and safeguards

- [Products](../backend/src/modules/crm/products.ts) tracks base and variant stock separately. The SKU check spans both. Availability is advisory. Quotes and invoices do not reserve or deduct stock.
- [Prices](../backend/src/modules/crm/prices.ts) tracks default selection, interval and trial metadata. Changing a currency preserves the integer amount and performs no exchange conversion. Recurring prices do not initiate collections.
- [Quotes and invoices](../backend/src/modules/crm/billing.ts) store independent snapshots of one-time catalog lines. Discounts round once on the subtotal. Sent quotes are locked. One accepted quote maps to a single draft invoice. Set a future due date before issue. An unpaid issued invoice can be voided after review. Reminders and dispatch stay local.
- [Payments](../backend/src/modules/crm/payments.ts) separates payment requests, simulated attempts and invoice allocations. Use a new reference for each distinct attempt. Reuse the original reference to retry identical input. Use the same contact and currency for allocations. Review unapplied credit before requesting more money. A receipt records simulated funds received, independently of how those funds are allocated.
- Use only synthetic contacts and references. The workflow uses no payment processor, card credentials, bank details, external messaging, automatic subscriptions or tax calculation.

See [the commerce tests](../backend/tests/commerce.test.ts) for all 50 handlers and HTTP approval checks. Run `bun run check:release` to regenerate the catalog, run the contract checks, typecheck, exercise handlers and build Vue. The browser walkthrough covers synthetic state. Live agent task accuracy is a separate evaluation.

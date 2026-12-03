# Bringing shipping history across

Settings → Shipping → **Bring your shipping history across** takes the labels a business bought before it used Shipping, so that Shipping → Sent, the To-ship strip and Money's shipping margin show the whole picture from the first day. It is for owners and admins, and it follows the same steps as the stock import (docs/stock-import.md).

## How an import works

1. Pick the file. It is read in your browser and sent as text; the file itself is never kept. Which kind of file it is comes from its column names.
2. You are shown what it would do: how many orders or labels are new, how many would change, how many are already as the file says, how many matched an order from your shop, how many were voided, and every row that was left out, by line number, with the reason. Nothing has been saved yet. (The database works the numbers out by doing the whole import and undoing it, so they are exact.)
3. Press **Bring these in**. If your records changed between looking and pressing, nothing is saved and you are shown the new picture instead.

Things that hold for every file:

- **Twice is the same as once.** A second press of the button does nothing, and bringing the same file in again later changes nothing.
- **History is only history.** Imported labels are marked as brought across. Nothing about them is ever sent to your shop (no "sent", no undo, no pickup step), orders waiting in To ship are left exactly as they are, packing isn't learned from them, and they are never a label you can reprint or refund here. The database holds this with a rule on the table, so no part of the app can queue one.
- **Your shop's order is matched where it can be**, by its own id and then by its number (`#1001` and `1001` are the same order). A row that matches nothing is kept anyway. Where the file doesn't say what the shopper paid for shipping, your shop's figure for the order is used.
- **The app's own record wins.** If Shipping also recorded a parcel for an order that is in the file, the reports count the app's parcel and leave the imported one out.
- **The shopper's name is never read.** Only the order number, the state and country it went to, and the label's facts.
- **Limits.** A file can be 4 MB and 20,000 rows at most. Split a bigger file and bring the parts in one at a time.
- **Dates.** A date with no time zone (`11/23/2026`, `11/23/2026 3:45 PM`, `2026-11-23 15:45`, `Nov 23, 2026`) is read on the workspace's clock; a plain day stands for noon there. A date with a zone (`2026-11-23T15:45:00Z`) is that moment.

## Redo's shipping export

Redo writes **one row for each box**. Rows with the same order number are one order: its label cost is every box's rate added up, and what the shopper paid for shipping is taken **once** (Redo repeats it on every box). Each order is kept as `redo:<order number>`.

| Column                        | What it's used for                                                |
| ----------------------------- | ----------------------------------------------------------------- |
| `Order`                       | The order number. Needed.                                         |
| `Order Date`                  | When the order was placed: "order to ship" is worked out from it. |
| `Shipped Date`                | When the box went out. Without it, the order date is used.        |
| `Tracking Number`             | The box's tracking number.                                        |
| `Shipping Selection`          | What the shopper chose at checkout.                               |
| `Rate`                        | What the box's label cost.                                        |
| `Shipping Paid by Customer`   | What the shopper paid for shipping.                               |
| `Delivery Status`             | A box marked voided or cancelled isn't counted.                   |
| `Customer`, `Shipping Margin` | Not read. The margin is worked out here.                          |

Every order is kept as carrier "UPS", service "UPS · Redo".

## Labels from the earlier help desk app

**One row for each label**, as its labels table holds them.

| Column                       | What it's used for                                                  |
| ---------------------------- | ------------------------------------------------------------------- |
| `id`                         | The label's own id. Needed; the label is kept as `helpdesk:<id>`.   |
| `order_name`                 | The order number.                                                   |
| `order_id`                   | The shop's id for the order (`gid://shopify/Order/123` or `123`).   |
| `carrier`, `service_name`    | Who carried it and how.                                             |
| `tracking_numbers`           | Every box's tracking number, with spaces between.                   |
| `boxes`                      | How many boxes the label covered. Labels are counted by the box.    |
| `cost`, `list_cost`          | What the label cost, and its list price (for "negotiated savings"). |
| `shipping_paid`              | What the shopper paid for shipping.                                 |
| `order_created_at`           | When the order was placed.                                          |
| `requested_service`          | What the shopper chose at checkout.                                 |
| `item_count`                 | How many items went.                                                |
| `dest_state`, `dest_country` | Where it went (for "top destinations").                             |
| `scan_verified`              | `1` when it was scanned as it was packed.                           |
| `source`                     | `redo` for a label bought through Redo (see below).                 |
| `status`, `voided_at`        | `voided` labels are kept as undone and never count in any figure.   |
| `created_at`                 | When the label was bought: the day it counts as sent. Needed.       |

`order_total` and `source_ref` are not read.

**Labels bought through Redo** (`source` is `redo`) are kept by order, as `redo:<order number>`, exactly as Redo's own file keeps them, with their boxes and costs added up and the shipping paid taken once. So bringing in both files never counts an order twice: whichever comes second updates the same order.

## What it counts in

- **Shipping → Sent**: the report's figures, the weekly chart, by service, top destinations and recent labels; and the list of every parcel, marked "Brought across" (there is nothing to undo for one).
- **Shipping → To ship**: the last 30 days' strip.
- **Money**: shipping margin by month (`money_shipping_by_month`). An imported order counts in the month its first label went, with what the file says the shopper paid, else the shop's figure.

## For developers

- `src/lib/shipping/import/history.ts` reads the files (pure, tested in `history.test.ts`); `words.ts` says what the counts mean.
- `import_shipping_history(p_tenant_id, p_rows, p_confirm, p_request_key, p_file_name, p_format)` does the writing: owners and admins with Shipping, a look undone in a block, a confirmed import under a request key logged in `shipping_imports`, upserted on `shipments.source_ref`.
- Imported rows are `shipments` with `source = 'import'`, numbered down from -1 so the app's own parcel numbers carry on. The `shipments_import_is_history` check pins `shop_status = 'skipped'`, `shop_undo_status = 'none'` and no to-ship order, label or rider, so the shop's queues (`claim_shipments_to_send`, `claim_shipment_undos`) can never hand one out.
- Every report reads parcels through `private.shipping_labels`, which leaves out an imported order the app also sent. `tests/db/shipping-import.test.ts` holds all of this.

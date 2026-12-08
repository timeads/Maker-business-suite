# Platform admin

A private area at `/admin` for the people who run the suite. It is separate
from any workspace role: being an owner of a workspace gives no access, and a
platform admin doesn't need to belong to any workspace.

## Making someone a platform admin

There is no screen for this on purpose. Admins are rows in
`private.platform_admins`, added by hand in the Supabase SQL editor by
whoever operates the database.

1. The person signs in to the suite once, so they have an account.
2. Find their user id by email:

   ```sql
   select id, email, created_at from auth.users where email = 'person@example.com';
   ```

3. Add them, by id:

   ```sql
   insert into private.platform_admins (user_id, note)
   values ('00000000-0000-0000-0000-000000000000', 'Tim, owner');
   ```

To see who is one, and to take someone off:

```sql
select a.user_id, u.email, a.added_at, a.note
from private.platform_admins a join auth.users u on u.id = a.user_id;

delete from private.platform_admins where user_id = '00000000-0000-0000-0000-000000000000';
```

Once added, an "Admin" link shows in the workspace menu (the business's name,
top left; under "More" on a phone), for that person only. Or go straight to
`/admin`.

## How everyone else is kept out

- Signed out: the proxy sends `/admin` to sign-in, like the rest of the app.
- Signed in but not an admin: the pages answer "not found", the same page any
  wrong address gets, so the area doesn't announce itself.
- Underneath both: the pages have no database access of their own. They call
  `admin_*` database functions with the signed-in person's own session (never
  the service role), and each function checks `private.is_platform_admin()`
  itself and refuses with `42501`. The tables behind them
  (`private.platform_admins`, `private.admin_audit`, `public.plan_grants`,
  `public.tool_grants`) can't be read or written by any client.

## What admins can see

Only how a workspace is running:

- name, web address, when it was made, its people (email, role, joined);
- plan and billing state, including the Stripe customer and subscription ids
  to copy into Stripe's dashboard;
- connected services, each with a health word (active, needs reconnect, last
  sync failed), last good sync, and the last error as stored;
- the last 30 background jobs (type, status, error, when);
- how many orders, help desk conversations, bookings, posts, stock items and
  parcels it holds: counts only;
- AI use this month against the plan's allowance;
- what it can use today, tool by tool, with where each comes from (in plan,
  their pick, an extra, off), worked out by the same resolver the workspace
  itself goes through (`lib/entitlements.ts`);
- the record of what admins have done to it.

Across the top of the list: totals (workspaces, trialing, paying, past due,
internal plans), failed jobs in the last 24 hours, connections needing a
reconnect, jobs due for over an hour and still not picked up, and Stripe
events and inbound emails that have waited more than ten minutes.

Under **People** (`/admin/people`), everyone with an account, newest first:
email, when they signed up, when they last signed in, each workspace they
belong to with their role (linked to that workspace's page), and whether
they're a platform admin. Search is by email (anywhere in it, as typed). A
page shows 100; "Older" and "Newer" move between pages. It reads
`auth.users` and memberships only (`admin_list_people`), nothing from inside
a workspace.

## What admins cannot see

Anything a workspace's customers wrote or bought: order contents, shopper
names, addresses, ticket and message text. Nor tokens, job payloads, or the
account name on a connection. The functions simply don't return them, and
`tests/db/platform-admin.test.ts` pins the exact list of fields.

One caveat: error text on connections and jobs is shown as it was stored. It
comes from the provider or our own sync code, and is meant to be read by us.

## What admins can do

Each of these is written to the record with who, when and why:

- **Give an internal plan** (below).
- **Turn on a tool extra**: one tool for one workspace on top of its plan
  (below).
- **Set their pick of tools** on a plan with a choice (below).
- **Apply or remove a Stripe discount** on a paying workspace's subscription
  (below).
- **Ask for a fresh sync** of one connection. This calls the same
  `enqueue_sync` the app uses, so it queues nothing if a sync is already
  waiting or the connection isn't active.

Most access needs none of this: it follows the plan, and Stripe's webhooks
change it as soon as a customer changes plan.

## Internal plan grants

A grant gives a workspace one of the ordinary plans without Stripe: our own
business, a thank-you, a longer try-out. It has a plan, an optional end date
and a note saying why (required).

- While it runs, the workspace behaves as that plan and can make changes,
  whatever its Stripe subscription says: no subscription, past due, or ended.
- When the end date passes, or an admin ends it early, the workspace goes
  back to whatever Stripe says. Nothing needs to run for this to happen: it
  is worked out on read.
- A grant never touches `subscriptions`. Stripe stays the source of truth for
  real subscriptions; a grant only sits in front of it for a while.
- The workspace's Billing page says "This workspace is on an internal plan,
  set up by us" and offers no checkout while it runs.
- A workspace on a running grant is never purged, even if an old subscription
  of its ended long ago.
- On Starter the workspace still picks its own extra tool; the pick is kept
  on the grant.
- The end date runs through the end of that day, UTC.

## Tool extras

An extra turns one tool on for one workspace on top of whatever plan it is
on: "Starter, plus Stock". Find it on the workspace's page under **What they
can use today**: every tool is listed with where it comes from ("In plan",
"Their pick", "Extra, until …" or "Extra, no end date", "Off"), and each row
has **Add as an extra** (or **Change extra**) and **End extra**.

- Tools that can be extras: the seven tools, and the features with their own
  key: Own Claude (MCP), Michaels Marketplace, Text reminders and
  Eventbrite. Text reminders and Eventbrite come with Bookings, and Michaels
  with Stock, so an extra for Bookings or Stock opens those too; an extra
  for one of them alone opens only that feature.
- Each has an optional end date (through the end of that day, UTC) and a
  required note. Changing one replaces its end date and note; the record
  keeps what it was.
- An extra counts exactly like a tool the plan includes, everywhere: the
  workspace's menus and pages, public pages (booking pages, the help centre,
  website chat) and the worker. They all ask the one resolver,
  `resolveEntitlements` (members through `workspace_tool_grants()`, the
  worker and public pages through `readEntitlements` in
  `lib/module-access.ts`). With "Choose which tools each person can open"
  on, a member still needs the tool ticked, as for any plan tool.
- An extra adds to a plan; it isn't one. While a workspace has no plan
  running (never picked one, or its subscription ended and it is read-only)
  an extra opens nothing and never makes it writable. To open tools without
  Stripe, give an internal plan.
- Extras survive plan changes. If the plan already includes the tool, the
  extra does nothing and the page says "Also in their plan".
- When the end date passes it stops counting at once (worked out on read);
  the row stays on the page, marked ended, until someone ends it or sets it
  again.
- A workspace with a running extra is never purged, like one on a running
  internal plan: deleting is for good, and an extra means someone here chose
  to keep giving it something. End the extra (or let it lapse) and the
  ordinary purge applies again.

## Their pick of tools

On a plan with a choice (Starter picks one tool), the workspace page shows
**Their pick** under the tool list. Setting it here does what Settings →
Billing does, with the same rule (`moduleChoiceProblem` in
`lib/billing/plans.ts`): up to the plan's number of choices, from the tools
the plan doesn't already have. It is written on the subscription and on a
running internal plan (`admin_set_chosen_modules`), so it works on either.
Choose "None yet" to clear it. The workspace can still change it itself
afterwards.

**Extending a trial** isn't a separate action. A real trial lives on the
Stripe subscription, and this area never changes a subscription's trial (its
only Stripe change is a discount, below). Give an internal plan with an end
date instead.

## Discounts for paying customers

A discount lowers what a **paying** customer is charged. It lives on their
Stripe subscription only: nothing here stores it, and it changes nothing
about what the workspace can use (that is still the plan, read through
`lib/entitlements.ts`).

### Which one to use

| The customer should…                        | Use                           |
| ------------------------------------------- | ----------------------------- |
| use the suite free, with no card            | an **internal plan** (above)  |
| pay, but a reduced price                    | a **discount** (this section) |
| have one more tool than their plan includes | a **tool extra** (above)      |

They can be combined: a discounted Growth subscription with Stock as an
extra is fine. A workspace on an internal plan and no Stripe subscription
has nothing to discount.

### Making a coupon in Stripe

Coupons and promotion codes are made in Stripe's dashboard (live mode for
real customers), never from the suite. The suite never creates, edits or
archives products, prices or coupons.

1. Stripe → **Product catalog → Coupons → + New** (or Billing → Coupons).
2. Give it a **name** customers may see on their invoice, e.g. "Founding
   maker". Set an **ID** only if you want a readable one (e.g. `FOUNDER25`);
   it's what the admin record shows.
3. **Type**:
   - **Percentage discount**: e.g. 25% off every charge it covers.
   - **Fixed amount discount**: e.g. $10.00 off, in USD. It never takes an
     invoice below zero.
4. **Duration**:
   - **Once**: the next invoice only.
   - **Multiple months** ("repeating"): every invoice for that many months,
     then full price by itself.
   - **Forever**: every invoice until it's removed.
5. To limit it to some plans, open **Apply to specific products** and pick
   the plan products (Starter, Growth, Studio). On any other plan it then
   takes nothing off.
6. Optionally cap it with **redemption limits** (a last date to redeem, or a
   number of uses).

To let customers type a code themselves at checkout, add a **promotion
code** to the coupon (the coupon's page → **Promotion codes → + New**): the
code customers type (e.g. `MAKERS2027`), and optionally first-time
customers only, a minimum amount, an expiry or a use limit. Checkout from
Settings → Billing shows an "Add promotion code" box; a code typed there
applies when the subscription starts.

### Applying one from /admin

On `/admin/{workspace}`, the **Discount** card shows, read from Stripe on
each load, the discount on the subscription now: the coupon's name, how much
it takes off, for how long, and when it ends.

- **Apply discount**: pick one of the account's coupons that can still be
  used (the list comes from Stripe) and say why. It replaces any discount
  already on the subscription. The price, quantity, trial and billing date
  are left alone and nothing is prorated: the discount shows on their next
  invoice.
- **Remove discount**: say why; their next invoice is at the full price.

Each press first writes a row in the record (`admin_log_discount`, which
checks you're a platform admin itself) and only then asks Stripe; if Stripe
refuses, a second row says so. So nothing changes in Stripe from here
without a trace. A coupon put on in Stripe's own dashboard shows on the
card too, but has no row in the record.

The card isn't shown for a workspace with no Stripe subscription, and offers
nothing for one whose subscription has ended.

## Not built yet

Seeing a workspace as its owner does, changing a workspace's data, deleting a
workspace, adding or removing admins from a screen, and emailing customers.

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
- **Invite a new customer** with their plan decided up front (below).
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
Stripe subscription, and this area doesn't change Stripe. Give an internal
plan with an end date instead.

## Inviting a customer

**Invites** in the admin menu (`/admin/invites`). Enter their email, a plan,
on Starter their pick (or leave it for them), an optional end date and a note.
They get an email with the sign-up link; if email isn't set up or the send
fails, the page shows the link to send yourself.

There is no token in the link. Signing up is open to anyone; the invite is
matched by email instead. When someone whose confirmed email (a sign-in link
or Google) matches an open invite creates their **first** workspace,
`create_tenant` gives it the invite's plan as an internal plan grant, with the
invite's pick, end date and note, and marks the invite used. The workspace's
record shows "Signed up from an invite". A later workspace of theirs gets
nothing from it.

- One open invite per email: inviting the same address again replaces it.
- Someone who already owns a workspace can't be invited; the form points to
  that workspace's page, where you give the plan directly.
- **Withdraw** stops an unused invite from applying. They can still sign up,
  without the plan.
- If they sign in with a different email, the invite doesn't apply: give the
  plan on their workspace page instead.

## Not built yet

Seeing a workspace as its owner does, changing a workspace's data, deleting a
workspace, adding or removing admins from a screen, and emailing customers.

## Switching tools off for one client

Some clients only need part of the suite: a studio that only books classes
and posts, say. On a workspace's page, **Tools they see** has a tick for each
tool. Untick the ones they don't need, give a reason, and save.

- An unticked tool is hidden from everyone in that workspace, owners
  included, whatever their plan or an extra says. It leaves the menu
  altogether (it isn't shown as locked), its pages answer as if it weren't
  on the plan, and the worker stops doing its jobs for them.
- What comes with a tool goes with it: text reminders and Eventbrite with
  Bookings, Michaels with Stock.
- Home and Messages always show.
- Nothing is deleted. Tick the tool again and everything in it is back.
- Each save is kept in the workspace's record with who did it and why.

Inside a workspace, the owner can still choose tools per person (Settings →
Team), so a member sees fewer tools than the workspace has.

/**
 * Sending to your list through the real UI (docs/email-list.md): the
 * Campaigns page, and the Send… dialog on an email (who it goes to with a
 * live count, the class-news warning, and the setup checklist with Send now
 * switched off until sending is set up). Nothing is sent: the test stops
 * before the last confirm.
 *
 * It needs a signed-in test workspace, so it is skipped unless these are set
 * (CI and the default `pnpm test:e2e` have no Supabase and skip it):
 *
 *   E2E_SUPABASE_URL                  the test project's URL
 *   E2E_SUPABASE_PUBLISHABLE_KEY      its publishable (anon) key
 *   E2E_EMAIL / E2E_PASSWORD          a user made with a password (Supabase
 *                                     dashboard → Authentication → Add user);
 *                                     the test signs in through Supabase's
 *                                     password sign-in and hands the session
 *                                     cookies to the browser
 *   E2E_WORKSPACE                     the slug of a workspace that user owns,
 *                                     with Social on its plan and at least
 *                                     one designed email under Social → Emails
 *
 * The app under test must use the same project (playwright.config.ts passes
 * E2E_SUPABASE_URL / E2E_SUPABASE_PUBLISHABLE_KEY to the server). Then:
 *
 *   E2E_SUPABASE_URL=… E2E_SUPABASE_PUBLISHABLE_KEY=… \
 *   E2E_EMAIL=… E2E_PASSWORD=… E2E_WORKSPACE=… \
 *   pnpm exec playwright test tests/e2e/email-campaigns.spec.ts
 */

import { createServerClient } from "@supabase/ssr";
import { expect, test } from "@playwright/test";

const SUPABASE_URL = process.env.E2E_SUPABASE_URL;
const SUPABASE_KEY = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
const WORKSPACE = process.env.E2E_WORKSPACE;

test.skip(
  !SUPABASE_URL || !SUPABASE_KEY || !EMAIL || !PASSWORD || !WORKSPACE,
  "needs a signed-in test workspace (E2E_SUPABASE_URL, E2E_SUPABASE_PUBLISHABLE_KEY, E2E_EMAIL, E2E_PASSWORD, E2E_WORKSPACE)",
);

/** Signs in with the test user's password and returns the session cookies for the browser. */
async function sessionCookies(): Promise<{ name: string; value: string }[]> {
  const jar = new Map<string, string>();
  const supabase = createServerClient(SUPABASE_URL!, SUPABASE_KEY!, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value } of cookies) {
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
      },
    },
  });
  const { error } = await supabase.auth.signInWithPassword({ email: EMAIL!, password: PASSWORD! });
  if (error) throw new Error(`The test user couldn't sign in: ${error.message}`);
  if (jar.size === 0) throw new Error("Signing in kept no session cookie.");
  return [...jar].map(([name, value]) => ({ name, value }));
}

test.describe("sending to your list", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    const cookies = await sessionCookies();
    await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: baseURL! })));
  });

  test("Campaigns opens from the Social menu, with the checklist until sending is ready", async ({
    page,
  }) => {
    await page.goto(`/w/${WORKSPACE}/social/emails`);
    await page.getByRole("link", { name: "Campaigns", exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/w/${WORKSPACE}/social/emails/campaigns$`));
    await expect(page.getByRole("heading", { name: "Campaigns", level: 1 })).toBeVisible();
    const checklist = page.getByTestId("sending-checklist");
    if (await checklist.isVisible()) {
      await expect(checklist.getByText("Verify your sending domain")).toBeVisible();
      await expect(
        checklist.getByRole("link", { name: "Go to Settings → Sending email" }),
      ).toHaveAttribute("href", `/w/${WORKSPACE}/settings/social/sending`);
    }
  });

  test("the Send dialog counts who it goes to and holds Send now until ready", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(`/w/${WORKSPACE}/social/emails`);
    const send = page.getByRole("button", { name: "Send…" }).first();
    test.skip((await send.count()) === 0, "the test workspace has no designed emails");
    await send.click();

    const dialog = page.getByRole("dialog", { name: "Send to your list" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Everyone subscribed")).toBeChecked();
    // The live count.
    const count = dialog.getByTestId("audience-count");
    await expect(count).toHaveText(/right now|Nobody in this group yet/, { timeout: 15_000 });

    await dialog.getByLabel("Subscribed people who've booked before").check();
    await expect(count).toHaveText(/right now|Nobody in this group yet/, { timeout: 15_000 });

    // Class news says what it's for, and who it reaches.
    await dialog.getByLabel(/The people booked on one class date/).check();
    await expect(dialog.getByText(/Only for news about that class/)).toBeVisible();

    // The subject starts as the email's own.
    await expect(dialog.getByLabel("Subject")).not.toHaveValue("");

    // Scheduling is on the workspace's clock.
    await dialog.getByLabel("Schedule for later").check();
    await expect(dialog.getByLabel("Date")).toBeVisible();
    await expect(dialog.getByText(/Your workspace's time/)).toBeVisible();

    const checklist = dialog.getByTestId("sending-checklist");
    if (await checklist.isVisible()) {
      await expect(dialog.getByRole("button", { name: "Schedule…" })).toBeDisabled();
      await dialog.getByLabel("Send now").check();
      await expect(dialog.getByRole("button", { name: "Send now…" })).toBeDisabled();
    }
    await dialog.getByRole("button", { name: "Not now" }).click();
    await expect(dialog).toBeHidden();
  });
});

/**
 * Website → Menu through the real UI (docs/website-menu.md): arrange the
 * header yourself, add an item along the top with no link and a submenu
 * item under it that goes to a page, add a second item and move it up,
 * publish, and see the order kept after a reload. The items are deleted
 * again at the end, and the header goes back to automatic if it was.
 *
 * It needs the same signed-in test workspace as website-editor.spec.ts and
 * is skipped without it; see that file for the E2E_* variables. Then:
 *
 *   E2E_SUPABASE_URL=… E2E_SUPABASE_PUBLISHABLE_KEY=… SUPABASE_SECRET_KEY=… \
 *   E2E_EMAIL=… E2E_PASSWORD=… E2E_WORKSPACE=… \
 *   pnpm exec playwright test tests/e2e/website-menu.spec.ts
 */

import { createServerClient } from "@supabase/ssr";
import { expect, test, type Page } from "@playwright/test";

const SUPABASE_URL = process.env.E2E_SUPABASE_URL;
const SUPABASE_KEY = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
const WORKSPACE = process.env.E2E_WORKSPACE;

test.skip(
  !SUPABASE_URL || !SUPABASE_KEY || !EMAIL || !PASSWORD || !WORKSPACE,
  "needs a signed-in test workspace (E2E_SUPABASE_URL, E2E_SUPABASE_PUBLISHABLE_KEY, E2E_EMAIL, E2E_PASSWORD, E2E_WORKSPACE)",
);

/** The test user's session cookies, as website-editor.spec.ts makes them. */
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

async function publish(page: Page) {
  const bar = page.getByRole("region", { name: "Preview and publish" });
  await bar.getByRole("button", { name: "Publish" }).click();
  await expect(bar.getByRole("button", { name: "Publish" })).toBeEnabled({ timeout: 60_000 });
  await expect(bar.getByRole("alert")).toHaveCount(0);
  await expect(bar.getByRole("status")).toHaveText(/All changes published|Publishing…|Live/, {
    timeout: 30_000,
  });
}

/** The labels along the top, in order (only top-level rows can go into a submenu). */
async function topLabels(page: Page): Promise<string[]> {
  const names = await page
    .getByRole("list", { name: "Your menu, in order" })
    .getByRole("button", { name: / into the submenu above$/ })
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") ?? ""));
  return names.map((name) => name.replace(/^Move /, "").replace(/ into the submenu above$/, ""));
}

async function deleteItem(page: Page, label: string, confirm: string) {
  await page.getByRole("button", { name: new RegExp(`^${label}`) }).click();
  await page.getByRole("button", { name: `Delete ${label}`, exact: true }).click();
  await page
    .getByRole("dialog", { name: `Delete ${label}?` })
    .getByRole("button", { name: confirm })
    .click();
  await expect(page.getByRole("button", { name: `Move ${label} up` })).toHaveCount(0);
}

test.describe("the website menu", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    const cookies = await sessionCookies();
    await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: baseURL! })));
  });

  test("arranges the header with a submenu, reorders it and publishes", async ({ page }) => {
    test.setTimeout(120_000);
    const n = Date.now();
    const more = `E2E more ${n}`;
    const press = `E2E press ${n}`;
    const shop = `E2E shop ${n}`;
    const menu = `/w/${WORKSPACE}/website/menu`;

    await page.goto(menu);
    await expect(page.getByRole("heading", { name: "Menu", level: 1 })).toBeVisible();
    const back = page.getByRole("button", { name: "Go back to the automatic header" });
    const wasOwn = await back.isVisible();
    if (!wasOwn) {
      await page
        .getByRole("button", { name: /^(Arrange it myself|Use my own menu again)$/ })
        .click();
      await expect(back).toBeVisible({ timeout: 30_000 });
    }

    // Along the top, with no link: it only opens its submenu.
    await page.getByRole("button", { name: "Add an item", exact: true }).click();
    const addTop = page.getByRole("form", { name: "Add an item" });
    await addTop.getByLabel("Label").fill(more);
    await expect(addTop.getByLabel("Kind of link")).toHaveValue("none");
    await addTop.getByRole("button", { name: "Add the item" }).click();
    await expect(page.getByRole("button", { name: `Move ${more} up` })).toBeVisible();

    // A submenu item under it that goes to a page.
    await page.getByRole("button", { name: `Add a submenu item under ${more}` }).click();
    const addSub = page.getByRole("form", { name: `Add a submenu item under ${more}` });
    await addSub.getByLabel("Label").fill(press);
    await expect(addSub.getByLabel("Kind of link")).toHaveValue("page");
    await addSub.getByLabel("Page or section").selectOption({ index: 0 });
    await addSub.getByRole("button", { name: "Add the submenu item" }).click();
    const submenu = page.getByRole("list", { name: `Submenu of ${more}` });
    await expect(submenu.getByRole("button", { name: `Move ${press} up` })).toBeVisible();

    // A second item, moved up above the first.
    await page.getByRole("button", { name: "Add an item", exact: true }).click();
    await addTop.getByLabel("Label").fill(shop);
    await addTop.getByLabel("Kind of link").selectOption("page");
    await addTop.getByRole("button", { name: "Add the item" }).click();
    await expect(page.getByRole("button", { name: `Move ${shop} up` })).toBeVisible();
    await page.getByRole("button", { name: `Move ${shop} up` }).click();
    await expect
      .poll(async () => {
        const labels = await topLabels(page);
        return labels.indexOf(shop) < labels.indexOf(more);
      })
      .toBe(true);

    await publish(page);

    // Kept after a reload.
    await page.goto(menu);
    const labels = await topLabels(page);
    expect(labels.indexOf(shop)).toBeGreaterThanOrEqual(0);
    expect(labels.indexOf(shop)).toBe(labels.indexOf(more) - 1);
    await expect(
      page
        .getByRole("list", { name: `Submenu of ${more}` })
        .getByRole("button", { name: `Move ${press} up` }),
    ).toBeVisible();

    // Tidy up.
    await deleteItem(page, shop, "Delete it");
    await deleteItem(page, more, "Delete it and its submenu");
    if (!wasOwn) {
      await back.click();
      await page
        .getByRole("dialog", { name: "Go back to the automatic header?" })
        .getByRole("button", { name: "Go back to the automatic header" })
        .click();
      await expect(
        page.getByRole("button", { name: /^(Arrange it myself|Use my own menu again)$/ }),
      ).toBeVisible({ timeout: 30_000 });
    }
    await publish(page);
  });
});

/**
 * A Classes page and a Work portfolio through the real UI
 * (docs/website-classes-work.md): press "Give classes their own page" and
 * find the Classes page with its classes as cards, add a category and tick
 * it on a piece, press "Give your work its own page" and find "Show the
 * categories above the pieces" on, then publish. The two pages and the
 * category are taken away again at the end (and a piece, if the test had to
 * add one), and the site published as it was.
 *
 * It needs the same signed-in test workspace as website-editor.spec.ts and
 * is skipped without it; see that file for the E2E_* variables. Then:
 *
 *   E2E_SUPABASE_URL=… E2E_SUPABASE_PUBLISHABLE_KEY=… SUPABASE_SECRET_KEY=… \
 *   E2E_EMAIL=… E2E_PASSWORD=… E2E_WORKSPACE=… \
 *   pnpm exec playwright test tests/e2e/website-classes-work.spec.ts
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

const pagesUrl = () => `/w/${WORKSPACE}/website/pages`;
const piecesUrl = () => `/w/${WORKSPACE}/website`;

/** The row of the page at /<slug> on the Pages screen. */
const pageRow = (page: Page, slug: string) =>
  page
    .getByRole("list", { name: "Your pages, in the order they show in the header" })
    .getByRole("listitem")
    .filter({ hasText: `/${slug} on ` });

/** Deletes the page at /<slug> from the Pages screen, if there is one. */
async function deletePageIfThere(page: Page, slug: string, title: string) {
  await page.goto(pagesUrl());
  const row = pageRow(page, slug);
  if ((await row.count()) === 0) return;
  await row.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: new RegExp(`^Delete ${title}`) })
    .getByRole("button", { name: "Delete the page" })
    .click();
  await expect(row).toHaveCount(0);
}

/** Presses one of the two helpers on the Pages screen and confirms; lands on the new page. */
async function give(page: Page, button: string, heading: string) {
  await page.goto(pagesUrl());
  await page.getByRole("button", { name: button }).first().click();
  const dialog = page.getByRole("dialog", { name: `${button}?` });
  await expect(dialog).toContainText("You can undo it by hand");
  await dialog.getByRole("button", { name: button }).click();
  await expect(page).toHaveURL(/\/website\/pages\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
}

test.describe("a Classes page and a Work portfolio", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    const cookies = await sessionCookies();
    await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: baseURL! })));
  });

  test("gives classes and work their own pages, with a category, and publishes", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const category = `E2E ${Date.now()}`;

    // A run that stopped halfway may have left the pages: start without them.
    await deletePageIfThere(page, "classes", "Classes");
    await deletePageIfThere(page, "work", "Work");

    // Classes: a page of their own, with a card for each class.
    await give(page, "Give classes their own page", "Classes");
    await page.getByRole("button", { name: /^Upcoming classes/ }).click();
    await expect(
      page.getByRole("radio", { name: "A card for each class, with its photos and dates" }),
    ).toBeChecked();

    // A category, ticked on a piece.
    await page.goto(piecesUrl());
    await page.getByRole("button", { name: "Add a category" }).click();
    const add = page.getByRole("form", { name: "Add a category" });
    await add.getByLabel("Name").fill(category);
    await add.getByRole("button", { name: "Add the category" }).click();
    await expect(page.getByRole("button", { name: `Move ${category} up` })).toBeVisible();

    const pieces = page.getByRole("list", { name: "Your pieces, in site order" });
    let addedPiece = false;
    if ((await pieces.count()) === 0 || (await pieces.getByRole("listitem").count()) === 0) {
      await page.getByRole("button", { name: "Add a piece" }).click();
      addedPiece = true;
    } else {
      await pieces.getByRole("listitem").first().locator("button[aria-expanded]").click();
    }
    const ticks = pieces.getByRole("group", { name: "Categories" }).first();
    const tick = ticks.getByRole("checkbox", { name: new RegExp(`^${category}`) });
    await tick.check();
    await expect(tick).toBeChecked();
    await expect(pieces.getByText(category, { exact: true }).first()).toBeVisible();
    // Kept after a reload.
    await page.reload();
    await expect(
      page
        .getByRole("list", { name: "Your pieces, in site order" })
        .getByText(category, { exact: true })
        .first(),
    ).toBeVisible();

    // Work: a page of its own, showing the categories above the pieces.
    await give(page, "Give your work its own page", "Work");
    await page.getByRole("button", { name: /^Your work/ }).click();
    await expect(
      page.getByRole("checkbox", { name: /^Show the categories above the pieces/ }),
    ).toBeChecked();

    // An untitled piece with no photo would hold the publish up: it goes first.
    if (addedPiece) {
      await page.goto(piecesUrl());
      const list = page.getByRole("list", { name: "Your pieces, in site order" });
      const row = list.getByRole("listitem").last();
      if ((await row.getByRole("button", { name: "Delete" }).count()) === 0) {
        await row.locator("button[aria-expanded]").click();
      }
      await row.getByRole("button", { name: "Delete" }).click();
      await page
        .getByRole("dialog", { name: "Delete Untitled piece?" })
        .getByRole("button", { name: "Delete it" })
        .click();
    }

    await publish(page);

    // Tidy up: the category and the two pages go, and the site is published as before.
    await page.goto(piecesUrl());
    await page.getByRole("button", { name: new RegExp(`^${category}`) }).click();
    await page.getByRole("button", { name: `Delete ${category}`, exact: true }).click();
    await page
      .getByRole("dialog", { name: `Delete ${category}?` })
      .getByRole("button", { name: "Delete the category" })
      .click();
    await expect(page.getByRole("button", { name: `Move ${category} up` })).toHaveCount(0);
    await deletePageIfThere(page, "work", "Work");
    await deletePageIfThere(page, "classes", "Classes");
    await publish(page);
  });
});

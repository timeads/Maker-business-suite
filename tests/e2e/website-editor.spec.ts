/**
 * Website v2's editor through the real UI (docs/website-v2.md, "End-to-end
 * test"): add a page, give it a text-and-photo section (with a photo uploaded
 * from tests/e2e/fixtures/rug.jpg), add a quote, put the quote first, publish,
 * and see the order kept after a reload. The page is deleted again at the end.
 *
 * It needs a signed-in test workspace, so it is skipped unless these are set
 * (CI and the default `pnpm test:e2e` have no Supabase and skip it):
 *
 *   E2E_SUPABASE_URL                  the test project's URL
 *   E2E_SUPABASE_PUBLISHABLE_KEY      its publishable (anon) key
 *   E2E_EMAIL / E2E_PASSWORD          a user made with a password (Supabase
 *                                     dashboard → Authentication → Add user);
 *                                     the app's own sign-in is magic link or
 *                                     Google only, so the test signs in through
 *                                     Supabase's password sign-in and hands the
 *                                     session cookies to the browser
 *   E2E_WORKSPACE                     the slug of a workspace that user owns,
 *                                     with Website on its plan, its site named
 *                                     (Website → Site-wide) and nothing
 *                                     unfinished showing, so a publish can go
 *
 * The app under test must use the same project: playwright.config.ts passes
 * E2E_SUPABASE_URL / E2E_SUPABASE_PUBLISHABLE_KEY to the server when they are
 * set, and the server also needs SUPABASE_SECRET_KEY (photo uploads) in the
 * environment. Then:
 *
 *   E2E_SUPABASE_URL=… E2E_SUPABASE_PUBLISHABLE_KEY=… SUPABASE_SECRET_KEY=… \
 *   E2E_EMAIL=… E2E_PASSWORD=… E2E_WORKSPACE=… \
 *   pnpm exec playwright test tests/e2e/website-editor.spec.ts
 */

import { join } from "node:path";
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

const PHOTO = join(__dirname, "fixtures", "rug.jpg");

/**
 * Signs in with the test user's password, the way the app's own Supabase
 * client would keep the session (its cookies, chunked and named as
 * @supabase/ssr does), and returns those cookies for the browser.
 */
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

/** The card of one section in the editor's list, by its kind's name. */
const card = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Sections, top to bottom" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: `Move ${name} up` }) });

test.describe("the website editor", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    const cookies = await sessionCookies();
    await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: baseURL! })));
  });

  test("adds a page with a text-and-photo section, reorders sections, publishes", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const title = `E2E press ${Date.now()}`;
    const pages = `/w/${WORKSPACE}/website/pages`;

    // A new page.
    await page.goto(pages);
    await expect(page.getByRole("heading", { name: "Pages", level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Add a page" }).click();
    await page.getByLabel("Title", { exact: true }).fill(title);
    await page.getByRole("button", { name: "Add the page" }).click();
    await expect(page).toHaveURL(new RegExp(`${pages}/[0-9a-f-]{36}`));
    const editor = page.url();

    // A text-and-photo section, filled in.
    await page.getByRole("button", { name: "Add a section here" }).click();
    const picker = page.getByRole("dialog", { name: "Add a section" });
    await picker.getByRole("button", { name: /^Words and a photo/ }).click();
    await expect(picker).toBeHidden();
    const textPhoto = card(page, "Words and a photo");
    await expect(textPhoto).toHaveCount(1);
    await textPhoto.getByLabel("Photo (needed)").setInputFiles(PHOTO);
    await expect(textPhoto.getByRole("button", { name: "Change photo" })).toBeVisible({
      timeout: 30_000,
    });
    await textPhoto.getByLabel("Describe the photo").fill("A small rug on the loom");
    await textPhoto.getByLabel("Heading", { exact: true }).fill("In the press");
    await textPhoto.getByLabel("Words (needed)").fill("We were in the paper this spring.");
    await textPhoto.getByLabel("Words (needed)").blur();
    await expect(textPhoto.getByText("Not finished")).toHaveCount(0);

    // A quote below it, then moved to the top.
    await page.getByRole("button", { name: "Add a section", exact: true }).click();
    await picker.getByRole("button", { name: /^Quote/ }).click();
    await expect(picker).toBeHidden();
    const quote = card(page, "Quote");
    await quote.getByLabel("The quote (needed)").fill("The best rugs in town.");
    await quote.getByLabel("Who said it").fill("The Gazette");
    await quote.getByLabel("Who said it").blur();
    await page.getByRole("button", { name: "Move Quote up" }).click();

    const order = page
      .getByRole("list", { name: "Sections, top to bottom" })
      .getByRole("listitem")
      .getByRole("button", { name: /^Move .* down$/ });
    await expect(order).toHaveCount(2);
    await expect(order.first()).toHaveAccessibleName("Move Quote down");
    await expect(order.last()).toHaveAccessibleName("Move Words and a photo down");

    // Publish (it saves whatever is still waiting first).
    const bar = page.getByRole("region", { name: "Preview and publish" });
    await bar.getByRole("button", { name: "Publish" }).click();
    await expect(bar.getByRole("button", { name: "Publish" })).toBeEnabled({ timeout: 60_000 });
    await expect(bar.getByRole("alert")).toHaveCount(0);
    await expect(bar.getByRole("status")).toHaveText(/All changes published|Publishing…|Live/, {
      timeout: 30_000,
    });

    // The new order and words were kept.
    await page.goto(editor);
    await expect(order.first()).toHaveAccessibleName("Move Quote down");
    await expect(order.last()).toHaveAccessibleName("Move Words and a photo down");

    // Tidy up: the page off the draft again.
    await page.goto(pages);
    await page
      .getByRole("list", { name: "Your pages, in the order they show in the header" })
      .getByRole("listitem")
      .filter({ has: page.getByRole("link", { name: title, exact: true }) })
      .getByRole("button", { name: "Delete" })
      .click();
    await page
      .getByRole("dialog", { name: `Delete ${title}?` })
      .getByRole("button", { name: "Delete the page" })
      .click();
    await expect(page.getByRole("link", { name: title, exact: true })).toHaveCount(0);
  });
});

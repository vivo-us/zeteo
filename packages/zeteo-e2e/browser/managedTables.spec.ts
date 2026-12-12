import { expect, test, type Locator, type Page } from "@playwright/test";
import { CLIENTS, stack } from "../support/stack.js";
import { expectJson } from "../support/http.js";
import {
  ADMIN_EMAIL,
  ensurePeople,
  expectCleanRun,
  submitTereoSignIn,
  watch,
} from "./support.js";
import { signIn } from "../support/oauth.js";

// Managed tables in a real browser: an upload source is made from a small
// CSV, a managed table is designed on its page (a text key the writer
// supplies, a status limited to three values), a column is added, and the
// owner then writes rows over REST with the write grant the table came with.
// Needs MANAGED_WRITER_URL on the zeteo container (the writer role of
// docker/postgres/managed-writer.sql), as well as UPLOADS_READER_URL.

/** Opens one of kosmeo's search fields and picks the option with this text. */
const choose = async (page: Page, field: Locator, option: string) => {
  await field.click();
  await page
    .locator(".k-search-list-option", { hasText: option })
    .first()
    .click();
};

test("a managed table is designed in the UI and written to over REST", async ({
  browser,
  baseURL,
}) => {
  await ensurePeople();
  const slug = `managed-${Date.now().toString(36)}`;

  // Tall, so the designer's dropdown lists open inside the viewport.
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 1600 },
  });
  const seen = watch(context);
  const page = await context.newPage();

  // A source to hold the table: made from a one-row file, as an owner does.
  await page.goto("/my/data/new");
  await page.getByRole("button", { name: "Sign in" }).click();
  await submitTereoSignIn(page, ADMIN_EMAIL);
  await page.getByRole("button", { name: /Upload a file/ }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "seed.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Name\nseed\n"),
  });
  await expect(page.getByRole("heading", { name: "seed" })).toBeVisible();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(slug);
  await page.getByRole("textbox", { name: "Slug" }).fill(slug);
  await page.getByRole("button", { name: "Create source" }).click();
  await expect(page).toHaveURL(/\/sources\/[0-9a-f-]{36}$/);

  // The designer: a name, two columns and a key.
  await page.getByRole("button", { name: "New table" }).click();
  await expect(page.getByRole("heading", { name: "New table" })).toBeVisible();
  await page.getByRole("textbox", { name: "Name" }).first().fill("deals");

  const first = page.getByRole("group", { name: "Column 1" });
  await first.getByRole("textbox", { name: "Name" }).fill("ref");
  await page.getByRole("button", { name: "Add column" }).click();
  const second = page.getByRole("group", { name: "Column 2" });
  await second.getByRole("textbox", { name: "Name" }).fill("status");
  await second
    .getByRole("textbox", { name: /Allowed values/ })
    .fill("open\nwon\nlost");

  // A system column name is refused in the page, before zeteo is asked.
  await first.getByRole("textbox", { name: "Name" }).fill("version");
  await page.getByRole("button", { name: "Create table" }).click();
  await expect(page.getByText(/version is a system column/)).toBeVisible();
  await first.getByRole("textbox", { name: "Name" }).fill("ref");

  await choose(page, page.getByLabel("Primary key"), "ref");
  await page.getByRole("button", { name: "Create table" }).click();
  await expect(page).toHaveURL(/\/tables\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "deals" })).toBeVisible();
  await expect(page.getByText(/Rows are addressed by/)).toContainText("ref");
  for (const value of ["open", "won", "lost"]) {
    await expect(page.getByText(value, { exact: true }).first()).toBeVisible();
  }

  // A column is added from the table's page.
  await page.getByRole("button", { name: "Add column" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name" }).fill("amount");
  await choose(page, dialog.getByLabel("Type"), "Number");
  await dialog.getByRole("button", { name: "Add column" }).click();
  await expect(
    page.getByRole("cell", { name: "amount" }).first()
  ).toBeVisible();

  // The owner's grant is a write grant: rows go in over REST.
  const tableId = page.url().match(/tables\/([0-9a-f-]{36})$/)![1]!;
  const sourceId = page.url().match(/sources\/([0-9a-f-]{36})\//)![1]!;
  const token = await signIn({
    client: CLIENTS.web,
    email: ADMIN_EMAIL,
    clientSecret: stack.webClientSecret,
  });
  const rows = `${stack.zeteoUrl}/v1/sources/${sourceId}/tables/${tableId}/rows`;
  const inserted = await expectJson(201, "POST", rows, {
    token,
    body: { row: { ref: "d1", status: "open", amount: 12.5 } },
  });
  expect(inserted.row.ref).toBe("d1");
  const refused = await expectJson(422, "POST", rows, {
    token,
    body: { row: { ref: "d2", status: "bogus" } },
  });
  expect(refused.error).toBe("enum_violation");

  await context.close();
  expectCleanRun(seen);
});

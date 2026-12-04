// Registers the demo database as Zeteo's "Adventure Works" source and grants
// its tables to the admin. Run by `local-instance/start.sh --demo` once the
// instance is up; does nothing when the source already exists.
//
// It signs in as the setup client (`local-instance-setup`, provisioned in Tereo
// with the role zeteo_admin) by client credentials. Settings come from the
// environment: TEREO_URL, ZETEO_URL, SETUP_CLIENT_SECRET, DEMO_READER_PASSWORD
// and ADMIN_EMAIL.

const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const TEREO = env("TEREO_URL");
const ZETEO = env("ZETEO_URL");
const SLUG = "adventure-works";
const SCHEMAS = [
  "humanresources",
  "person",
  "production",
  "purchasing",
  "sales",
];

const fail = async (what, res) => {
  const body = await res.text();
  throw new Error(`${what}: ${res.status} ${body.slice(0, 500)}`);
};

const tokenRes = await fetch(`${TEREO}/oauth/token`, {
  method: "POST",
  headers: {
    "Content-Type": "application/x-www-form-urlencoded",
    Authorization: `Basic ${Buffer.from(`local-instance-setup:${env("SETUP_CLIENT_SECRET")}`).toString("base64")}`,
  },
  body: new URLSearchParams({ grant_type: "client_credentials" }),
});
if (!tokenRes.ok) await fail("signing in as local-instance-setup", tokenRes);
const { access_token: token } = await tokenRes.json();

const api = async (method, path, body) => {
  const res = await fetch(`${ZETEO}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) await fail(`${method} ${path}`, res);
  return res.json();
};

/** Every item of a paged list. */
const all = async (path) => {
  const items = [];
  let cursor;
  do {
    const sep = path.includes("?") ? "&" : "?";
    const page = await api(
      "GET",
      `${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
    );
    items.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
};

const existing = (await all("/v1/sources?filter[type]=postgres")).find(
  (s) => s.slug === SLUG
);
if (existing) {
  console.log(`The source ${SLUG} exists already; nothing to do.`);
  process.exit(0);
}

const adminEmail = env("ADMIN_EMAIL").toLowerCase();
const { data: people } = await api(
  "GET",
  `/v1/principals?filter[type]=user&filter[name]=${encodeURIComponent(adminEmail)}&filter[name_op]=contains&limit=20`
);
const admin = people.find((p) => (p.email ?? "").toLowerCase() === adminEmail);
if (!admin)
  throw new Error(`Zeteo cannot find the admin ${adminEmail} in Tereo`);

const source = await api("POST", "/v1/sources", {
  slug: SLUG,
  name: "Adventure Works",
  description:
    "Microsoft's AdventureWorks sample: a fictional bicycle maker's people, products, " +
    "purchasing and sales, May 2022 to June 2025.",
  type: "postgres",
  settings: {
    host: "demo-db",
    port: 5432,
    database: "adventureworks",
    user: "zeteo_ro",
    password: env("DEMO_READER_PASSWORD"),
    tls: "off",
  },
  schemas: SCHEMAS,
});

const tables = await all(`/v1/sources/${source.id}/tables`);
for (const table of tables) {
  await api("POST", "/v1/grants", {
    principalType: "user",
    principalId: admin.id,
    tableId: table.id,
    allColumns: true,
  });
}
console.log(
  `Registered ${SLUG} with ${tables.length} tables, granted to ${adminEmail}.`
);

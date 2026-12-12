# Your own local Zeteo instance

One command starts a Zeteo you can sign in to and try: Tereo for sign-in, users and groups, Zeteo
with its admin UI, uploads and MCP, all in Docker on your machine. Your data stays between restarts.
Use it to try Zeteo, not as a deployment: Tereo runs in development mode over plain http, and
nothing is published beyond `127.0.0.1`.

(The root `docker-compose.yml` and `npm run dev` run Zeteo against the test Tereo, with no admin
UI: they're for working on Zeteo's code. See the main [README](../README.md#develop).)

## What you need

- Docker: [Docker Desktop](https://www.docker.com/products/docker-desktop/) or
  [OrbStack](https://orbstack.dev), running. About 2 GB free disk for the images (3 GB with
  `--demo`).
- git, `openssl` and `curl` (macOS has all three).
- [nvm](https://github.com/nvm-sh/nvm), which installs the Node version in the repo's `.nvmrc`
  under [Start it](#start-it). Install it with
  `curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash`, then open a
  new terminal so `nvm` is found. On a Mac without a `~/.zshrc`, run `touch ~/.zshrc` first, or nvm
  can't add itself to your shell. No `npm install` needed.
- Ports 4001 (Tereo) and 4201 (Zeteo) free, or others you choose (below).

### On Windows: WSL2

On Windows, run the instance inside WSL2 (Linux on Windows), with Docker Desktop and your browser
on the Windows side:

1. Install WSL2 with Ubuntu (skip if you have it): in PowerShell **run as administrator**,
   `wsl --install`, then restart Windows when it asks. Open **Ubuntu** from the Start menu; the
   first launch asks you to choose a Linux user name and password.
2. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) on Windows and start
   it. In **Settings → Resources → WSL integration**, turn on **Ubuntu**, then **Apply & restart**.
   An Ubuntu window opened before this doesn't see Docker: close every Ubuntu window and run
   `wsl --shutdown` in PowerShell, then open Ubuntu again.
3. In Ubuntu, install git and curl (Ubuntu already has `openssl`):
   `sudo apt update && sudo apt install -y git curl`. Then install nvm as above, and close Ubuntu
   and open it again so `nvm` is found.
4. Check Docker answers from Ubuntu: `docker version` and `docker compose version` should both
   print a server version. If not, see [Troubleshooting](#troubleshooting).
5. Clone into your Linux home (`cd ~`), not under `/mnt/c`: files on `C:` are slow from WSL, and
   git can give them Windows line ends. Then follow [Start it](#start-it) in Ubuntu.

Open the admin UI in your Windows browser at `http://localhost:4201`: Docker Desktop publishes the
ports to Windows. Claude Code works installed either on Windows or inside Ubuntu: run the
`claude mcp add` line under [Connect Claude over MCP](#connect-claude-over-mcp) where it is; its
sign-in opens in your Windows browser either way. A database elsewhere is covered under
[Connect a database](#connect-a-postgres-or-azure-sql-database), which has a Windows row.

## Start it

```sh
git clone https://github.com/vivo-us/zeteo.git
cd zeteo
nvm install               # installs and uses the Node version in .nvmrc
local-instance/start.sh
```

On a first install, nvm makes that Node your default. If you already had another default, run
`nvm use` in the checkout in each new terminal before `start.sh`.

The first run pulls the released images of Zeteo (`ghcr.io/vivo-us/zeteo:latest`) and Tereo,
starts everything, creates the first admin and prints:

```
  Admin UI   http://localhost:4201
  Sign in    admin@example.com
  Password   Local-…-Pw!
```

Open the admin UI, click **Sign in**, and sign in on Tereo's page with that email and password.
They're also in `local-instance/.env`, with the instance's secrets. The admin can do everything in
Zeteo and in Tereo.

### With demo data

```sh
local-instance/start.sh --demo
```

does the same and adds a source to query straight away: **Adventure Works**, Microsoft's
[AdventureWorks](https://learn.microsoft.com/en-us/sql/samples/adventureworks-install-configure)
sample, a fictional bicycle maker's people, products, purchasing and sales from May 2022 to June
2025 (65 tables and 21 views, about 120,000 order lines). The first `--demo` run downloads Microsoft's data (17 MB) and loads it
into a Postgres of its own, under a minute more on a fast connection. The source is granted to the
admin, one grant per table (86 rows under **Admin → Grants**), so after signing in it's under
**My Zeteo → What I can query**. Try asking Claude
(see [Connect Claude over MCP](#connect-claude-over-mcp)) "what were Adventure Works' sales by
territory in 2024?".

`--demo` is remembered: later runs keep the demo database. It works on an instance made without
it, too. The tables of sample secrets (`person.password`, `sales.creditcard`,
`sales.personcreditcard`) are left out. The data is loaded with
[AdventureWorks-for-Postgres](https://github.com/lorint/AdventureWorks-for-Postgres)'s
`install.sql`, after a TypeScript port of its CSV converter (`demo/convert-csvs.ts`).

### Ports and admin email

Other ports or admin email: set them on the **first** run, for example
`ZETEO_PORT=4301 TEREO_PORT=4302 ADMIN_EMAIL=you@example.com local-instance/start.sh`. Later, edit
the ports in `local-instance/.env` and run `start.sh` again (the email is fixed once the admin
exists).

## Everyday commands

| Command                           | Does                                                                                                                                                                                                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local-instance/start.sh`         | Start, or update: pulls Zeteo's newest release and restarts on the same data. `git pull` first, so the checkout's provisioning matches the release                                                                                                                                                                        |
| `local-instance/start.sh --demo`  | Start and add the Adventure Works demo source ([above](#with-demo-data)); remembered for later runs                                                                                                                                                                                                                       |
| `local-instance/start.sh --build` | The same with Zeteo built from the checkout instead of pulled, for people changing Zeteo's code (a few minutes). The next plain `start.sh` goes back to the release. Combines with `--demo`                                                                                                                               |
| `local-instance/start.sh status`  | The containers, the URLs and the sign-in                                                                                                                                                                                                                                                                                  |
| `local-instance/start.sh logs`    | Follow Zeteo's and Tereo's logs                                                                                                                                                                                                                                                                                           |
| `local-instance/start.sh stop`    | Stop it; the data stays                                                                                                                                                                                                                                                                                                   |
| `local-instance/start.sh reset`   | **Delete** the instance: sources, grants, users, uploads and `local-instance/.env`. It asks you to type `reset` (`reset --yes` skips the question, for scripts). Containers of yours connected to its network are disconnected, not removed. The images stay for the next start. The next `start.sh` makes a new instance |

`local-instance/.env` holds the admin's password and the instance's secrets in plain text, which is
fine for a local instance. Don't commit it (git ignores it) or reuse its values anywhere else.

## Add data

### Upload a file

**My Zeteo → My sources → Add data → Upload a file** takes a CSV or Excel file and makes it a
source you can query and grant like a database. Nothing to configure. Only people allowed to upload
see **My sources**: the admin can; the `Zeteo user` role can't. You own what you upload and can
query it without a grant; others need one.

### Connect a Postgres or Azure SQL database

Zeteo connects only to hosts listed in `SOURCE_ALLOWED_HOSTS` in `local-instance/.env` (empty at
first, so no database can be added). Add the host and run `local-instance/start.sh` again. Then go
to **Admin → Sources → New source**.

- **TLS:** the form defaults to **Required, certificate verified**. A database in a local container
  usually has no TLS: set **TLS** to **Off**, or creating the source fails with "The source could
  not be reached or refused the login". A cloud database usually needs **Required** or verified.
- **Login:** the login you give Zeteo should be read-only. Zeteo refuses a login that can write
  unless you tell it otherwise.

More in [docs/sources.md](../packages/zeteo/docs/sources.md).

Zeteo runs inside Docker, so `localhost` there is Zeteo's own container, not your computer. Where
the database is decides what to list:

| Database                                                          | `SOURCE_ALLOWED_HOSTS`                                                                                     | Host in the form                                                                                                                                                                                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| In the cloud or on your network (`db.example.com`)                | `db.example.com`                                                                                           | `db.example.com`                                                                                                                                                                                                             |
| In a Docker container on your computer (any system)               | its container name, after `docker network connect zeteo-local_default <container>` (again after a `reset`) | the container name, port 5432 inside the container, TLS **Off**                                                                                                                                                              |
| On your Mac, or on Windows (outside WSL), with **Docker Desktop** | `host.docker.internal`                                                                                     | `host.docker.internal`. On Windows, a Postgres usually listens on 127.0.0.1 only and behind Windows Firewall: it needs `listen_addresses = '*'`, a `pg_hba.conf` line for Docker's network and a firewall rule for port 5432 |
| Inside WSL's Ubuntu itself                                        | its address from `hostname -I` (the database must listen on it)                                            | that address                                                                                                                                                                                                                 |
| On your Mac, with **OrbStack**                                    | your Mac's LAN address, such as `192.168.1.20` (the database must listen on it)                            | that address                                                                                                                                                                                                                 |

OrbStack's `host.docker.internal` resolves into `0.0.0.0/8`, which Zeteo always refuses, whatever
the list says. Moving the database into a container (row 2) avoids the question. On Windows with
Docker Desktop, row 3 reaches a database on Windows.

Several entries are comma separated; `*.example.com` and CIDRs like `10.0.0.0/8` work too.

#### Try it with a sample database

To test the database path without a database of your own, start a small Postgres in a container
with one table and a read-only login, and connect it to the instance's network:

```sh
docker run -d --name my-db -e POSTGRES_PASSWORD=owner-password -e POSTGRES_DB=shop postgres:18-alpine
until docker exec my-db pg_isready -h 127.0.0.1 -U postgres -q; do sleep 1; done
docker exec -i my-db psql -U postgres -d shop <<'SQL'
CREATE TABLE orders (id int PRIMARY KEY, customer text, total numeric(10,2), placed_at date);
INSERT INTO orders VALUES (1, 'Ada', 120.50, '2026-11-01'), (2, 'Grace', 75.00, '2026-11-15'), (3, 'Ada', 33.25, '2026-11-20');
CREATE ROLE zeteo_ro LOGIN PASSWORD 'reader-password';
GRANT USAGE ON SCHEMA public TO zeteo_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO zeteo_ro;
SQL
docker network connect zeteo-local_default my-db
```

Then set `SOURCE_ALLOWED_HOSTS=my-db` in `local-instance/.env`, run `local-instance/start.sh`, and
in **Admin → Sources → New source** fill in: name `Shop` (the slug `shop` follows), host `my-db`, port `5432`, database
`shop`, user `zeteo_ro`, password `reader-password`, TLS **Off**, schemas `public`. Grant yourself
`public.orders` (**Admin → Grants**) and the curl example under [Query it](#query-it) works as
written. `docker rm -fv my-db` removes it with its data.

### Let people query

Zeteo shows nobody any data until it's granted:

1. Add people in **Tereo** at `http://localhost:4001`: click **Sign in to Tereo**, then sign in
   with the same admin email and password. Under **Users**, the **+** button adds a user: give
   them a **password** and send it to them (left blank, they can't sign in: a local instance has
   no email or other sign-in provider). Their page then shows the email as **Unverified** and two-factor
   authentication as **Not Enabled**: neither stops them signing in with that password. On the user's page,
   **Manage Roles** gives them one of Zeteo's roles:
   - **Zeteo user**: query.
   - **Zeteo MCP user**: query and connect an AI.
   - **Zeteo administrator**: manage Zeteo.

   Groups work too.

2. In Zeteo, **Admin → Grants → New grant**: a person or group, a source, a table, its columns.
   Grant yourself as well: the admin can manage everything but sees only the data it's granted.

They then sign in at the admin UI and see what they may query under **My Zeteo → What I can
query**.

## Query it

The admin UI manages sources, grants and dashboards, but has no box to type a query in and run
it. To see data:

- **Ask Claude** over MCP (next section). This is the easiest way: it knows the query language
  and lists what you may query.
- **Dashboards:** **My Zeteo → New saved query** keeps a query (JSON, below) under a name; a
  panel on a dashboard (**Dashboards**) shows it as a table or chart.
- **The API:** `POST /v1/query` with your token. To get the token, open the admin UI with the
  browser's developer tools open, and copy the `Authorization` header of any `/v1` request
  (**Network** tab). Tokens expire: copy a fresh one if a request answers `401`.

  ```sh
  curl -s http://localhost:4201/v1/query \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d '{"source": "shop", "from": "orders", "select": ["id", "total"], "orderBy": [{"id": "asc"}]}'
  ```

  `source` is the source's slug, `from` a table you were granted, by its bare name (`orders`,
  though the Grants page shows `public.orders`); only a name two schemas share takes its schema
  (`schema.table`). Decimals and 64-bit integers come back as strings (`"120.50"`), so no
  precision is lost. The language (filters, joins, aggregates, dates) is in
  [docs/querying.md](../packages/zeteo/docs/querying.md). With `--demo`:

  ```sh
  curl -s http://localhost:4201/v1/query \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d '{"source": "adventure-works", "from": "salesorderheader", "select": ["salesorderid", "orderdate", "totaldue"], "limit": 5}'
  ```

  The answer says `"truncated": true`: there are more rows than the `limit` asked for.

## Connect Claude over MCP

MCP is on, for the login client `zeteo-mcp`. In Claude Code:

```sh
claude mcp add --transport http --client-id zeteo-mcp --callback-port 8765 zeteo-local http://localhost:4201/mcp
```

Then `/mcp` in Claude Code to sign in, as someone with the **Zeteo MCP user** role or the admin. The
callback ports `8765` (Claude Code) and `8766` (`mcp-remote`, for Claude Desktop) are registered
in `local-instance/provisioning/clients.json`. More in [docs/mcp.md](../packages/zeteo/docs/mcp.md).

## Troubleshooting

| Problem                                                                                              | Fix                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start.sh` stops with a port in use                                                                  | Change `ZETEO_PORT` or `TEREO_PORT` in `local-instance/.env` and run it again                                                                                                                                                                                                                                                                        |
| A source fails with `host_not_allowed`                                                               | The host isn't in `SOURCE_ALLOWED_HOSTS`, or it resolves to an address Zeteo always refuses (see the table above). Run `start.sh` after editing `.env`                                                                                                                                                                                               |
| Creating a source says "The source could not be reached or refused the login" (`source_unreachable`) | A local database without TLS: set **TLS** to **Off**. Otherwise Zeteo can't reach it from inside Docker, or the login is wrong: check the host, port, user and password. `local-instance/start.sh logs` shows the database's own error                                                                                                               |
| Tereo answers `Invalid redirect URI` at sign-in                                                      | Open the UI as `http://localhost:<port>`, not `127.0.0.1`: the login client knows only `localhost`                                                                                                                                                                                                                                                   |
| Lost the password                                                                                    | `local-instance/start.sh status` prints it (while the instance runs), and it's in `local-instance/.env`                                                                                                                                                                                                                                              |
| On Windows, `start.sh` stops with "Docker is not running" though Docker Desktop runs                 | Ubuntu was started before WSL integration was turned on. Close every Ubuntu window, run `wsl --shutdown` in PowerShell and open Ubuntu again. Still failing: check Docker Desktop's **Settings → Resources → WSL integration** has your Ubuntu on (the name `wsl -l -v` shows, which must say version `2`), and `start.sh` prints Docker's own error |
| Something's off and you don't need the data                                                          | `local-instance/start.sh reset`, then `local-instance/start.sh`                                                                                                                                                                                                                                                                                      |

## What's inside

`docker-compose.yml` (project `zeteo-local`): Tereo (`ghcr.io/vivo-us/tereo:0.9.2`, or
`TEREO_IMAGE`, and `ghcr.io/vivo-us/tereo-migrate:0.9.2`, or `TEREO_MIGRATE_IMAGE`, for its migrations) with its Postgres and Redis, provisioned with Zeteo's
`packages/zeteo/tereo-provisioning.json` and this folder's `provisioning/clients.json` (the admin
UI's login client `zeteo-ui`, which `start.sh` points at your Zeteo port, and `zeteo-mcp`); Zeteo
(`ghcr.io/vivo-us/zeteo:latest`, which each release moves; `zeteo:local-instance` with `--build`;
or `ZETEO_IMAGE`, such as a pinned `ghcr.io/vivo-us/zeteo:0.2.1`, with `ZETEO_MIGRATE_IMAGE` the same release of `ghcr.io/vivo-us/zeteo-migrate`) in production mode with its Postgres, Redis and
the uploads reader and managed tables writer roles. With `--demo`, `demo-db` (compose profile `demo`, image
`zeteo-local-demo-db` built from `demo/`): Postgres with AdventureWorks, loaded on its first start
by `demo/init.sh`, and a read-only login (`demo/reader.sql`); `demo/register.mjs` then registers it
in Zeteo as the setup client `local-instance-setup` (`provisioning/setup.json`, role
`zeteo_admin`). Named volumes hold the databases and Tereo's files. `start.sh` writes `.env`
(git-ignored) on the first run, adds keys newer versions need, and writes `.run/clients.json` on
every run.

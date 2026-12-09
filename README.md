# ConfigForge

> **Fast, 100% client-side configuration generators and calculators for backend & DevOps engineers.**
>
> Live site: **[https://configforge.dev](https://configforge.dev)** — Zero login, zero telemetry, and **your configs never leave your browser**.

ConfigForge replaces stale forum threads and brittle hand-written config syntax with instant, browser-native utilities backed by real production guardrails and automated unit tests.

[![SQLite PRAGMA Config Generator on ConfigForge](.github/assets/sqlite-pragma-dark.png)](https://configforge.dev/tools/sqlite-pragma-config-generator)

---

## Live Tools

| Tool | Live URL | What It Does |
| :--- | :--- | :--- |
| **SQLite PRAGMA Config Generator** | [configforge.dev/tools/sqlite-pragma-config-generator](https://configforge.dev/tools/sqlite-pragma-config-generator) | Tunes `journal_mode=WAL`, `synchronous`, `busy_timeout`, `cache_size`, `mmap_size`, and `journal_size_limit` by RAM, storage, and concurrency. Exports Raw SQL, Node.js (`better-sqlite3`), Bun (`bun:sqlite`), Python, Go (`modernc/sqlite`), and Rails 8 `database.yml`. |
| **Docker Compose to Podman Quadlet Converter** | [configforge.dev/tools/docker-compose-to-podman-quadlet](https://configforge.dev/tools/docker-compose-to-podman-quadlet) | Parses `docker-compose.yml` in the browser and generates rootless/rootful `.container`, `.network`, `.volume`, and `.pod` systemd Quadlet units with one-click `.zip` export and `systemctl` activation commands. |
| **Postgres Connection Pool Size Calculator** | [configforge.dev/tools/postgres-connection-pool-calculator](https://configforge.dev/tools/postgres-connection-pool-calculator) | Sizes `max_connections`, per-instance app pools, and PgBouncer `default_pool_size` using the HikariCP CPU formula and per-connection RAM budget. Outputs `pgbouncer.ini`, Prisma, HikariCP, SQLAlchemy, `node-postgres`, and `postgresql.conf`. |
| **Cron to Systemd Timer Converter** | [configforge.dev/tools/cron-to-systemd-timer](https://configforge.dev/tools/cron-to-systemd-timer) | Translates 5-field Crontab expressions and `@reboot`/macros to systemd `OnCalendar=` syntax (preserving Vixie Cron day-of-month/day-of-week OR semantics), previews the next 5 trigger times, and exports paired `.timer` + `.service` units as a `.zip`. |
| **Nginx to Caddyfile Converter** | [configforge.dev/tools/nginx-to-caddyfile-converter](https://configforge.dev/tools/nginx-to-caddyfile-converter) | Converts Nginx `server`, `upstream`, `location`, reverse proxy, static SPA, and PHP-FPM configs into clean Caddy v2 Caddyfiles while automatically stripping redundant SSL/Certbot and WebSocket boilerplate. |

---

## More Screenshots

### Docker Compose to Podman Quadlet Converter (Light Mode)

[![Docker Compose to Podman Quadlet Converter](.github/assets/podman-quadlet-light.png)](https://configforge.dev/tools/docker-compose-to-podman-quadlet)

### Nginx to Caddyfile Converter (Dark Mode)

[![Nginx to Caddyfile Converter](.github/assets/nginx-caddyfile-dark.png)](https://configforge.dev/tools/nginx-to-caddyfile-converter)

---

## Why ConfigForge?

- **100% Client-Side & Private**: Every YAML parser, Nginx lexer, cron evaluator, and ZIP archiver runs locally in vanilla ES modules — no server uploads, no cookies, no accounts.
- **Zero-Bloat Architecture**: Pre-rendered static HTML, modular vanilla JS, and instant-paint CSS with dark & light themes for near-instant load times.
- **Production Guardrails Built In**:
  - Warns against SQLite WAL mode on NFS/network storage and recommends `BEGIN IMMEDIATE` under high write concurrency.
  - Preserves Nginx trailing-slash prefix stripping (`handle_path` vs `handle`) when converting to Caddyfile.
  - Preserves Vixie Cron `DOM + DOW` OR semantics with dual `OnCalendar=` entries in systemd timers.
  - Models PostgreSQL backend memory overhead (~9.5 MB/connection) to flag OOM and connection saturation risks early.

---

## Local Development

Requires **Node.js >= 20**. Zero runtime dependencies are needed to build, test, or preview locally.

```bash
# Run all unit & SEO build tests
npm test

# Build the static site into ./dist
npm run build

# Start the local preview server on http://127.0.0.1:4173
npm run dev
```

### Project Structure

```text
src/
  index.html                                  # Tools hub homepage
  404.html                                    # Custom 404 page
  _headers                                    # Security & caching headers
  assets/
    css/styles.css                            # Dark & light theme design system
    js/
      sqlite-engine.js / sqlite-tool-ui.js    # SQLite PRAGMA engine & UI
      quadlet-engine.js / quadlet-tool-ui.js  # Pure-JS YAML parser & Quadlet generator
      postgres-engine.js / postgres-tool-ui.js# Postgres pool sizing engine & UI
      cron-engine.js / cron-tool-ui.js        # Cron parser, next-5-runs & systemd generator
      nginx-engine.js / nginx-tool-ui.js      # Nginx lexer/AST parser & Caddyfile emitter
      zip-builder.js                          # Pure-JS uncompressed ZIP archiver
  tools/<slug>/index.html                     # Pre-rendered SEO tool pages
scripts/
  build.mjs                                   # Static build, asset hashing & sitemap generator
  configure-domain.mjs                        # Domain & Cloudflare route helper
  dev-server.mjs                              # Local preview server
tests/                                        # Node built-in test runner suite (24 tests)
```

---

## Deploying to Cloudflare Workers Static Assets

The repository includes a ready-to-use `wrangler.jsonc` configured for Cloudflare Workers Static Assets:

```bash
# Configure your domain & rebuild ./dist
node scripts/configure-domain.mjs yourdomain.dev ConfigForge

# Deploy with Wrangler
npx wrangler deploy
```

---

## Contributing & Feedback

Found an edge case in the Nginx parser, Podman Quadlet mapping, Cron `OnCalendar=` translation, or SQLite/Postgres formulas? Open an issue or submit a pull request with a unit test in `tests/`.

## License

MIT

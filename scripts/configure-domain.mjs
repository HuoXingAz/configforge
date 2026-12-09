import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from './build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'site.config.json');
const WRANGLER_PATH = path.join(ROOT, 'wrangler.jsonc');

const rawDomain = process.argv[2];
const optionalSiteName = process.argv[3];

if (!rawDomain) {
  console.error('Usage: node scripts/configure-domain.mjs <domain-or-url> [SiteName]');
  console.error('Example: node scripts/configure-domain.mjs devconfig.io DevConfig');
  process.exit(1);
}

const cleanHost = rawDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
const siteUrl = `https://${cleanHost}`;

const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
config.siteUrl = siteUrl;
if (optionalSiteName) {
  config.siteName = optionalSiteName;
}
config.lastModified = new Date().toISOString().slice(0, 10);
await fs.writeFile(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n', 'utf8');

// Update wrangler.jsonc with Cloudflare custom domain route
const wrangler = JSON.parse(await fs.readFile(WRANGLER_PATH, 'utf8'));
wrangler.routes = [{ pattern: cleanHost, custom_domain: true }];
await fs.writeFile(WRANGLER_PATH, JSON.stringify(wrangler, null, 2) + '\n', 'utf8');

console.log(`Updated siteUrl -> ${siteUrl} and configured Cloudflare custom_domain route -> ${cleanHost}`);
await buildSite();

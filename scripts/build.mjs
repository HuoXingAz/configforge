import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');
const CONFIG_PATH = path.join(ROOT, 'site.config.json');

function stripTrailingSlash(url) {
  return url.replace(/\/+$/, '');
}

async function computeAssetHashes(srcDir) {
  const hashes = {};
  const walk = async (dir) => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.name.endsWith('.css') || entry.name.endsWith('.js')) {
        const buf = await fs.readFile(full);
        const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
        const rel = '/' + path.relative(srcDir, full).replaceAll('\\', '/');
        hashes[rel] = hash;
      }
    }
  };
  await walk(path.join(srcDir, 'assets'));
  return hashes;
}

async function copyAndProcess(srcDir, distDir, replacements, assetHashes) {
  await fs.mkdir(distDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(distDir, entry.name);

    if (entry.isDirectory()) {
      await copyAndProcess(srcPath, destPath, replacements, assetHashes);
    } else if (entry.name.endsWith('.html')) {
      let content = await fs.readFile(srcPath, 'utf8');
      for (const [token, value] of Object.entries(replacements)) {
        content = content.replaceAll(token, value);
      }
      for (const [assetPath, hash] of Object.entries(assetHashes)) {
        content = content.replaceAll(`"${assetPath}"`, `"${assetPath}?v=${hash}"`);
        content = content.replaceAll(`'${assetPath}'`, `'${assetPath}?v=${hash}'`);
      }
      await fs.writeFile(destPath, content, 'utf8');
    } else {
      await fs.copyFile(srcPath, destPath);
    }
  }
}

function addAffiliateTokens(replacements, prefix, aff = {}, fallbackName = '') {
  replacements[`{{${prefix}_NAME}}`] = aff.name || fallbackName;
  replacements[`{{${prefix}_URL}}`] = aff.url || '#';
  replacements[`{{${prefix}_BADGE}}`] = aff.badge || 'Recommended';
  replacements[`{{${prefix}_HIGHLIGHT}}`] = aff.highlight || '';
  replacements[`{{${prefix}_CTA}}`] = aff.cta || `Explore ${fallbackName}`;
}

export async function buildSite() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const siteUrl = stripTrailingSlash(config.siteUrl || 'https://example.com');
  const lastmod = config.lastModified || new Date().toISOString().slice(0, 10);

  const affiliates = config.affiliates || {};
  const contact = config.contact || {};
  const replacements = {
    '{{SITE_NAME}}': config.siteName || 'ConfigForge',
    '{{TAGLINE}}': config.tagline || '',
    '{{SITE_URL}}': siteUrl,
    '{{CONTACT_USER}}': contact.emailUser || 'feedback',
    '{{CONTACT_DOMAIN}}': contact.emailDomain || 'configforge.dev',
    '{{GITHUB_ISSUES_URL}}': contact.githubIssuesUrl || 'https://github.com/HuoXingAz/configforge/issues',
  };

  addAffiliateTokens(replacements, 'VULTR_STD', affiliates.vultr_standard, 'Vultr');
  addAffiliateTokens(replacements, 'VULTR_CREDIT', affiliates.vultr_credit, 'Vultr');
  addAffiliateTokens(replacements, 'RAILWAY', affiliates.railway, 'Railway');

  const assetHashes = await computeAssetHashes(SRC_DIR);
  await fs.rm(DIST_DIR, { recursive: true, force: true });
  await copyAndProcess(SRC_DIR, DIST_DIR, replacements, assetHashes);

  // Generate robots.txt
  const robotsTxt = `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
  await fs.writeFile(path.join(DIST_DIR, 'robots.txt'), robotsTxt, 'utf8');

  // Auto-discover all tool directories under src/tools/
  const toolsDir = path.join(SRC_DIR, 'tools');
  const toolDirs = (await fs.readdir(toolsDir, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const liveRoutes = [
    { loc: `${siteUrl}/`, changefreq: 'weekly', priority: '0.8' },
    ...toolDirs.map((slug) => ({
      loc: `${siteUrl}/tools/${slug}`,
      changefreq: 'weekly',
      priority: '1.0',
    })),
  ];

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${liveRoutes
  .map(
    (r) => `  <url>
    <loc>${r.loc}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${r.changefreq}</changefreq>
    <priority>${r.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;
  await fs.writeFile(path.join(DIST_DIR, 'sitemap.xml'), sitemapXml, 'utf8');

  console.log(`Built static site to ${DIST_DIR} (${liveRoutes.length} routes, siteUrl: ${siteUrl})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildSite().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildSite } from '../scripts/build.mjs';

const DIST_DIR = path.resolve('dist');

const EXPECTED_TOOLS = [
  {
    slug: 'sqlite-pragma-config-generator',
    h1: 'SQLite PRAGMA Config Generator',
  },
  {
    slug: 'docker-compose-to-podman-quadlet',
    h1: 'Docker Compose to Podman Quadlet Converter',
  },
  {
    slug: 'postgres-connection-pool-calculator',
    h1: 'Postgres Connection Pool Size Calculator',
  },
  {
    slug: 'cron-to-systemd-timer',
    h1: 'Cron to Systemd Timer Converter',
  },
  {
    slug: 'nginx-to-caddyfile-converter',
    h1: 'Nginx to Caddyfile Converter',
  },
];

test('buildSite outputs all 5 SEO tool pages with valid JSON-LD, privacy badge, and sitemap', async () => {
  await buildSite();

  const homeHtml = await fs.readFile(path.join(DIST_DIR, 'index.html'), 'utf8');
  const sitemapXml = await fs.readFile(path.join(DIST_DIR, 'sitemap.xml'), 'utf8');
  const robotsTxt = await fs.readFile(path.join(DIST_DIR, 'robots.txt'), 'utf8');

  assert.doesNotMatch(homeHtml, /\{\{[A-Z0-9_]+\}\}/, 'Home page should have no unreplaced tokens');
  assert.match(robotsTxt, /Sitemap: https?:\/\/.+\/sitemap\.xml/);

  const decodeEntities = (s) => s.replaceAll('&amp;', '&');
  const assertMetaLengths = (html, label) => {
    const title = decodeEntities((html.match(/<title>([^<]+)<\/title>/) || [])[1] || '');
    const desc = decodeEntities(
      (html.match(/<meta name="description" content="([^"]+)"/) || [])[1] || ''
    );
    assert.ok(
      title.length >= 25 && title.length <= 65,
      `${label} title length ${title.length} out of 25..65 range: "${title}"`
    );
    assert.ok(
      desc.length >= 110 && desc.length <= 158,
      `${label} description length ${desc.length} out of 110..158 range: "${desc}"`
    );
  };

  assertMetaLengths(homeHtml, 'home');

  for (const tool of EXPECTED_TOOLS) {
    const html = await fs.readFile(
      path.join(DIST_DIR, 'tools', tool.slug, 'index.html'),
      'utf8'
    );

    assertMetaLengths(html, tool.slug);

    assert.doesNotMatch(html, /\{\{[A-Z0-9_]+\}\}/, `${tool.slug} should have no unreplaced tokens`);
    assert.doesNotMatch(html, /YOUR_[A-Z_]+/, `${tool.slug} should have no placeholder affiliate URLs`);
    assert.doesNotMatch(html, /mailto:feedback@configforge\.dev/i, `${tool.slug} should obfuscate feedback email`);
    assert.match(html, /data-contact-email data-u="feedback" data-d="configforge\.dev"/, `${tool.slug} should include contact email hook`);
    assert.match(html, /github\.com\/HuoXingAz\/configforge\/issues/, `${tool.slug} should include GitHub Issues link`);
    assert.match(html, new RegExp(`<h1>${tool.h1}</h1>`), `${tool.slug} should have exact H1`);
    assert.match(html, new RegExp(`<title>${tool.h1}`), `${tool.slug} should have exact Title`);
    assert.match(html, /100% Client-Side/, `${tool.slug} should show client-side badge`);
    assert.match(html, /configs never leave your browser/i, `${tool.slug} should show privacy promise`);
    assert.match(html, /rel="sponsored noopener noreferrer"/, `${tool.slug} should have compliant affiliate links`);
    assert.match(sitemapXml, new RegExp(`/tools/${tool.slug}</loc>`), `sitemap should include ${tool.slug}`);
    assert.match(homeHtml, new RegExp(`/tools/${tool.slug}`), `home page should link to ${tool.slug}`);

    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, `${tool.slug} should contain JSON-LD`);
    const jsonLd = JSON.parse(ldMatch[1]);
    const types = jsonLd['@graph'].map((node) => node['@type']);
    assert.ok(types.includes('SoftwareApplication'), `${tool.slug} JSON-LD missing SoftwareApplication`);
    assert.ok(types.includes('FAQPage'), `${tool.slug} JSON-LD missing FAQPage`);
    assert.ok(types.includes('BreadcrumbList'), `${tool.slug} JSON-LD missing BreadcrumbList`);
  }
});

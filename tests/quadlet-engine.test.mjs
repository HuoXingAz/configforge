import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPOSE_EXAMPLES, convertComposeToQuadlet, parseSimpleYaml } from '../src/assets/js/quadlet-engine.js';
import { buildZipBytes } from '../src/assets/js/zip-builder.js';

test('parseSimpleYaml parses multi-service docker-compose with flow arrays and nested maps', () => {
  const parsed = parseSimpleYaml(COMPOSE_EXAMPLES['web-postgres-redis'].yaml);
  assert.ok(parsed.services.web);
  assert.ok(parsed.services.db);
  assert.equal(parsed.services.web.ports[0], '8080:3000');
  assert.equal(parsed.services.db.environment.POSTGRES_USER, 'app');
  assert.deepEqual(parsed.services.cache.command, ['redis-server', '--appendonly', 'yes']);
});

test('convertComposeToQuadlet generates .container, .network, and .volume files', () => {
  const res = convertComposeToQuadlet(COMPOSE_EXAMPLES['web-postgres-redis'].yaml, {
    scope: 'rootless',
    autoUpdate: true,
  });

  assert.equal(res.ok, true);
  assert.equal(res.stats.containers, 3);
  assert.equal(res.stats.networks, 1);
  assert.equal(res.stats.volumes, 2);

  const webFile = res.files.find((f) => f.name === 'web.container');
  assert.ok(webFile);
  assert.match(webFile.content, /Image=ghcr\.io\/acme\/webapp:latest/);
  assert.match(webFile.content, /PublishPort=8080:3000/);
  assert.match(webFile.content, /Network=backend\.network/);
  assert.match(webFile.content, /After=db\.service/);
  assert.match(webFile.content, /AutoUpdate=registry/);
  assert.match(webFile.content, /WantedBy=default\.target/);

  const dbFile = res.files.find((f) => f.name === 'db.container');
  assert.match(dbFile.content, /Volume=pgdata\.volume:\/var\/lib\/postgresql\/data/);
  assert.match(dbFile.content, /HealthCmd=pg_isready -U app -d appdb/);
  assert.match(res.commands, /loginctl enable-linger \$USER/);
});

test('Pod mode groups containers into .pod and hoists PublishPort', () => {
  const res = convertComposeToQuadlet(COMPOSE_EXAMPLES['caddy-proxy'].yaml, {
    usePod: true,
    selinuxRelabel: true,
    scope: 'rootful',
  });
  assert.equal(res.ok, true);
  const podFile = res.files.find((f) => f.name.endsWith('.pod'));
  const caddyFile = res.files.find((f) => f.name === 'caddy.container');
  assert.ok(podFile);
  assert.match(podFile.content, /PublishPort=443:443/);
  assert.match(caddyFile.content, /Pod=app-stack\.pod/);
  assert.match(caddyFile.content, /\/etc\/caddy\/Caddyfile:ro,Z/);
  assert.match(caddyFile.content, /WantedBy=multi-user\.target/);
});

test('buildZipBytes creates a valid ZIP binary with PK header and EOCD signature', () => {
  const res = convertComposeToQuadlet(COMPOSE_EXAMPLES.wordpress.yaml);
  const zip = buildZipBytes(res.files);
  // PK\x03\x04 local file header signature
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
  // PK\x05\x06 EOCD signature near end
  assert.equal(zip[zip.length - 22], 0x50);
  assert.equal(zip[zip.length - 21], 0x4b);
  assert.equal(zip[zip.length - 20], 0x05);
  assert.equal(zip[zip.length - 19], 0x06);
});

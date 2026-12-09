import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PG_PRESETS,
  PG_OUTPUT_FORMATS,
  calculatePostgresPool,
  renderPgFormat,
} from '../src/assets/js/postgres-engine.js';

test('SaaS preset with PgBouncer transaction mode sizes pool cleanly', () => {
  const res = calculatePostgresPool(PG_PRESETS.saas.config);
  assert.ok(res.metrics.recommendedMaxConnections >= 50);
  assert.ok(res.metrics.pgbouncerDefaultPoolSize >= 15);
  assert.ok(res.metrics.pgbouncerMaxClientConn >= 200);
  assert.equal(res.highConnectionRisk, false);
});

test('Direct mode with 80 serverless instances on small DB triggers highConnectionRisk danger warning', () => {
  const res = calculatePostgresPool({
    cpuCores: 2,
    ramGb: 2,
    storage: 'ssd',
    hosting: 'managed',
    appInstances: 80,
    workersPerInstance: 4,
    poolerMode: 'direct',
  });
  assert.equal(res.highConnectionRisk, true);
  assert.ok(res.warnings.some((w) => w.level === 'danger'));
});

test('all 6 Postgres output formats render valid configs', () => {
  const res = calculatePostgresPool(PG_PRESETS.serverless.config);
  for (const fmt of PG_OUTPUT_FORMATS) {
    const { code } = renderPgFormat(fmt.id, res);
    assert.ok(code.length > 60, `${fmt.id} should produce meaningful output`);
  }
  const prisma = renderPgFormat('prisma', res).code;
  assert.match(prisma, /pgbouncer=true/);
  assert.match(prisma, /connection_limit=/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESETS,
  computePragmas,
  renderFormat,
  serializeToQuery,
  parseFromQuery,
  OUTPUT_FORMATS,
} from '../src/assets/js/sqlite-engine.js';

test('default web-app preset produces WAL, NORMAL, foreign_keys ON, negative cache_size', () => {
  const result = computePragmas(PRESETS['web-app'].config);
  const byName = Object.fromEntries(result.pragmas.map((p) => [p.name, p.value]));

  assert.equal(byName.journal_mode, 'WAL');
  assert.equal(byName.synchronous, 'NORMAL');
  assert.equal(byName.busy_timeout, 5000);
  assert.equal(byName.foreign_keys, 'ON');
  assert.equal(byName.temp_store, 'MEMORY');
  assert.ok(byName.cache_size < 0, 'cache_size should be negative (KiB)');
  assert.ok(byName.mmap_size > 0, 'mmap_size should be positive on NVMe with 1024 MB RAM');
  assert.equal(byName.wal_autocheckpoint, 1000);
  assert.equal(result.warnings.length, 0);
});

test('network / NFS storage disables WAL and mmap_size and emits danger warning', () => {
  const result = computePragmas({
    ramMb: 2048,
    storage: 'network',
    concurrency: 'medium',
    durability: 'normal',
  });
  const byName = Object.fromEntries(result.pragmas.map((p) => [p.name, p.value]));

  assert.equal(byName.journal_mode, 'DELETE');
  assert.equal(byName.synchronous, 'FULL');
  assert.equal(byName.mmap_size, 0);
  assert.equal(byName.wal_autocheckpoint, undefined);
  assert.ok(result.warnings.some((w) => w.level === 'danger' && /NFS/i.test(w.title)));
});

test('synchronous OFF emits corruption danger warning', () => {
  const result = computePragmas({
    ramMb: 4096,
    storage: 'nvme',
    durability: 'off',
  });
  assert.ok(result.warnings.some((w) => w.level === 'danger' && /synchronous = OFF/i.test(w.title)));
});

test('low RAM (128 MB) uses FILE temp_store and disables mmap_size', () => {
  const result = computePragmas({
    ramMb: 128,
    storage: 'nvme',
    concurrency: 'low',
  });
  const byName = Object.fromEntries(result.pragmas.map((p) => [p.name, p.value]));

  assert.equal(byName.temp_store, 'FILE');
  assert.equal(byName.mmap_size, 0);
  assert.equal(byName.busy_timeout, 3000);
});

test('strict-acid preset enables FULL sync, trusted_schema OFF, and high concurrency tip', () => {
  const result = computePragmas(PRESETS['strict-acid'].config);
  const byName = Object.fromEntries(result.pragmas.map((p) => [p.name, p.value]));

  assert.equal(byName.synchronous, 'FULL');
  assert.equal(byName.trusted_schema, 'OFF');
  assert.equal(byName.busy_timeout, 10000);
  assert.ok(result.warnings.some((w) => /BEGIN IMMEDIATE/i.test(w.title)));
});

test('all 6 output formats render valid non-empty code containing PRAGMAs', () => {
  const result = computePragmas(PRESETS['web-app'].config);

  for (const fmt of OUTPUT_FORMATS) {
    const { code } = renderFormat(fmt.id, result);
    assert.ok(code.length > 80, `${fmt.id} output should be substantial`);
    assert.match(code, /journal_mode/i, `${fmt.id} should include journal_mode`);
    assert.match(code, /cache_size/i, `${fmt.id} should include cache_size`);
  }

  const rails = renderFormat('rails', result).code;
  assert.match(rails, /timeout: 5000/);
  assert.match(rails, /foreign_keys: true/);

  const goCode = renderFormat('go', result).code;
  assert.match(goCode, /_pragma=journal_mode\(WAL\)/);
  assert.match(goCode, /SetMaxOpenConns\(1\)/);
});

test('query string serialization round-trips cleanly', () => {
  const original = {
    ramMb: 4096,
    storage: 'hdd',
    concurrency: 'high',
    durability: 'full',
    workload: 'read-heavy',
    foreignKeys: false,
    incrementalVacuum: false,
    optimizeOnClose: false,
    trustedSchemaOff: true,
  };

  const qs = serializeToQuery(original);
  const parsed = parseFromQuery(qs);
  assert.deepEqual(parsed, original);
});

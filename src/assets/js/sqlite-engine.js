/**
 * SQLite PRAGMA Config Generator — Core Pure-Frontend Engine
 * 100% client-side, zero external dependencies.
 */

export const RAM_STOPS_MB = [128, 256, 512, 1024, 2048, 4096, 8192, 16384];

export const PRESETS = {
  'web-app': {
    id: 'web-app',
    label: 'Web App (Production)',
    description: 'Rails 8, Next.js, Go, Bun APIs with concurrent readers & web traffic.',
    config: {
      ramMb: 1024,
      storage: 'nvme',
      concurrency: 'medium',
      durability: 'normal',
      workload: 'balanced',
      foreignKeys: true,
      incrementalVacuum: true,
      optimizeOnClose: true,
      trustedSchemaOff: false,
    },
  },
  embedded: {
    id: 'embedded',
    label: 'Embedded / Low RAM',
    description: '256 MB edge VMs, Raspberry Pi, Electron/Tauri apps with tight memory.',
    config: {
      ramMb: 256,
      storage: 'nvme',
      concurrency: 'low',
      durability: 'normal',
      workload: 'balanced',
      foreignKeys: true,
      incrementalVacuum: true,
      optimizeOnClose: true,
      trustedSchemaOff: false,
    },
  },
  'bulk-analytics': {
    id: 'bulk-analytics',
    label: 'Bulk Insert & Analytics',
    description: 'ETL pipelines, high-throughput ingestion, and read-heavy analytical queries.',
    config: {
      ramMb: 4096,
      storage: 'nvme',
      concurrency: 'low',
      durability: 'normal',
      workload: 'write-heavy',
      foreignKeys: true,
      incrementalVacuum: false,
      optimizeOnClose: true,
      trustedSchemaOff: false,
    },
  },
  'strict-acid': {
    id: 'strict-acid',
    label: 'Strict ACID / Financial',
    description: 'Maximum crash/power-loss durability and hardened schema enforcement.',
    config: {
      ramMb: 2048,
      storage: 'nvme',
      concurrency: 'high',
      durability: 'full',
      workload: 'balanced',
      foreignKeys: true,
      incrementalVacuum: true,
      optimizeOnClose: true,
      trustedSchemaOff: true,
    },
  },
};

export const DEFAULT_INPUT = { ...PRESETS['web-app'].config };

const VALID_STORAGE = new Set(['nvme', 'hdd', 'network']);
const VALID_CONCURRENCY = new Set(['low', 'medium', 'high']);
const VALID_DURABILITY = new Set(['normal', 'full', 'off']);
const VALID_WORKLOAD = new Set(['read-heavy', 'balanced', 'write-heavy']);

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function normalizeInput(raw = {}) {
  const ramNum = Number(raw.ramMb);
  const ramMb = Number.isFinite(ramNum)
    ? clamp(Math.round(ramNum), 64, 65536)
    : DEFAULT_INPUT.ramMb;

  return {
    ramMb,
    storage: VALID_STORAGE.has(raw.storage) ? raw.storage : DEFAULT_INPUT.storage,
    concurrency: VALID_CONCURRENCY.has(raw.concurrency)
      ? raw.concurrency
      : DEFAULT_INPUT.concurrency,
    durability: VALID_DURABILITY.has(raw.durability)
      ? raw.durability
      : DEFAULT_INPUT.durability,
    workload: VALID_WORKLOAD.has(raw.workload) ? raw.workload : DEFAULT_INPUT.workload,
    foreignKeys:
      typeof raw.foreignKeys === 'boolean' ? raw.foreignKeys : DEFAULT_INPUT.foreignKeys,
    incrementalVacuum:
      typeof raw.incrementalVacuum === 'boolean'
        ? raw.incrementalVacuum
        : DEFAULT_INPUT.incrementalVacuum,
    optimizeOnClose:
      typeof raw.optimizeOnClose === 'boolean'
        ? raw.optimizeOnClose
        : DEFAULT_INPUT.optimizeOnClose,
    trustedSchemaOff:
      typeof raw.trustedSchemaOff === 'boolean'
        ? raw.trustedSchemaOff
        : DEFAULT_INPUT.trustedSchemaOff,
  };
}

export function formatBytes(bytes) {
  if (bytes === 0) return '0 B (disabled)';
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  const rounded = val >= 10 || Number.isInteger(val) ? Math.round(val) : Number(val.toFixed(1));
  return `${rounded} ${units[idx]}`;
}

/**
 * Compute optimal SQLite PRAGMA settings, metadata, metrics, and warnings.
 */
export function computePragmas(rawInput = {}) {
  const input = normalizeInput(rawInput);
  const warnings = [];
  const pragmas = [];

  // 1. journal_mode
  const isNetwork = input.storage === 'network';
  const journalMode = isNetwork ? 'DELETE' : 'WAL';

  if (isNetwork) {
    warnings.push({
      level: 'danger',
      title: 'Network / NFS Storage Detected',
      message:
        'WAL mode relies on local shared memory (-shm) and breaks on NFS/SMB/EFS. Switched journal_mode to DELETE and disabled mmap_size. Strongly prefer local NVMe/SSD storage for production SQLite.',
    });
  }

  pragmas.push({
    name: 'journal_mode',
    value: journalMode,
    sqlValue: journalMode,
    scope: 'database',
    summary: isNetwork
      ? 'Safe fallback for network filesystems where WAL shared memory (-shm) cannot be locked reliably.'
      : 'Write-Ahead Logging allows concurrent readers alongside a writer without blocking reads.',
  });

  // 2. synchronous
  let synchronous = 'NORMAL';
  if (input.durability === 'full' || (isNetwork && input.durability !== 'off')) {
    synchronous = 'FULL';
  } else if (input.durability === 'off') {
    synchronous = 'OFF';
    warnings.push({
      level: 'danger',
      title: 'synchronous = OFF Risks Database Corruption',
      message:
        'If the OS crashes or loses power mid-write, the SQLite database file can become corrupted. Use OFF only for disposable bulk imports that can be re-run from source data.',
    });
  }

  pragmas.push({
    name: 'synchronous',
    value: synchronous,
    sqlValue: synchronous,
    scope: 'connection',
    summary:
      synchronous === 'NORMAL'
        ? 'Safe against app crashes in WAL mode and drastically reduces fsync overhead per commit.'
        : synchronous === 'FULL'
          ? 'Forces disk sync on every commit for maximum power-loss durability.'
          : 'Disables fsync entirely for maximum ingest speed (unsafe on power loss).',
  });

  // 3. busy_timeout
  const busyTimeoutMap = {
    low: 3000,
    medium: 5000,
    high: 10000,
  };
  const busyTimeoutMs = busyTimeoutMap[input.concurrency];

  if (input.concurrency === 'high') {
    warnings.push({
      level: 'info',
      title: 'High Concurrency Tip: Use BEGIN IMMEDIATE',
      message:
        'SQLite allows one writer at a time. Wrap write transactions in BEGIN IMMEDIATE (not deferred BEGIN) so busy_timeout waits cleanly instead of failing immediately on lock upgrade.',
    });
  }

  pragmas.push({
    name: 'busy_timeout',
    value: busyTimeoutMs,
    sqlValue: String(busyTimeoutMs),
    scope: 'connection',
    summary: `Waits up to ${busyTimeoutMs / 1000}s for write locks to clear before raising SQLITE_BUSY.`,
  });

  // 4. cache_size (negative value = KiB per connection)
  // Scale safely with available RAM and concurrency to avoid OOM across multiple connections.
  const workloadCacheFactor =
    input.workload === 'read-heavy' ? 0.1 : input.workload === 'write-heavy' ? 0.08 : 0.0625;
  const concurrencyDivisor =
    input.concurrency === 'high' ? 1.5 : input.concurrency === 'medium' ? 1 : 0.8;

  const rawCacheMb = (input.ramMb * workloadCacheFactor) / concurrencyDivisor;
  const cacheMb = clamp(Math.round(rawCacheMb / 8) * 8 || 8, 8, 512);
  const cacheSizeKib = -(cacheMb * 1000);

  pragmas.push({
    name: 'cache_size',
    value: cacheSizeKib,
    sqlValue: String(cacheSizeKib),
    scope: 'connection',
    summary: `Allocates ~${cacheMb} MiB of RAM page cache per connection (negative value means KiB).`,
  });

  // 5. foreign_keys
  pragmas.push({
    name: 'foreign_keys',
    value: input.foreignKeys ? 'ON' : 'OFF',
    sqlValue: input.foreignKeys ? 'ON' : 'OFF',
    scope: 'connection',
    summary: input.foreignKeys
      ? 'Enforces FOREIGN KEY constraints. Must be set on every connection (SQLite defaults to OFF).'
      : 'Foreign key constraint enforcement is disabled for slightly faster unvalidated bulk writes.',
  });

  // 6. temp_store
  const tempStore = input.ramMb >= 256 ? 'MEMORY' : 'FILE';
  pragmas.push({
    name: 'temp_store',
    value: tempStore,
    sqlValue: tempStore,
    scope: 'connection',
    summary:
      tempStore === 'MEMORY'
        ? 'Keeps temporary tables, GROUP BY/ORDER BY sorts, and transient indices in RAM.'
        : 'Spills temporary tables to disk to stay within a tight 128 MB RAM envelope.',
  });

  // 7. mmap_size (bytes)
  let mmapBytes = 0;
  if (!isNetwork && input.ramMb >= 256) {
    const storageCapMb = input.storage === 'nvme' ? 2048 : 512;
    const workloadShare = input.workload === 'read-heavy' ? 0.35 : 0.25;
    const targetMmapMb = clamp(
      Math.round((input.ramMb * workloadShare) / 64) * 64 || 64,
      64,
      storageCapMb
    );
    mmapBytes = targetMmapMb * 1024 * 1024;
  }

  pragmas.push({
    name: 'mmap_size',
    value: mmapBytes,
    sqlValue: String(mmapBytes),
    scope: 'connection',
    summary:
      mmapBytes > 0
        ? `Memory-maps up to ${formatBytes(mmapBytes)} of the database file for zero-copy reads via the OS page cache.`
        : 'Disabled (0) for safety on network filesystems or ultra-low-memory hosts.',
  });

  // 8. journal_size_limit (bytes)
  const journalLimitMb =
    input.workload === 'write-heavy'
      ? clamp(Math.round(input.ramMb / 16 / 32) * 32 || 64, 64, 256)
      : input.ramMb <= 256
        ? 32
        : 64;
  const journalSizeLimitBytes = journalLimitMb * 1024 * 1024;

  pragmas.push({
    name: 'journal_size_limit',
    value: journalSizeLimitBytes,
    sqlValue: String(journalSizeLimitBytes),
    scope: 'connection',
    summary: `Caps the WAL/journal file to ${journalLimitMb} MiB after checkpointing so disk usage does not stay bloated.`,
  });

  // 9. wal_autocheckpoint (only in WAL mode)
  let walAutocheckpoint = null;
  if (journalMode === 'WAL') {
    walAutocheckpoint =
      input.workload === 'write-heavy' ? 4000 : input.concurrency === 'high' ? 2000 : 1000;
    pragmas.push({
      name: 'wal_autocheckpoint',
      value: walAutocheckpoint,
      sqlValue: String(walAutocheckpoint),
      scope: 'connection',
      summary: `Auto-checkpoints WAL back into the main DB every ${walAutocheckpoint} pages (~${Math.round((walAutocheckpoint * 4) / 1024)} MiB at 4 KiB pages).`,
    });
  }

  // 10. auto_vacuum (optional)
  if (input.incrementalVacuum) {
    pragmas.push({
      name: 'auto_vacuum',
      value: 'INCREMENTAL',
      sqlValue: 'INCREMENTAL',
      scope: 'database',
      summary:
        'Allows reclaiming deleted space gradually via PRAGMA incremental_vacuum without locking the whole DB. (Requires initial VACUUM on existing DBs.)',
    });
  }

  // 11. trusted_schema (optional security hardening)
  if (input.trustedSchemaOff) {
    pragmas.push({
      name: 'trusted_schema',
      value: 'OFF',
      sqlValue: 'OFF',
      scope: 'connection',
      summary:
        'Hardens security by preventing SQL functions inside views/triggers from running with elevated trust.',
    });
  }

  // Metrics summary
  const estimatedPerConnRamMb = cacheMb + (tempStore === 'MEMORY' ? 16 : 2);
  const durabilityRating =
    synchronous === 'FULL'
      ? 'Strict ACID'
      : synchronous === 'NORMAL'
        ? 'Production Safe (WAL)'
        : 'Unsafe (Ephemeral)';

  const lockSafetyRating =
    journalMode === 'WAL' && busyTimeoutMs >= 5000
      ? 'High'
      : journalMode === 'WAL'
        ? 'Good'
        : 'Limited (Non-WAL)';

  return {
    input,
    pragmas,
    warnings,
    optimizeOnClose: input.optimizeOnClose,
    metrics: {
      cacheMb,
      mmapFormatted: formatBytes(mmapBytes),
      busyTimeoutMs,
      estimatedPerConnRamMb,
      durabilityRating,
      lockSafetyRating,
      journalMode,
    },
  };
}

function getDbPragmas(result) {
  return result.pragmas.filter((p) => p.scope === 'database');
}

function getConnPragmas(result) {
  return result.pragmas.filter((p) => p.scope === 'connection');
}

/**
 * Render Raw SQL output
 */
export function renderSql(result) {
  const dbPragmas = getDbPragmas(result);
  const connPragmas = getConnPragmas(result);
  const lines = [
    '-- ============================================================================',
    '-- Production SQLite PRAGMA Configuration',
    `-- Profile: ${result.input.ramMb} MB RAM | ${result.input.storage.toUpperCase()} | ${result.input.concurrency} concurrency | ${result.input.workload}`,
    '-- Generated 100% client-side',
    '-- ============================================================================',
    '',
    '-- 1. Database-level PRAGMAs (persisted in the database file header)',
  ];

  for (const p of dbPragmas) {
    lines.push(`PRAGMA ${p.name} = ${p.sqlValue}; -- ${p.summary}`);
  }

  lines.push('');
  lines.push('-- 2. Connection-level PRAGMAs (execute on EVERY new database connection)');
  for (const p of connPragmas) {
    lines.push(`PRAGMA ${p.name} = ${p.sqlValue}; -- ${p.summary}`);
  }

  if (result.optimizeOnClose) {
    lines.push('');
    lines.push('-- 3. Periodic / pre-close maintenance (keeps query planner stats fresh)');
    lines.push('PRAGMA optimize;');
  }

  return lines.join('\n');
}

/**
 * Render Node.js (better-sqlite3) snippet
 */
export function renderNodeBetterSqlite3(result) {
  const lines = [
    "import Database from 'better-sqlite3';",
    '',
    "const db = new Database('./app.db');",
    '',
    '// Apply production PRAGMAs on connection open',
  ];

  for (const p of result.pragmas) {
    lines.push(`db.pragma('${p.name} = ${p.sqlValue}');`);
  }

  if (result.optimizeOnClose) {
    lines.push('');
    lines.push('// Run PRAGMA optimize before graceful shutdown');
    lines.push("process.on('SIGINT', () => {");
    lines.push("  db.pragma('optimize');");
    lines.push('  db.close();');
    lines.push('  process.exit(0);');
    lines.push('});');
  }

  lines.push('');
  lines.push('export default db;');
  return lines.join('\n');
}

/**
 * Render Bun (bun:sqlite) snippet
 */
export function renderBunSqlite(result) {
  const lines = [
    "import { Database } from 'bun:sqlite';",
    '',
    "const db = new Database('./app.db', { create: true, strict: true });",
    '',
    '// Apply production PRAGMAs on connection open',
  ];

  for (const p of result.pragmas) {
    lines.push(`db.run('PRAGMA ${p.name} = ${p.sqlValue};');`);
  }

  if (result.optimizeOnClose) {
    lines.push('');
    lines.push('// Run PRAGMA optimize on graceful shutdown');
    lines.push("process.on('SIGTERM', () => {");
    lines.push("  db.run('PRAGMA optimize;');");
    lines.push('  db.close();');
    lines.push('  process.exit(0);');
    lines.push('});');
  }

  lines.push('');
  lines.push('export default db;');
  return lines.join('\n');
}

/**
 * Render Python (sqlite3) snippet
 */
export function renderPythonSqlite(result) {
  const lines = [
    'import sqlite3',
    '',
    'def get_connection(db_path: str = "app.db") -> sqlite3.Connection:',
    `    conn = sqlite3.connect(db_path, timeout=${(result.metrics.busyTimeoutMs / 1000).toFixed(1)})`,
    '    conn.row_factory = sqlite3.Row',
    '',
    '    # Apply production PRAGMAs on every new connection',
  ];

  for (const p of result.pragmas) {
    lines.push(`    conn.execute("PRAGMA ${p.name} = ${p.sqlValue};")`);
  }

  lines.push('    return conn');

  if (result.optimizeOnClose) {
    lines.push('');
    lines.push('def close_connection(conn: sqlite3.Connection) -> None:');
    lines.push('    conn.execute("PRAGMA optimize;")');
    lines.push('    conn.close()');
  }

  return lines.join('\n');
}

/**
 * Render Go (modernc.org/sqlite) snippet
 */
export function renderGoSqlite(result) {
  const dsnParams = result.pragmas.map(
    (p) => `        "_pragma=${p.name}(${p.sqlValue})",`
  );

  const lines = [
    'package db',
    '',
    'import (',
    '    "database/sql"',
    '    "strings"',
    '    _ "modernc.org/sqlite"',
    ')',
    '',
    'func Open(path string) (*sql.DB, error) {',
    '    params := []string{',
    ...dsnParams,
    '    }',
    '    dsn := path + "?" + strings.Join(params, "&")',
    '',
    '    db, err := sql.Open("sqlite", dsn)',
    '    if err != nil {',
    '        return nil, err',
    '    }',
    '',
    '    // SQLite supports one writer at a time; cap write pool to 1 to prevent SQLITE_BUSY',
    '    db.SetMaxOpenConns(1)',
    '    return db, nil',
    '}',
  ];

  if (result.optimizeOnClose) {
    lines.push('');
    lines.push('func Close(db *sql.DB) error {');
    lines.push('    _, _ = db.Exec("PRAGMA optimize;")');
    lines.push('    return db.Close()');
    lines.push('}');
  }

  return lines.join('\n');
}

/**
 * Render Rails 8 config/database.yml snippet
 */
export function renderRailsYaml(result) {
  const yamlVal = (p) => {
    if (p.name === 'foreign_keys') return p.value === 'ON' ? 'true' : 'false';
    if (typeof p.value === 'number') return String(p.value);
    return String(p.value).toLowerCase();
  };

  const lines = [
    '# config/database.yml (Rails 8+ native SQLite3 PRAGMA support)',
    'default: &default',
    '  adapter: sqlite3',
    '  pool: <%= ENV.fetch("RAILS_MAX_THREADS") { 5 } %>',
    `  timeout: ${result.metrics.busyTimeoutMs}`,
    '  pragmas:',
  ];

  for (const p of result.pragmas) {
    if (p.name === 'busy_timeout') continue; // handled by `timeout:` in Rails
    lines.push(`    ${p.name}: ${yamlVal(p)}`);
  }

  lines.push('');
  lines.push('production:');
  lines.push('  <<: *default');
  lines.push('  database: storage/production.sqlite3');

  return lines.join('\n');
}

export const OUTPUT_FORMATS = [
  { id: 'sql', label: 'Raw SQL', ext: 'sql', filename: 'sqlite-pragmas.sql', render: renderSql },
  {
    id: 'node',
    label: 'Node.js',
    sublabel: 'better-sqlite3',
    ext: 'js',
    filename: 'db.js',
    render: renderNodeBetterSqlite3,
  },
  {
    id: 'bun',
    label: 'Bun',
    sublabel: 'bun:sqlite',
    ext: 'ts',
    filename: 'db.ts',
    render: renderBunSqlite,
  },
  {
    id: 'python',
    label: 'Python',
    sublabel: 'sqlite3',
    ext: 'py',
    filename: 'db.py',
    render: renderPythonSqlite,
  },
  {
    id: 'go',
    label: 'Go',
    sublabel: 'modernc/sqlite',
    ext: 'go',
    filename: 'db.go',
    render: renderGoSqlite,
  },
  {
    id: 'rails',
    label: 'Rails 8',
    sublabel: 'database.yml',
    ext: 'yml',
    filename: 'database.yml',
    render: renderRailsYaml,
  },
];

export function renderFormat(formatId, result) {
  const fmt = OUTPUT_FORMATS.find((f) => f.id === formatId) || OUTPUT_FORMATS[0];
  return {
    format: fmt,
    code: fmt.render(result),
  };
}

/**
 * Serialize and parse URL query parameters for shareable config links.
 */
export function serializeToQuery(input) {
  const normalized = normalizeInput(input);
  const params = new URLSearchParams({
    ram: String(normalized.ramMb),
    storage: normalized.storage,
    concurrency: normalized.concurrency,
    durability: normalized.durability,
    workload: normalized.workload,
    fk: normalized.foreignKeys ? '1' : '0',
    vac: normalized.incrementalVacuum ? '1' : '0',
    opt: normalized.optimizeOnClose ? '1' : '0',
    ts: normalized.trustedSchemaOff ? '1' : '0',
  });
  return params.toString();
}

export function parseFromQuery(queryString) {
  if (!queryString) return null;
  const params = new URLSearchParams(queryString.startsWith('?') ? queryString.slice(1) : queryString);
  if (!params.has('ram') && !params.has('storage') && !params.has('concurrency')) {
    return null;
  }
  return normalizeInput({
    ramMb: params.has('ram') ? Number(params.get('ram')) : undefined,
    storage: params.get('storage') || undefined,
    concurrency: params.get('concurrency') || undefined,
    durability: params.get('durability') || undefined,
    workload: params.get('workload') || undefined,
    foreignKeys: params.has('fk') ? params.get('fk') === '1' : undefined,
    incrementalVacuum: params.has('vac') ? params.get('vac') === '1' : undefined,
    optimizeOnClose: params.has('opt') ? params.get('opt') === '1' : undefined,
    trustedSchemaOff: params.has('ts') ? params.get('ts') === '1' : undefined,
  });
}

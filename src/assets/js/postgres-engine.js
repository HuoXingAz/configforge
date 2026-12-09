/**
 * Postgres Connection Pool Size Calculator — Pure-Frontend Engine
 * Calculates safe max_connections, per-instance pool size, PgBouncer settings,
 * RAM overhead, and framework-ready configuration snippets.
 */

export const PG_PRESETS = {
  startup: {
    id: 'startup',
    label: 'Startup Web App',
    description: '2 vCPU, 4 GB RAM DB with 3 app containers',
    config: {
      cpuCores: 2,
      ramGb: 4,
      storage: 'ssd',
      hosting: 'managed',
      appInstances: 3,
      workersPerInstance: 5,
      poolerMode: 'direct',
    },
  },
  saas: {
    id: 'saas',
    label: 'High-Traffic SaaS',
    description: '8 vCPU, 32 GB RAM DB with 12 app pods + PgBouncer',
    config: {
      cpuCores: 8,
      ramGb: 32,
      storage: 'ssd',
      hosting: 'rds',
      appInstances: 12,
      workersPerInstance: 8,
      poolerMode: 'transaction',
    },
  },
  serverless: {
    id: 'serverless',
    label: 'Serverless (Vercel / Lambda)',
    description: '4 vCPU, 16 GB RAM DB with 60 concurrent functions',
    config: {
      cpuCores: 4,
      ramGb: 16,
      storage: 'ssd',
      hosting: 'managed',
      appInstances: 60,
      workersPerInstance: 2,
      poolerMode: 'transaction',
    },
  },
  microservices: {
    id: 'microservices',
    label: 'Heavy Microservices',
    description: '16 vCPU, 64 GB RAM self-hosted DB + 24 services',
    config: {
      cpuCores: 16,
      ramGb: 64,
      storage: 'ssd',
      hosting: 'self-hosted',
      appInstances: 24,
      workersPerInstance: 10,
      poolerMode: 'transaction',
    },
  },
};

export const DEFAULT_PG_INPUT = { ...PG_PRESETS.saas.config };

const MB_PER_CONNECTION = 9.5;

function clamp(v, min, max) {
  return Math.min(Math.max(v, min), max);
}

export function normalizePgInput(raw = {}) {
  return {
    cpuCores: clamp(Math.round(Number(raw.cpuCores) || DEFAULT_PG_INPUT.cpuCores), 1, 128),
    ramGb: clamp(Number(raw.ramGb) || DEFAULT_PG_INPUT.ramGb, 0.5, 1024),
    storage: raw.storage === 'hdd' ? 'hdd' : 'ssd',
    hosting: ['self-hosted', 'rds', 'managed'].includes(raw.hosting)
      ? raw.hosting
      : DEFAULT_PG_INPUT.hosting,
    appInstances: clamp(Math.round(Number(raw.appInstances) || DEFAULT_PG_INPUT.appInstances), 1, 500),
    workersPerInstance: clamp(
      Math.round(Number(raw.workersPerInstance) || DEFAULT_PG_INPUT.workersPerInstance),
      1,
      128
    ),
    poolerMode: ['direct', 'transaction', 'session'].includes(raw.poolerMode)
      ? raw.poolerMode
      : DEFAULT_PG_INPUT.poolerMode,
  };
}

export function calculatePostgresPool(rawInput = {}) {
  const input = normalizePgInput(rawInput);
  const warnings = [];

  // 1. Classic HikariCP / PostgreSQL active concurrency formula: (cores * 2) + effective_spindles
  const effectiveSpindles = input.storage === 'hdd' ? 2 : 1;
  const hikariOptimalActive = input.cpuCores * 2 + effectiveSpindles;

  // 2. RAM safety ceiling (~9.5 MB per backend connection, keep <= 22% of DB RAM for connections)
  const totalRamMb = input.ramGb * 1024;
  const ramSafeMaxConnections = clamp(Math.floor((totalRamMb * 0.22) / MB_PER_CONNECTION), 25, 2000);

  // Cloud provider realistic max_connections ceiling
  let providerMaxCap = ramSafeMaxConnections;
  if (input.hosting === 'rds') {
    // AWS RDS default formula: LEAST(DBInstanceClassMemory / 9531392, 5000)
    const rdsFormula = Math.floor((input.ramGb * 1024 * 1024 * 1024) / 9531392);
    providerMaxCap = Math.min(rdsFormula, 5000);
  } else if (input.hosting === 'managed') {
    // Managed Postgres (Supabase / DigitalOcean) typically caps lower for stability (~25 per GB RAM)
    providerMaxCap = clamp(Math.round(input.ramGb * 25), 25, 1000);
  }

  // Reserved slots for superuser, replication, monitoring, migrations
  const reservedConnections = input.ramGb <= 2 ? 5 : 15;

  // Recommended PostgreSQL max_connections
  const cpuScaledMax = clamp(hikariOptimalActive * 4 + reservedConnections, 40, 500);
  const recommendedMaxConnections = clamp(
    Math.min(cpuScaledMax, ramSafeMaxConnections, providerMaxCap),
    25,
    1000
  );

  const usableDbConnections = Math.max(10, recommendedMaxConnections - reservedConnections);

  // Requested total concurrency from application tier
  const desiredTotalAppConcurrency = input.appInstances * input.workersPerInstance;

  let perInstancePoolSize;
  let pgbouncerDefaultPoolSize = 0;
  let pgbouncerMaxClientConn = 0;
  let totalDbConnectionsUsed;
  let highConnectionRisk = false;

  if (input.poolerMode === 'direct') {
    perInstancePoolSize = Math.max(1, Math.floor(usableDbConnections / input.appInstances));
    // Cap per-instance pool so small replica counts don't open excessive idle connections
    const reasonablePerInstCap = Math.max(input.workersPerInstance, Math.ceil(hikariOptimalActive * 1.5));
    perInstancePoolSize = Math.min(perInstancePoolSize, reasonablePerInstCap);
    totalDbConnectionsUsed = perInstancePoolSize * input.appInstances;

    if (input.appInstances > usableDbConnections) {
      highConnectionRisk = true;
      warnings.push({
        level: 'danger',
        title: `Too Many Connections Risk (${input.appInstances} instances > ${usableDbConnections} usable DB slots)`,
        message:
          'Even with 1 connection per instance, your app replicas exceed safe PostgreSQL max_connections. Switch to PgBouncer Transaction Mode or a managed Postgres with Supavisor.',
      });
    } else if (desiredTotalAppConcurrency > usableDbConnections) {
      highConnectionRisk = true;
      warnings.push({
        level: 'danger',
        title: 'Direct Connections Saturated — Enable PgBouncer Transaction Mode',
        message: `Your app tier wants ${desiredTotalAppConcurrency} concurrent connections, but this DB only has ${usableDbConnections} safe backend slots. Each instance is throttled to ${perInstancePoolSize} connections.`,
      });
    } else if (totalDbConnectionsUsed > hikariOptimalActive * 3) {
      warnings.push({
        level: 'info',
        title: 'CPU Context-Switching Overhead Advisory',
        message: `With ${input.cpuCores} vCPU, PostgreSQL peaks around ${hikariOptimalActive}–${hikariOptimalActive * 2} simultaneously active queries. Consider PgBouncer if connection count keeps growing.`,
      });
    }
  } else if (input.poolerMode === 'transaction') {
    // PgBouncer transaction pooling multiplexes hundreds of app clients onto a lean backend pool
    pgbouncerDefaultPoolSize = clamp(
      Math.min(usableDbConnections, Math.max(15, hikariOptimalActive * 2)),
      10,
      usableDbConnections
    );
    pgbouncerMaxClientConn = clamp(Math.max(200, desiredTotalAppConcurrency * 2), 200, 10000);
    // For serverless / high instance counts, keep per-instance app pool lean (1-5)
    perInstancePoolSize =
      input.appInstances >= 25
        ? clamp(input.workersPerInstance, 1, 3)
        : clamp(input.workersPerInstance, 2, 15);
    totalDbConnectionsUsed = pgbouncerDefaultPoolSize;

    warnings.push({
      level: 'info',
      title: 'PgBouncer Transaction Mode Reminder',
      message:
        'Disable protocol-level prepared statements in your ORM (e.g., ?pgbouncer=true in Prisma) and avoid session-level SET/LISTEN commands on pooled connections.',
    });
  } else {
    // PgBouncer session mode
    pgbouncerDefaultPoolSize = clamp(
      Math.floor(usableDbConnections * 0.9),
      10,
      usableDbConnections
    );
    pgbouncerMaxClientConn = clamp(Math.max(150, desiredTotalAppConcurrency * 2), 150, 5000);
    perInstancePoolSize = Math.max(1, Math.floor(pgbouncerDefaultPoolSize / input.appInstances));
    totalDbConnectionsUsed = pgbouncerDefaultPoolSize;

    if (desiredTotalAppConcurrency > pgbouncerDefaultPoolSize) {
      highConnectionRisk = true;
      warnings.push({
        level: 'info',
        title: 'Session Mode Queuing Expected Under Peak Load',
        message:
          'Session pooling holds a backend connection until the client disconnects. For serverless or high-replica apps, Transaction Mode provides 5x–20x higher client multiplexing.',
      });
    }
  }

  const estimatedConnRamMb = Math.round((totalDbConnectionsUsed + reservedConnections) * MB_PER_CONNECTION);
  const ramUtilizationPct = clamp(Math.round((estimatedConnRamMb / totalRamMb) * 100), 1, 100);
  const capacityUtilizationPct = clamp(
    Math.round((totalDbConnectionsUsed / usableDbConnections) * 100),
    1,
    100
  );

  if (ramUtilizationPct > 25) {
    highConnectionRisk = true;
    warnings.push({
      level: 'danger',
      title: `High Connection RAM Footprint (${ramUtilizationPct}% of DB RAM)`,
      message:
        'Connection backends should generally stay under 25% of total RAM to leave room for shared_buffers and the OS page cache. Lower max_connections or upgrade DB memory.',
    });
  }

  const sharedBuffersGb = Math.max(0.25, Number((input.ramGb * 0.25).toFixed(2)));
  const effectiveCacheGb = Math.max(0.5, Number((input.ramGb * 0.75).toFixed(2)));

  return {
    input,
    warnings,
    highConnectionRisk,
    metrics: {
      hikariOptimalActive,
      recommendedMaxConnections,
      reservedConnections,
      usableDbConnections,
      perInstancePoolSize,
      pgbouncerDefaultPoolSize,
      pgbouncerMaxClientConn,
      totalDbConnectionsUsed,
      desiredTotalAppConcurrency,
      estimatedConnRamMb,
      ramUtilizationPct,
      capacityUtilizationPct,
      sharedBuffersGb,
      effectiveCacheGb,
    },
  };
}

export function renderPgBouncerIni(res) {
  const { input, metrics } = res;
  const poolMode = input.poolerMode === 'session' ? 'session' : 'transaction';
  const defaultPool = metrics.pgbouncerDefaultPoolSize || Math.min(metrics.usableDbConnections, metrics.hikariOptimalActive * 2);
  const maxClient = metrics.pgbouncerMaxClientConn || Math.max(200, metrics.desiredTotalAppConcurrency * 2);
  const reservePool = Math.max(5, Math.round(defaultPool * 0.2));

  return [
    '; pgbouncer.ini — Generated for ' + `${input.cpuCores} vCPU / ${input.ramGb} GB RAM Postgres`,
    '[databases]',
    'appdb = host=127.0.0.1 port=5432 dbname=appdb',
    '',
    '[pgbouncer]',
    'listen_addr = 0.0.0.0',
    'listen_port = 6432',
    'auth_type = scram-sha-256',
    'auth_file = /etc/pgbouncer/userlist.txt',
    '',
    `pool_mode = ${poolMode}`,
    `max_client_conn = ${maxClient}`,
    `default_pool_size = ${defaultPool}`,
    `min_pool_size = ${Math.max(5, Math.round(defaultPool * 0.25))}`,
    `reserve_pool_size = ${reservePool}`,
    'reserve_pool_timeout = 3',
    `max_db_connections = ${metrics.usableDbConnections}`,
    'server_idle_timeout = 300',
    'server_lifetime = 3600',
    'query_wait_timeout = 30',
    'ignore_startup_parameters = extra_float_digits',
  ].join('\n');
}

export function renderPrismaConfig(res) {
  const { input, metrics } = res;
  const isTxn = input.poolerMode === 'transaction';
  const port = input.poolerMode === 'direct' ? 5432 : 6432;
  const pgbouncerFlag = isTxn ? '&pgbouncer=true' : '';

  return [
    `# .env — Prisma Connection String (${input.appInstances} app instances x ${metrics.perInstancePoolSize} pool_size)`,
    `DATABASE_URL="postgresql://user:password@db.example.com:${port}/appdb?schema=public&connection_limit=${metrics.perInstancePoolSize}&pool_timeout=20${pgbouncerFlag}"`,
    '',
    '# Direct URL for Prisma Migrate (bypasses PgBouncer transaction pooler)',
    'DIRECT_URL="postgresql://user:password@db.example.com:5432/appdb?schema=public"',
    '',
    '// prisma/schema.prisma',
    'datasource db {',
    '  provider  = "postgresql"',
    '  url       = env("DATABASE_URL")',
    '  directUrl = env("DIRECT_URL")',
    '}',
  ].join('\n');
}

export function renderHikariConfig(res) {
  const { input, metrics } = res;
  const isTxn = input.poolerMode === 'transaction';
  return [
    `# application.properties — HikariCP (${input.appInstances} instances)`,
    `spring.datasource.hikari.maximum-pool-size=${metrics.perInstancePoolSize}`,
    `spring.datasource.hikari.minimum-idle=${Math.max(1, Math.min(metrics.perInstancePoolSize, Math.ceil(metrics.perInstancePoolSize / 2)))}`,
    'spring.datasource.hikari.connection-timeout=15000',
    'spring.datasource.hikari.idle-timeout=300000',
    'spring.datasource.hikari.max-lifetime=1800000',
    ...(isTxn
      ? [
          '',
          '# Required when connecting through PgBouncer in transaction mode:',
          'spring.datasource.hikari.data-source-properties.prepareThreshold=0',
        ]
      : []),
  ].join('\n');
}

export function renderSqlAlchemyConfig(res) {
  const { input, metrics } = res;
  const overflow = Math.max(2, Math.ceil(metrics.perInstancePoolSize * 0.25));
  return [
    'from sqlalchemy import create_engine',
    '',
    `# SQLAlchemy engine (${input.appInstances} app instances, ${metrics.perInstancePoolSize} base pool each)`,
    'engine = create_engine(',
    `    "postgresql+psycopg://user:password@db.example.com:${input.poolerMode === 'direct' ? 5432 : 6432}/appdb",`,
    `    pool_size=${metrics.perInstancePoolSize},`,
    `    max_overflow=${input.poolerMode === 'direct' ? 0 : overflow},`,
    '    pool_timeout=20,',
    '    pool_recycle=1800,',
    '    pool_pre_ping=True,',
    ')',
  ].join('\n');
}

export function renderNodePgConfig(res) {
  const { input, metrics } = res;
  return [
    "import { Pool } from 'pg';",
    '',
    `// node-postgres Pool (${input.appInstances} instances x max ${metrics.perInstancePoolSize})`,
    'export const pool = new Pool({',
    '  connectionString: process.env.DATABASE_URL,',
    `  max: ${metrics.perInstancePoolSize},`,
    '  idleTimeoutMillis: 30_000,',
    '  connectionTimeoutMillis: 10_000,',
    '  allowExitOnIdle: false,',
    '});',
  ].join('\n');
}

export function renderPostgresConf(res) {
  const { input, metrics } = res;
  const sb =
    metrics.sharedBuffersGb >= 1
      ? `${Math.round(metrics.sharedBuffersGb * 1024)}MB`
      : `${Math.round(metrics.sharedBuffersGb * 1024)}MB`;
  const ec = `${Math.round(metrics.effectiveCacheGb * 1024)}MB`;
  return [
    `# postgresql.conf — Connection & Memory Sizing (${input.cpuCores} vCPU / ${input.ramGb} GB RAM)`,
    `max_connections = ${metrics.recommendedMaxConnections}`,
    `superuser_reserved_connections = ${Math.min(5, metrics.reservedConnections)}`,
    `shared_buffers = ${sb}`,
    `effective_cache_size = ${ec}`,
    `random_page_cost = ${input.storage === 'ssd' ? '1.1' : '4.0'}`,
    `effective_io_concurrency = ${input.storage === 'ssd' ? '200' : '2'}`,
    'idle_in_transaction_session_timeout = 30000  # 30s — kills leaked transactions',
  ].join('\n');
}

export const PG_OUTPUT_FORMATS = [
  { id: 'pgbouncer', label: 'pgbouncer.ini', filename: 'pgbouncer.ini', render: renderPgBouncerIni },
  { id: 'prisma', label: 'Prisma', filename: 'prisma.env', render: renderPrismaConfig },
  { id: 'hikari', label: 'HikariCP', filename: 'application.properties', render: renderHikariConfig },
  { id: 'sqlalchemy', label: 'SQLAlchemy', filename: 'db.py', render: renderSqlAlchemyConfig },
  { id: 'nodepg', label: 'node-postgres', filename: 'pool.js', render: renderNodePgConfig },
  { id: 'pgconf', label: 'postgresql.conf', filename: 'postgresql.conf', render: renderPostgresConf },
];

export function renderPgFormat(formatId, result) {
  const fmt = PG_OUTPUT_FORMATS.find((f) => f.id === formatId) || PG_OUTPUT_FORMATS[0];
  return { format: fmt, code: fmt.render(result) };
}

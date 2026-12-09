/**
 * Docker Compose to Podman Quadlet Converter — Pure-Frontend Engine
 * Includes a self-contained YAML subset parser covering Docker Compose specs
 * and maps services/networks/volumes to .container/.network/.volume/.pod units.
 */

export const COMPOSE_EXAMPLES = {
  'web-postgres-redis': {
    id: 'web-postgres-redis',
    label: 'Web App + Postgres + Redis',
    description: 'Full-stack app with named volumes, healthchecks, and custom network',
    yaml: `services:
  web:
    image: ghcr.io/acme/webapp:latest
    container_name: webapp
    restart: unless-stopped
    ports:
      - "8080:3000"
    environment:
      NODE_ENV: production
      DATABASE_URL: postgres://app:secret@db:5432/appdb
      REDIS_URL: redis://cache:6379
    depends_on:
      - db
      - cache
    networks:
      - backend

  db:
    image: docker.io/library/postgres:16-alpine
    restart: always
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: secret
      POSTGRES_DB: appdb
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d appdb"]
      interval: 10s
      timeout: 5s
      retries: 5
    networks:
      - backend

  cache:
    image: docker.io/library/redis:7-alpine
    restart: unless-stopped
    command: ["redis-server", "--appendonly", "yes"]
    volumes:
      - redisdata:/data
    networks:
      - backend

volumes:
  pgdata:
  redisdata:

networks:
  backend:
`,
  },
  'caddy-proxy': {
    id: 'caddy-proxy',
    label: 'Caddy + API Service',
    description: 'Auto-HTTPS reverse proxy with bind mounts and env_file',
    yaml: `services:
  caddy:
    image: docker.io/library/caddy:2-alpine
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on:
      - api
    networks:
      - edge

  api:
    image: ghcr.io/acme/go-api:1.4
    restart: on-failure
    env_file:
      - .env.production
    read_only: true
    user: "1000:1000"
    networks:
      - edge

volumes:
  caddy_data:
  caddy_config:

networks:
  edge:
`,
  },
  wordpress: {
    id: 'wordpress',
    label: 'WordPress + MariaDB',
    description: 'Classic CMS stack with persistent uploads & DB volume',
    yaml: `services:
  wordpress:
    image: docker.io/library/wordpress:6-php8.3-apache
    restart: always
    ports:
      - "8000:80"
    environment:
      - WORDPRESS_DB_HOST=mariadb:3306
      - WORDPRESS_DB_USER=wpuser
      - WORDPRESS_DB_PASSWORD=wppass
      - WORDPRESS_DB_NAME=wpdb
    volumes:
      - wp_content:/var/www/html/wp-content
    depends_on:
      - mariadb

  mariadb:
    image: docker.io/library/mariadb:11
    restart: always
    environment:
      - MARIADB_DATABASE=wpdb
      - MARIADB_USER=wpuser
      - MARIADB_PASSWORD=wppass
      - MARIADB_ROOT_PASSWORD=rootpass
    volumes:
      - db_data:/var/lib/mysql

volumes:
  wp_content:
  db_data:
`,
  },
};

/* ==========================================================================
   Lightweight Pure-JS YAML Parser (Docker Compose subset)
   ========================================================================== */

function stripInlineComment(str) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && str[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(str[i - 1]))) {
      return str.slice(0, i).trimEnd();
    }
  }
  return str.trimEnd();
}

function splitFlowItems(inner) {
  const items = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
      else if (ch === ',' && depth === 0) {
        items.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;

  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const inner = s.slice(1, -1);
    return s.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n') : inner.replace(/''/g, "'");
  }

  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowItems(inner).map((item) => parseScalar(item));
  }

  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const part of splitFlowItems(inner)) {
      const colonIdx = findKeyColon(part);
      if (colonIdx > 0) {
        const k = parseScalar(part.slice(0, colonIdx));
        const v = parseScalar(part.slice(colonIdx + 1));
        obj[String(k)] = v;
      }
    }
    return obj;
  }

  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function findKeyColon(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && line[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === ':' && !inSingle && !inDouble) {
      if (i === line.length - 1 || /\s/.test(line[i + 1])) {
        return i;
      }
    }
  }
  return -1;
}

export function parseSimpleYaml(yamlText) {
  const rawLines = yamlText.replace(/\r\n/g, '\n').split('\n');
  const lines = [];

  for (let i = 0; i < rawLines.length; i++) {
    const stripped = stripInlineComment(rawLines[i]);
    if (!stripped.trim() || stripped.trim() === '---' || stripped.trim() === '...') continue;
    const indent = stripped.match(/^ */)[0].length;
    if (stripped.slice(0, indent).includes('\t')) {
      throw new Error(`Line ${i + 1}: YAML indentation must use spaces, not tabs.`);
    }
    lines.push({ indent, text: stripped.trim(), lineNo: i + 1 });
  }

  let idx = 0;

  function parseNode(minIndent) {
    if (idx >= lines.length || lines[idx].indent < minIndent) return null;

    if (lines[idx].text.startsWith('- ') || lines[idx].text === '-') {
      return parseSequence(lines[idx].indent);
    }
    return parseMapping(lines[idx].indent);
  }

  function parseSequence(seqIndent) {
    const arr = [];
    while (idx < lines.length && lines[idx].indent === seqIndent && (lines[idx].text.startsWith('- ') || lines[idx].text === '-')) {
      const rest = lines[idx].text === '-' ? '' : lines[idx].text.slice(2).trim();
      idx++;

      if (!rest) {
        if (idx < lines.length && lines[idx].indent > seqIndent) {
          arr.push(parseNode(lines[idx].indent));
        } else {
          arr.push(null);
        }
        continue;
      }

      const colonIdx = findKeyColon(rest);
      const isQuoted = (rest.startsWith('"') && rest.endsWith('"')) || (rest.startsWith("'") && rest.endsWith("'"));
      if (colonIdx > 0 && !isQuoted && !rest.startsWith('[') && !rest.startsWith('{')) {
        // Inline mapping item inside sequence, e.g. `- type: bind`
        const itemObj = {};
        const k = String(parseScalar(rest.slice(0, colonIdx)));
        const valPart = rest.slice(colonIdx + 1).trim();
        if (valPart) {
          itemObj[k] = parseScalar(valPart);
        } else if (idx < lines.length && lines[idx].indent > seqIndent + 2) {
          itemObj[k] = parseNode(lines[idx].indent);
        } else {
          itemObj[k] = null;
        }
        // Parse any sibling keys indented under this sequence item
        if (idx < lines.length && lines[idx].indent > seqIndent) {
          const extra = parseMapping(lines[idx].indent);
          Object.assign(itemObj, extra);
        }
        arr.push(itemObj);
      } else {
        arr.push(parseScalar(rest));
      }
    }
    return arr;
  }

  function parseMapping(mapIndent) {
    const obj = {};
    while (idx < lines.length && lines[idx].indent === mapIndent) {
      const { text, lineNo } = lines[idx];
      if (text.startsWith('- ') || text === '-') break;

      const colonIdx = findKeyColon(text);
      if (colonIdx < 0) {
        throw new Error(`Line ${lineNo}: Expected "key: value" mapping, got "${text}"`);
      }

      const key = String(parseScalar(text.slice(0, colonIdx)));
      const valPart = text.slice(colonIdx + 1).trim();
      idx++;

      if (valPart === '|' || valPart === '>') {
        const blockLines = [];
        const baseIndent = idx < lines.length ? lines[idx].indent : mapIndent + 2;
        while (idx < lines.length && lines[idx].indent >= baseIndent && lines[idx].indent > mapIndent) {
          blockLines.push(lines[idx].text);
          idx++;
        }
        obj[key] = blockLines.join(valPart === '|' ? '\n' : ' ');
      } else if (valPart !== '') {
        obj[key] = parseScalar(valPart);
      } else if (idx < lines.length && lines[idx].indent > mapIndent) {
        obj[key] = parseNode(lines[idx].indent);
      } else {
        obj[key] = null;
      }
    }
    return obj;
  }

  if (lines.length === 0) return {};
  return parseNode(lines[0].indent);
}

/* ==========================================================================
   Compose -> Podman Quadlet Converter
   ========================================================================== */

function sanitizeName(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/^-+|-+$/g, '') || 'service';
}

function mapRestartPolicy(restart) {
  const val = String(restart || '').toLowerCase();
  if (val === 'always' || val === 'unless-stopped') return 'always';
  if (val.startsWith('on-failure')) return 'on-failure';
  if (val === 'no') return 'no';
  return 'on-failure';
}

function formatPort(portSpec) {
  if (typeof portSpec === 'string' || typeof portSpec === 'number') {
    return String(portSpec);
  }
  if (portSpec && typeof portSpec === 'object') {
    const hostIp = portSpec.host_ip ? `${portSpec.host_ip}:` : '';
    const pub = portSpec.published ? `${portSpec.published}:` : '';
    const target = portSpec.target || '';
    const proto = portSpec.protocol && portSpec.protocol !== 'tcp' ? `/${portSpec.protocol}` : '';
    return `${hostIp}${pub}${target}${proto}`;
  }
  return null;
}

function formatVolume(volSpec, declaredVolumes, options) {
  let source = '';
  let target = '';
  let opts = [];

  if (typeof volSpec === 'string') {
    const parts = volSpec.split(':');
    if (parts.length >= 2) {
      source = parts[0];
      target = parts[1];
      if (parts[2]) opts = parts[2].split(',').filter(Boolean);
    } else {
      return { line: null, namedVolume: null };
    }
  } else if (volSpec && typeof volSpec === 'object') {
    source = volSpec.source || '';
    target = volSpec.target || '';
    if (volSpec.read_only) opts.push('ro');
  } else {
    return { line: null, namedVolume: null };
  }

  const isBindMount =
    source.startsWith('.') || source.startsWith('/') || source.startsWith('~') || source.includes('/');

  let namedVolume = null;
  let quadletSource = source;

  if (!isBindMount && source) {
    namedVolume = sanitizeName(source);
    declaredVolumes.add(namedVolume);
    quadletSource = `${namedVolume}.volume`;
  } else if (isBindMount && options.selinuxRelabel && !opts.includes('Z') && !opts.includes('z')) {
    opts.push('Z');
  }

  const optStr = opts.length ? `:${opts.join(',')}` : '';
  return {
    line: `${quadletSource}:${target}${optStr}`,
    namedVolume,
  };
}

function formatExec(cmd) {
  if (Array.isArray(cmd)) {
    return cmd
      .map((arg) => {
        const s = String(arg);
        return /\s/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
      })
      .join(' ');
  }
  return String(cmd);
}

export function convertComposeToQuadlet(yamlText, rawOptions = {}) {
  const options = {
    scope: rawOptions.scope === 'rootful' ? 'rootful' : 'rootless',
    autoUpdate: rawOptions.autoUpdate !== false,
    selinuxRelabel: Boolean(rawOptions.selinuxRelabel),
    usePod: Boolean(rawOptions.usePod),
    stackName: sanitizeName(rawOptions.stackName || 'app-stack'),
  };

  const warnings = [];
  let doc;
  try {
    doc = parseSimpleYaml(yamlText);
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      files: [],
      warnings: [],
      commands: '',
    };
  }

  if (!doc || typeof doc !== 'object' || !doc.services || typeof doc.services !== 'object') {
    return {
      ok: false,
      error: 'No top-level "services:" block found. Paste a valid docker-compose.yml file.',
      files: [],
      warnings: [],
      commands: '',
    };
  }

  const serviceEntries = Object.entries(doc.services);
  if (serviceEntries.length === 0) {
    return {
      ok: false,
      error: 'The "services:" section is empty.',
      files: [],
      warnings: [],
      commands: '',
    };
  }

  const declaredVolumes = new Set(
    doc.volumes && typeof doc.volumes === 'object' ? Object.keys(doc.volumes).map(sanitizeName) : []
  );
  const declaredNetworks = new Set(
    doc.networks && typeof doc.networks === 'object' ? Object.keys(doc.networks).map(sanitizeName) : []
  );

  // If multiple services exist and no explicit network is defined (and not using a Pod), create a shared default network.
  let defaultNetwork = null;
  if (!options.usePod && serviceEntries.length > 1 && declaredNetworks.size === 0) {
    defaultNetwork = `${options.stackName}`;
    declaredNetworks.add(defaultNetwork);
  }

  const files = [];
  const podPorts = [];
  const containerUnitNames = [];
  const wantedBy = options.scope === 'rootless' ? 'default.target' : 'multi-user.target';

  for (const [rawSvcName, svc] of serviceEntries) {
    if (!svc || typeof svc !== 'object') continue;
    const svcName = sanitizeName(rawSvcName);
    containerUnitNames.push(`${svcName}.service`);

    const unitLines = [`Description=${rawSvcName} container (Podman Quadlet)`];
    const containerLines = [];
    const serviceLines = [];

    // Warn on unsupported Compose keys
    if (svc.build) {
      warnings.push({
        level: 'info',
        title: `Service "${rawSvcName}" uses build:`,
        message:
          'Quadlet runs pre-built OCI images. Build and push the image first (`podman build -t localhost/' +
          svcName +
          ':latest .`) and reference it via Image=.',
      });
    }
    if (svc.deploy) {
      warnings.push({
        level: 'info',
        title: `Service "${rawSvcName}" uses deploy:`,
        message:
          'Swarm deploy keys (replicas/placement/resources) are not directly translated. Use systemd CPUQuota=/MemoryMax= under [Service] if needed.',
      });
    }
    if (svc.profiles) {
      warnings.push({
        level: 'info',
        title: `Service "${rawSvcName}" uses profiles:`,
        message: 'Enable or disable individual Quadlet services with systemd instead of Compose profiles.',
      });
    }

    // Image
    const image = svc.image || `localhost/${svcName}:latest`;
    containerLines.push(`Image=${image}`);
    if (svc.container_name) {
      containerLines.push(`ContainerName=${svc.container_name}`);
    }
    if (options.autoUpdate && !String(image).startsWith('localhost/')) {
      containerLines.push('AutoUpdate=registry');
    }

    // Pod or Networks
    if (options.usePod) {
      containerLines.push(`Pod=${options.stackName}.pod`);
    } else {
      const svcNets = [];
      if (Array.isArray(svc.networks)) {
        svc.networks.forEach((n) => svcNets.push(sanitizeName(n)));
      } else if (svc.networks && typeof svc.networks === 'object') {
        Object.keys(svc.networks).forEach((n) => svcNets.push(sanitizeName(n)));
      } else if (defaultNetwork) {
        svcNets.push(defaultNetwork);
      }
      for (const net of svcNets) {
        declaredNetworks.add(net);
        containerLines.push(`Network=${net}.network`);
        unitLines.push(`After=${net}-network.service`);
      }
    }

    // Ports
    if (Array.isArray(svc.ports)) {
      for (const p of svc.ports) {
        const formatted = formatPort(p);
        if (!formatted) continue;
        if (options.usePod) {
          podPorts.push(formatted);
        } else {
          containerLines.push(`PublishPort=${formatted}`);
        }
      }
    }

    // Environment
    if (Array.isArray(svc.environment)) {
      for (const entry of svc.environment) {
        if (entry != null) containerLines.push(`Environment=${entry}`);
      }
    } else if (svc.environment && typeof svc.environment === 'object') {
      for (const [k, v] of Object.entries(svc.environment)) {
        containerLines.push(`Environment=${k}=${v ?? ''}`);
      }
    }

    // env_file
    if (typeof svc.env_file === 'string') {
      containerLines.push(`EnvironmentFile=${svc.env_file}`);
    } else if (Array.isArray(svc.env_file)) {
      for (const ef of svc.env_file) {
        if (typeof ef === 'string') containerLines.push(`EnvironmentFile=${ef}`);
        else if (ef && ef.path) containerLines.push(`EnvironmentFile=${ef.path}`);
      }
    }

    // Volumes
    if (Array.isArray(svc.volumes)) {
      for (const v of svc.volumes) {
        const { line } = formatVolume(v, declaredVolumes, options);
        if (line) containerLines.push(`Volume=${line}`);
      }
    }

    // Command & Entrypoint
    if (svc.entrypoint != null) {
      containerLines.push(`Entrypoint=${formatExec(svc.entrypoint)}`);
    }
    if (svc.command != null) {
      containerLines.push(`Exec=${formatExec(svc.command)}`);
    }
    if (svc.working_dir) containerLines.push(`WorkingDir=${svc.working_dir}`);
    if (svc.user) containerLines.push(`User=${svc.user}`);
    if (svc.hostname) containerLines.push(`HostName=${svc.hostname}`);
    if (svc.read_only === true) containerLines.push('ReadOnly=true');
    if (svc.shm_size) containerLines.push(`ShmSize=${svc.shm_size}`);

    if (svc.privileged === true) {
      containerLines.push('SecurityLabelDisable=true');
      warnings.push({
        level: 'danger',
        title: `Service "${rawSvcName}" sets privileged: true`,
        message:
          'Avoid privileged mode in Rootless Podman where possible. Prefer granting specific capabilities with AddCapability= instead.',
      });
    }

    if (Array.isArray(svc.cap_add)) {
      svc.cap_add.forEach((cap) => containerLines.push(`AddCapability=${cap}`));
    }
    if (Array.isArray(svc.cap_drop)) {
      svc.cap_drop.forEach((cap) => containerLines.push(`DropCapability=${cap}`));
    }

    if (Array.isArray(svc.tmpfs)) {
      svc.tmpfs.forEach((t) => containerLines.push(`Tmpfs=${t}`));
    } else if (typeof svc.tmpfs === 'string') {
      containerLines.push(`Tmpfs=${svc.tmpfs}`);
    }

    // Labels
    if (Array.isArray(svc.labels)) {
      svc.labels.forEach((l) => containerLines.push(`Label=${l}`));
    } else if (svc.labels && typeof svc.labels === 'object') {
      for (const [k, v] of Object.entries(svc.labels)) {
        containerLines.push(`Label=${k}=${v ?? ''}`);
      }
    }

    // Healthcheck
    if (svc.healthcheck && typeof svc.healthcheck === 'object') {
      const hc = svc.healthcheck;
      if (hc.test) {
        let cmdStr = '';
        if (Array.isArray(hc.test)) {
          const cleaned = hc.test[0] === 'CMD' || hc.test[0] === 'CMD-SHELL' ? hc.test.slice(1) : hc.test;
          cmdStr = cleaned.join(' ');
        } else {
          cmdStr = String(hc.test);
        }
        if (cmdStr) containerLines.push(`HealthCmd=${cmdStr}`);
      }
      if (hc.interval) containerLines.push(`HealthInterval=${hc.interval}`);
      if (hc.timeout) containerLines.push(`HealthTimeout=${hc.timeout}`);
      if (hc.retries != null) containerLines.push(`HealthRetries=${hc.retries}`);
      if (hc.start_period) containerLines.push(`HealthStartPeriod=${hc.start_period}`);
    }

    // depends_on -> [Unit] After/Requires
    const deps = [];
    if (Array.isArray(svc.depends_on)) {
      svc.depends_on.forEach((d) => deps.push(sanitizeName(d)));
    } else if (svc.depends_on && typeof svc.depends_on === 'object') {
      Object.keys(svc.depends_on).forEach((d) => deps.push(sanitizeName(d)));
    }
    for (const dep of deps) {
      unitLines.push(`After=${dep}.service`);
      unitLines.push(`Requires=${dep}.service`);
    }

    // Restart policy
    serviceLines.push(`Restart=${mapRestartPolicy(svc.restart)}`);
    serviceLines.push('TimeoutStartSec=900');

    const content = [
      '[Unit]',
      ...unitLines,
      '',
      '[Container]',
      ...containerLines,
      '',
      '[Service]',
      ...serviceLines,
      '',
      '[Install]',
      `WantedBy=${wantedBy}`,
      '',
    ].join('\n');

    files.push({
      name: `${svcName}.container`,
      type: 'container',
      content,
    });
  }

  // Optional .pod file
  if (options.usePod) {
    const podLines = ['[Unit]', `Description=${options.stackName} Podman Pod`, '', '[Pod]'];
    podLines.push(`PodName=${options.stackName}`);
    for (const p of podPorts) {
      podLines.push(`PublishPort=${p}`);
    }
    podLines.push('', '[Install]', `WantedBy=${wantedBy}`, '');
    files.unshift({
      name: `${options.stackName}.pod`,
      type: 'pod',
      content: podLines.join('\n'),
    });
  } else {
    // .network files
    for (const net of declaredNetworks) {
      files.push({
        name: `${net}.network`,
        type: 'network',
        content: `[Unit]\nDescription=${net} Podman network\n\n[Network]\nNetworkName=${net}\n`,
      });
    }
  }

  // .volume files
  for (const vol of declaredVolumes) {
    files.push({
      name: `${vol}.volume`,
      type: 'volume',
      content: `[Unit]\nDescription=${vol} Podman volume\n\n[Volume]\nVolumeName=${vol}\n`,
    });
  }

  // Activation commands
  const targetDir =
    options.scope === 'rootless' ? '~/.config/containers/systemd' : '/etc/containers/systemd';
  const ctl = options.scope === 'rootless' ? 'systemctl --user' : 'sudo systemctl';
  const startUnits = options.usePod
    ? `${options.stackName}-pod.service`
    : containerUnitNames.join(' ');

  const cmdLines = [
    `# 1. Create the Podman Quadlet directory and copy your downloaded files`,
    options.scope === 'rootless'
      ? `mkdir -p ${targetDir}`
      : `sudo mkdir -p ${targetDir}`,
    options.scope === 'rootless'
      ? `unzip -o podman-quadlets.zip -d ${targetDir}/`
      : `sudo unzip -o podman-quadlets.zip -d ${targetDir}/`,
    '',
  ];

  if (options.scope === 'rootless') {
    cmdLines.push('# 2. Keep rootless containers running after SSH logout');
    cmdLines.push('loginctl enable-linger $USER');
    cmdLines.push('');
  }

  cmdLines.push('# 3. Reload systemd so Podman Quadlet generator compiles the units');
  cmdLines.push(`${ctl} daemon-reload`);
  cmdLines.push('');
  cmdLines.push('# 4. Start and verify your services');
  cmdLines.push(`${ctl} start ${startUnits}`);
  cmdLines.push(`${ctl} status ${containerUnitNames[0]}`);

  if (options.autoUpdate) {
    cmdLines.push('');
    cmdLines.push('# Optional: Enable automatic image updates timer');
    cmdLines.push(`${ctl} enable --now podman-auto-update.timer`);
  }

  return {
    ok: true,
    error: null,
    files,
    warnings,
    commands: cmdLines.join('\n'),
    stats: {
      containers: containerUnitNames.length,
      networks: options.usePod ? 0 : declaredNetworks.size,
      volumes: declaredVolumes.size,
      pods: options.usePod ? 1 : 0,
    },
  };
}

/**
 * Nginx to Caddyfile Converter — Pure-Frontend Lexer, AST Parser & Emitter
 * Converts Nginx server/upstream/location blocks into clean Caddy v2 Caddyfiles,
 * tracking auto-eliminated SSL/WebSocket boilerplate and manual migration warnings.
 */

export const NGINX_EXAMPLES = {
  'reverse-proxy': {
    id: 'reverse-proxy',
    label: 'Reverse Proxy + SSL + WebSocket',
    description: 'Typical Node/Go app behind Certbot HTTPS & WebSocket upgrade headers',
    nginx: `server {
    listen 80;
    server_name app.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name app.example.com;

    ssl_certificate /etc/letsencrypt/live/app.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/app.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;

    gzip on;
    client_max_body_size 50M;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Frame-Options "SAMEORIGIN" always;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:8080/;
        proxy_set_header X-Custom-Gateway "edge-1";
    }
}`,
  },
  'load-balancer': {
    id: 'load-balancer',
    label: 'Upstream Load Balancer',
    description: 'Multi-backend upstream with least_conn policy & health headers',
    nginx: `upstream api_cluster {
    least_conn;
    server 10.0.0.11:8080;
    server 10.0.0.12:8080;
    server 10.0.0.13:8080;
}

server {
    listen 443 ssl;
    server_name api.example.com;

    ssl_certificate /etc/ssl/certs/api.crt;
    ssl_certificate_key /etc/ssl/private/api.key;

    access_log /var/log/nginx/api.access.log;

    location / {
        proxy_pass http://api_cluster;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}`,
  },
  'static-spa': {
    id: 'static-spa',
    label: 'Static React / Vue SPA',
    description: 'Static file serving with try_files fallback, gzip & redirects',
    nginx: `server {
    listen 443 ssl;
    server_name www.example.com;
    return 301 https://example.com$request_uri;
}

server {
    listen 443 ssl;
    server_name example.com;

    root /var/www/frontend/dist;
    index index.html;
    gzip on;

    add_header X-Content-Type-Options "nosniff" always;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /docs {
        return 302 https://docs.example.com$request_uri;
    }
}`,
  },
  'php-wordpress': {
    id: 'php-wordpress',
    label: 'PHP-FPM / WordPress',
    description: 'FastCGI PHP backend with root directory and static asset serving',
    nginx: `server {
    listen 443 ssl;
    server_name blog.example.com;

    root /var/www/wordpress;
    index index.php index.html;
    gzip on;

    location / {
        try_files $uri $uri/ /index.php?$args;
    }

    location ~ \\.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
    }
}`,
  },
};

/* ==========================================================================
   Nginx Lexer & Block AST Parser
   ========================================================================== */

export function tokenizeNginx(src) {
  const tokens = [];
  let i = 0;
  const len = src.length;

  while (i < len) {
    const ch = src[i];

    // Whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Comment
    if (ch === '#') {
      while (i < len && src[i] !== '\n') i++;
      continue;
    }

    // Punctuation
    if (ch === '{' || ch === '}' || ch === ';') {
      tokens.push({ type: ch, value: ch });
      i++;
      continue;
    }

    // Quoted string
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let val = '';
      while (i < len && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < len) {
          val += src[i + 1];
          i += 2;
        } else {
          val += src[i];
          i++;
        }
      }
      if (i < len && src[i] === quote) i++;
      tokens.push({ type: 'word', value: val, quoted: true });
      continue;
    }

    // Unquoted word
    let val = '';
    while (i < len && !/[\s{};#]/.test(src[i])) {
      val += src[i];
      i++;
    }
    tokens.push({ type: 'word', value: val, quoted: false });
  }

  return tokens;
}

export function parseNginxAst(src) {
  const tokens = tokenizeNginx(src);
  let idx = 0;

  function parseBlock(isTopLevel) {
    const nodes = [];
    while (idx < tokens.length) {
      const tok = tokens[idx];
      if (tok.type === '}') {
        if (isTopLevel) {
          throw new Error('Unexpected closing brace "}" at top level.');
        }
        idx++;
        return nodes;
      }
      if (tok.type === ';') {
        idx++;
        continue;
      }
      if (tok.type !== 'word') {
        throw new Error(`Unexpected token "${tok.value}"`);
      }

      const name = tok.value;
      idx++;
      const args = [];
      let children = null;

      while (idx < tokens.length && tokens[idx].type === 'word') {
        args.push(tokens[idx].value);
        idx++;
      }

      if (idx < tokens.length && tokens[idx].type === ';') {
        idx++;
      } else if (idx < tokens.length && tokens[idx].type === '{') {
        idx++;
        children = parseBlock(false);
      } else if (idx >= tokens.length) {
        // Tolerate missing trailing semicolon at EOF
      } else {
        throw new Error(`Expected ";" or "{" after directive "${name}"`);
      }

      nodes.push({ name, args, children });
    }

    if (!isTopLevel) {
      throw new Error('Unclosed block "{" — missing closing "}".');
    }
    return nodes;
  }

  return parseBlock(true);
}

/* ==========================================================================
   Caddyfile Emitter
   ========================================================================== */

const IGNORED_SSL_DIRECTIVES = new Set([
  'ssl_certificate',
  'ssl_certificate_key',
  'ssl_protocols',
  'ssl_ciphers',
  'ssl_prefer_server_ciphers',
  'ssl_session_cache',
  'ssl_session_timeout',
  'ssl_session_tickets',
  'ssl_stapling',
  'ssl_stapling_verify',
  'ssl_dhparam',
  'ssl_trusted_certificate',
]);

const AUTO_PROXY_HEADERS = new Set([
  'host',
  'x-real-ip',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'upgrade',
  'connection',
]);

const UNSUPPORTED_DIRECTIVES = new Set([
  'limit_req',
  'limit_req_zone',
  'proxy_cache',
  'proxy_cache_valid',
  'proxy_cache_path',
  'sub_filter',
  'geo',
  'map',
  'lua_package_path',
  'content_by_lua_block',
  'access_by_lua_block',
  'auth_request',
  'proxy_buffering',
  'proxy_read_timeout',
  'proxy_connect_timeout',
]);

function translateNginxVars(str) {
  return String(str)
    .replaceAll('$request_uri', '{uri}')
    .replaceAll('$uri', '{path}')
    .replaceAll('$host', '{host}')
    .replaceAll('$http_host', '{host}')
    .replaceAll('$scheme', '{scheme}')
    .replaceAll('$remote_addr', '{remote_host}')
    .replaceAll('$args', '{query}');
}

function cleanProxyTarget(rawTarget, upstreams) {
  const noProto = rawTarget.replace(/^https?:\/\//i, '');
  const slashIdx = noProto.indexOf('/');
  const hostPart = slashIdx >= 0 ? noProto.slice(0, slashIdx) : noProto;
  const hasTrailingPath = slashIdx >= 0;

  if (upstreams.has(hostPart)) {
    const up = upstreams.get(hostPart);
    return {
      targets: up.servers,
      lbPolicy: up.lbPolicy,
      stripsPrefix: hasTrailingPath,
      isHttps: rawTarget.startsWith('https://'),
    };
  }

  return {
    targets: [rawTarget.startsWith('https://') ? rawTarget.replace(/\/$/, '') : hostPart],
    lbPolicy: null,
    stripsPrefix: hasTrailingPath,
    isHttps: rawTarget.startsWith('https://'),
  };
}

function isPureHttpsRedirectServer(serverNode) {
  const children = serverNode.children || [];
  const listens = children.filter((c) => c.name === 'listen').map((c) => c.args.join(' '));
  const isPort80 = listens.some((l) => /\b80\b/.test(l)) && !listens.some((l) => /443|ssl/.test(l));
  if (!isPort80) return false;

  const ret = children.find((c) => c.name === 'return');
  if (!ret) return false;
  const code = ret.args[0];
  const dest = ret.args[1] || '';
  return (code === '301' || code === '308') && dest.startsWith('https://$host');
}

export function convertNginxToCaddy(nginxText) {
  const warnings = [];
  const simplified = new Set();

  if (!String(nginxText || '').trim()) {
    return {
      ok: false,
      error: 'Paste an Nginx server { ... } configuration block to convert.',
      caddyfile: '',
      warnings: [],
      simplified: [],
      stats: { nginxLines: 0, caddyLines: 0, savedPct: 0 },
    };
  }

  let ast;
  try {
    ast = parseNginxAst(nginxText);
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      caddyfile: '',
      warnings: [],
      simplified: [],
      stats: { nginxLines: 0, caddyLines: 0, savedPct: 0 },
    };
  }

  // Flatten top-level or inside `http { ... }`
  const topNodes = [];
  for (const node of ast) {
    if (node.name === 'http' && Array.isArray(node.children)) {
      topNodes.push(...node.children);
    } else {
      topNodes.push(node);
    }
  }

  // Collect upstreams
  const upstreams = new Map();
  for (const node of topNodes) {
    if (node.name === 'upstream' && node.args[0] && Array.isArray(node.children)) {
      const servers = [];
      let lbPolicy = null;
      for (const child of node.children) {
        if (child.name === 'server' && child.args[0]) {
          servers.push(child.args[0]);
        } else if (child.name === 'least_conn') {
          lbPolicy = 'least_conn';
        } else if (child.name === 'ip_hash') {
          lbPolicy = 'ip_hash';
        }
      }
      upstreams.set(node.args[0], { servers, lbPolicy });
    }
  }

  const serverNodes = topNodes.filter((n) => n.name === 'server' && Array.isArray(n.children));
  if (serverNodes.length === 0) {
    return {
      ok: false,
      error: 'No "server { ... }" blocks found in input.',
      caddyfile: '',
      warnings: [],
      simplified: [],
      stats: { nginxLines: 0, caddyLines: 0, savedPct: 0 },
    };
  }

  // Track domains that have an HTTPS/main server block so we can skip redundant port-80 redirect blocks
  const httpsDomains = new Set();
  for (const srv of serverNodes) {
    if (!isPureHttpsRedirectServer(srv)) {
      const sn = srv.children.find((c) => c.name === 'server_name');
      if (sn) sn.args.forEach((d) => httpsDomains.add(d));
    }
  }

  const blocksOutput = [];

  for (const srv of serverNodes) {
    const children = srv.children;
    const snNode = children.find((c) => c.name === 'server_name');
    const domains = snNode ? snNode.args.filter((d) => d !== '_') : [];

    // Skip pure HTTP->HTTPS redirect block if main domain block exists
    if (isPureHttpsRedirectServer(srv) && domains.some((d) => httpsDomains.has(d))) {
      simplified.add('HTTP → HTTPS 301 redirect (built-in to Caddy)');
      continue;
    }

    const listens = children.filter((c) => c.name === 'listen').map((c) => c.args.join(' '));
    const isHttpOnly =
      listens.length > 0 && listens.every((l) => /\b80\b/.test(l) && !/443|ssl/.test(l));

    let siteAddress;
    if (domains.length > 0) {
      siteAddress = isHttpOnly ? domains.map((d) => `http://${d}`).join(', ') : domains.join(', ');
    } else {
      siteAddress = ':80';
    }

    const bodyLines = [];
    let hasRoot = false;
    let hasPhpFastcgi = false;
    let phpTarget = null;
    let hasFileServer = false;
    let fileServerBrowse = false;

    // First scan PHP fastcgi locations so we can hoist cleanly
    for (const child of children) {
      if (child.name === 'location' && Array.isArray(child.children)) {
        const fcgi = child.children.find((d) => d.name === 'fastcgi_pass');
        if (fcgi && fcgi.args[0]) {
          hasPhpFastcgi = true;
          phpTarget = fcgi.args[0].startsWith('unix:')
            ? `unix/${fcgi.args[0].slice(5)}`
            : fcgi.args[0];
        }
      }
    }

    for (const dir of children) {
      if (dir.name === 'listen' || dir.name === 'server_name' || dir.name === 'index') {
        continue;
      }

      if (IGNORED_SSL_DIRECTIVES.has(dir.name)) {
        simplified.add('Manual SSL/TLS certificates & cipher suites (Auto-HTTPS)');
        continue;
      }

      if (dir.name === 'include') {
        const target = dir.args.join(' ');
        if (/letsencrypt|ssl|tls|certbot/i.test(target)) {
          simplified.add('Certbot / Let\'s Encrypt SSL include snippets');
        } else {
          warnings.push({
            level: 'info',
            title: `Manual review: include ${target}`,
            message: 'Nginx include files cannot be read from the browser. Convert any custom directives inside that file separately.',
          });
        }
        continue;
      }

      if (dir.name === 'root' && dir.args[0]) {
        hasRoot = true;
        bodyLines.push(`\troot * ${dir.args[0]}`);
        continue;
      }

      if (dir.name === 'gzip' && dir.args[0] === 'on') {
        bodyLines.push('\tencode zstd gzip');
        continue;
      }

      if (dir.name === 'client_max_body_size' && dir.args[0]) {
        bodyLines.push('\trequest_body {');
        bodyLines.push(`\t\tmax_size ${dir.args[0].toUpperCase()}`);
        bodyLines.push('\t}');
        continue;
      }

      if (dir.name === 'access_log' && dir.args[0] && dir.args[0] !== 'off') {
        bodyLines.push('\tlog {');
        bodyLines.push(`\t\toutput file ${dir.args[0]}`);
        bodyLines.push('\t}');
        continue;
      }

      if (dir.name === 'autoindex' && dir.args[0] === 'on') {
        fileServerBrowse = true;
        hasFileServer = true;
        continue;
      }

      if (dir.name === 'add_header' && dir.args.length >= 2) {
        const hName = dir.args[0];
        const hVal = dir.args[1];
        bodyLines.push(`\theader ${hName} "${hVal}"`);
        continue;
      }

      if (dir.name === 'return' && dir.args.length >= 1) {
        const code = dir.args[0];
        const dest = dir.args[1] ? translateNginxVars(dir.args[1]) : '';
        if (code === '301' || code === '308') {
          bodyLines.push(`\tredir ${dest} permanent`);
        } else if (code === '302' || code === '307') {
          bodyLines.push(`\tredir ${dest} temporary`);
        } else {
          bodyLines.push(`\trespond "${dest}" ${code}`);
        }
        continue;
      }

      if (dir.name === 'location' && Array.isArray(dir.children)) {
        const mod =
          dir.args.length >= 2 && ['=', '~', '~*', '^~'].includes(dir.args[0]) ? dir.args[0] : '';
        const locPath = mod ? dir.args[1] : dir.args[0] || '/';

        // Skip php fastcgi location because we emit php_fastcgi at site level
        if (dir.children.some((d) => d.name === 'fastcgi_pass')) {
          continue;
        }

        const proxyDir = dir.children.find((d) => d.name === 'proxy_pass');
        const tryFilesDir = dir.children.find((d) => d.name === 'try_files');
        const returnDir = dir.children.find((d) => d.name === 'return');
        const locHeaders = dir.children.filter((d) => d.name === 'add_header');
        const customProxyHeaders = [];

        for (const ld of dir.children) {
          if (ld.name === 'proxy_http_version') {
            simplified.add('WebSocket proxy_http_version / Upgrade boilerplate');
          } else if (ld.name === 'proxy_set_header' && ld.args.length >= 2) {
            const hKey = ld.args[0].toLowerCase();
            if (AUTO_PROXY_HEADERS.has(hKey)) {
              if (hKey === 'upgrade' || hKey === 'connection') {
                simplified.add('WebSocket proxy_http_version / Upgrade boilerplate');
              } else {
                simplified.add('Standard Host & X-Forwarded-* proxy headers');
              }
            } else {
              customProxyHeaders.push({ name: ld.args[0], value: translateNginxVars(ld.args[1]) });
            }
          } else if (UNSUPPORTED_DIRECTIVES.has(ld.name)) {
            warnings.push({
              level: 'info',
              title: `Manual migration needed: ${ld.name}`,
              message: `Directive "${ld.name} ${ld.args.join(' ')}" inside location ${locPath} does not have a 1:1 Caddyfile built-in equivalent.`,
            });
          } else if (ld.name === 'if') {
            warnings.push({
              level: 'info',
              title: `Complex Nginx "if" block in location ${locPath}`,
              message: 'Rewrite conditional Nginx "if" logic using Caddy named matchers (@matcher { ... }).',
            });
          }
        }

        if (locPath === '/' && !mod) {
          // Root location — emit directly at site block level for clean idiomatic Caddyfile
          if (proxyDir && proxyDir.args[0]) {
            const targetInfo = cleanProxyTarget(proxyDir.args[0], upstreams);
            if (targetInfo.lbPolicy || customProxyHeaders.length > 0) {
              bodyLines.push(`\treverse_proxy ${targetInfo.targets.join(' ')} {`);
              if (targetInfo.lbPolicy) bodyLines.push(`\t\tlb_policy ${targetInfo.lbPolicy}`);
              for (const ch of customProxyHeaders) {
                bodyLines.push(`\t\theader_up ${ch.name} "${ch.value}"`);
              }
              bodyLines.push('\t}');
            } else {
              bodyLines.push(`\treverse_proxy ${targetInfo.targets.join(' ')}`);
            }
          } else if (tryFilesDir) {
            if (!hasPhpFastcgi) {
              const fallback = tryFilesDir.args[tryFilesDir.args.length - 1];
              if (fallback && fallback.startsWith('/') && !fallback.includes('.php')) {
                bodyLines.push(`\ttry_files {path} ${fallback}`);
              }
              hasFileServer = true;
            }
          } else if (returnDir) {
            const code = returnDir.args[0];
            const dest = returnDir.args[1] ? translateNginxVars(returnDir.args[1]) : '';
            bodyLines.push(
              code === '301' || code === '308'
                ? `\tredir ${dest} permanent`
                : code === '302'
                  ? `\tredir ${dest} temporary`
                  : `\trespond "${dest}" ${code}`
            );
          }
          for (const lh of locHeaders) {
            bodyLines.push(`\theader ${lh.args[0]} "${lh.args[1]}"`);
          }
        } else {
          // Sub-path location
          const cleanPrefix = locPath.endsWith('/') ? `${locPath}*` : `${locPath}*`;
          const matcher = mod === '=' ? locPath : cleanPrefix;

          if (proxyDir && proxyDir.args[0]) {
            const targetInfo = cleanProxyTarget(proxyDir.args[0], upstreams);
            const directive = targetInfo.stripsPrefix ? 'handle_path' : 'handle';
            bodyLines.push(`\t${directive} ${matcher} {`);
            if (targetInfo.lbPolicy || customProxyHeaders.length > 0) {
              bodyLines.push(`\t\treverse_proxy ${targetInfo.targets.join(' ')} {`);
              if (targetInfo.lbPolicy) bodyLines.push(`\t\t\tlb_policy ${targetInfo.lbPolicy}`);
              for (const ch of customProxyHeaders) {
                bodyLines.push(`\t\t\theader_up ${ch.name} "${ch.value}"`);
              }
              bodyLines.push('\t\t}');
            } else {
              bodyLines.push(`\t\treverse_proxy ${targetInfo.targets.join(' ')}`);
            }
            for (const lh of locHeaders) {
              bodyLines.push(`\t\theader ${lh.args[0]} "${lh.args[1]}"`);
            }
            bodyLines.push('\t}');
          } else if (returnDir) {
            const code = returnDir.args[0];
            const dest = returnDir.args[1] ? translateNginxVars(returnDir.args[1]) : '';
            const perm = code === '301' || code === '308' ? 'permanent' : 'temporary';
            bodyLines.push(`\tredir ${matcher} ${dest} ${perm}`);
          } else {
            bodyLines.push(`\thandle ${matcher} {`);
            for (const lh of locHeaders) {
              bodyLines.push(`\t\theader ${lh.args[0]} "${lh.args[1]}"`);
            }
            bodyLines.push('\t\tfile_server');
            bodyLines.push('\t}');
          }
        }
        continue;
      }

      if (dir.name === 'rewrite' && dir.args.length >= 2) {
        const dest = translateNginxVars(dir.args[1]);
        const flag = dir.args[2] === 'permanent' ? 'permanent' : 'temporary';
        bodyLines.push(`\t# Review regex rewrite from: rewrite ${dir.args.join(' ')}`);
        bodyLines.push(`\tredir ${dest} ${flag}`);
        warnings.push({
          level: 'info',
          title: `Review rewrite rule: ${dir.args[0]}`,
          message: 'Regex-based Nginx rewrite directives may require a Caddy path_regexp matcher for capture groups.',
        });
        continue;
      }

      if (UNSUPPORTED_DIRECTIVES.has(dir.name) || dir.name === 'if') {
        warnings.push({
          level: 'info',
          title: `Manual migration needed: ${dir.name}`,
          message: `Directive "${dir.name} ${dir.args.join(' ')}" needs manual translation or a Caddy plugin.`,
        });
      }
    }

    if (hasPhpFastcgi && phpTarget) {
      bodyLines.push(`\tphp_fastcgi ${phpTarget}`);
      hasFileServer = true;
    }

    if (hasFileServer || (hasRoot && bodyLines.every((l) => !l.includes('reverse_proxy') && !l.includes('redir')))) {
      bodyLines.push(fileServerBrowse ? '\tfile_server browse' : '\tfile_server');
    }

    blocksOutput.push(`${siteAddress} {\n${bodyLines.join('\n')}\n}`);
  }

  const caddyfile = blocksOutput.join('\n\n') + '\n';
  const nginxLines = nginxText.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length;
  const caddyLines = caddyfile.split('\n').filter((l) => l.trim()).length;
  const savedPct = nginxLines > 0 ? Math.max(0, Math.round(((nginxLines - caddyLines) / nginxLines) * 100)) : 0;

  return {
    ok: true,
    error: null,
    caddyfile,
    warnings,
    simplified: Array.from(simplified),
    stats: {
      nginxLines,
      caddyLines,
      savedPct,
    },
  };
}

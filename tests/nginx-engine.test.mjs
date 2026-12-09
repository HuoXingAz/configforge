import test from 'node:test';
import assert from 'node:assert/strict';
import { NGINX_EXAMPLES, convertNginxToCaddy } from '../src/assets/js/nginx-engine.js';

test('converts reverse proxy with SSL & WebSocket, removing redundant redirect and SSL boilerplate', () => {
  const res = convertNginxToCaddy(NGINX_EXAMPLES['reverse-proxy'].nginx);
  assert.equal(res.ok, true);
  assert.match(res.caddyfile, /^app\.example\.com \{/);
  assert.match(res.caddyfile, /reverse_proxy 127\.0\.0\.1:3000/);
  assert.match(res.caddyfile, /handle_path \/api\/\*/);
  assert.match(res.caddyfile, /header_up X-Custom-Gateway "edge-1"/);
  assert.match(res.caddyfile, /encode zstd gzip/);
  assert.match(res.caddyfile, /max_size 50M/);
  assert.ok(res.simplified.length >= 3, 'Should track stripped SSL, redirect, and WebSocket boilerplate');
  assert.ok(res.stats.savedPct > 20);
});

test('resolves upstream load balancer with least_conn policy', () => {
  const res = convertNginxToCaddy(NGINX_EXAMPLES['load-balancer'].nginx);
  assert.equal(res.ok, true);
  assert.match(res.caddyfile, /reverse_proxy 10\.0\.0\.11:8080 10\.0\.0\.12:8080 10\.0\.0\.13:8080/);
  assert.match(res.caddyfile, /lb_policy least_conn/);
  assert.match(res.caddyfile, /output file \/var\/log\/nginx\/api\.access\.log/);
});

test('converts static SPA with try_files and redirect', () => {
  const res = convertNginxToCaddy(NGINX_EXAMPLES['static-spa'].nginx);
  assert.equal(res.ok, true);
  assert.match(res.caddyfile, /www\.example\.com \{/);
  assert.match(res.caddyfile, /redir https:\/\/example\.com\{uri\} permanent/);
  assert.match(res.caddyfile, /root \* \/var\/www\/frontend\/dist/);
  assert.match(res.caddyfile, /try_files \{path\} \/index\.html/);
  assert.match(res.caddyfile, /file_server/);
});

test('converts PHP-FPM Unix socket to php_fastcgi', () => {
  const res = convertNginxToCaddy(NGINX_EXAMPLES['php-wordpress'].nginx);
  assert.equal(res.ok, true);
  assert.match(res.caddyfile, /php_fastcgi unix\/\/run\/php\/php8\.3-fpm\.sock/);
  assert.match(res.caddyfile, /file_server/);
});

test('emits warning for unsupported Nginx directives like limit_req', () => {
  const res = convertNginxToCaddy(`server {
    listen 443 ssl;
    server_name test.example.com;
    location / {
      limit_req zone=one burst=5;
      proxy_pass http://127.0.0.1:4000;
    }
  }`);
  assert.equal(res.ok, true);
  assert.ok(res.warnings.some((w) => /limit_req/.test(w.title)));
});

import { NGINX_EXAMPLES, convertNginxToCaddy } from './nginx-engine.js';
import { initTheme } from './theme.js';

function escapeHtml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function highlightCaddyfile(code) {
  return code
    .split('\n')
    .map((line) => {
      const esc = escapeHtml(line);
      if (/^\s*#/.test(esc)) return `<span class="tok-com">${esc}</span>`;
      if (/^[^\s].*\{$/.test(esc)) {
        return `<span class="tok-fn">${esc.slice(0, -1)}</span>{`;
      }
      return esc
        .replace(/(&quot;[^&]*&quot;)/g, '<span class="tok-str">$1</span>')
        .replace(
          /^(\s*)(root|encode|header|reverse_proxy|handle_path|handle|try_files|file_server|php_fastcgi|redir|respond|log|output|request_body|max_size|lb_policy|header_up)\b/,
          '$1<span class="tok-kw">$2</span>'
        );
    })
    .join('\n');
}

function initNginxTool() {
  initTheme();

  const editor = document.getElementById('nginx-input');
  const exampleBtns = document.querySelectorAll('[data-example]');
  const outputEl = document.getElementById('caddy-output');
  const warningsEl = document.getElementById('warnings-container');
  const simplifiedPanel = document.getElementById('simplified-panel');
  const simplifiedList = document.getElementById('simplified-list');

  const statNginxEl = document.getElementById('stat-nginx-lines');
  const statCaddyEl = document.getElementById('stat-caddy-lines');
  const statSavedEl = document.getElementById('stat-saved-pct');

  const copyBtn = document.getElementById('btn-copy');
  const downloadBtn = document.getElementById('btn-download');

  const state = {
    activeExample: 'reverse-proxy',
    nginx: NGINX_EXAMPLES['reverse-proxy'].nginx,
  };

  let latestCaddyfile = '';

  if (editor) editor.value = state.nginx;

  function render() {
    exampleBtns.forEach((b) => b.classList.toggle('active', b.dataset.example === state.activeExample));

    const res = convertNginxToCaddy(state.nginx);

    if (!res.ok) {
      latestCaddyfile = '';
      if (warningsEl) {
        warningsEl.innerHTML = `<div class="alert-box danger" role="alert"><strong>Nginx Parse Error</strong><p>${escapeHtml(res.error)}</p></div>`;
      }
      if (simplifiedPanel) simplifiedPanel.style.display = 'none';
      if (outputEl) outputEl.textContent = '# Fix the Nginx syntax error on the left to generate a Caddyfile.';
      return;
    }

    latestCaddyfile = res.caddyfile;

    if (statNginxEl) statNginxEl.textContent = `${res.stats.nginxLines} lines`;
    if (statCaddyEl) statCaddyEl.textContent = `${res.stats.caddyLines} lines`;
    if (statSavedEl) statSavedEl.textContent = `-${res.stats.savedPct}% boilerplate`;

    if (simplifiedPanel && simplifiedList) {
      if (res.simplified.length > 0) {
        simplifiedPanel.style.display = 'block';
        simplifiedList.innerHTML = res.simplified
          .map((item) => `<span class="removed-chip">&#10003; ${escapeHtml(item)}</span>`)
          .join('');
      } else {
        simplifiedPanel.style.display = 'none';
      }
    }

    if (warningsEl) {
      warningsEl.innerHTML = res.warnings
        .map(
          (w) =>
            `<div class="alert-box ${escapeHtml(w.level)}" role="alert"><strong>${escapeHtml(w.title)}</strong><p>${escapeHtml(w.message)}</p></div>`
        )
        .join('');
    }

    if (outputEl) {
      outputEl.innerHTML = highlightCaddyfile(res.caddyfile);
    }
  }

  if (editor) {
    editor.addEventListener('input', () => {
      state.activeExample = null;
      state.nginx = editor.value;
      render();
    });
  }

  exampleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const ex = NGINX_EXAMPLES[btn.dataset.example];
      if (!ex) return;
      state.activeExample = ex.id;
      state.nginx = ex.nginx;
      if (editor) editor.value = ex.nginx;
      render();
    });
  });

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      if (!latestCaddyfile) return;
      await navigator.clipboard.writeText(latestCaddyfile).catch(() => {});
      const orig = copyBtn.textContent;
      copyBtn.textContent = 'Copied!';
      setTimeout(() => (copyBtn.textContent = orig), 1500);
    });
  }

  if (downloadBtn) {
    downloadBtn.addEventListener('click', () => {
      if (!latestCaddyfile) return;
      const blob = new Blob([latestCaddyfile], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Caddyfile';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
  }

  render();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initNginxTool);
} else {
  initNginxTool();
}

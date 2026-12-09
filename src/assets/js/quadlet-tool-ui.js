import { COMPOSE_EXAMPLES, convertComposeToQuadlet } from './quadlet-engine.js';
import { triggerZipDownload } from './zip-builder.js';
import { initTheme } from './theme.js';

function escapeHtml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function highlightIni(code) {
  return code
    .split('\n')
    .map((line) => {
      const esc = escapeHtml(line);
      if (/^\s*#/.test(esc)) return `<span class="tok-com">${esc}</span>`;
      if (/^\[.+\]$/.test(esc.trim())) return `<span class="tok-kw">${esc}</span>`;
      const eq = esc.indexOf('=');
      if (eq > 0) {
        return `<span class="tok-fn">${esc.slice(0, eq)}</span>=<span class="tok-str">${esc.slice(eq + 1)}</span>`;
      }
      return esc;
    })
    .join('\n');
}

function highlightBash(code) {
  return code
    .split('\n')
    .map((line) => {
      const esc = escapeHtml(line);
      if (/^\s*#/.test(esc)) return `<span class="tok-com">${esc}</span>`;
      return esc.replace(
        /^(\s*(?:sudo|mkdir|unzip|loginctl|systemctl))/,
        '<span class="tok-kw">$1</span>'
      );
    })
    .join('\n');
}

function initQuadletTool() {
  initTheme();

  const editor = document.getElementById('compose-input');
  const exampleBtns = document.querySelectorAll('[data-example]');
  const scopeBtns = document.querySelectorAll('[data-scope]');
  const autoUpdateCb = document.getElementById('toggle-autoupdate');
  const selinuxCb = document.getElementById('toggle-selinux');
  const podCb = document.getElementById('toggle-pod');

  const fileTabsEl = document.getElementById('quadlet-file-tabs');
  const outputCodeEl = document.getElementById('quadlet-code-output');
  const commandsCodeEl = document.getElementById('quadlet-commands-output');
  const warningsEl = document.getElementById('warnings-container');

  const statContainersEl = document.getElementById('stat-containers');
  const statNetworksEl = document.getElementById('stat-networks');
  const statVolumesEl = document.getElementById('stat-volumes');
  const statFilesEl = document.getElementById('stat-files');

  const copyFileBtn = document.getElementById('btn-copy-file');
  const downloadZipBtn = document.getElementById('btn-download-zip');
  const copyCmdsBtn = document.getElementById('btn-copy-cmds');

  const state = {
    yaml: COMPOSE_EXAMPLES['web-postgres-redis'].yaml,
    activeExample: 'web-postgres-redis',
    scope: 'rootless',
    autoUpdate: true,
    selinuxRelabel: false,
    usePod: false,
    activeFileName: null,
  };

  let latestResult = null;

  if (editor) {
    editor.value = state.yaml;
  }

  function render() {
    exampleBtns.forEach((b) => b.classList.toggle('active', b.dataset.example === state.activeExample));
    scopeBtns.forEach((b) => b.classList.toggle('active', b.dataset.scope === state.scope));

    const result = convertComposeToQuadlet(state.yaml, {
      scope: state.scope,
      autoUpdate: state.autoUpdate,
      selinuxRelabel: state.selinuxRelabel,
      usePod: state.usePod,
    });
    latestResult = result;

    if (!result.ok) {
      if (warningsEl) {
        warningsEl.innerHTML = `<div class="alert-box danger" role="alert"><strong>YAML Parse Error</strong><p>${escapeHtml(result.error)}</p></div>`;
      }
      if (fileTabsEl) fileTabsEl.innerHTML = '';
      if (outputCodeEl) outputCodeEl.textContent = '# Fix the docker-compose.yml error on the left to generate Quadlet files.';
      if (commandsCodeEl) commandsCodeEl.textContent = '';
      return;
    }

    if (statContainersEl) statContainersEl.textContent = String(result.stats.containers);
    if (statNetworksEl) statNetworksEl.textContent = String(result.stats.networks);
    if (statVolumesEl) statVolumesEl.textContent = String(result.stats.volumes);
    if (statFilesEl) statFilesEl.textContent = `${result.files.length} files`;

    if (warningsEl) {
      warningsEl.innerHTML = result.warnings
        .map(
          (w) =>
            `<div class="alert-box ${escapeHtml(w.level)}" role="alert"><strong>${escapeHtml(w.title)}</strong><p>${escapeHtml(w.message)}</p></div>`
        )
        .join('');
    }

    // Keep selected tab if still present
    if (!state.activeFileName || !result.files.some((f) => f.name === state.activeFileName)) {
      state.activeFileName = result.files[0]?.name || null;
    }

    if (fileTabsEl) {
      fileTabsEl.innerHTML = result.files
        .map(
          (f) =>
            `<button class="tab-btn ${f.name === state.activeFileName ? 'active' : ''}" type="button" role="tab" aria-selected="${f.name === state.activeFileName}" data-filename="${escapeHtml(f.name)}">${escapeHtml(f.name)}</button>`
        )
        .join('');

      fileTabsEl.querySelectorAll('[data-filename]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activeFileName = btn.dataset.filename;
          render();
        });
      });
    }

    const activeFile = result.files.find((f) => f.name === state.activeFileName) || result.files[0];
    if (outputCodeEl && activeFile) {
      outputCodeEl.innerHTML = highlightIni(activeFile.content);
    }
    if (commandsCodeEl) {
      commandsCodeEl.innerHTML = highlightBash(result.commands);
    }
  }

  if (editor) {
    editor.addEventListener('input', () => {
      state.yaml = editor.value;
      state.activeExample = null;
      render();
    });
  }

  exampleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const ex = COMPOSE_EXAMPLES[btn.dataset.example];
      if (!ex) return;
      state.activeExample = ex.id;
      state.yaml = ex.yaml;
      state.activeFileName = null;
      if (editor) editor.value = ex.yaml;
      render();
    });
  });

  scopeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scope = btn.dataset.scope;
      render();
    });
  });

  if (autoUpdateCb) {
    autoUpdateCb.addEventListener('change', (e) => {
      state.autoUpdate = e.target.checked;
      render();
    });
  }
  if (selinuxCb) {
    selinuxCb.addEventListener('change', (e) => {
      state.selinuxRelabel = e.target.checked;
      render();
    });
  }
  if (podCb) {
    podCb.addEventListener('change', (e) => {
      state.usePod = e.target.checked;
      state.activeFileName = null;
      render();
    });
  }

  if (copyFileBtn) {
    copyFileBtn.addEventListener('click', async () => {
      const activeFile = latestResult?.files?.find((f) => f.name === state.activeFileName);
      if (!activeFile) return;
      await navigator.clipboard.writeText(activeFile.content).catch(() => {});
      const orig = copyFileBtn.textContent;
      copyFileBtn.textContent = 'Copied!';
      setTimeout(() => (copyFileBtn.textContent = orig), 1500);
    });
  }

  if (downloadZipBtn) {
    downloadZipBtn.addEventListener('click', () => {
      if (!latestResult?.ok || !latestResult.files.length) return;
      triggerZipDownload(latestResult.files, 'podman-quadlets.zip');
    });
  }

  if (copyCmdsBtn) {
    copyCmdsBtn.addEventListener('click', async () => {
      if (!latestResult?.commands) return;
      await navigator.clipboard.writeText(latestResult.commands).catch(() => {});
      const orig = copyCmdsBtn.textContent;
      copyCmdsBtn.textContent = 'Copied!';
      setTimeout(() => (copyCmdsBtn.textContent = orig), 1500);
    });
  }

  render();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initQuadletTool);
} else {
  initQuadletTool();
}

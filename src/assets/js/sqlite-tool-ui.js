import {
  RAM_STOPS_MB,
  PRESETS,
  DEFAULT_INPUT,
  OUTPUT_FORMATS,
  computePragmas,
  renderFormat,
  serializeToQuery,
  parseFromQuery,
} from './sqlite-engine.js';
import { initTheme } from './theme.js';

function escapeHtml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Lightweight zero-dependency syntax highlighter for generated config output.
 */
function highlightCode(code, formatId) {
  return code
    .split('\n')
    .map((line) => {
      const escaped = escapeHtml(line);

      if (formatId === 'sql') {
        const commentIdx = escaped.indexOf('--');
        if (commentIdx === 0) {
          return `<span class="tok-com">${escaped}</span>`;
        }
        let mainPart = escaped;
        let commentPart = '';
        if (commentIdx > 0) {
          mainPart = escaped.slice(0, commentIdx);
          commentPart = `<span class="tok-com">${escaped.slice(commentIdx)}</span>`;
        }
        mainPart = mainPart
          .replace(/\b(PRAGMA)\b/g, '<span class="tok-kw">$1</span>')
          .replace(/\b(WAL|DELETE|NORMAL|FULL|OFF|ON|MEMORY|FILE|INCREMENTAL)\b/g, '<span class="tok-fn">$1</span>')
          .replace(/(^|\s)(-?\d+)\b/g, '$1<span class="tok-num">$2</span>');
        return mainPart + commentPart;
      }

      if (formatId === 'rails') {
        if (/^\s*#/.test(escaped)) return `<span class="tok-com">${escaped}</span>`;
        return escaped
          .replace(/^(\s*[\w_]+:)/, '<span class="tok-kw">$1</span>')
          .replace(/\b(-?\d+|true|false)\b/g, '<span class="tok-num">$1</span>');
      }

      // Node, Bun, Python, Go
      if (/^\s*(\/\/|#)/.test(escaped)) {
        return `<span class="tok-com">${escaped}</span>`;
      }

      return escaped
        .replace(/(&#39;[^&#]*&#39;|&quot;[^&]*&quot;)/g, '<span class="tok-str">$1</span>')
        .replace(
          /\b(import|from|const|export|default|def|return|package|func|if|err|nil|var)\b/g,
          '<span class="tok-kw">$1</span>'
        )
        .replace(/\b(-?\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
    })
    .join('\n');
}

function closestRamStopIndex(ramMb) {
  let bestIdx = 0;
  let bestDiff = Infinity;
  RAM_STOPS_MB.forEach((stop, idx) => {
    const diff = Math.abs(stop - ramMb);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

function formatRamLabel(ramMb) {
  return ramMb >= 1024 ? `${ramMb / 1024} GB (${ramMb} MB)` : `${ramMb} MB`;
}

function initSqliteGenerator() {
  initTheme();

  const fromUrl = parseFromQuery(window.location.search);
  const state = {
    input: fromUrl ? { ...fromUrl } : { ...DEFAULT_INPUT },
    activePreset: fromUrl ? null : 'web-app',
    activeFormat: 'sql',
  };

  // DOM references
  const presetBtns = document.querySelectorAll('[data-preset]');
  const ramSlider = document.getElementById('ram-slider');
  const ramValueEl = document.getElementById('ram-value');
  const ramChipBtns = document.querySelectorAll('[data-ram]');
  const segBtns = document.querySelectorAll('[data-field][data-value]');
  const fkCheckbox = document.getElementById('toggle-fk');
  const vacCheckbox = document.getElementById('toggle-vac');
  const optCheckbox = document.getElementById('toggle-opt');
  const tsCheckbox = document.getElementById('toggle-ts');

  const tabBtns = document.querySelectorAll('[data-format]');
  const codeOutputEl = document.getElementById('code-output');
  const breakdownBodyEl = document.getElementById('pragma-breakdown-body');
  const warningsEl = document.getElementById('warnings-container');

  const metricJournalEl = document.getElementById('metric-journal');
  const metricCacheEl = document.getElementById('metric-cache');
  const metricTimeoutEl = document.getElementById('metric-timeout');
  const metricDurabilityEl = document.getElementById('metric-durability');

  const copyBtn = document.getElementById('btn-copy');
  const downloadBtn = document.getElementById('btn-download');
  const shareBtn = document.getElementById('btn-share');

  let latestCode = '';
  let latestFilename = 'sqlite-pragmas.sql';

  function syncControlsFromState() {
    const { input, activePreset, activeFormat } = state;

    presetBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preset === activePreset);
    });

    const stopIdx = closestRamStopIndex(input.ramMb);
    if (ramSlider) ramSlider.value = String(stopIdx);
    if (ramValueEl) ramValueEl.textContent = formatRamLabel(input.ramMb);

    ramChipBtns.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.ram) === input.ramMb);
    });

    segBtns.forEach((btn) => {
      const field = btn.dataset.field;
      const val = btn.dataset.value;
      btn.classList.toggle('active', input[field] === val);
    });

    if (fkCheckbox) fkCheckbox.checked = input.foreignKeys;
    if (vacCheckbox) vacCheckbox.checked = input.incrementalVacuum;
    if (optCheckbox) optCheckbox.checked = input.optimizeOnClose;
    if (tsCheckbox) tsCheckbox.checked = input.trustedSchemaOff;

    tabBtns.forEach((btn) => {
      const isSelected = btn.dataset.format === activeFormat;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-selected', String(isSelected));
    });
  }

  function render() {
    syncControlsFromState();

    const result = computePragmas(state.input);
    const { format, code } = renderFormat(state.activeFormat, result);
    latestCode = code;
    latestFilename = format.filename;

    // Metrics
    if (metricJournalEl) {
      metricJournalEl.textContent = result.metrics.journalMode;
      metricJournalEl.className = `metric-val ${result.metrics.journalMode === 'WAL' ? 'good' : 'warn'}`;
    }
    if (metricCacheEl) {
      metricCacheEl.textContent = `${result.metrics.cacheMb} MiB / conn`;
    }
    if (metricTimeoutEl) {
      metricTimeoutEl.textContent = `${result.metrics.busyTimeoutMs} ms`;
    }
    if (metricDurabilityEl) {
      metricDurabilityEl.textContent = result.metrics.durabilityRating;
      const cls =
        result.input.durability === 'off'
          ? 'danger'
          : result.input.durability === 'full'
            ? 'good'
            : 'good';
      metricDurabilityEl.className = `metric-val ${cls}`;
    }

    // Warnings
    if (warningsEl) {
      warningsEl.innerHTML = result.warnings
        .map(
          (w) => `
          <div class="alert-box ${escapeHtml(w.level)}" role="alert">
            <strong>${escapeHtml(w.title)}</strong>
            <p>${escapeHtml(w.message)}</p>
          </div>`
        )
        .join('');
    }

    // Code Output
    if (codeOutputEl) {
      codeOutputEl.innerHTML = highlightCode(code, format.id);
    }

    // Breakdown Table
    if (breakdownBodyEl) {
      const rows = result.pragmas.map(
        (p) => `
        <tr>
          <td><code class="mono">${escapeHtml(p.name)}</code></td>
          <td><code class="mono">${escapeHtml(String(p.sqlValue))}</code></td>
          <td><span class="scope-badge ${p.scope}">${p.scope === 'database' ? 'DB-level (persisted)' : 'Per-connection'}</span></td>
          <td>${escapeHtml(p.summary)}</td>
        </tr>`
      );
      if (result.optimizeOnClose) {
        rows.push(`
        <tr>
          <td><code class="mono">optimize</code></td>
          <td><code class="mono">(on close)</code></td>
          <td><span class="scope-badge connection">Maintenance</span></td>
          <td>Runs lightweight query planner analysis so indexes stay optimal over time.</td>
        </tr>`);
      }
      breakdownBodyEl.innerHTML = rows.join('');
    }
  }

  // Event listeners
  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = PRESETS[btn.dataset.preset];
      if (!preset) return;
      state.activePreset = preset.id;
      state.input = { ...preset.config };
      render();
    });
  });

  if (ramSlider) {
    ramSlider.addEventListener('input', (e) => {
      const idx = Number(e.target.value);
      state.activePreset = null;
      state.input.ramMb = RAM_STOPS_MB[idx] || 1024;
      render();
    });
  }

  ramChipBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activePreset = null;
      state.input.ramMb = Number(btn.dataset.ram);
      render();
    });
  });

  segBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activePreset = null;
      state.input[btn.dataset.field] = btn.dataset.value;
      render();
    });
  });

  const bindToggle = (el, key) => {
    if (!el) return;
    el.addEventListener('change', (e) => {
      state.activePreset = null;
      state.input[key] = e.target.checked;
      render();
    });
  };
  bindToggle(fkCheckbox, 'foreignKeys');
  bindToggle(vacCheckbox, 'incrementalVacuum');
  bindToggle(optCheckbox, 'optimizeOnClose');
  bindToggle(tsCheckbox, 'trustedSchemaOff');

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const fmtExists = OUTPUT_FORMATS.some((f) => f.id === btn.dataset.format);
      if (!fmtExists) return;
      state.activeFormat = btn.dataset.format;
      render();
    });
  });

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(latestCode);
        const orig = copyBtn.textContent;
        copyBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyBtn.textContent = orig;
        }, 1600);
      } catch {
        // Fallback
        const ta = document.createElement('textarea');
        ta.value = latestCode;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
    });
  }

  if (downloadBtn) {
    downloadBtn.addEventListener('click', () => {
      const blob = new Blob([latestCode], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = latestFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
  }

  if (shareBtn) {
    shareBtn.addEventListener('click', async () => {
      const qs = serializeToQuery(state.input);
      const shareUrl = `${window.location.origin}${window.location.pathname}?${qs}`;
      window.history.replaceState(null, '', `?${qs}`);
      try {
        await navigator.clipboard.writeText(shareUrl);
        const orig = shareBtn.textContent;
        shareBtn.textContent = 'Link Copied!';
        setTimeout(() => {
          shareBtn.textContent = orig;
        }, 1600);
      } catch {
        shareBtn.textContent = 'URL Updated';
        setTimeout(() => {
          shareBtn.textContent = 'Share Link';
        }, 1600);
      }
    });
  }

  render();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSqliteGenerator);
} else {
  initSqliteGenerator();
}

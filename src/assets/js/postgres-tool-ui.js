import {
  PG_PRESETS,
  DEFAULT_PG_INPUT,
  PG_OUTPUT_FORMATS,
  calculatePostgresPool,
  renderPgFormat,
} from './postgres-engine.js';
import { initTheme } from './theme.js';

function escapeHtml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function highlightCode(code) {
  return code
    .split('\n')
    .map((line) => {
      const esc = escapeHtml(line);
      if (/^\s*(#|;|\/\/)/.test(esc)) return `<span class="tok-com">${esc}</span>`;
      if (/^\[.+\]$/.test(esc.trim())) return `<span class="tok-kw">${esc}</span>`;
      return esc
        .replace(/(&quot;[^&]*&quot;|&#39;[^&#]*&#39;)/g, '<span class="tok-str">$1</span>')
        .replace(/\b(import|from|export|const|new|datasource|provider|url|directUrl)\b/g, '<span class="tok-kw">$1</span>')
        .replace(/\b(\d+(?:\.\d+)?(?:MB|GB)?)\b/g, '<span class="tok-num">$1</span>');
    })
    .join('\n');
}

function initPostgresTool() {
  initTheme();

  const state = {
    input: { ...DEFAULT_PG_INPUT },
    activePreset: 'saas',
    activeFormat: 'pgbouncer',
  };

  const presetBtns = document.querySelectorAll('[data-preset]');
  const cpuInput = document.getElementById('pg-cpu');
  const cpuVal = document.getElementById('pg-cpu-val');
  const ramInput = document.getElementById('pg-ram');
  const ramVal = document.getElementById('pg-ram-val');
  const instInput = document.getElementById('pg-instances');
  const instVal = document.getElementById('pg-instances-val');
  const workersInput = document.getElementById('pg-workers');
  const workersVal = document.getElementById('pg-workers-val');
  const segBtns = document.querySelectorAll('[data-field][data-value]');
  const tabBtns = document.querySelectorAll('[data-format]');

  const mMaxConn = document.getElementById('m-max-conn');
  const mPerInst = document.getElementById('m-per-inst');
  const mPgbPool = document.getElementById('m-pgb-pool');
  const mConnRam = document.getElementById('m-conn-ram');

  const gaugePctLabel = document.getElementById('ram-gauge-label');
  const gaugeFill = document.getElementById('ram-gauge-fill');
  const warningsEl = document.getElementById('warnings-container');
  const codeEl = document.getElementById('code-output');
  const affiliateBox = document.getElementById('pg-affiliate-box');

  const copyBtn = document.getElementById('btn-copy');
  const downloadBtn = document.getElementById('btn-download');

  let latestCode = '';
  let latestFilename = 'pgbouncer.ini';

  function syncInputs() {
    const { input, activePreset, activeFormat } = state;
    presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.preset === activePreset));
    if (cpuInput) cpuInput.value = String(input.cpuCores);
    if (cpuVal) cpuVal.textContent = `${input.cpuCores} vCPU`;
    if (ramInput) ramInput.value = String(input.ramGb);
    if (ramVal) ramVal.textContent = `${input.ramGb} GB`;
    if (instInput) instInput.value = String(input.appInstances);
    if (instVal) instVal.textContent = `${input.appInstances} instances`;
    if (workersInput) workersInput.value = String(input.workersPerInstance);
    if (workersVal) workersVal.textContent = `${input.workersPerInstance} workers`;

    segBtns.forEach((b) => {
      b.classList.toggle('active', input[b.dataset.field] === b.dataset.value);
    });
    tabBtns.forEach((b) => {
      const sel = b.dataset.format === activeFormat;
      b.classList.toggle('active', sel);
      b.setAttribute('aria-selected', String(sel));
    });
  }

  function render() {
    syncInputs();
    const res = calculatePostgresPool(state.input);
    const { format, code } = renderPgFormat(state.activeFormat, res);
    latestCode = code;
    latestFilename = format.filename;

    if (mMaxConn) mMaxConn.textContent = String(res.metrics.recommendedMaxConnections);
    if (mPerInst) {
      mPerInst.textContent = `${res.metrics.perInstancePoolSize} / inst`;
      mPerInst.className = `metric-val ${res.highConnectionRisk ? 'danger' : 'good'}`;
    }
    if (mPgbPool) {
      mPgbPool.textContent =
        state.input.poolerMode === 'direct'
          ? 'Disabled (Direct)'
          : `${res.metrics.pgbouncerDefaultPoolSize} / ${res.metrics.pgbouncerMaxClientConn} max`;
    }
    if (mConnRam) {
      mConnRam.textContent = `~${res.metrics.estimatedConnRamMb} MB (${res.metrics.ramUtilizationPct}%)`;
      mConnRam.className = `metric-val ${res.metrics.ramUtilizationPct > 25 ? 'danger' : res.metrics.ramUtilizationPct > 18 ? 'warn' : 'good'}`;
    }

    if (gaugePctLabel) {
      gaugePctLabel.textContent = `~${res.metrics.estimatedConnRamMb} MB of ${state.input.ramGb * 1024} MB DB RAM (${res.metrics.ramUtilizationPct}% — target ≤ 25%)`;
    }
    if (gaugeFill) {
      gaugeFill.style.width = `${Math.min(100, res.metrics.ramUtilizationPct * 2.5)}%`;
      gaugeFill.className = `gauge-fill ${res.metrics.ramUtilizationPct > 25 ? 'danger' : res.metrics.ramUtilizationPct > 18 ? 'warn' : ''}`;
    }

    if (affiliateBox) {
      affiliateBox.classList.toggle('affiliate-highlight-box', res.highConnectionRisk);
    }

    if (warningsEl) {
      warningsEl.innerHTML = res.warnings
        .map(
          (w) =>
            `<div class="alert-box ${escapeHtml(w.level)}" role="alert"><strong>${escapeHtml(w.title)}</strong><p>${escapeHtml(w.message)}</p></div>`
        )
        .join('');
    }

    if (codeEl) {
      codeEl.innerHTML = highlightCode(code);
    }
  }

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = PG_PRESETS[btn.dataset.preset];
      if (!p) return;
      state.activePreset = p.id;
      state.input = { ...p.config };
      render();
    });
  });

  const bindRange = (el, key) => {
    if (!el) return;
    el.addEventListener('input', () => {
      state.activePreset = null;
      state.input[key] = Number(el.value);
      render();
    });
  };
  bindRange(cpuInput, 'cpuCores');
  bindRange(ramInput, 'ramGb');
  bindRange(instInput, 'appInstances');
  bindRange(workersInput, 'workersPerInstance');

  segBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activePreset = null;
      state.input[btn.dataset.field] = btn.dataset.value;
      render();
    });
  });

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!PG_OUTPUT_FORMATS.some((f) => f.id === btn.dataset.format)) return;
      state.activeFormat = btn.dataset.format;
      render();
    });
  });

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(latestCode).catch(() => {});
      const orig = copyBtn.textContent;
      copyBtn.textContent = 'Copied!';
      setTimeout(() => (copyBtn.textContent = orig), 1500);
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

  render();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPostgresTool);
} else {
  initPostgresTool();
}

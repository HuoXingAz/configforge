import { CRON_PRESETS, generateSystemdUnits } from './cron-engine.js';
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

function formatRunDate(d) {
  const local = d.toLocaleString(undefined, {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const utc = d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  return { local, utc };
}

function initCronTool() {
  initTheme();

  const presetBtns = document.querySelectorAll('[data-preset]');
  const cronInput = document.getElementById('cron-input');
  const unitNameInput = document.getElementById('unit-name');
  const descInput = document.getElementById('unit-desc');
  const cmdInput = document.getElementById('unit-cmd');
  const userInput = document.getElementById('unit-user');
  const delaySelect = document.getElementById('unit-delay');
  const scopeBtns = document.querySelectorAll('[data-scope]');
  const persistentCb = document.getElementById('toggle-persistent');
  const heartbeatCb = document.getElementById('toggle-heartbeat');
  const heartbeatUrlGroup = document.getElementById('heartbeat-url-group');
  const heartbeatUrlInput = document.getElementById('heartbeat-url');

  const fMin = document.getElementById('f-min');
  const fHour = document.getElementById('f-hour');
  const fDom = document.getElementById('f-dom');
  const fMon = document.getElementById('f-mon');
  const fDow = document.getElementById('f-dow');

  const onCalendarDisplay = document.getElementById('oncalendar-display');
  const nextRunsList = document.getElementById('next-runs-list');
  const warningsEl = document.getElementById('warnings-container');

  const tabBtns = document.querySelectorAll('[data-tab]');
  const codeOutputEl = document.getElementById('code-output');
  const copyBtn = document.getElementById('btn-copy');
  const downloadZipBtn = document.getElementById('btn-download-zip');

  const state = {
    activePreset: 'weekday-backup',
    cron: CRON_PRESETS['weekday-backup'].cron,
    unitName: CRON_PRESETS['weekday-backup'].unitName,
    description: CRON_PRESETS['weekday-backup'].descriptionText,
    command: '',
    user: 'root',
    scope: 'system',
    persistent: true,
    randomizedDelay: '0',
    enableHeartbeat: false,
    heartbeatUrl: 'https://uptime.betterstack.com/api/v1/heartbeat/YOUR_HEARTBEAT_KEY',
    activeTab: 'timer',
  };

  let latestResult = null;

  function syncInputs() {
    presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.preset === state.activePreset));
    scopeBtns.forEach((b) => b.classList.toggle('active', b.dataset.scope === state.scope));
    tabBtns.forEach((b) => {
      const sel = b.dataset.tab === state.activeTab;
      b.classList.toggle('active', sel);
      b.setAttribute('aria-selected', String(sel));
    });
    if (heartbeatUrlGroup) {
      heartbeatUrlGroup.style.display = state.enableHeartbeat ? 'block' : 'none';
    }
  }

  function render() {
    syncInputs();
    const res = generateSystemdUnits(state);
    latestResult = res;

    if (!res.ok) {
      if (warningsEl) {
        warningsEl.innerHTML = `<div class="alert-box danger" role="alert"><strong>Invalid Cron Expression</strong><p>${escapeHtml(res.error)}</p></div>`;
      }
      if (onCalendarDisplay) onCalendarDisplay.textContent = 'Invalid expression';
      if (nextRunsList) nextRunsList.innerHTML = '';
      if (codeOutputEl) codeOutputEl.textContent = '# Fix the Cron expression on the left to generate systemd units.';
      return;
    }

    if (res.parsed.fields) {
      if (fMin) fMin.textContent = res.parsed.fields.min;
      if (fHour) fHour.textContent = res.parsed.fields.hour;
      if (fDom) fDom.textContent = res.parsed.fields.dom;
      if (fMon) fMon.textContent = res.parsed.fields.mon;
      if (fDow) fDow.textContent = res.parsed.fields.dow;
    } else {
      [fMin, fHour, fDom, fMon, fDow].forEach((el) => el && (el.textContent = '@reboot'));
    }

    if (onCalendarDisplay) {
      onCalendarDisplay.textContent = res.parsed.isReboot
        ? 'OnBootSec=1min'
        : res.parsed.onCalendarLines.map((l) => `OnCalendar=${l}`).join('  |  ');
    }

    if (nextRunsList) {
      if (res.parsed.isReboot) {
        nextRunsList.innerHTML = '<li><span class="schedule-index">BOOT</span><span>Triggers 1 minute after system boot</span></li>';
      } else {
        nextRunsList.innerHTML = res.nextRuns
          .map((d, i) => {
            const { local, utc } = formatRunDate(d);
            return `<li><span><span class="schedule-index">#${i + 1}</span> ${escapeHtml(local)}</span><span style="color:var(--text-subtle);">${escapeHtml(utc)}</span></li>`;
          })
          .join('');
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

    // Update tab labels with dynamic unit name
    tabBtns.forEach((b) => {
      if (b.dataset.tab === 'timer') b.textContent = `${res.unitName}.timer`;
      if (b.dataset.tab === 'service') b.textContent = `${res.unitName}.service`;
    });

    const activeCode =
      state.activeTab === 'timer'
        ? res.timerContent
        : state.activeTab === 'service'
          ? res.serviceContent
          : res.commands;

    if (codeOutputEl) {
      codeOutputEl.innerHTML = highlightIni(activeCode);
    }
  }

  // Initialize field values
  if (cronInput) cronInput.value = state.cron;
  if (unitNameInput) unitNameInput.value = state.unitName;
  if (descInput) descInput.value = state.description;
  if (userInput) userInput.value = state.user;
  if (heartbeatUrlInput) heartbeatUrlInput.value = state.heartbeatUrl;

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = CRON_PRESETS[btn.dataset.preset];
      if (!p) return;
      state.activePreset = p.id;
      state.cron = p.cron;
      state.unitName = p.unitName;
      state.description = p.descriptionText;
      state.command = '';
      if (cronInput) cronInput.value = p.cron;
      if (unitNameInput) unitNameInput.value = p.unitName;
      if (descInput) descInput.value = p.descriptionText;
      if (cmdInput) cmdInput.value = '';
      render();
    });
  });

  if (cronInput) {
    cronInput.addEventListener('input', () => {
      state.activePreset = null;
      state.cron = cronInput.value;
      render();
    });
  }
  if (unitNameInput) {
    unitNameInput.addEventListener('input', () => {
      state.unitName = unitNameInput.value;
      render();
    });
  }
  if (descInput) {
    descInput.addEventListener('input', () => {
      state.description = descInput.value;
      render();
    });
  }
  if (cmdInput) {
    cmdInput.addEventListener('input', () => {
      state.command = cmdInput.value;
      render();
    });
  }
  if (userInput) {
    userInput.addEventListener('input', () => {
      state.user = userInput.value;
      render();
    });
  }
  if (delaySelect) {
    delaySelect.addEventListener('change', () => {
      state.randomizedDelay = delaySelect.value;
      render();
    });
  }
  scopeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scope = btn.dataset.scope;
      render();
    });
  });
  if (persistentCb) {
    persistentCb.addEventListener('change', (e) => {
      state.persistent = e.target.checked;
      render();
    });
  }
  if (heartbeatCb) {
    heartbeatCb.addEventListener('change', (e) => {
      state.enableHeartbeat = e.target.checked;
      if (e.target.checked) state.activeTab = 'service';
      render();
    });
  }
  if (heartbeatUrlInput) {
    heartbeatUrlInput.addEventListener('input', () => {
      state.heartbeatUrl = heartbeatUrlInput.value;
      render();
    });
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      render();
    });
  });

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      if (!latestResult?.ok) return;
      const text =
        state.activeTab === 'timer'
          ? latestResult.timerContent
          : state.activeTab === 'service'
            ? latestResult.serviceContent
            : latestResult.commands;
      await navigator.clipboard.writeText(text).catch(() => {});
      const orig = copyBtn.textContent;
      copyBtn.textContent = 'Copied!';
      setTimeout(() => (copyBtn.textContent = orig), 1500);
    });
  }

  if (downloadZipBtn) {
    downloadZipBtn.addEventListener('click', () => {
      if (!latestResult?.ok) return;
      triggerZipDownload(latestResult.files, `${latestResult.unitName}-systemd.zip`);
    });
  }

  render();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCronTool);
} else {
  initCronTool();
}

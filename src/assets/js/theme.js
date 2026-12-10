const STORAGE_KEY = 'configforge-theme';

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.textContent = theme === 'light' ? 'Dark Mode' : 'Light Mode';
    btn.setAttribute('aria-label', theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode');
  }
}

/**
 * Hydrate obfuscated contact email links at runtime to deter naive email scrapers,
 * and wire up one-click copy buttons.
 */
export function initContactLinks() {
  document.querySelectorAll('[data-contact-email]').forEach((el) => {
    const user = el.getAttribute('data-u');
    const domain = el.getAttribute('data-d');
    if (!user || !domain) return;
    const addr = `${user}@${domain}`;
    el.setAttribute('href', `mailto:${addr}?subject=ConfigForge%20Feedback`);
    el.textContent = addr;
  });

  document.querySelectorAll('[data-copy-email]').forEach((btn) => {
    const user = btn.getAttribute('data-u');
    const domain = btn.getAttribute('data-d');
    if (!user || !domain) return;
    const addr = `${user}@${domain}`;
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(addr);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = addr;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      const orig = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => {
        btn.textContent = orig;
      }, 1500);
    });
  });
}

export function initTheme() {
  const saved = (() => {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  })();

  const initial = saved === 'light' ? 'light' : 'dark';
  applyTheme(initial);

  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = current === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage errors in private browsing
      }
      applyTheme(next);
    });
  }

  initContactLinks();
}

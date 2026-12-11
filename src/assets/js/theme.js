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

/**
 * Wire up the All Tools navigation dropdown menu (mobile & desktop).
 */
export function initNavDropdown() {
  const dropdowns = document.querySelectorAll('.nav-dropdown');
  if (!dropdowns.length) return;

  const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';

  dropdowns.forEach((dd) => {
    const btn = dd.querySelector('[data-tools-menu-btn]');
    const menu = dd.querySelector('[data-tools-menu]');
    if (!btn || !menu) return;

    menu.querySelectorAll('a[href]').forEach((link) => {
      const linkPath = (link.getAttribute('href') || '').replace(/\/+$/, '') || '/';
      if (linkPath === currentPath) {
        link.classList.add('active-route');
      }
    });

    const close = () => {
      dd.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
    };

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !dd.classList.contains('open');
      dropdowns.forEach((other) => {
        other.classList.remove('open');
        other.querySelector('[data-tools-menu-btn]')?.setAttribute('aria-expanded', 'false');
      });
      if (willOpen) {
        dd.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });

    document.addEventListener('click', (e) => {
      if (!dd.contains(e.target)) close();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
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
  initNavDropdown();
}

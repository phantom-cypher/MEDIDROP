import { apiFetch, escapeHtml, showToast } from './api.js';

export async function getCurrentUser() {
  try {
    const data = await apiFetch('/api/auth/me');
    return data.user;
  } catch {
    return null;
  }
}

export async function initHeader(active = 'overview') {
  const header = document.getElementById('site-header');
  const user = await getCurrentUser();

  if (header) {
    header.className = 'site-header';
    header.innerHTML = `
      <div class="container header-inner">
        <a class="brand" href="/">
          <span class="brand-mark">+</span>
          <span>MEDIDROP</span>
        </a>
        <nav class="nav-links">
          <a class="nav-link ${active === 'overview' ? 'active' : ''}" href="/">Overview</a>
          <a class="nav-link ${active === 'patient' ? 'active' : ''}" href="/patient.html">Patient Portal</a>
          <a class="nav-link ${active === 'pharmacist' ? 'active' : ''}" href="/pharmacist.html">Pharmacist Portal</a>
          <a class="nav-link ${active === 'courier' ? 'active' : ''}" href="/courier.html">Courier Portal</a>
          ${
            user
              ? `
                <span class="role-pill">${escapeHtml(user.name.split(' ')[0])} &middot; ${escapeHtml(user.role)}</span>
                <button class="nav-link" id="logout-btn" type="button">Sign out</button>
              `
              : `<a class="btn btn-primary btn-sm" href="/auth.html">Sign in</a>`
          }
        </nav>
      </div>
    `;

    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        await apiFetch('/api/auth/logout', { method: 'POST' });
        showToast('Signed out');
        window.location.href = '/auth.html';
      });
    }
  }

  return user;
}

import { apiFetch, showToast } from './api.js';
import { initHeader } from './layout.js';

const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const regRole = document.getElementById('reg-role');
const licenseField = document.getElementById('license-field');
const errorBox = document.getElementById('auth-error');

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.style.display = 'block';
}

function clearError() {
  errorBox.style.display = 'none';
}

function redirectByRole(user) {
  const next = new URLSearchParams(window.location.search).get('next');
  if (next && next.startsWith('/') && !next.startsWith('//')) {
    window.location.href = next;
    return;
  }
  if (user.role === 'pharmacist') {
    window.location.href = '/pharmacist.html';
  } else if (user.role === 'courier') {
    window.location.href = '/courier.html';
  } else {
    window.location.href = '/patient.html';
  }
}

tabLogin.addEventListener('click', () => {
  clearError();
  tabLogin.classList.add('active');
  tabRegister.classList.remove('active');
  loginForm.style.display = 'grid';
  registerForm.style.display = 'none';
});

tabRegister.addEventListener('click', () => {
  clearError();
  tabRegister.classList.add('active');
  tabLogin.classList.remove('active');
  registerForm.style.display = 'grid';
  loginForm.style.display = 'none';
});

regRole.addEventListener('change', () => {
  licenseField.style.display = regRole.value === 'pharmacist' ? 'grid' : 'none';
});

document.getElementById('demo-patient-btn').addEventListener('click', () => {
  document.getElementById('login-email').value = 'kwame@medidrop.local';
  document.getElementById('login-password').value = 'password123';
});

document.getElementById('demo-pharm-btn').addEventListener('click', () => {
  document.getElementById('login-email').value = 'nadia.rx@medidrop.local';
  document.getElementById('login-password').value = 'password123';
});

document.getElementById('demo-courier-btn').addEventListener('click', () => {
  document.getElementById('login-email').value = 'tunde.courier@medidrop.local';
  document.getElementById('login-password').value = 'password123';
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearError();
  try {
    const { user } = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.getElementById('login-email').value.trim(),
        password: document.getElementById('login-password').value,
      }),
    });
    showToast(`Signed in as ${user.name}`);
    redirectByRole(user);
  } catch (err) {
    showError(err.message);
  }
});

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearError();
  try {
    const { user } = await apiFetch('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('reg-name').value.trim(),
        email: document.getElementById('reg-email').value.trim(),
        role: regRole.value,
        licenseNumber: document.getElementById('reg-license').value.trim(),
        password: document.getElementById('reg-password').value,
      }),
    });
    showToast('Account created');
    redirectByRole(user);
  } catch (err) {
    showError(err.message);
  }
});

const existingUser = await initHeader('auth');
if (existingUser) {
  redirectByRole(existingUser);
}

import { apiFetch, showToast } from './api.js';

const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const errorBox = document.getElementById('auth-error');

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.style.display = 'block';
}

function clearError() {
  errorBox.style.display = 'none';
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

document.getElementById('demo-fill-btn').addEventListener('click', () => {
  document.getElementById('login-email').value = 'ava@pulsemeet.app';
  document.getElementById('login-password').value = 'password123';
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearError();
  try {
    await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.getElementById('login-email').value.trim(),
        password: document.getElementById('login-password').value,
      }),
    });
    showToast('Signed in');
    window.location.href = '/';
  } catch (err) {
    showError(err.message);
  }
});

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearError();
  try {
    await apiFetch('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('reg-name').value.trim(),
        email: document.getElementById('reg-email').value.trim(),
        password: document.getElementById('reg-password').value,
      }),
    });
    showToast('Account created');
    window.location.href = '/';
  } catch (err) {
    showError(err.message);
  }
});

try {
  await apiFetch('/api/auth/me');
  window.location.href = '/';
} catch {
  // Not signed in yet
}

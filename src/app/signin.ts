// Email sign-in with a 6-digit code (POST /api/app/login, then /api/app/verify).
import { api, session, esc, type Customer } from './core';

export function mountSignIn(el: HTMLElement, onDone: (c: Customer) => void, lede = 'Sign in with the email you booked with to see your bookings on any phone.') {
  let email = '';
  try { email = JSON.parse(localStorage.getItem('fs-app-contact') || 'null')?.email || ''; } catch {}
  const stepEmail = () => {
    el.innerHTML = `<form class="card" novalidate data-f>
      <h2>Sign in</h2>
      <p class="muted" style="margin:0 0 14px">${esc(lede)}</p>
      <label class="field">Email<input name="email" type="email" autocomplete="email" inputmode="email" required value="${esc(email)}"></label>
      <button class="btn btn-dark btn-block">Email me a code</button>
      <p class="err" data-e hidden role="alert"></p>
    </form>`;
    const f = el.querySelector<HTMLFormElement>('[data-f]')!;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = f.querySelector<HTMLElement>('[data-e]')!;
      email = (f.elements.namedItem('email') as HTMLInputElement).value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { errEl.textContent = 'Enter a valid email address.'; errEl.hidden = false; return; }
      const b = f.querySelector('button')!; b.disabled = true; b.textContent = 'Sending…';
      try { await api('/api/app/login', { body: { email }, auth: false }); stepCode(); }
      catch (ex: any) { errEl.textContent = ex.message; errEl.hidden = false; b.disabled = false; b.textContent = 'Email me a code'; }
    });
  };
  const stepCode = () => {
    el.innerHTML = `<form class="card" novalidate data-f>
      <h2>Enter your code</h2>
      <p class="muted" style="margin:0 0 14px">We sent a 6-digit code to <b>${esc(email)}</b>. It works for 10 minutes. Check your spam folder if it isn't there.</p>
      <label class="field"><span class="sr">6-digit code</span><input name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required></label>
      <button class="btn btn-dark btn-block">Sign in</button>
      <p class="err" data-e hidden role="alert"></p>
      <button type="button" class="link-btn" data-other>Use a different email</button>
    </form>`;
    const f = el.querySelector<HTMLFormElement>('[data-f]')!;
    const input = f.elements.namedItem('code') as HTMLInputElement;
    input.focus();
    f.querySelector('[data-other]')!.addEventListener('click', stepEmail);
    input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); if (input.value.length === 6) f.requestSubmit(); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = f.querySelector<HTMLElement>('[data-e]')!;
      if (!/^\d{6}$/.test(input.value)) { errEl.textContent = 'Enter the 6 digits from the email.'; errEl.hidden = false; return; }
      const b = f.querySelector('button')!; b.disabled = true; b.textContent = 'Signing in…';
      try {
        const out = await api<{ token: string; customer: Customer }>('/api/app/verify', { body: { email, code: input.value }, auth: false });
        session.set(out.token, out.customer);
        onDone(out.customer);
      } catch (ex: any) { errEl.textContent = ex.message; errEl.hidden = false; b.disabled = false; b.textContent = 'Sign in'; }
    });
  };
  stepEmail();
}

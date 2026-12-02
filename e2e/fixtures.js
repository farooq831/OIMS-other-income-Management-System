export const E2E_PASSWORD = 'e2e-password-2026';
export const E2E_STUDENT = { vuId: 'BC230400001', name: 'Fatima Malik', phone: '03001112233' };

// A valid 1x1 PNG for "picture of the transfer".
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

// `origin` is only needed to sign in on a different address than the dev server (built app tests).
export async function signIn(page, username, password = E2E_PASSWORD, origin = '') {
  await page.goto(`${origin}/login`);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/login')),
    page.getByRole('button', { name: 'Sign in' }).click(),
  ]);
}

// Creates an order through the API as the signed-in user (quicker than the screen for setup).
export async function apiOrder(page, { payment = { method: 'cash' }, pages = '1-10', vuId = 'BC555000999' } = {}) {
  const csrf = (await (await page.request.get('/api/auth/me')).json()).csrfToken;
  const data = {
    idempotencyKey: crypto.randomUUID(),
    student: { vuId, name: 'Setup Student', phone: '03009990001' },
    lines: [{ courseCode: 'CS101', title: 'Introduction to Computing', pageRanges: pages }],
    payment,
  };
  const res =
    payment.method === 'cash'
      ? await page.request.post('/api/orders', { headers: { 'X-CSRF-Token': csrf }, data })
      : await page.request.post('/api/orders', {
          headers: { 'X-CSRF-Token': csrf },
          multipart: {
            data: JSON.stringify(data),
            proof: { name: 'proof.png', mimeType: 'image/png', buffer: PNG },
          },
        });
  if (res.status() !== 201) throw new Error(`apiOrder failed: ${res.status()} ${await res.text()}`);
  return (await res.json()).order;
}

// The print dialog cannot be driven by a test; count the calls instead.
export async function stubPrint(page) {
  await page.addInitScript(() => {
    window.__prints = 0;
    window.print = () => {
      window.__prints += 1;
    };
  });
}

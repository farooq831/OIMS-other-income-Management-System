// Talks to the server. Errors always come back as ApiError with a plain-English message.
export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields ?? {};
  }
}

let csrfToken = null;
let onSignedOut = () => {};

export const setCsrfToken = (token) => {
  csrfToken = token;
};
export const onSessionEnded = (handler) => {
  onSignedOut = handler;
};

async function fetchCsrf() {
  const res = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
  csrfToken = (await res.json()).csrfToken;
}

export async function api(path, { method = 'GET', body, form, retried = false } = {}) {
  const unsafe = method !== 'GET';
  if (unsafe && !csrfToken) await fetchCsrf();
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (unsafe) headers['X-CSRF-Token'] = csrfToken;

  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Cannot reach the system. Check the network and try again.');
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (res.ok) return data;

  const err = data?.error ?? {};
  if (err.code === 'CSRF_FAILED' && !retried) {
    await fetchCsrf();
    return api(path, { method, body, form, retried: true });
  }
  if (res.status === 401 && !path.startsWith('/auth/login')) onSignedOut(err.message);
  throw new ApiError(
    res.status,
    err.code ?? 'ERROR',
    err.message ?? 'Something went wrong. Please try again.',
    err.fields,
  );
}

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, onSessionEnded, setCsrfToken } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null, notice: '', demo: false });

  useEffect(() => {
    onSessionEnded((message) => setState((s) => ({ ...s, user: null, notice: message || 'Please sign in again.' })));
    Promise.all([api('/auth/me').catch(() => null), api('/health').catch(() => null)]).then(([me, health]) => {
      if (me) setCsrfToken(me.csrfToken);
      setState({ loading: false, user: me?.user ?? null, notice: '', demo: Boolean(health?.demo) });
    });
  }, []);

  const login = useCallback(async (username, password) => {
    const res = await api('/auth/login', { method: 'POST', body: { username, password } });
    setCsrfToken(res.csrfToken);
    setState((s) => ({ ...s, user: res.user, notice: '' }));
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setCsrfToken(null);
    setState((s) => ({ ...s, user: null, notice: 'You are signed out.' }));
  }, []);

  const updateUser = useCallback((user) => setState((s) => ({ ...s, user })), []);
  const value = useMemo(() => ({ ...state, login, logout, updateUser }), [state, login, logout, updateUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

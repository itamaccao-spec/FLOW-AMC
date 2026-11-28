import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, getToken, setToken } from './api';
import { applyTheme, mergeTheme } from './theme';

const AuthCtx = createContext(null);
export const RANK = { employee: 1, manager: 2, company_director: 3, group_director: 4, admin: 5 };

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(!!getToken());
  const [theme, setThemeState] = useState(mergeTheme(null)); // giao diện đã lưu của tài khoản
  const setTheme = useCallback((t) => { const m = mergeTheme(t); setThemeState(m); applyTheme(m); }, []);

  const loadMe = useCallback(async () => {
    if (!getToken()) { setUser(null); setLoading(false); return; }
    try {
      const [me, th] = await Promise.all([api.get('/auth/me'), api.get('/auth/theme').catch(() => ({ theme: null }))]);
      setTheme(th.theme);
      setUser(me);
    } catch {
      setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [setTheme]);

  useEffect(() => { loadMe(); }, [loadMe]);

  /** Trả về null nếu đăng nhập xong, hoặc { mfa, ticket, ... } nếu cần xác thực 2 lớp */
  const login = async (username, password, remember = false) => {
    const r = await api.post('/auth/login', { username, password, remember });
    if (r.mfa) return { ...r, remember };
    setToken(r.token, remember);
    await loadMe();
    return null;
  };
  const verifyMfa = async (ticket, code, remember = false) => {
    const { token } = await api.post('/auth/mfa', { ticket, code });
    setToken(token, remember);
    await loadMe();
  };
  const logout = () => { setToken(null); setUser(null); setTheme(null); };
  const atLeast = (role) => user && RANK[user.role] >= RANK[role];

  return <AuthCtx.Provider value={{ user, loading, refresh: loadMe, login, verifyMfa, logout, atLeast, theme, setTheme }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

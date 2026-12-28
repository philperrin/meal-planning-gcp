import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AppDataResponse, AuthMeResponse } from '@meal-planner/shared';
import { api } from '../lib/api';

interface ToastState {
  message: string;
  isError: boolean;
}

interface AuthContextValue {
  loading: boolean;
  auth: AuthMeResponse | null;
  appData: AppDataResponse | null;
  reusedRecipes: string[];
  setReusedRecipes: React.Dispatch<React.SetStateAction<string[]>>;
  refreshAll: () => Promise<void>;
  setAppDb: (db: AppDataResponse['db']) => void;
  logout: () => Promise<void>;
  devLogin: () => Promise<void>;
  toast: ToastState | null;
  showToast: (message: string, isError?: boolean) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [auth, setAuth] = useState<AuthMeResponse | null>(null);
  const [appData, setAppData] = useState<AppDataResponse | null>(null);
  const [reusedRecipes, setReusedRecipes] = useState<string[]>([]);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshAll = useCallback(async () => {
    try {
      const [me, data] = await Promise.all([api.getAuthMe(), api.loadAppData()]);
      setAuth(me);
      setAppData(data);
    } catch (err) {
      console.error('Failed loading workspace:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    const params = new URLSearchParams(window.location.search);
    if (params.get('logged_in') === 'true') {
      showToast('Successfully signed in with Google!');
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (params.get('account_deleted') === 'true') {
      showToast('Your account and Meal Planner data have been deleted.');
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (params.get('error')) {
      showToast('Google Sign-In did not complete. Please try again.', true);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [refreshAll, showToast]);

  const setAppDb = useCallback((db: AppDataResponse['db']) => {
    setAppData((prev) => (prev ? { ...prev, db } : prev));
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    window.location.href = '/';
  }, []);

  const devLogin = useCallback(async () => {
    await api.devLogin();
    window.location.href = '/?logged_in=true';
  }, []);

  return (
    <AuthContext.Provider
      value={{
        loading,
        auth,
        appData,
        reusedRecipes,
        setReusedRecipes,
        refreshAll,
        setAppDb,
        logout,
        devLogin,
        toast,
        showToast,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

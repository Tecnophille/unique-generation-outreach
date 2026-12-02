import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { normalizeContent } from './contentModel';

const ContentContext = createContext(null);

/** Short client TTL — pairs with public Cache-Control on GET /api/content. */
const CONTENT_TTL_MS = 30_000;
const CMS_UPDATED_STORAGE_KEY = 'ugo-cms-updated-at';

let sharedCache = {
  data: null,
  fetchedAt: 0,
  inflight: null,
};

function lastCmsSaveAt() {
  try {
    return Number(localStorage.getItem(CMS_UPDATED_STORAGE_KEY) || 0) || 0;
  } catch {
    return 0;
  }
}

function cacheIsFresh(now = Date.now()) {
  if (!sharedCache.data) return false;
  if (lastCmsSaveAt() > sharedCache.fetchedAt) return false;
  return now - sharedCache.fetchedAt < CONTENT_TTL_MS;
}

async function loadContent({ force = false } = {}) {
  const now = Date.now();
  if (!force && cacheIsFresh(now)) return sharedCache.data;
  if (!force && sharedCache.inflight) return sharedCache.inflight;

  sharedCache.inflight = (async () => {
    const res = await fetch('/api/content', {
      credentials: 'include',
      cache: force ? 'no-store' : 'no-cache',
    });
    if (!res.ok) throw new Error('Failed to load content');
    const data = await res.json();
    const normalized = normalizeContent(data);
    sharedCache = {
      data: normalized,
      fetchedAt: Date.now(),
      inflight: null,
    };
    return normalized;
  })().catch((err) => {
    sharedCache.inflight = null;
    throw err;
  });

  return sharedCache.inflight;
}

function rememberContent(normalized) {
  sharedCache = {
    data: normalized,
    fetchedAt: Date.now(),
    inflight: null,
  };
}

export function ContentProvider({ children }) {
  const [content, setContent] = useState(() => sharedCache.data);
  const [loading, setLoading] = useState(!sharedCache.data);
  const [error, setError] = useState('');

  const refresh = useCallback(async ({ soft = false, force = false } = {}) => {
    // Soft revalidation respects TTL and coalesces with an in-flight fetch.
    if (soft && !force && cacheIsFresh()) return sharedCache.data;

    if (!soft && !sharedCache.data) setLoading(true);
    if (!sharedCache.data) setError('');
    try {
      const next = await loadContent({ force: force || !soft });
      setContent(next);
      setError('');
      return next;
    } catch (err) {
      // Keep last good content on failure; only surface error when empty.
      if (!sharedCache.data) {
        setError(err.message || 'Failed to load content');
      }
      if (!soft) throw err;
      return sharedCache.data;
    } finally {
      if (!soft) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  // Pick up CMS saves when returning to a public tab or when another tab saves.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== 'visible') return;
      if (window.location.pathname.startsWith('/admin')) return;
      const staleFromSave = lastCmsSaveAt() > sharedCache.fetchedAt;
      refresh({ soft: true, force: staleFromSave }).catch(() => {});
    }
    function onStorage(e) {
      if (e.key !== CMS_UPDATED_STORAGE_KEY) return;
      if (window.location.pathname.startsWith('/admin')) return;
      refresh({ soft: true, force: true }).catch(() => {});
    }
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', onStorage);
    };
  }, [refresh]);

  const saveContent = useCallback(async (next) => {
    const res = await fetch('/api/content', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Save failed');
    }
    const saved = await res.json();
    const normalized = normalizeContent(saved);
    rememberContent(normalized);
    try {
      localStorage.setItem(CMS_UPDATED_STORAGE_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    setContent(normalized);
    setError('');
    return saved;
  }, []);

  const value = useMemo(
    () => ({ content, loading, error, refresh, saveContent, setContent }),
    [content, loading, error, refresh, saveContent],
  );

  return <ContentContext.Provider value={value}>{children}</ContentContext.Provider>;
}

export function useContent() {
  const ctx = useContext(ContentContext);
  if (!ctx) throw new Error('useContent must be used within ContentProvider');
  return ctx;
}

export function initials(name) {
  return String(name || '')
    .split(/\s+/)
    .filter((w) => !/^(Leader|Ing\.|Engr\.|Dr\.)$/i.test(w))
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

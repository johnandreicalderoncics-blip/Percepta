import { useEffect } from 'react';
import { useApiQuery } from '../hooks/useApiQuery';
import { fetchAdminHealth } from '../lib/api';

export const useAdminHealth = () => {
  const query = useApiQuery(fetchAdminHealth, []);
  const { refetch } = query;
  useEffect(() => {
    const timer = window.setInterval(refetch, 30_000);
    return () => window.clearInterval(timer);
  }, [refetch]);
  return query;
};

export const formatUptime = (seconds) => {
  if (!Number.isFinite(seconds)) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};

import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Role } from './types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function normalizeWebsiteUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    const cleanHost = parsed.hostname.toLowerCase();
    const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${cleanHost}${cleanPath}`;
  } catch {
    return trimmed;
  }
}

export function isValidWebsiteUrl(raw: string): boolean {
  if (!raw.trim()) return false;
  try {
    const normalized = normalizeWebsiteUrl(raw);
    const url = new URL(normalized);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.includes('.');
  } catch {
    return false;
  }
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat('en-IN').format(value);
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${value.toFixed(digits)}%`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function canPerformAction(
  role: Role | undefined,
  required: 'viewer' | 'editor' | 'admin' | 'owner'
): boolean {
  if (!role) return false;
  if (role === 'platform_admin') return true;
  const hierarchy: Record<Exclude<Role, 'platform_admin'>, number> = {
    viewer: 1,
    editor: 2,
    admin: 3,
    owner: 4,
  };
  return (hierarchy[role as Exclude<Role, 'platform_admin'>] ?? 0) >= hierarchy[required];
}

export function roleRestrictionTooltip(required: 'editor' | 'admin' | 'owner'): string {
  return `Requires ${required} role or higher. Contact your workspace owner to upgrade permissions.`;
}

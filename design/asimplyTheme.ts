import { defineTheme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

/**
 * The Asimply theme: the single source of every colour, radius, shadow and duration in the product (DESIGN.md).
 * It extends the Astryx neutral theme through the official `defineTheme` mechanism. `npm run theme:build` resolves it
 * into src/styles/theme.css; the Astryx packages are development dependencies and never reach the browser.
 * Values are [light, dark]. Run `npm run theme:build` after every change; a unit test fails when the CSS is stale.
 */
export const asimplyTheme = defineTheme({
  name: 'asimply',
  extends: neutralTheme,
  tokens: {
    '--color-background-body': ['#ffffff', '#0f1012'],
    '--color-background-surface': ['#ffffff', '#141518'],
    '--color-background-muted': ['#f7f7f8', '#18191d'],
    '--color-background-popover': ['#ffffff', '#1b1c20'],
    '--color-text-primary': ['#17181c', '#ededf0'],
    '--color-text-secondary': ['#52555e', '#abaeb7'],
    '--color-text-disabled': ['#a3a6ae', '#5a5d66'],
    '--color-text-accent': ['#1a41e0', '#93a8ff'],
    '--color-accent': ['#1a41e0', '#4063f0'],
    '--color-accent-muted': ['#eef2ff', '#1a2140'],
    '--color-on-accent': ['#ffffff', '#ffffff'],
    '--color-border': ['#e7e7eb', '#26272c'],
    '--color-border-emphasized': ['#d3d4da', '#383a41'],
    '--color-border-control': ['#8f929b', '#6f737d'],
    '--color-skeleton': ['#ececef', '#222328'],
    '--color-track': ['#ececef', '#26272d'],
    '--color-overlay': ['#17181c66', '#000000a6'],
    '--color-text-error': ['#b9261b', '#ff8a80'],
    '--color-text-warning': ['#7d5a00', '#e6bb4b'],
    '--color-text-success': ['#0c6b42', '#5fcf9a'],
    '--color-text-info': ['#2a5db0', '#8db4f5'],
    '--color-error': ['#d0342c', '#cf463e'],
    '--color-warning': ['#b98a00', '#c79a26'],
    '--color-success': ['#1a9460', '#3aa876'],
    '--color-info': ['#3f74c9', '#5f8fdc'],
    '--color-error-muted': ['#fdf1ef', '#2b1715'],
    '--color-warning-muted': ['#fbf6e6', '#271f0d'],
    '--color-success-muted': ['#eef8f2', '#10231a'],
    '--color-info-muted': ['#eff4fb', '#151f30'],
    '--focus-outline-color': ['#1a41e0', '#93a8ff'],
    '--focus-outline-offset': '2px',
    '--radius-inner': '4px',
    '--radius-element': '6px',
    '--radius-container': '8px',
    '--shadow-low': ['0 1px 2px #17181c14', '0 1px 2px #00000066'],
    '--shadow-med': ['0 8px 24px -6px #17181c24, 0 2px 6px -2px #17181c14', '0 8px 24px -6px #000000a6, 0 2px 6px -2px #00000080'],
    '--shadow-high': ['0 24px 56px -12px #17181c3d, 0 6px 16px -6px #17181c1f', '0 24px 56px -12px #000000cc, 0 6px 16px -6px #00000099'],
    '--duration-fast': '120ms',
    '--duration-medium': '180ms',
    '--duration-slow': '240ms',
    '--duration-exit': '120ms',
    '--ease-standard': 'cubic-bezier(0.2, 0, 0, 1)',
    '--font-family-body': "'Hanken Grotesk', 'Hanken Grotesk Fallback', system-ui, sans-serif",
    '--font-family-heading': "'Hanken Grotesk', 'Hanken Grotesk Fallback', system-ui, sans-serif",
    '--font-family-code': "'Geist Mono', ui-monospace, Consolas, monospace",
  },
});

/** Astryx tokens the product uses. Only these are written to theme.css. */
export const PUBLISHED_TOKENS = [
  '--color-background-body', '--color-background-surface', '--color-background-muted', '--color-background-popover',
  '--color-text-primary', '--color-text-secondary', '--color-text-disabled', '--color-text-accent',
  '--color-accent', '--color-accent-muted', '--color-on-accent',
  '--color-border', '--color-border-emphasized', '--color-border-control', '--color-skeleton', '--color-track', '--color-overlay',
  '--color-text-error', '--color-text-warning', '--color-text-success', '--color-text-info',
  '--color-error', '--color-warning', '--color-success', '--color-info',
  '--color-error-muted', '--color-warning-muted', '--color-success-muted', '--color-info-muted',
  '--focus-outline-color', '--focus-outline-width', '--focus-outline-offset',
  '--radius-inner', '--radius-element', '--radius-container',
  '--shadow-low', '--shadow-med', '--shadow-high',
  '--duration-fast', '--duration-medium', '--duration-slow', '--duration-exit', '--ease-standard',
  '--font-family-body', '--font-family-heading', '--font-family-code',
] as const;

/** Roles Astryx has no token for: the shell, interaction surfaces, the severity ramp and the charts. [light, dark]. */
export const PRODUCT_TOKENS: Record<string, readonly [string, string]> = {
  '--color-background-sidebar': ['#f7f7f8', '#0b0c0e'],
  '--color-background-hover': ['#f1f1f4', '#1f2025'],
  '--color-background-selected': ['#e9e9ed', '#282a30'],
  '--color-accent-hover': ['#1535b8', '#3556e0'],
  '--color-text-muted': ['#696c76', '#8c909a'],
  '--color-error-hover': ['#a82820', '#b83a33'],
  '--color-text-high': ['#a1420c', '#f7a166'],
  '--color-text-low': ['#4f6078', '#a3b4ca'],
  '--color-high': ['#dd671a', '#e07b3a'],
  '--color-low': ['#7286a0', '#7f93ad'],
  '--color-high-muted': ['#fdf3ec', '#2a1b10'],
  '--color-low-muted': ['#f2f4f7', '#1a1f26'],
  // Categorical order is fixed. Adjacent pairs pass the colour-vision-deficiency and 3:1 surface checks in both modes.
  '--color-chart-1': ['#2a52e8', '#6484f5'],
  '--color-chart-2': ['#d9621e', '#d9702f'],
  '--color-chart-3': ['#0f8a72', '#1f9c82'],
  '--color-chart-4': ['#b98a00', '#b08a1c'],
  '--color-chart-5': ['#c2407a', '#cf5f90'],
  '--color-chart-previous': ['#8f929b', '#7d818b'],
  '--color-chart-grid': ['#ececef', '#222328'],
};

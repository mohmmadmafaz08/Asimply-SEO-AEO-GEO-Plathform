import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderThemeCss, resolveMode } from '../design/build-theme.ts';

// Guards for DESIGN.md: the generated theme is current, its colours are readable, and screens use only tokens.

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? files(path) : /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const SURFACES = ['body', 'surface', 'muted', 'popover', 'sidebar', 'hover'].map((name) => `--color-background-${name}`);
const TEXT_PAIRS: [string, string][] = [
  ...['primary', 'secondary', 'muted'].flatMap((text) => SURFACES.map((surface): [string, string] => [`--color-text-${text}`, surface])),
  ...['accent', 'error', 'high', 'warning', 'low', 'success', 'info'].map((text): [string, string] => [`--color-text-${text}`, '--color-background-body']),
  ['--color-text-primary', '--color-background-selected'],
  ['--color-text-secondary', '--color-track'],
  ['--color-on-accent', '--color-accent'],
  ['--color-on-accent', '--color-accent-hover'],
  ['--color-on-accent', '--color-error'],
  ['--color-text-accent', '--color-accent-muted'],
  ['--color-text-error', '--color-error-muted'],
  ['--color-text-high', '--color-high-muted'],
  ['--color-text-warning', '--color-warning-muted'],
  ['--color-text-low', '--color-low-muted'],
  ['--color-text-success', '--color-success-muted'],
];
const GRAPHIC_PAIRS: [string, string][] = [
  ['--color-border-control', '--color-background-surface'],
  ['--focus-outline-color', '--color-background-body'],
  ['--color-chart-1', '--color-background-body'],
  ['--color-chart-previous', '--color-background-body'],
];

test('src/styles/theme.css matches design/asimplyTheme.ts', () => {
  assert.equal(readFileSync('src/styles/theme.css', 'utf8').replace(/\r\n/g, '\n'), renderThemeCss(), 'Run: npm run theme:build');
});

for (const mode of ['light', 'dark'] as const) {
  test(`${mode} theme: text reaches 4.5:1 and controls reach 3:1 (WCAG AA)`, () => {
    const tokens = resolveMode(mode);
    const failures = [...TEXT_PAIRS.map((pair) => [...pair, 4.5] as const), ...GRAPHIC_PAIRS.map((pair) => [...pair, 3] as const)]
      .map(([front, back, minimum]) => ({ pair: `${front} on ${back}`, ratio: contrast(tokens[front], tokens[back]), minimum }))
      .filter((result) => result.ratio < result.minimum)
      .map((result) => `${result.pair}: ${result.ratio.toFixed(2)} (needs ${result.minimum})`);
    assert.deepEqual(failures, []);
  });
}

test('screens use design tokens, not raw colours or one-off text sizes', () => {
  const stray = [
    /#[0-9a-fA-F]{6}\b/,
    /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide)-(?:red|orange|amber|yellow|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b/,
    /\b(?:bg|text|border|divide|outline)-\[var\(--(?!radix)/,
    /\btext-\[\d/,
  ];
  const found = files('src').flatMap((path) => readFileSync(path, 'utf8').split('\n')
    .flatMap((line, index) => (stray.some((pattern) => pattern.test(line)) ? [`${path}:${index + 1} ${line.trim().slice(0, 120)}`] : [])));
  assert.deepEqual(found, []);
});

test('index.html reads the saved theme from the same key as the app', () => {
  const key = /const STORAGE_KEY = '([^']+)'/.exec(readFileSync('src/lib/app-state.ts', 'utf8'))?.[1];
  assert.ok(key);
  assert.ok(readFileSync('index.html', 'utf8').includes(`localStorage.getItem("${key}")`));
});

test('every unit test file is in the npm test list', () => {
  const script = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: { test: string } }).scripts.test;
  const listed = new Set(script.split(' '));
  assert.deepEqual(readdirSync('tests').filter((name) => /\.test\.tsx?$/.test(name) && !listed.has(`tests/${name}`)), []);
});

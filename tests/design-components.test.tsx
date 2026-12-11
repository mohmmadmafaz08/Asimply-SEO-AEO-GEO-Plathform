import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { FormField } from '../src/components/shared/FormField.tsx';
import { SectionTabs } from '../src/components/layout/SectionTabs.tsx';
import { Button } from '../src/components/ui/button.tsx';
import { MethodPicker, TokenInstructions } from '../src/features/onboarding/steps/VerifyMethod.tsx';
import type { Project } from '../src/lib/types.ts';

const project = { id: 'p1', domain: 'shop.example', normalizedUrl: 'https://shop.example/' } as Project;

test('FormField connects its control to the label, the error and the hint', () => {
  const field = (error?: string) => renderToStaticMarkup(
    h(FormField, { id: 'name', label: 'Name', hint: 'Shown to members', error, children: (control) => h('input', control) }),
  );
  assert.match(field('Too short'), /<label[^>]* for="name"/);
  assert.match(field('Too short'), /<input id="name" aria-invalid="true" aria-describedby="name-error name-hint"/);
  assert.match(field('Too short'), /<p id="name-error"[^>]*>Too short<\/p>/);
  assert.match(field(), /<input id="name" aria-describedby="name-hint"/);
  assert.doesNotMatch(field(), /aria-invalid|name-error/);
});

test('SectionTabs marks exactly one current section', () => {
  const html = renderToStaticMarkup(h(MemoryRouter, null, h(SectionTabs, {
    label: 'Settings sections', activeId: 'team',
    tabs: [{ id: 'project', label: 'Project', href: '/a' }, { id: 'team', label: 'Team', href: '/b' }],
  })));
  assert.match(html, /<nav aria-label="Settings sections"/);
  assert.equal(html.match(/aria-current="page"/g)?.length, 1);
  assert.match(html, /aria-current="page"[^>]*>Team</);
});

test('a loading button keeps its label and cannot be pressed again', () => {
  const html = renderToStaticMarkup(h(Button, { loading: true }, 'Save changes'));
  assert.match(html, /disabled=""/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /Save changes/);
});

test('verification methods are one native radio group with a description each', () => {
  const html = renderToStaticMarkup(h(MethodPicker, { value: 'html_meta', onChange: () => undefined, disabled: false }));
  assert.match(html, /role="radiogroup" aria-label="Verification method"/);
  assert.equal(html.match(/type="radio"/g)?.length, 3);
  assert.equal(html.match(/checked=""/g)?.length, 1);
  assert.match(html, /aria-label="HTML meta tag" aria-describedby="method-html_meta"/);
});

test('verification instructions show the complete value for the chosen method', () => {
  const render = (method: Project['verificationMethod']) => renderToStaticMarkup(h(TokenInstructions, { method, project, token: 'tok-123' }));
  assert.match(render('dns_txt'), /_asimply-verify\.shop\.example/);
  assert.match(render('html_meta'), /&lt;meta name=&quot;asimply-site-verification&quot; content=&quot;tok-123&quot; \/&gt;/);
  assert.match(render('file_upload'), /https:\/\/shop\.example\/asimply-verify\.txt/);
});

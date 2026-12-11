import type { SignIn } from '@clerk/react';
import type { ComponentProps } from 'react';

/** Clerk's forms in the product's tokens. CSS variables, so dark mode follows without a second theme. */
export const CLERK_APPEARANCE: NonNullable<ComponentProps<typeof SignIn>['appearance']> = {
  variables: {
    colorPrimary: 'var(--color-accent)',
    colorPrimaryForeground: 'var(--color-on-accent)',
    colorDanger: 'var(--color-text-error)',
    colorSuccess: 'var(--color-text-success)',
    colorNeutral: 'var(--color-text-primary)',
    colorForeground: 'var(--color-text-primary)',
    colorMuted: 'var(--color-background-muted)',
    colorMutedForeground: 'var(--color-text-secondary)',
    colorBackground: 'var(--color-background-surface)',
    colorInput: 'var(--color-background-surface)',
    colorInputForeground: 'var(--color-text-primary)',
    colorRing: 'var(--focus-outline-color)',
    fontFamily: 'var(--font-family-body)',
    borderRadius: '6px',
  },
  elements: {
    cardBox: { boxShadow: 'none', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-container)' },
    card: { boxShadow: 'none' },
  },
};

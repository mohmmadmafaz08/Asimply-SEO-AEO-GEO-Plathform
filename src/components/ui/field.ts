/** The shared look of every text field and select: 32 px high (40 px on touch), a 3:1 outline and one focus style. */
export const FIELD_BASE =
  'w-full rounded-md border border-control bg-surface text-sm text-primary transition-colors placeholder:text-muted hover:border-secondary focus-visible:border-accent focus-visible:outline-offset-0 aria-invalid:border-critical disabled:cursor-not-allowed disabled:border-strong disabled:bg-subtle disabled:text-muted';

/** 16 px text on touch screens stops iOS from zooming into a focused field. */
export const FIELD_HEIGHT = 'h-8 px-2.5 pointer-coarse:h-10 pointer-coarse:text-lg';

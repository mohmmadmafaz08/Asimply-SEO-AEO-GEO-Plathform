import { APP_CONFIG } from '@/src/lib/config';
import { cn } from '@/src/lib/utils';

export function BrandMark({
  showName = true,
  size = 'md',
  className,
  textClassName,
}: {
  showName?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  textClassName?: string;
}) {
  const imgSize = size === 'sm' ? 'h-6 w-6' : 'h-7 w-7';
  const textSize = size === 'sm' ? 'text-[15px]' : 'text-[17px]';

  return (
    <span className={cn('inline-flex items-center gap-2 whitespace-nowrap shrink-0', className)}>
      <img
        src={APP_CONFIG.logoUrl}
        alt={`${APP_CONFIG.productName} logo`}
        className={cn(
          imgSize,
          'rounded-[5px] bg-white object-contain p-0.5 border border-[var(--border)] shrink-0'
        )}
      />
      {showName && (
        <span
          className={cn(
            'font-display font-bold tracking-tight text-[var(--text-primary)]',
            textSize,
            textClassName
          )}
        >
          {APP_CONFIG.productName}
        </span>
      )}
    </span>
  );
}

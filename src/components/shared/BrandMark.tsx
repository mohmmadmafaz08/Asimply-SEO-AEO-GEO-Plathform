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
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-2 whitespace-nowrap', className)}>
      {/* The logo file has a white ground, so it keeps a white tile in dark mode. */}
      <img
        src={APP_CONFIG.logoUrl}
        alt={`${APP_CONFIG.productName} logo`}
        width={28}
        height={28}
        className={cn(size === 'sm' ? 'h-5 w-5' : 'h-7 w-7', 'shrink-0 rounded-sm bg-white object-contain')}
      />
      {showName && (
        <span className={cn('font-semibold tracking-tight text-primary', size === 'sm' ? 'text-base' : 'text-lg', textClassName)}>
          {APP_CONFIG.productName}
        </span>
      )}
    </span>
  );
}

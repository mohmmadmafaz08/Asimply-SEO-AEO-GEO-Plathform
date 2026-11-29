import * as React from 'react';
import { cn } from '@/src/lib/utils';

export function FramedBand({
  id,
  children,
  className,
  innerClassName,
  dark = false,
}: {
  id?: string;
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
  dark?: boolean;
}) {
  return (
    <section
      id={id}
      className={cn(
        'w-full border-b',
        dark
          ? 'border-[#262932] bg-[#16181D] text-white'
          : 'border-[#E7E8EC] bg-[#FFFFFF] text-[#16181D]',
        className
      )}
    >
      <div
        className={cn(
          'mx-auto max-w-[1200px] border-x',
          dark ? 'border-[#262932]' : 'border-[#E7E8EC]',
          innerClassName
        )}
      >
        {children}
      </div>
    </section>
  );
}

export function DotDividerStrip({
  className,
  heightClass = 'h-8 sm:h-10',
}: {
  className?: string;
  heightClass?: string;
}) {
  return (
    <div className={cn('w-full border-b border-[#E7E8EC] bg-[#FFFFFF]', className)} aria-hidden="true">
      <div
        className={cn(
          'mx-auto max-w-[1200px] border-x border-[#E7E8EC] marketing-dot-strip bg-[#FAFAFB]',
          heightClass
        )}
      />
    </div>
  );
}

export function SectionEyebrow({
  children,
  dark = false,
  className,
}: {
  children: React.ReactNode;
  dark?: boolean;
  className?: string;
}) {
  return (
    <p
      className={cn(
        'text-[12px] font-medium uppercase tracking-[0.14em]',
        dark ? 'text-[#9DA3B0]' : 'text-[#5B606B]',
        className
      )}
    >
      {children}
    </p>
  );
}

export function ExampleTag({
  label = 'Illustrative example',
  dark = false,
  className,
}: {
  label?: string;
  dark?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-[4px] border px-2 py-0.5 text-[11px] font-medium tracking-[0.01em] whitespace-nowrap shrink-0',
        dark
          ? 'border-[#2D313C] bg-[#1F222A] text-[#B5BAC6]'
          : 'border-[#E7E8EC] bg-[#FAFAFB] text-[#5B606B]',
        className
      )}
    >
      {label}
    </span>
  );
}

export function EstimateTag({
  dark = false,
  className,
}: {
  dark?: boolean;
  className?: string;
}) {
  return (
    <span
      title="AI answers vary. Results are sampled estimates, not guaranteed rankings."
      className={cn(
        'inline-flex items-center rounded-[4px] border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0',
        dark
          ? 'border-[#5B5BD6]/40 bg-[#5B5BD6]/20 text-[#C7C7FA]'
          : 'border-[#5B5BD6]/25 bg-[#EEEEFB] text-[#4F4FC4]',
        className
      )}
    >
      Estimate
    </span>
  );
}

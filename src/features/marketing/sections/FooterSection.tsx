import { Link } from 'react-router-dom';
import { BrandMark } from '@/src/components/shared/BrandMark';
import { APP_CONFIG, MARKETING_CONFIG } from '@/src/lib/config';

export function FooterSection() {
  const { footer } = MARKETING_CONFIG;

  return (
    <footer className="w-full bg-[#FFFFFF] text-[#16181D]">
      <div className="mx-auto max-w-[1200px] border-x border-[#E7E8EC]">
        <div className="grid grid-cols-1 gap-10 px-5 pt-14 pb-10 sm:px-10 md:grid-cols-12 lg:px-14">
          {/* Brand summary */}
          <div className="md:col-span-5">
            <Link to="/" className="inline-flex items-center">
              <BrandMark textClassName="text-[#16181D]" />
            </Link>
            <p className="mt-3 max-w-[300px] text-[14px] leading-[1.6] text-[#5B606B]">
              {footer.description}
            </p>
            <p className="mt-6 text-[12px] text-[#8A8F9B]">
              © {new Date().getFullYear()} {APP_CONFIG.productName}. All rights reserved.
            </p>
          </div>

          {/* 3 Link columns */}
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            {footer.columns.map((col) => (
              <div key={col.title}>
                <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#5B606B]">
                  {col.title}
                </h3>
                <ul className="mt-4 space-y-2.5 text-[14px] text-[#16181D]">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      {link.href.startsWith('#') ? (
                        <a
                          href={link.href}
                          className="text-[#5B606B] transition-colors hover:text-[#16181D]"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <Link
                          to={link.href}
                          className="text-[#5B606B] transition-colors hover:text-[#16181D]"
                        >
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        {/* Large faded wordmark cropped cleanly at bottom edge */}
        <div
          aria-hidden="true"
          className="overflow-hidden border-t border-[#E7E8EC] px-4 pt-6 sm:px-8"
        >
          <div className="select-none text-center font-display text-[84px] font-bold leading-[0.74] tracking-[-0.05em] text-[#ECEEF2] sm:text-[148px] md:text-[196px] lg:text-[240px]">
            {APP_CONFIG.productName}
          </div>
        </div>
      </div>
    </footer>
  );
}

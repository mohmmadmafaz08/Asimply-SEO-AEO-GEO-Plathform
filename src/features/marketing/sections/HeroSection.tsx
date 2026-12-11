import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { MARKETING_CONFIG } from '@/src/lib/config';
import { cn } from '@/src/lib/utils';
import { SITE_WIDTH } from '../MarketingSection';
import { rememberSignupWebsite } from '../signupWebsite';
import { SiteLink } from '../SiteLink';
import { HeroPreview } from './HeroPreview';

export function HeroSection() {
  const [website, setWebsite] = useState('');
  const navigate = useNavigate();
  const { hero, navbar } = MARKETING_CONFIG;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const address = website.trim();
    if (address) rememberSignupWebsite(address);
    navigate(navbar.ctaHref);
  };

  return (
    <section className={cn(SITE_WIDTH, 'pb-16 pt-14 sm:pb-24 sm:pt-24')}>
      <h1 className="max-w-3xl text-4xl font-semibold tracking-tighter text-primary sm:text-5xl lg:text-6xl">{hero.headline}</h1>
      <p className="mt-5 max-w-xl text-lg text-secondary">{hero.subheadline}</p>
      <form onSubmit={submit} className="mt-8 flex max-w-md flex-col gap-2 sm:flex-row">
        <label htmlFor="hero-website" className="sr-only">Website address</label>
        <Input id="hero-website" value={website} onChange={(event) => setWebsite(event.target.value)} inputMode="url"
          autoCapitalize="none" spellCheck={false} placeholder={hero.inputPlaceholder} className="h-10 text-base" />
        <Button type="submit" size="lg" className="h-10 text-base">{hero.primaryCtaLabel}</Button>
      </form>
      <SiteLink href="#how-it-works" className="mt-4 inline-block text-sm text-secondary underline underline-offset-4 hover:text-primary">
        {hero.secondaryCtaLabel}
      </SiteLink>
      <div className="mt-14 sm:mt-20"><HeroPreview label={hero.mockupLabel} /></div>
    </section>
  );
}

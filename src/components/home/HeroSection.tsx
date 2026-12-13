"use client";

import { useState, useEffect } from "react";
import Image from "next/image";
import { SearchWidget, type DestinationOption } from "./SearchWidget";
import { HERO_IMAGE_QUALITY, HERO_IMAGE_SIZES } from "./hero-image";

const MEDIA = "https://media.traversepakistan.com";

const FALLBACK_IMAGES = [1, 14, 9, 12, 15, 10].map((n) => ({
  url: `${MEDIA}/homepageslider/${n}.jpg`,
  alt: "Pakistan travel destination",
  focalPoint: "center" as const,
}));

// Each slide holds for SLIDE_SECONDS; the next one fades in over FADE_SECONDS
// on top before this one fades out, so there is never a dark dip.
const SLIDE_SECONDS = 6;
const FADE_SECONDS = 1.5;

// The crossfade cycle must match the number of slides. A fixed 36s cycle
// (built for 6 slides) left a blank gap whenever fewer were published.
function crossfadeCss(count: number): string {
  if (count <= 1) return ".hero-slides .hero-slide{animation:none;opacity:1}";
  const total = count * SLIDE_SECONDS;
  const pct = (sec: number) => `${((sec / total) * 100).toFixed(3)}%`;
  const name = `heroCrossfade${count}`;
  const delays = Array.from({ length: count }, (_, i) =>
    // Slide i becomes fully visible at i * SLIDE_SECONDS.
    `.hero-slides .hero-slide:nth-child(${i + 1}){animation-delay:${i === 0 ? 0 : -(total - i * SLIDE_SECONDS)}s}`,
  ).join("");
  return `@keyframes ${name}{0%,${pct(SLIDE_SECONDS)}{opacity:1}${pct(SLIDE_SECONDS + FADE_SECONDS)},${pct(total - FADE_SECONDS)}{opacity:0}100%{opacity:1}}
@media (prefers-reduced-motion:no-preference){.hero-slides .hero-slide{animation:${name} ${total}s infinite}${delays}}`;
}

type HeroImage = { url: string; alt: string; focalPoint?: "top" | "center" | "bottom" };

export function HeroSection({
  destinations = [],
  slides,
}: {
  destinations?: DestinationOption[];
  slides?: HeroImage[];
}) {
  const [slidesReady, setSlidesReady] = useState(false);
  const heroImages: HeroImage[] = slides && slides.length > 0 ? slides : FALLBACK_IMAGES;

  // Only render slides 1-5 after mount — avoids downloading 6 images on initial load.
  // Slide 0 has priority and loads immediately; the rest wait until hydration.
  useEffect(() => {
    setSlidesReady(true);
  }, []);

  return (
    <section className="relative hidden md:block">
      <style>{crossfadeCss(heroImages.length)}</style>
      <div className="hero-slides absolute inset-0 overflow-hidden">
        {heroImages.map((img, i) => {
          if (i > 0 && !slidesReady) return null;
          return (
            <div
              key={img.url}
              className="hero-slide absolute inset-0"
            >
              {/* Backdrop: a tiny, blurred copy of the same photo fills the
                  space beside it, so the strip never shows empty bars. */}
              <Image
                src={img.url}
                alt=""
                aria-hidden="true"
                fill
                loading={i === 0 ? "eager" : "lazy"}
                sizes="64px"
                quality={40}
                className="object-cover scale-110 blur-2xl brightness-75"
              />
              {/* The photo itself: whole frame, never cropped or zoomed. */}
              <Image
                src={img.url}
                alt={img.alt}
                fill
                priority={i === 0}
                fetchPriority={i === 0 ? "high" : "low"}
                loading={i === 0 ? "eager" : "lazy"}
                sizes={HERO_IMAGE_SIZES}
                quality={HERO_IMAGE_QUALITY}
                className="object-contain"
              />
            </div>
          );
        })}
        {/* Overlay */}
        <div className="absolute inset-0 bg-gradient-to-b from-[rgba(15,34,32,0.5)] via-[rgba(0,0,0,0.15)] to-[rgba(15,34,32,0.6)]" />
      </div>

      {/* Content */}
      <div className="relative z-10 flex flex-col items-center justify-center min-h-[540px] px-5 sm:px-8 pt-6 pb-24">
        <h1
          className="text-[var(--on-dark)] leading-[1.05] tracking-[-0.03em] font-extrabold text-center max-w-3xl"
          style={{
            fontSize: "clamp(1.75rem, 1.5rem + 3vw, 3.5rem)",
            textShadow: "0 2px 16px rgba(0,0,0,0.3)",
          }}
        >
          <span className="text-[var(--primary-muted)]">PAKISTAN</span> like never Before
        </h1>

        <p
          className="mt-3 text-[17px] text-[var(--on-dark-secondary)] max-w-[780px] mx-auto leading-relaxed text-center"
          style={{ textShadow: "0 1px 6px rgba(0,0,0,0.3)" }}
        >
          Bespoke journeys. Iconic landscapes. Unrivaled expertise across a vast realm; where the ancient echoes of Sindh meet the frozen cathedrals of K2.
        </p>

        {/* Search widget */}
        <div id="hero-search" className="w-full max-w-[920px] mt-4 relative z-20">
          <SearchWidget destinations={destinations} />
        </div>
      </div>

      {/* Bottom fade */}
      <div className="absolute bottom-0 left-0 right-0 h-8 bg-gradient-to-t from-[var(--hero-fade)] to-transparent z-[5]" />
    </section>
  );
}

import type { Metadata } from "next";
import dynamic from "next/dynamic";
import { getImageProps } from "next/image";

import { HeroSectionWrapper } from "@/components/home/HeroSectionWrapper";
import { getDestinationOptions } from "@/services/destination.service";
import { getPublishedHeroSlides } from "@/services/hero-slides.service";
import { HERO_IMAGE_QUALITY, HERO_IMAGE_SIZES } from "@/components/home/hero-image";
import { StatsBar } from "@/components/home/StatsBar";
import { PopularToursCarousel } from "@/components/home/PopularToursCarousel";
import { TravelStylesGrid } from "@/components/home/TravelStylesGrid";
import { FeaturedPackagesCarousel } from "@/components/home/FeaturedPackagesCarousel";
import { DestinationsScroll } from "@/components/home/DestinationsScroll";
import { FeaturedHotels } from "@/components/home/FeaturedHotels";
import { BlogGrid } from "@/components/home/BlogGrid";
import { WhyUsSection } from "@/components/home/WhyUsSection";
import { GoogleReviews } from "@/components/home/GoogleReviews";
import { DesktopOnly } from "@/components/ui/DesktopOnly";
import { LazyMount } from "@/components/ui/LazyMount";
import { buildMetadata } from "@/lib/seo/metadata";

// VideoStories is deep below the fold and ships a client modal — defer its JS chunk
// so it doesn't compete with above-the-fold hydration. SSR stays on (SEO + no layout shift).
const VideoStories = dynamic(() =>
  import("@/components/home/VideoStories").then((m) => m.VideoStories),
);

export const metadata: Metadata = buildMetadata({
  title: "Pakistan Tours & Holiday Packages · 4.9★ | Traverse Pakistan",
  description:
    "Book Pakistan group tours, custom trips & hotels with the highest-rated tour operator. Hunza, Skardu, K2 BC. 4.9★ · 1,300+ travelers.",
  path: "/",
  tags: [
    "Pakistan tours",
    "Hunza tour package",
    "Skardu tour package",
    "Pakistan travel agency",
    "Gilgit-Baltistan tours",
  ],
});

export default async function Home() {
  const [destinations, heroSlides] = await Promise.all([
    getDestinationOptions().catch(() => []),
    getPublishedHeroSlides().catch(() => []),
  ]);

  // HeroSection is client-only, so Next can't emit its own preload for the
  // LCP image. Preload the actual first published slide with the same
  // srcset/sizes the <img> will use, so the browser reuses the response.
  const firstSlide = heroSlides[0];
  const heroPreload = firstSlide
    ? getImageProps({
        src: firstSlide.url,
        alt: "",
        fill: true,
        sizes: HERO_IMAGE_SIZES,
        quality: HERO_IMAGE_QUALITY,
      }).props
    : null;

  return (
    <>
      {heroPreload && (
        <link
          rel="preload"
          as="image"
          imageSrcSet={heroPreload.srcSet}
          imageSizes={heroPreload.sizes}
          fetchPriority="high"
          media="(min-width: 768px)"
        />
      )}
      {/*
        Desktop only — hero + stats.
        HeroSectionWrapper is client-only (dynamic ssr:false + DesktopOnly's
        useEffect gate) because framer-motion inside SearchWidget crashed iOS
        Safari. That means the server sends nothing where hero should sit,
        client hydrates, inserts a ~720px block, and every below-fold section
        shifts down — Lighthouse desktop CLS 0.428.
        Fix: reserve the vertical space via a CSS-only wrapper *outside*
        DesktopOnly. The wrapper SSRs on desktop and is display:none on
        mobile, so mobile still never mounts HeroSection (iOS mitigation
        preserved) and desktop no longer shifts when hydration lands.
      */}
      <div className="hidden md:block" style={{ minHeight: "540px" }}>
        <DesktopOnly>
          <HeroSectionWrapper destinations={destinations} slides={heroSlides} />
        </DesktopOnly>
      </div>
      <DesktopOnly>
        <StatsBar />
      </DesktopOnly>

      {/* All devices — lazy-mounted to prevent iOS OOM on scroll */}
      <LazyMount eager>
        <FeaturedPackagesCarousel />
      </LazyMount>
      <LazyMount>
        <PopularToursCarousel />
      </LazyMount>
      <LazyMount>
        <FeaturedHotels />
      </LazyMount>
      <LazyMount>
        <DestinationsScroll />
      </LazyMount>
      <LazyMount>
        <TravelStylesGrid />
      </LazyMount>

      <WhyUsSection />
      <GoogleReviews />
      <BlogGrid />

      {/* Desktop only — video */}
      <DesktopOnly>
        <VideoStories />
      </DesktopOnly>
    </>
  );
}

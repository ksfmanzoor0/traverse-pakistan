// Shared by HeroSection (renders the slide) and the homepage (preloads the
// first slide). Kept outside the "use client" HeroSection module so the
// server page reads real values, and so the preload's srcset always matches
// what the <img> requests: a mismatch downloads the LCP image twice.
export const HERO_IMAGE_SIZES = "100vw";
export const HERO_IMAGE_QUALITY = 90;

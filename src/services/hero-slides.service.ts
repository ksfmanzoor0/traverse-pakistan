import { cache } from "react";
import { unstable_cache } from "next/cache";
import { getSupabaseAnon } from "@/lib/supabase/server";

export type FocalPoint = "top" | "center" | "bottom";

export type HeroSlide = {
  id: string;
  url: string;
  alt: string;
  position: number;
  published: boolean;
  focalPoint: FocalPoint;
  mediaType: HeroMediaType;
  posterUrl: string | null;
};

export type HeroMediaType = "image" | "gif" | "video";

const SELECT_COLS = "id, url, alt, position, published, focal_point, media_type, poster_url";

function toSlide(r: Record<string, unknown>): HeroSlide {
  return {
    id: String(r.id),
    url: String(r.url),
    alt: (r.alt as string) || "Pakistan travel destination",
    position: (r.position as number) ?? 0,
    published: !!r.published,
    focalPoint: normalizeFocal(r.focal_point),
    mediaType: r.media_type === "gif" || r.media_type === "video" ? r.media_type : "image",
    posterUrl: (r.poster_url as string | null) ?? null,
  };
}

const FALLBACK_SLIDES: HeroSlide[] = [1, 14, 16, 9, 12, 15, 10].map((n, i) => ({
  id: `fallback-${n}`,
  url: `https://media.traversepakistan.com/homepageslider/${n}.jpg`,
  alt: "Pakistan travel destination",
  position: (i + 1) * 10,
  published: true,
  focalPoint: "center" as const,
  mediaType: "image" as const,
  posterUrl: null,
}));

function normalizeFocal(v: unknown): FocalPoint {
  return v === "top" || v === "bottom" ? v : "center";
}

async function fetchPublishedSlidesInner(): Promise<HeroSlide[]> {
  try {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const supabase = getSupabaseAnon() as any;
    const { data, error } = await supabase
      .from("hero_slides")
      .select(SELECT_COLS)
      .eq("published", true)
      .order("position", { ascending: true });
    /* eslint-enable @typescript-eslint/no-explicit-any */
    if (error || !Array.isArray(data) || data.length === 0) return FALLBACK_SLIDES;
    return (data as unknown as Array<Record<string, unknown>>).map(toSlide);
  } catch {
    return FALLBACK_SLIDES;
  }
}

export const getPublishedHeroSlides = cache(
  unstable_cache(fetchPublishedSlidesInner, ["hero-slides-published"], {
    tags: ["hero-slides"],
    revalidate: 300,
  }),
);

export async function getAllHeroSlides(): Promise<HeroSlide[]> {
  const { getSupabaseAdmin } = await import("@/lib/supabase/server");
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const supabase = getSupabaseAdmin() as any;
  const { data, error } = await supabase
    .from("hero_slides")
    .select(SELECT_COLS)
    .order("position", { ascending: true });
  /* eslint-enable @typescript-eslint/no-explicit-any */
  if (error) throw new Error(error.message);
  return (data as unknown as Array<Record<string, unknown>>).map(toSlide);
}

"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/admin/guard";
import { putR2Object, deleteR2Object, r2KeyFromUrl, presignR2Put, headR2Object } from "@/lib/r2";

export type FocalPoint = "top" | "center" | "bottom";
export type HeroMediaType = "image" | "gif" | "video";

export type HeroSlideRow = {
  id: string;
  url: string;
  alt: string;
  position: number;
  published: boolean;
  focalPoint: FocalPoint;
  mediaType: HeroMediaType;
  posterUrl: string | null;
};

function normalizeFocal(v: unknown): FocalPoint {
  return v === "top" || v === "bottom" ? v : "center";
}

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
};

const MAX_BYTES = 8 * 1024 * 1024;
// Server actions share Vercel's 4.5 MB body limit; GIFs can't be resized
// client-side without losing animation, so cap them below it.
const MAX_GIF_BYTES = 4 * 1024 * 1024;

const VIDEO_EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
};
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const VIDEO_KEY_RE = /^homepageslider\/video-\d+\.(mp4|webm)$/;

const SELECT_COLS = "id, url, alt, position, published, focal_point, media_type, poster_url";

function normalizeMediaType(v: unknown): HeroMediaType {
  return v === "gif" || v === "video" ? v : "image";
}

// hero_slides is not yet in the generated Supabase types; use a loose cast
// so the chain-builder methods (order/limit/eq/maybeSingle/single) are reachable.
/* eslint-disable @typescript-eslint/no-explicit-any */
function heroTable(): any {
  return (getSupabaseAdmin() as any).from("hero_slides");
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function revalidateHome() {
  revalidateTag("hero-slides", {});
  revalidatePath("/");
  revalidatePath("/admin/hero-slides");
}

function normalize(row: unknown): HeroSlideRow {
  const r = row as Record<string, unknown>;
  return {
    id: String(r.id),
    url: String(r.url),
    alt: (r.alt as string) ?? "",
    position: (r.position as number) ?? 0,
    published: !!r.published,
    focalPoint: normalizeFocal(r.focal_point),
    mediaType: normalizeMediaType(r.media_type),
    posterUrl: (r.poster_url as string | null) ?? null,
  };
}

async function nextPosition(): Promise<{ ok: boolean; position?: number; error?: string }> {
  const { data, error } = await heroTable()
    .select("position")
    .order("position", { ascending: false })
    .limit(1);
  if (error) return { ok: false, error: `Position read failed: ${error.message}` };
  const maxPos = (data as Array<{ position: number }>)?.[0]?.position ?? 0;
  return { ok: true, position: maxPos + 10 };
}

export async function listHeroSlides(): Promise<{ ok: boolean; rows?: HeroSlideRow[]; error?: string }> {
  await requireAdmin();
  const { data, error } = await heroTable()
    .select(SELECT_COLS)
    .order("position", { ascending: true });
  if (error) return { ok: false, error: error.message };
  return { ok: true, rows: (data as unknown[]).map(normalize) };
}

export async function setHeroSlideFocal(
  id: string,
  focalPoint: FocalPoint,
): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();
  if (focalPoint !== "top" && focalPoint !== "center" && focalPoint !== "bottom") {
    return { ok: false, error: "Invalid focal point" };
  }
  const { error } = await heroTable()
    .update({ focal_point: focalPoint, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidateHome();
  return { ok: true };
}

// Takes FormData (binary multipart) rather than a base64 string arg: React
// 19.2's server-action reply decoder rejects very large string args with
// "Maximum array nesting exceeded".
export async function uploadHeroSlide(
  formData: FormData,
): Promise<{ ok: boolean; row?: HeroSlideRow; error?: string }> {
  await requireAdmin();

  const file = formData.get("file");
  const altText = String(formData.get("alt") ?? "");
  if (!(file instanceof File)) return { ok: false, error: "No file received" };

  const contentType = file.type;
  const ext = MIME_EXT[contentType.toLowerCase()];
  if (!ext) return { ok: false, error: "Only JPG, PNG, WEBP, AVIF, or GIF allowed" };
  const isGif = ext === "gif";

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) return { ok: false, error: "Empty file" };
  if (isGif && bytes.length > MAX_GIF_BYTES) {
    return { ok: false, error: "GIF exceeds 4 MB. Convert it to an MP4 video instead, it will be much smaller." };
  }
  if (bytes.length > MAX_BYTES) return { ok: false, error: "File exceeds 8 MB" };

  const key = `homepageslider/slide-${Date.now()}.${ext}`;
  const putRes = await putR2Object(key, bytes, contentType);
  if (!putRes.ok || !putRes.url) return { ok: false, error: putRes.error ?? "R2 upload failed" };

  const pos = await nextPosition();
  if (!pos.ok) return { ok: false, error: pos.error };

  const { data, error } = await heroTable()
    .insert({
      url: putRes.url,
      alt: altText.trim() || "Pakistan travel destination",
      position: pos.position,
      published: true,
      focal_point: "center",
      media_type: isGif ? "gif" : "image",
    })
    .select(SELECT_COLS)
    .single();
  if (error) return { ok: false, error: `DB insert failed: ${error.message}` };

  revalidateHome();
  return { ok: true, row: normalize(data) };
}

/**
 * Step 1 of a video upload: hand the browser a short-lived presigned URL so
 * the video goes straight to R2 (Vercel caps request bodies at 4.5 MB).
 */
export async function createHeroVideoUpload(
  contentType: string,
  size: number,
): Promise<{ ok: boolean; uploadUrl?: string; key?: string; error?: string }> {
  await requireAdmin();
  const ext = VIDEO_EXT[String(contentType).toLowerCase()];
  if (!ext) return { ok: false, error: "Only MP4 or WEBM videos allowed" };
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "Empty file" };
  if (size > MAX_VIDEO_BYTES) {
    return { ok: false, error: "Video exceeds 20 MB. Trim it or export at a lower bitrate." };
  }
  const key = `homepageslider/video-${Date.now()}.${ext}`;
  const res = await presignR2Put(key, 600);
  if (!res.ok || !res.uploadUrl) return { ok: false, error: res.error ?? "Could not prepare upload" };
  return { ok: true, uploadUrl: res.uploadUrl, key };
}

/**
 * Step 2: after the browser PUT succeeds, confirm the object is in R2,
 * store the poster frame the browser extracted, and create the slide row.
 */
export async function finalizeHeroVideoSlide(
  formData: FormData,
): Promise<{ ok: boolean; row?: HeroSlideRow; error?: string }> {
  await requireAdmin();
  const key = String(formData.get("key") ?? "");
  const poster = formData.get("poster");
  const altText = String(formData.get("alt") ?? "");
  if (!VIDEO_KEY_RE.test(key)) return { ok: false, error: "Invalid video key" };
  if (!(poster instanceof File) || poster.size === 0) {
    return { ok: false, error: "Poster frame missing" };
  }
  if (poster.size > MAX_BYTES) return { ok: false, error: "Poster frame too large" };

  const head = await headR2Object(key);
  if (!head.ok) return { ok: false, error: `Video not found in storage (${head.error}). Upload again.` };
  if ((head.size ?? 0) > MAX_VIDEO_BYTES) {
    await deleteR2Object(key);
    return { ok: false, error: "Video exceeds 20 MB" };
  }

  const posterKey = key.replace(/\.(mp4|webm)$/, "-poster.jpg");
  const posterBytes = new Uint8Array(await poster.arrayBuffer());
  const posterRes = await putR2Object(posterKey, posterBytes, "image/jpeg");
  if (!posterRes.ok || !posterRes.url) {
    return { ok: false, error: posterRes.error ?? "Poster upload failed" };
  }

  const pos = await nextPosition();
  if (!pos.ok) return { ok: false, error: pos.error };

  const { data, error } = await heroTable()
    .insert({
      url: `https://media.traversepakistan.com/${encodeURI(key)}`,
      poster_url: posterRes.url,
      media_type: "video",
      alt: altText.trim() || "Pakistan travel destination",
      position: pos.position,
      published: true,
      focal_point: "center",
    })
    .select(SELECT_COLS)
    .single();
  if (error) return { ok: false, error: `DB insert failed: ${error.message}` };

  revalidateHome();
  return { ok: true, row: normalize(data) };
}

export async function deleteHeroSlide(id: string): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();

  const { data: existing, error: readErr } = await heroTable()
    .select("url, poster_url")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return { ok: false, error: `Read failed: ${readErr.message}` };
  if (!existing) return { ok: false, error: "Slide not found" };

  const { error } = await heroTable().delete().eq("id", id);
  if (error) return { ok: false, error: `DB delete failed: ${error.message}` };

  const { url, poster_url } = existing as { url: string; poster_url: string | null };
  for (const u of [url, poster_url]) {
    const key = u ? r2KeyFromUrl(u) : null;
    if (!key) continue;
    const r2Res = await deleteR2Object(key);
    if (!r2Res.ok) {
      revalidateHome();
      return { ok: true, error: `Removed from site, but R2 cleanup failed: ${r2Res.error}` };
    }
  }

  revalidateHome();
  return { ok: true };
}

export async function setHeroSlidePublished(
  id: string,
  published: boolean,
): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();
  const { error } = await heroTable()
    .update({ published, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidateHome();
  return { ok: true };
}

export async function updateHeroSlideAlt(
  id: string,
  alt: string,
): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();
  const { error } = await heroTable()
    .update({
      alt: alt.trim() || "Pakistan travel destination",
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidateHome();
  return { ok: true };
}

export async function reorderHeroSlides(
  orderedIds: string[],
): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return { ok: false, error: "No ids provided" };
  }
  // Single atomic RPC — the previous per-row loop could leave the table
  // partially reordered if any one UPDATE failed mid-way.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const supabase = getSupabaseAdmin() as any;
  const { error } = await supabase.rpc("reorder_hero_slides", { ids: orderedIds });
  /* eslint-enable @typescript-eslint/no-explicit-any */
  if (error) return { ok: false, error: `Reorder failed: ${error.message}` };
  revalidateHome();
  return { ok: true };
}

import { NextResponse } from "next/server";
import { deleteR2Object, listR2Objects, r2KeyFromUrl } from "@/lib/r2";
import { tripsTable } from "@/lib/custom-trips/server";

const DRAFT_PREFIX = "custom-trips/drafts/";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Weekly (Sunday night) cleanup of quote PDFs uploaded on the New custom trip form but never
 * used: the admin left without creating the trip. Drafts a trip points at
 * are kept (createCustomTrip attaches the draft URL as-is).
 *
 * Auth: Bearer CRON_SECRET, same as the other cron routes.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 500 });
  if ((req.headers.get("authorization") ?? "") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const objects = await listR2Objects(DRAFT_PREFIX);
    const { data, error } = await tripsTable().select("itinerary_pdf_url").like("itinerary_pdf_url", `%/${DRAFT_PREFIX}%`);
    if (error) throw new Error(error.message);
    const inUse = new Set(
      ((data as Array<{ itinerary_pdf_url: string | null }> | null) ?? [])
        .map((r) => (r.itinerary_pdf_url ? r2KeyFromUrl(r.itinerary_pdf_url) : null))
        .filter(Boolean),
    );

    const cutoff = Date.now() - MAX_AGE_MS;
    const stale = objects.filter((o) => !inUse.has(o.key) && o.lastModified.getTime() < cutoff);
    let deleted = 0;
    for (const o of stale) {
      const res = await deleteR2Object(o.key);
      if (res.ok) deleted++;
      else console.error(`[cron/custom-trip-drafts] delete failed for ${o.key}: ${res.error}`);
    }
    return NextResponse.json({ checked: objects.length, inUse: inUse.size, deleted });
  } catch (err) {
    console.error("[cron/custom-trip-drafts]", err);
    return NextResponse.json({ error: "Cleanup failed" }, { status: 500 });
  }
}

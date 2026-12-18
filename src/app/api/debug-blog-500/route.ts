// TEMPORARY diagnostic for the /blog/[slug] 500. Remove before merging.
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const out: Record<string, string> = { node: process.version };
  try {
    const m = await import("@/lib/blog/sanitize");
    out.sanitize = m.sanitizeBlogHtml("<p>ok</p>");
  } catch (e) {
    out.sanitize = `ERR ${e instanceof Error ? e.stack?.slice(0, 600) : String(e)}`;
  }
  try {
    const s = await import("@/services/blog.service");
    const p = await s.getBlogPostBySlug("does-not-exist-xyz");
    out.lookup = p ? "found" : "null";
  } catch (e) {
    out.lookup = `ERR ${e instanceof Error ? e.stack?.slice(0, 600) : String(e)}`;
  }
  return NextResponse.json(out);
}

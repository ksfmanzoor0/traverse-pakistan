import { NextResponse, type NextRequest } from "next/server";
import { canViewCustomTrip, fetchCustomTrip, fetchCustomTripPayments } from "@/lib/custom-trips/server";
import { generateTripPdf } from "@/lib/custom-trips/generateTripPdf";

// Generated trip confirmation (invoice + itinerary + services). Same access
// rule as the trip page: link secret, view cookie or signed-in owner.
export async function GET(req: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const trip = await fetchCustomTrip(ref.toUpperCase());
  if (!trip) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await canViewCustomTrip(trip, req.nextUrl.searchParams.get("k") ?? undefined))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const pdf = await generateTripPdf(trip, await fetchCustomTripPayments(trip.ref));
  const safeName = trip.title.replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 80) || "Trip";
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeName}-${trip.ref}.pdf"`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

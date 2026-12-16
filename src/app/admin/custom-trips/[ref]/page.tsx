import Link from "next/link";
import { notFound } from "next/navigation";
import { clientTripUrl, fetchCustomTrip, fetchCustomTripPayments } from "@/lib/custom-trips/server";
import { formatTripDates } from "@/lib/custom-trips/shared";
import { CustomTripForm } from "@/components/admin/custom-trips/CustomTripForm";
import { ItineraryPdfPanel, PaymentsPanel, SharePanel, StatusPanel } from "@/components/admin/custom-trips/CustomTripPanels";

export const dynamic = "force-dynamic";

export default async function AdminCustomTripPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const trip = await fetchCustomTrip(ref);
  if (!trip) notFound();
  const payments = await fetchCustomTripPayments(ref);
  const dates = formatTripDates(trip.startDate, trip.endDate);

  return (
    <div className="p-6 sm:p-8 space-y-6">
      <div>
        <Link href="/admin/custom-trips" className="text-[13px] text-[var(--text-tertiary)]">
          ← All custom trips
        </Link>
        <h1 className="mt-2 text-[24px] font-bold text-[var(--text-primary)]">{trip.title}</h1>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          <span className="font-mono font-semibold">{trip.ref}</span>
          {" · "}{trip.contactName}
          {dates ? ` · ${dates}` : ""}
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
        <CustomTripForm trip={trip} />
        <div className="space-y-5 xl:sticky xl:top-6">
          <SharePanel trip={trip} link={clientTripUrl(trip)} />
          <PaymentsPanel trip={trip} payments={payments} />
          <ItineraryPdfPanel trip={trip} />
          <StatusPanel trip={trip} />
        </div>
      </div>
    </div>
  );
}

import Link from "next/link";
import { normalizeTrip, tripsTable } from "@/lib/custom-trips/server";
import { formatTripDates, paymentStage, type CustomTrip, type PaymentStage } from "@/lib/custom-trips/shared";

export const dynamic = "force-dynamic";

const STAGE_CHIP: Record<PaymentStage, { label: string; cls: string }> = {
  awaiting_advance: { label: "Awaiting advance", cls: "bg-[var(--warning)]/10 text-[var(--warning)]" },
  confirmed: { label: "Advance paid", cls: "bg-[var(--primary)]/10 text-[var(--primary)]" },
  paid: { label: "Fully paid", cls: "bg-[var(--success)]/10 text-[var(--success)]" },
};

function chipFor(t: CustomTrip) {
  if (t.status === "cancelled") return { label: "Cancelled", cls: "bg-[var(--error)]/10 text-[var(--error)]" };
  if (t.status === "completed") return { label: "Completed", cls: "bg-[var(--bg-subtle)] text-[var(--text-secondary)]" };
  return STAGE_CHIP[paymentStage(t)];
}

async function fetchTrips(): Promise<CustomTrip[]> {
  const { data } = await tripsTable()
    .select("ref, access_token, user_id, title, start_date, end_date, travellers, contact_name, contact_email, contact_phone, total_amount, advance_amount, amount_paid, status, inclusions, exclusions, itinerary_pdf_url, itinerary_pdf_name, notes, payment_attempts, created_at")
    .order("created_at", { ascending: false })
    .limit(300);
  return ((data as Array<Record<string, unknown>> | null) ?? []).map(normalizeTrip);
}

export default async function AdminCustomTrips() {
  const trips = await fetchTrips();
  const outstanding = trips
    .filter((t) => t.status !== "cancelled")
    .reduce((sum, t) => sum + Math.max(0, t.totalAmount - t.amountPaid), 0);

  return (
    <div className="p-6 sm:p-8">
      <div className="flex items-center justify-between gap-4 mb-2">
        <h1 className="text-[24px] font-bold text-[var(--text-primary)]">Custom trips</h1>
        <Link
          href="/admin/custom-trips/new"
          className="h-10 px-4 inline-flex items-center rounded-[var(--radius-sm)] bg-[var(--primary)] text-[var(--text-inverse)] text-[13px] font-semibold"
        >
          + New custom trip
        </Link>
      </div>
      <p className="text-[13px] text-[var(--text-secondary)] mb-6 tabular-nums">
        Confirmed private quotes. Outstanding across active trips: <strong>PKR {outstanding.toLocaleString()}</strong>
      </p>

      <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border-default)]">
        <table className="min-w-full text-[14px]">
          <thead className="bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
            <tr>
              <th className="text-left p-3">Ref</th>
              <th className="text-left p-3">Trip</th>
              <th className="text-left p-3">Client</th>
              <th className="text-left p-3">Status</th>
              <th className="text-right p-3">Total</th>
              <th className="text-right p-3">Paid</th>
              <th className="text-right p-3">Balance</th>
            </tr>
          </thead>
          <tbody>
            {trips.map((t) => {
              const chip = chipFor(t);
              const balance = Math.max(0, t.totalAmount - t.amountPaid);
              return (
                <tr key={t.ref} className="border-t border-[var(--border-default)]">
                  <td className="p-3">
                    <Link href={`/admin/custom-trips/${t.ref}`} className="font-mono font-semibold text-[var(--primary)]">
                      {t.ref}
                    </Link>
                  </td>
                  <td className="p-3">
                    <div className="text-[var(--text-primary)]">{t.title}</div>
                    <div className="text-[12px] text-[var(--text-tertiary)]">{formatTripDates(t.startDate, t.endDate) ?? "Dates not set"}</div>
                  </td>
                  <td className="p-3">
                    <div className="text-[var(--text-primary)]">{t.contactName}</div>
                    <div className="text-[12px] text-[var(--text-tertiary)]">{t.contactPhone}</div>
                  </td>
                  <td className="p-3">
                    <span className={`inline-flex items-center px-2 py-1 rounded-[var(--radius-sm)] text-[12px] font-medium ${chip.cls}`}>{chip.label}</span>
                  </td>
                  <td className="p-3 text-right tabular-nums text-[var(--text-primary)]">{t.totalAmount.toLocaleString()}</td>
                  <td className="p-3 text-right tabular-nums text-[var(--text-primary)]">{t.amountPaid.toLocaleString()}</td>
                  <td className={`p-3 text-right tabular-nums font-semibold ${balance > 0 && t.status !== "cancelled" ? "text-[var(--warning)]" : "text-[var(--text-tertiary)]"}`}>
                    {balance.toLocaleString()}
                  </td>
                </tr>
              );
            })}
            {trips.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-[var(--text-tertiary)]">
                  No custom trips yet. Create one when a client confirms a quote.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

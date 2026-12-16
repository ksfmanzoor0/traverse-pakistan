import { getResend, FROM } from "./resend";
import { isSynthesizedEmail } from "@/lib/auth/phone";
import { clientTripUrl, fetchCustomTrip, tripPaymentsTable } from "@/lib/custom-trips/server";
import { formatTripDates, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/custom-trips/shared";
import { SITE_URL } from "@/lib/seo/site";
import { customTripReceiptHtml, customTripReceiptSubject, customTripReceiptText } from "./templates/customTripReceipt";

const NOTIFY_TO = process.env.QUOTE_NOTIFY_TO?.trim() || "info@traversepakistan.com";

// Emails the client a receipt for one payment (skipped for phone-only
// clients with no real email). notifyTeam also tells the office, used for
// website payments that land with nobody watching.
export async function sendCustomTripReceipt(
  ref: string,
  paymentId: string,
  { notifyTeam = false }: { notifyTeam?: boolean } = {},
): Promise<void> {
  const trip = await fetchCustomTrip(ref);
  if (!trip) return;
  const { data: payment } = await tripPaymentsTable()
    .select("amount, method, paid_on")
    .eq("id", paymentId)
    .maybeSingle();
  if (!payment) return;

  const p = payment as { amount: number; method: PaymentMethod; paid_on: string };
  const params = {
    tripRef: trip.ref,
    tripTitle: trip.title,
    tripDates: formatTripDates(trip.startDate, trip.endDate),
    contactName: trip.contactName,
    amount: Number(p.amount),
    methodLabel: PAYMENT_METHOD_LABELS[p.method] ?? p.method,
    paidOn: new Date(`${p.paid_on}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
    totalAmount: trip.totalAmount,
    amountPaid: trip.amountPaid,
    viewUrl: clientTripUrl(trip),
  };

  const resend = getResend();

  if (trip.contactEmail && !isSynthesizedEmail(trip.contactEmail)) {
    await resend.emails
      .send({
        from: FROM,
        to: trip.contactEmail,
        subject: customTripReceiptSubject(params),
        html: customTripReceiptHtml(params),
        text: customTripReceiptText(params),
      })
      .catch((err) => console.error(`[custom-trip receipt/client] ${ref}:`, err));
  }

  if (notifyTeam) {
    await resend.emails
      .send({
        from: FROM,
        to: NOTIFY_TO,
        subject: `Website payment: PKR ${params.amount.toLocaleString()} for ${trip.ref}`,
        html: `<p>${trip.contactName} paid <strong>PKR ${params.amount.toLocaleString()}</strong> online for <strong>${trip.title}</strong> (${trip.ref}). Balance now PKR ${Math.max(0, trip.totalAmount - trip.amountPaid).toLocaleString()}.</p><p><a href="${SITE_URL}/admin/custom-trips/${trip.ref}">Open in admin</a></p>`,
      })
      .catch((err) => console.error(`[custom-trip receipt/team] ${ref}:`, err));
  }
}

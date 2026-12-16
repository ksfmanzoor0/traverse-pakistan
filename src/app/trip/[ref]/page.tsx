import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { Icon } from "@/components/ui/Icon";
import { CopyRefButton } from "@/components/invitation/CopyRefButton";
import { CustomTripPayButton } from "@/components/custom-trips/CustomTripPayButton";
import { canViewCustomTrip, fetchCustomTrip, fetchCustomTripPayments } from "@/lib/custom-trips/server";
import { clientDownloads, formatTripDates, nextDue, PAYMENT_METHOD_LABELS, paymentStage, TRIP_PHASE_LABELS, tripPhase, type PaymentStage, type TripPhase } from "@/lib/custom-trips/shared";
import type { IconName } from "@/components/ui/icon-map";
import { getWhatsAppUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";

// The link carries the access secret in ?k=, so never send it on as a
// referrer (PDF host, WhatsApp, checkout).
export const metadata: Metadata = {
  title: "Your trip",
  referrer: "no-referrer",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false, noimageindex: true } },
};

const STAGE: Record<PaymentStage, { label: string; tone: string; note: string }> = {
  awaiting_advance: {
    label: "Awaiting advance",
    tone: "var(--warning)",
    note: "Pay the advance to confirm your dates. We hold hotels and transport as soon as it lands.",
  },
  confirmed: {
    label: "Advance paid",
    tone: "var(--success)",
    note: "Your trip is confirmed. Pay the balance any time before departure.",
  },
  paid: {
    label: "Fully paid",
    tone: "var(--success)",
    note: "Your trip is fully paid. We look forward to hosting you.",
  },
};

const PHASE: Record<TripPhase, { tone: string; icon: IconName; note: string }> = {
  tentative: { tone: "var(--warning)", icon: "calendar", note: "Your dates are held for you. Pay the advance to confirm the booking." },
  confirmed: { tone: "var(--success)", icon: "calendar-check", note: "Your booking is confirmed. We will share further details on WhatsApp or email." },
  ongoing: { tone: "var(--primary)", icon: "compass", note: "Your trip is under way. Message us on WhatsApp any time you need us." },
  completed: { tone: "var(--text-secondary)", icon: "star", note: "Thank you for travelling with Traverse Pakistan." },
  cancelled: { tone: "var(--error)", icon: "x", note: "This trip has been cancelled. If that is unexpected, please message us on WhatsApp." },
};

function pkr(n: number) {
  return `PKR ${n.toLocaleString()}`;
}

function fmtDay(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

// "07:00 am: Pick up from Sukkur" -> time + text, so times line up in a column.
function splitTime(line: string): { time: string | null; text: string } {
  const m = line.match(/^(\d{1,2}:\d{2}\s*[ap]\.?m\.?)\s*[:\-]\s*(.+)$/i);
  return m ? { time: m[1].toLowerCase(), text: m[2] } : { time: null, text: line };
}

function dayDate(start: string | null, offset: number): string | null {
  if (!start) return null;
  const d = new Date(`${start}T00:00:00`);
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

function DownloadRow({ title, description, href, viewHref, fileName }: { title: string; description: string; href: string; viewHref?: string; fileName?: string }) {
  return (
    <li className="flex flex-col sm:flex-row sm:items-center gap-3 p-3">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <span className="w-11 h-11 shrink-0 rounded-[var(--radius-md)] bg-[var(--bg-primary)] flex items-center justify-center">
          <Icon name="file-pdf" size="lg" color="var(--primary)" />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-bold text-[var(--text-primary)]">{title}</p>
          <p className="text-[13px] text-[var(--text-secondary)]">{description}</p>
        </div>
      </div>
      <div className="flex gap-2 sm:shrink-0">
        {viewHref && (
          <a
            href={viewHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 px-4 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-primary)] text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <Icon name="eye" size="sm" /> View
          </a>
        )}
        <a
          href={href}
          download={fileName ?? true}
          className="inline-flex h-10 px-4 items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--primary)] text-[var(--text-inverse)] text-[14px] font-semibold hover:bg-[var(--primary-hover)] transition-colors"
        >
          <Icon name="download" size="sm" /> Download
        </a>
      </div>
    </li>
  );
}

function Gate({ tripRef }: { tripRef: string }) {
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="max-w-sm text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-[var(--radius-full)] bg-[var(--primary-light)] flex items-center justify-center">
          <Icon name="lock" size="lg" color="var(--primary)" />
        </div>
        <p className="text-[20px] font-bold text-[var(--text-primary)]">Open your trip</p>
        <p className="text-[14px] text-[var(--text-secondary)]">
          Use the link we sent you on WhatsApp, or confirm the phone or email you gave us.
        </p>
        <Link
          href={`/bookings/find?ref=${encodeURIComponent(tripRef)}`}
          className="inline-flex h-11 px-6 items-center rounded-[var(--radius-sm)] bg-[var(--primary)] text-[var(--text-inverse)] text-[14px] font-semibold hover:bg-[var(--primary-hover)] transition-colors"
        >
          Find my trip
        </Link>
      </div>
    </div>
  );
}

export default async function CustomTripPage({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string }>;
  searchParams: Promise<{ k?: string; payment?: string }>;
}) {
  const [{ ref }, { k, payment }] = await Promise.all([params, searchParams]);
  const trip = await fetchCustomTrip(ref.toUpperCase());
  if (!trip) notFound();
  if (!(await canViewCustomTrip(trip, k))) return <Gate tripRef={trip.ref} />;

  const payments = await fetchCustomTripPayments(trip.ref);
  const cancelled = trip.status === "cancelled";
  const stage = STAGE[paymentStage(trip)];
  const phase = tripPhase(trip);
  const phaseInfo = PHASE[phase];
  const downloads = clientDownloads(trip);
  const due = cancelled ? null : nextDue(trip);
  const balance = Math.max(0, trip.totalAmount - trip.amountPaid);
  const progress = Math.min(100, Math.round((trip.amountPaid / trip.totalAmount) * 100));
  const dates = formatTripDates(trip.startDate, trip.endDate);
  const help = getWhatsAppUrl(`Hi, I have a question about my trip ${trip.ref} (${trip.title}).`);
  const bankHelp = getWhatsAppUrl(`Hi, I'd like to pay for my trip ${trip.ref} by bank transfer. Please share the account details.`);

  return (
    <div className="py-8 sm:py-12">
      <Container>
        <div className="max-w-5xl mx-auto">
          <header className="pb-6 border-b border-[var(--border-default)]">
            <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">
              Custom trip <span className="font-mono normal-case tracking-normal">{trip.ref}</span>
            </p>
            <h1 className="mt-2 text-[28px] sm:text-[36px] leading-tight font-bold tracking-[-0.02em] text-[var(--text-primary)] [text-wrap:balance]">
              {trip.title}
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px] text-[var(--text-secondary)]">
              {dates && (
                <span className="inline-flex items-center gap-1.5"><Icon name="calendar" size="sm" /> {dates}</span>
              )}
              {trip.travellers && (
                <span className="inline-flex items-center gap-1.5"><Icon name="users" size="sm" /> {trip.travellers} {trip.travellers === 1 ? "traveller" : "travellers"}</span>
              )}
              <span className="inline-flex items-center gap-1.5"><Icon name="user" size="sm" /> Prepared for {trip.contactName}</span>
            </div>
          </header>

          {payment === "failed" && !cancelled && (
            <div className="mt-6 p-4 rounded-[var(--radius-md)] border border-[var(--warning)]/30 bg-[var(--warning)]/5 text-[14px] text-[var(--text-primary)]">
              Your last payment did not go through and you were not charged. You can try again below.
            </div>
          )}

          <div className="mt-8 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-8 items-start">
            <aside className="lg:order-2 lg:sticky lg:top-24 space-y-3">
              <section
                className="rounded-[var(--radius-lg)] p-4 flex gap-3 items-start"
                style={{
                  background: `color-mix(in srgb, ${phaseInfo.tone} 10%, var(--bg-primary))`,
                  border: `1px solid color-mix(in srgb, ${phaseInfo.tone} 30%, transparent)`,
                }}
                aria-label="Trip status"
              >
                <span
                  className="w-10 h-10 shrink-0 rounded-[var(--radius-full)] flex items-center justify-center"
                  style={{ background: `color-mix(in srgb, ${phaseInfo.tone} 18%, transparent)`, color: phaseInfo.tone }}
                >
                  <Icon name={phaseInfo.icon} size="lg" />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">Trip status</p>
                  <p className="text-[18px] font-bold leading-tight" style={{ color: phaseInfo.tone }}>{TRIP_PHASE_LABELS[phase]}</p>
                  <p className="mt-1 text-[13px] text-[var(--text-secondary)] leading-relaxed">{phaseInfo.note}</p>
                  {trip.rescheduledAt && trip.rescheduledFromStart && phase !== "cancelled" && (
                    <p className="mt-2 text-[12px] text-[var(--text-secondary)]">
                      <strong className="text-[var(--text-primary)]">Rescheduled</strong> from {formatTripDates(trip.rescheduledFromStart, trip.rescheduledFromEnd)} to {dates}
                      {trip.rescheduleNote ? `. ${trip.rescheduleNote}` : ""}
                    </p>
                  )}
                </div>
              </section>

              <section className="rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--bg-primary)] shadow-[var(--shadow-md)] overflow-hidden">
                <header className="bg-[var(--primary-deep)] px-5 py-4 flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--on-dark-secondary)]">Invoice</p>
                    <p className="mt-1 text-[16px] font-mono font-bold text-[var(--on-dark)]">{trip.ref}</p>
                    <p className="mt-0.5 text-[12px] text-[var(--on-dark-secondary)]">Issued {fmtDay(trip.createdAt.slice(0, 10))}</p>
                  </div>
                  <span
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-full)] text-[11px] font-bold uppercase tracking-wider bg-[var(--bg-primary)]"
                    style={{ color: cancelled ? "var(--error)" : stage.tone }}
                  >
                    {!cancelled && paymentStage(trip) !== "awaiting_advance" && <Icon name="check" size="xs" />}
                    {cancelled ? "Cancelled" : stage.label}
                  </span>
                </header>

                <div className="px-5 pt-4 pb-3 border-b border-[var(--border-default)]">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-tertiary)]">Billed to</p>
                  <p className="mt-1 text-[14px] font-semibold text-[var(--text-primary)]">{trip.contactName}</p>
                  {trip.contactEmail && <p className="text-[12px] text-[var(--text-secondary)] break-all">{trip.contactEmail}</p>}
                </div>

                <table className="w-full text-[13px] tabular-nums">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-[0.1em] text-[var(--text-tertiary)]">
                      <th className="text-left font-semibold px-5 pt-3 pb-2">Description</th>
                      <th className="text-right font-semibold px-5 pt-3 pb-2">PKR</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="align-top">
                      <td className="px-5 py-2">
                        <p className="font-semibold text-[var(--text-primary)]">{trip.title}</p>
                        <p className="text-[12px] text-[var(--text-tertiary)]">
                          {[dates, trip.travellers ? `${trip.travellers} ${trip.travellers === 1 ? "traveller" : "travellers"}` : null].filter(Boolean).join(" · ")}
                        </p>
                      </td>
                      <td className="px-5 py-2 text-right font-semibold text-[var(--text-primary)] whitespace-nowrap">{trip.totalAmount.toLocaleString()}</td>
                    </tr>
                    {payments.map((p) => (
                      <tr key={p.id} className="align-top">
                        <td className="px-5 py-1.5">
                          <p className="text-[var(--text-secondary)]">Payment received</p>
                          <p className="text-[12px] text-[var(--text-tertiary)]">{PAYMENT_METHOD_LABELS[p.method]} · {fmtDay(p.paidOn)}</p>
                        </td>
                        <td className="px-5 py-1.5 text-right text-[var(--success)] whitespace-nowrap">-{p.amount.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="mx-5 mt-2 pt-3 pb-4 border-t-2 border-[var(--text-primary)] space-y-1.5 tabular-nums">
                  <div className="flex justify-between text-[13px]">
                    <span className="text-[var(--text-tertiary)]">Total</span>
                    <span className="text-[var(--text-primary)]">{pkr(trip.totalAmount)}</span>
                  </div>
                  <div className="flex justify-between text-[13px]">
                    <span className="text-[var(--text-tertiary)]">Paid</span>
                    <span className="text-[var(--success)]">{pkr(trip.amountPaid)}</span>
                  </div>
                  <div className="flex justify-between items-baseline pt-1">
                    <span className="text-[14px] font-semibold text-[var(--text-primary)]">Balance due</span>
                    <span className="text-[22px] font-bold text-[var(--text-primary)]">{pkr(balance)}</span>
                  </div>
                  <div className="h-1.5 mt-2 rounded-[var(--radius-full)] bg-[var(--bg-subtle)] overflow-hidden" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Paid">
                    <div className="h-full rounded-[var(--radius-full)] bg-[var(--success)]" style={{ width: `${progress}%` }} />
                  </div>
                </div>

                {due && (
                  <div className="px-5 pb-5 space-y-3">
                    <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">{stage.note}</p>
                    {trip.advanceAmount > 0 && trip.advanceAmount < trip.totalAmount && due.kind === "advance" && (
                      <p className="text-[12px] text-[var(--text-tertiary)]">Advance to confirm: {pkr(trip.advanceAmount)}</p>
                    )}
                    <CustomTripPayButton
                      tripRef={trip.ref}
                      label={`Pay ${due.kind === "advance" ? "advance" : "balance"} ${pkr(due.amount)}`}
                    />
                    <p className="text-[12px] text-[var(--text-tertiary)] text-center">
                      Secure card payment via Bank Alfalah. Prefer bank transfer?{" "}
                      <a href={bankHelp} target="_blank" rel="noopener noreferrer" className="text-[var(--primary)] underline">Ask for details</a>
                    </p>
                  </div>
                )}

                <footer className="px-5 py-3 bg-[var(--bg-subtle)] text-[11px] leading-relaxed text-[var(--text-tertiary)]">
                  Traverse Pakistan · E-11/1, Islamabad · +92-321-6650670
                </footer>
              </section>
            </aside>

            <div className="lg:order-1 space-y-8 min-w-0">
              {(downloads.generated || downloads.uploaded) && (
                <section className="rounded-[var(--radius-lg)] bg-[var(--bg-subtle)] p-2">
                  <h2 className="sr-only">Downloads</h2>
                  <ul className="divide-y divide-[var(--border-default)]">
                    {downloads.generated && (
                      <DownloadRow
                        title="Trip confirmation"
                        description="Invoice, payments, day-by-day plan and services. Always up to date."
                        href={`/trip/${trip.ref}/pdf${k ? `?k=${encodeURIComponent(k)}` : ""}`}
                      />
                    )}
                    {downloads.uploaded && trip.itineraryPdfUrl && (
                      <DownloadRow
                        title="Itinerary brochure"
                        description="The full itinerary with photos, as we shared it with you."
                        href={trip.itineraryPdfUrl}
                        viewHref={trip.itineraryPdfUrl}
                        fileName={trip.itineraryPdfName ?? `${trip.ref}-itinerary.pdf`}
                      />
                    )}
                  </ul>
                </section>
              )}

              {trip.itinerary.length > 0 && (
                <section>
                  <h2 className="text-[20px] font-bold text-[var(--text-primary)]">Day by day</h2>
                  <ol className="mt-5 space-y-6">
                    {trip.itinerary.map((day, i) => {
                      const date = dayDate(trip.startDate, i);
                      return (
                        <li key={i} className="grid grid-cols-[40px_minmax(0,1fr)] gap-4">
                          <div className="flex flex-col items-center">
                            <span className="w-10 h-10 rounded-[var(--radius-full)] bg-[var(--primary)] text-[var(--text-inverse)] flex items-center justify-center text-[14px] font-bold tabular-nums">
                              {i + 1}
                            </span>
                            {i < trip.itinerary.length - 1 && <span className="flex-1 w-px bg-[var(--border-default)] mt-2" aria-hidden />}
                          </div>
                          <div className="pb-1 min-w-0">
                            <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--text-tertiary)]">
                              Day {i + 1}{date ? ` · ${date}` : ""}
                            </p>
                            {day.title && <h3 className="mt-1 text-[17px] font-bold text-[var(--text-primary)]">{day.title}</h3>}
                            <ul className="mt-3 space-y-2">
                              {day.items.map((line, k) => {
                                const { time, text } = splitTime(line);
                                return (
                                  <li key={k} className="grid grid-cols-[76px_minmax(0,1fr)] gap-3 text-[14px] leading-relaxed">
                                    <span className="text-[var(--text-tertiary)] tabular-nums">{time ?? ""}</span>
                                    <span className="text-[var(--text-primary)]">{text}</span>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              )}

              {trip.inclusions.length > 0 && (
                <section>
                  <h2 className="text-[20px] font-bold text-[var(--text-primary)]">What&apos;s included</h2>
                  <ul className="mt-4 grid gap-3">
                    {trip.inclusions.map((item, i) => (
                      <li key={i} className="flex items-start gap-3 text-[15px] text-[var(--text-primary)]">
                        <span className="mt-0.5 w-5 h-5 shrink-0 rounded-[var(--radius-full)] bg-[var(--success)]/12 flex items-center justify-center">
                          <Icon name="check" size="xs" color="var(--success)" />
                        </span>
                        {item}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {trip.exclusions.length > 0 && (
                <section>
                  <h2 className="text-[20px] font-bold text-[var(--text-primary)]">Not included</h2>
                  <ul className="mt-4 grid gap-3">
                    {trip.exclusions.map((item, i) => (
                      <li key={i} className="flex items-start gap-3 text-[15px] text-[var(--text-secondary)]">
                        <span className="mt-0.5 w-5 h-5 shrink-0 rounded-[var(--radius-full)] bg-[var(--bg-subtle)] flex items-center justify-center">
                          <Icon name="x" size="xs" color="var(--text-tertiary)" />
                        </span>
                        {item}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section className="p-4 rounded-[var(--radius-md)] border border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[13px] text-[var(--text-tertiary)]">Your reference</p>
                  <p className="text-[15px] font-mono font-bold text-[var(--text-primary)]">{trip.ref}</p>
                </div>
                <div className="flex items-center gap-4">
                  <CopyRefButton value={trip.ref} />
                  <a href={help} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--primary)]">
                    <Icon name="whatsapp" size="sm" /> Questions? WhatsApp us
                  </a>
                </div>
              </section>
            </div>
          </div>
        </div>
      </Container>
    </div>
  );
}

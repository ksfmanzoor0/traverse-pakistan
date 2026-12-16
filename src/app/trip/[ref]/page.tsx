import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { Icon } from "@/components/ui/Icon";
import { CopyRefButton } from "@/components/invitation/CopyRefButton";
import { CustomTripPayButton } from "@/components/custom-trips/CustomTripPayButton";
import { canViewCustomTrip, fetchCustomTrip, fetchCustomTripPayments } from "@/lib/custom-trips/server";
import { formatTripDates, nextDue, PAYMENT_METHOD_LABELS, paymentStage, type PaymentStage } from "@/lib/custom-trips/shared";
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
    label: "Confirmed",
    tone: "var(--success)",
    note: "Your trip is confirmed. Pay the balance any time before departure.",
  },
  paid: {
    label: "Fully paid",
    tone: "var(--success)",
    note: "Your trip is fully paid. We look forward to hosting you.",
  },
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

          {cancelled && (
            <div className="mt-6 p-4 rounded-[var(--radius-md)] border border-[var(--error)]/30 bg-[var(--error)]/5 text-[14px] text-[var(--text-primary)]">
              This trip has been cancelled. If that is unexpected, please <a href={help} target="_blank" rel="noopener noreferrer" className="text-[var(--primary)] underline">message us on WhatsApp</a>.
            </div>
          )}
          {payment === "failed" && !cancelled && (
            <div className="mt-6 p-4 rounded-[var(--radius-md)] border border-[var(--warning)]/30 bg-[var(--warning)]/5 text-[14px] text-[var(--text-primary)]">
              Your last payment did not go through and you were not charged. You can try again below.
            </div>
          )}

          <div className="mt-8 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-8 items-start">
            <aside className="lg:order-2 lg:sticky lg:top-24 space-y-4">
              <section className="rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--bg-primary)] p-5 shadow-[var(--shadow-xs)]">
                {!cancelled && (
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius-full)] text-[12px] font-semibold uppercase tracking-wider"
                    style={{ background: `color-mix(in srgb, ${stage.tone} 14%, transparent)`, color: stage.tone }}
                  >
                    {paymentStage(trip) !== "awaiting_advance" && <Icon name="check" size="xs" />}
                    {stage.label}
                  </span>
                )}
                <dl className="mt-4 space-y-2 text-[14px] tabular-nums">
                  <div className="flex justify-between"><dt className="text-[var(--text-tertiary)]">Trip total</dt><dd className="font-semibold text-[var(--text-primary)]">{pkr(trip.totalAmount)}</dd></div>
                  {trip.advanceAmount > 0 && trip.advanceAmount < trip.totalAmount && (
                    <div className="flex justify-between"><dt className="text-[var(--text-tertiary)]">Advance to confirm</dt><dd className="text-[var(--text-primary)]">{pkr(trip.advanceAmount)}</dd></div>
                  )}
                  <div className="flex justify-between"><dt className="text-[var(--text-tertiary)]">Paid so far</dt><dd className="font-semibold text-[var(--success)]">{pkr(trip.amountPaid)}</dd></div>
                </dl>
                <div className="mt-3 h-2 rounded-[var(--radius-full)] bg-[var(--bg-subtle)] overflow-hidden" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Paid">
                  <div className="h-full rounded-[var(--radius-full)] bg-[var(--success)]" style={{ width: `${progress}%` }} />
                </div>
                <div className="mt-3 flex justify-between items-baseline">
                  <span className="text-[14px] text-[var(--text-secondary)]">Balance</span>
                  <span className="text-[22px] font-bold tabular-nums text-[var(--text-primary)]">{pkr(balance)}</span>
                </div>

                {!cancelled && <p className="mt-3 text-[13px] text-[var(--text-secondary)] leading-relaxed">{stage.note}</p>}

                {due && (
                  <div className="mt-4 space-y-2">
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
              </section>

              {payments.length > 0 && (
                <section className="rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--bg-primary)] p-5">
                  <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-[var(--text-tertiary)]">Payments received</h2>
                  <ul className="mt-3 divide-y divide-[var(--border-default)]">
                    {payments.map((p) => (
                      <li key={p.id} className="py-2.5 flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[14px] text-[var(--text-primary)]">{PAYMENT_METHOD_LABELS[p.method]}</p>
                          <p className="text-[12px] text-[var(--text-tertiary)]">{fmtDay(p.paidOn)}</p>
                        </div>
                        <span className="text-[14px] font-semibold tabular-nums text-[var(--text-primary)]">{pkr(p.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </aside>

            <div className="lg:order-1 space-y-8 min-w-0">
              {trip.itineraryPdfUrl && (
                <section className="flex flex-col sm:flex-row sm:items-center gap-4 p-5 rounded-[var(--radius-lg)] bg-[var(--bg-subtle)]">
                  <div className="w-12 h-12 shrink-0 rounded-[var(--radius-md)] bg-[var(--bg-primary)] flex items-center justify-center">
                    <Icon name="file-pdf" size="xl" color="var(--primary)" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h2 className="text-[16px] font-bold text-[var(--text-primary)]">Itinerary PDF</h2>
                    <p className="text-[13px] text-[var(--text-secondary)]">The full itinerary with photos, to keep or print.</p>
                  </div>
                  <div className="flex gap-2">
                    <a
                      href={trip.itineraryPdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-10 px-4 items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--primary)] text-[var(--text-inverse)] text-[14px] font-semibold hover:bg-[var(--primary-hover)] transition-colors"
                    >
                      <Icon name="eye" size="sm" /> View
                    </a>
                    <a
                      href={trip.itineraryPdfUrl}
                      download={trip.itineraryPdfName ?? `${trip.ref}-itinerary.pdf`}
                      className="inline-flex h-10 px-4 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-primary)] text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
                    >
                      <Icon name="download" size="sm" /> Download
                    </a>
                  </div>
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

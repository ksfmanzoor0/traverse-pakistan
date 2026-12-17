"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import {
  DOWNLOAD_MODE_LABELS,
  formatTripDates,
  MANUAL_PAYMENT_METHODS,
  nextDue,
  TRIP_PHASE_LABELS,
  tripPhase,
  PAYMENT_METHOD_LABELS,
  type CustomTrip,
  type CustomTripPayment,
  type CustomTripStatus,
  type DownloadMode,
  type PaymentMethod,
} from "@/lib/custom-trips/shared";
import {
  attachItineraryPdf,
  deleteCustomTrip,
  deleteCustomTripPayment,
  getItineraryUploadUrl,
  recordCustomTripPayment,
  regenerateCustomTripLink,
  removeItineraryPdf,
  rescheduleCustomTrip,
  setCustomTripDownloadMode,
  setCustomTripStatus,
} from "@/app/admin/custom-trips/actions";

const panelCls = "rounded-[var(--radius-md)] border border-[var(--border-default)] p-5";
const headCls = "text-[15px] font-bold text-[var(--text-primary)] mb-3";
const inputCls =
  "w-full h-10 px-3 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-primary)] text-[14px] text-[var(--text-primary)]";
const labelCls = "block text-[12px] font-semibold text-[var(--text-tertiary)] mb-1";

function pkr(n: number) {
  return `PKR ${n.toLocaleString()}`;
}

function waNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("0")) return `92${digits.slice(1)}`;
  return digits;
}

export function SharePanel({ trip, link }: { trip: CustomTrip; link: string }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const due = nextDue(trip);

  const message = [
    `Hi ${trip.contactName.split(" ")[0]}, thank you for confirming your trip with Traverse Pakistan.`,
    `Your trip page has the itinerary, included services and payments: ${link}`,
    due ? `To confirm, the ${due.kind === "advance" ? "advance" : "balance"} due is ${pkr(due.amount)}. You can pay online on the page or by bank transfer.` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked */ }
  }

  function regenerate() {
    if (!confirm("Make a new link? The old link will stop working for anyone who has it.")) return;
    startTransition(async () => {
      const res = await regenerateCustomTripLink(trip.ref);
      if (!res.ok) alert(res.error);
      router.refresh();
    });
  }

  return (
    <section className={panelCls}>
      <h2 className={headCls}>Client link</h2>
      <p className="text-[12px] text-[var(--text-tertiary)] mb-2">Anyone with this link can see the trip and pay. No login needed.</p>
      <div className="flex items-center gap-2 p-2 rounded-[var(--radius-sm)] bg-[var(--bg-subtle)]">
        <a href={link} target="_blank" rel="noopener noreferrer" className="text-[12px] text-[var(--primary)] truncate flex-1">
          {link.replace(/^https?:\/\//, "")}
        </a>
        <button type="button" onClick={copy} className="text-[12px] font-semibold text-[var(--primary)] shrink-0">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div className="flex flex-wrap gap-2 mt-3">
        <a
          href={`https://wa.me/${waNumber(trip.contactPhone)}?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[var(--radius-sm)] bg-[var(--primary)] text-[var(--text-inverse)] text-[13px] font-semibold hover:bg-[var(--primary-hover)] transition-colors"
        >
          <Icon name="whatsapp" size="sm" /> Send on WhatsApp
        </a>
        <Button type="button" variant="ghost" size="sm" onClick={regenerate} disabled={pending}>
          <Icon name="refresh" size="sm" /> New link
        </Button>
      </div>
    </section>
  );
}

export function ItineraryPdfPanel({ trip }: { trip: CustomTrip }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function changeMode(mode: DownloadMode) {
    setBusy(true);
    const res = await setCustomTripDownloadMode(trip.ref, mode);
    setBusy(false);
    if (!res.ok) setError(res.error);
    router.refresh();
  }

  async function onFile(file: File) {
    setError(null);
    if (file.type !== "application/pdf") {
      setError("Choose a PDF file");
      return;
    }
    setBusy(true);
    try {
      setStatus("Preparing upload...");
      const signed = await getItineraryUploadUrl(trip.ref, file.size);
      if (!signed.ok) throw new Error(signed.error);

      setStatus(`Uploading ${(file.size / 1024 / 1024).toFixed(1)} MB...`);
      const put = await fetch(signed.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": "application/pdf" } });
      if (!put.ok) throw new Error(`Upload failed (HTTP ${put.status})`);

      setStatus("Saving...");
      const attached = await attachItineraryPdf(trip.ref, signed.publicUrl, file.name);
      if (!attached.ok) throw new Error(attached.error);
      setStatus("PDF attached. To update the itinerary and services from it, use Fill from PDF in the Itinerary section, then Save changes.");
      router.refresh();
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove() {
    if (!confirm("Remove the itinerary PDF from this trip?")) return;
    setBusy(true);
    const res = await removeItineraryPdf(trip.ref);
    setBusy(false);
    if (!res.ok) setError(res.error);
    router.refresh();
  }

  return (
    <section className={panelCls}>
      <h2 className={headCls}>Client downloads</h2>
      <div className="flex flex-wrap gap-2 mb-2" role="radiogroup" aria-label="Client downloads">
        {(Object.keys(DOWNLOAD_MODE_LABELS) as DownloadMode[]).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={trip.downloadMode === m}
            disabled={busy || trip.downloadMode === m}
            onClick={() => changeMode(m)}
            className={`h-8 px-3 rounded-[var(--radius-full)] text-[12px] font-semibold border transition-colors ${
              trip.downloadMode === m
                ? "bg-[var(--primary)] border-[var(--primary)] text-[var(--text-inverse)]"
                : "border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            }`}
          >
            {DOWNLOAD_MODE_LABELS[m]}
          </button>
        ))}
      </div>
      <p className="text-[12px] text-[var(--text-tertiary)] mb-4">
        The trip confirmation PDF is generated from this page (invoice, itinerary, services). The uploaded PDF is your brochure with photos.
        {trip.downloadMode === "uploaded" && !trip.itineraryPdfUrl ? " No PDF uploaded yet, so the client gets the trip confirmation for now." : ""}
      </p>
      <h3 className="text-[13px] font-semibold text-[var(--text-primary)] mb-2">Uploaded brochure</h3>
      {trip.itineraryPdfUrl ? (
        <div className="flex items-center gap-3 p-3 rounded-[var(--radius-sm)] bg-[var(--bg-subtle)]">
          <Icon name="file-pdf" size="lg" color="var(--error)" />
          <a href={trip.itineraryPdfUrl} target="_blank" rel="noopener noreferrer" className="text-[13px] text-[var(--text-primary)] truncate flex-1 hover:underline">
            {trip.itineraryPdfName ?? "Itinerary.pdf"}
          </a>
          <button type="button" onClick={remove} disabled={busy} className="p-1 text-[var(--text-tertiary)] hover:text-[var(--error)]" aria-label="Remove PDF">
            <Icon name="trash" size="sm" />
          </button>
        </div>
      ) : (
        <p className="text-[13px] text-[var(--text-tertiary)]">No PDF yet. The client page shows the trip without one.</p>
      )}
      <input ref={fileRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      <Button type="button" variant="white" size="sm" className="mt-3" onClick={() => fileRef.current?.click()} disabled={busy}>
        <Icon name="file-pdf" size="sm" /> {trip.itineraryPdfUrl ? "Replace PDF" : "Upload PDF"}
      </Button>
      {status && <p className="text-[12px] text-[var(--text-secondary)] mt-2">{status}</p>}
      {error && <p className="text-[12px] text-[var(--error)] mt-2">{error}</p>}
    </section>
  );
}

export function PaymentsPanel({ trip, payments }: { trip: CustomTrip; payments: CustomTripPayment[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const balance = Math.max(0, trip.totalAmount - trip.amountPaid);
  const due = nextDue(trip);

  const today = new Date().toISOString().slice(0, 10);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("bank");
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [emailReceipt, setEmailReceipt] = useState(true);

  function openForm() {
    setAmount(due ? String(due.amount) : "");
    setError(null);
    setOpen(true);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Math.round(Number(amount.replace(/,/g, "")) || 0);
    if (n > balance && !confirm(`${pkr(n)} is more than the balance of ${pkr(balance)}. Record it anyway?`)) return;
    startTransition(async () => {
      const res = await recordCustomTripPayment(trip.ref, {
        amount: n,
        method,
        paidOn,
        reference: reference.trim() || null,
        note: note.trim() || null,
        emailReceipt,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setOpen(false);
      setReference("");
      setNote("");
      router.refresh();
    });
  }

  function remove(p: CustomTripPayment) {
    if (!confirm(`Delete the ${pkr(p.amount)} payment from ${p.paidOn}? The paid total will drop.`)) return;
    startTransition(async () => {
      const res = await deleteCustomTripPayment(trip.ref, p.id);
      if (!res.ok) alert(res.error);
      router.refresh();
    });
  }

  return (
    <section className={panelCls}>
      <h2 className={headCls}>Payments</h2>
      <dl className="grid grid-cols-3 gap-3 mb-4 tabular-nums">
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">Total</dt>
          <dd className="text-[15px] font-bold text-[var(--text-primary)]">{pkr(trip.totalAmount)}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">Paid</dt>
          <dd className="text-[15px] font-bold text-[var(--success)]">{pkr(trip.amountPaid)}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">Balance</dt>
          <dd className={`text-[15px] font-bold ${balance > 0 ? "text-[var(--warning)]" : "text-[var(--success)]"}`}>{pkr(balance)}</dd>
        </div>
      </dl>

      {payments.length === 0 ? (
        <p className="text-[13px] text-[var(--text-tertiary)]">No payments yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-default)] border-y border-[var(--border-default)]">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">{pkr(p.amount)}</p>
                <p className="text-[12px] text-[var(--text-tertiary)] truncate">
                  {PAYMENT_METHOD_LABELS[p.method]} · {p.paidOn}
                  {p.reference ? ` · ${p.reference}` : ""}
                  {p.note ? ` · ${p.note}` : ""}
                </p>
              </div>
              <button type="button" onClick={() => remove(p)} disabled={pending} className="p-1 text-[var(--text-tertiary)] hover:text-[var(--error)]" aria-label="Delete payment">
                <Icon name="trash" size="sm" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {!open ? (
        <Button type="button" variant="white" size="sm" className="mt-3" onClick={openForm}>
          <Icon name="plus" size="sm" /> Record payment
        </Button>
      ) : (
        <form onSubmit={submit} className="mt-4 space-y-3 p-4 rounded-[var(--radius-sm)] bg-[var(--bg-subtle)]">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="pay-amount">Amount (PKR)</label>
              <input id="pay-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="pay-method">Method</label>
              <select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} className={inputCls}>
                {MANUAL_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="pay-date">Date received</label>
              <input id="pay-date" type="date" value={paidOn} max={today} onChange={(e) => setPaidOn(e.target.value)} required className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="pay-ref">Slip / transaction no.</label>
              <input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="pay-note">Note</label>
            <input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
          </div>
          <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <input type="checkbox" checked={emailReceipt} onChange={(e) => setEmailReceipt(e.target.checked)} disabled={!trip.contactEmail} />
            {trip.contactEmail ? `Email a receipt to ${trip.contactEmail}` : "No client email, so no receipt will be sent"}
          </label>
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={pending}>{pending ? "Saving..." : "Save payment"}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            {error && <span className="text-[12px] text-[var(--error)]">{error}</span>}
          </div>
        </form>
      )}
    </section>
  );
}

const STATUS_OPTIONS: { value: CustomTripStatus; label: string }[] = [
  { value: "active", label: "Automatic" },
  { value: "tentative", label: "Tentative" },
  { value: "confirmed", label: "Confirmed" },
  { value: "ongoing", label: "Ongoing" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

export function StatusPanel({ trip }: { trip: CustomTrip }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [rescheduling, setRescheduling] = useState(false);
  const [newStart, setNewStart] = useState(trip.startDate ?? "");
  const [newEnd, setNewEnd] = useState(trip.endDate ?? trip.startDate ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const phase = tripPhase(trip);

  function change(status: CustomTripStatus) {
    if (status === "cancelled" && !confirm("Cancel this trip? The client will see it as cancelled and can no longer pay online.")) return;
    startTransition(async () => {
      const res = await setCustomTripStatus(trip.ref, status);
      if (!res.ok) alert(res.error);
      router.refresh();
    });
  }

  function reschedule(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await rescheduleCustomTrip(trip.ref, { startDate: newStart, endDate: newEnd || newStart, note: reason.trim() || null });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setRescheduling(false);
      setReason("");
      router.refresh();
    });
  }

  function remove() {
    if (!confirm(`Delete ${trip.ref} permanently? This cannot be undone.`)) return;
    startTransition(async () => {
      const res = await deleteCustomTrip(trip.ref);
      if (!res.ok) {
        alert(res.error);
        return;
      }
      router.push("/admin/custom-trips");
    });
  }

  return (
    <section className={panelCls}>
      <h2 className={headCls}>Status</h2>
      <p className="text-[13px] text-[var(--text-secondary)] mb-3">
        Client sees: <strong className="text-[var(--text-primary)]">{TRIP_PHASE_LABELS[phase]}</strong>
        <span className="block text-[12px] text-[var(--text-tertiary)]">
          {trip.status === "active"
            ? "Automatic: Tentative until the advance is paid, Confirmed after, Ongoing during the dates, Completed after."
            : "Set by admin, whatever has been paid. Choose Automatic to follow payments and dates again."}
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        {STATUS_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            disabled={pending || trip.status === o.value}
            onClick={() => change(o.value)}
            className={`h-9 px-4 rounded-[var(--radius-full)] text-[13px] font-semibold border transition-colors ${
              trip.status === o.value
                ? "bg-[var(--primary)] border-[var(--primary)] text-[var(--text-inverse)]"
                : "border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className="mt-4 pt-4 border-t border-[var(--border-default)]">
        {trip.rescheduledAt && (
          <p className="text-[12px] text-[var(--text-tertiary)] mb-2">
            Rescheduled {new Date(trip.rescheduledAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
            {trip.rescheduledFromStart ? ` from ${formatTripDates(trip.rescheduledFromStart, trip.rescheduledFromEnd)}` : ""}
            {trip.rescheduleNote ? `: ${trip.rescheduleNote}` : ""}
          </p>
        )}
        {!rescheduling ? (
          <Button type="button" variant="white" size="sm" onClick={() => setRescheduling(true)} disabled={trip.status === "cancelled"}>
            <Icon name="calendar" size="sm" /> Reschedule
          </Button>
        ) : (
          <form onSubmit={reschedule} className="space-y-3 p-4 rounded-[var(--radius-sm)] bg-[var(--bg-subtle)]">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls} htmlFor="rs-start">New start</label>
                <input id="rs-start" type="date" value={newStart} onChange={(e) => setNewStart(e.target.value)} required className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="rs-end">New end</label>
                <input id="rs-end" type="date" value={newEnd} min={newStart || undefined} onChange={(e) => setNewEnd(e.target.value)} required className={inputCls} />
              </div>
            </div>
            <div>
              <label className={labelCls} htmlFor="rs-reason">Reason (client sees this)</label>
              <input id="rs-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Moved at client's request" className={inputCls} />
            </div>
            <div className="flex items-center gap-2">
              <Button type="submit" variant="primary" size="sm" disabled={pending}>{pending ? "Saving..." : "Save new dates"}</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setRescheduling(false)}>Cancel</Button>
              {error && <span className="text-[12px] text-[var(--error)]">{error}</span>}
            </div>
          </form>
        )}
      </div>

      {trip.amountPaid === 0 && (
        <button type="button" onClick={remove} disabled={pending} className="mt-4 text-[12px] text-[var(--error)] hover:underline">
          Delete trip
        </button>
      )}
    </section>
  );
}

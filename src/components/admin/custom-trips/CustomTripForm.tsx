"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { STANDARD_EXCLUSIONS, STANDARD_INCLUSIONS, type CustomTrip, type ItineraryDay } from "@/lib/custom-trips/shared";
import {
  createCustomTrip,
  deleteDraftItineraryPdf,
  getDraftItineraryUploadUrl,
  readItineraryFromDraftPdf,
  readItineraryFromPdf,
  updateCustomTrip,
  type CustomTripInput,
} from "@/app/admin/custom-trips/actions";

const inputCls =
  "w-full h-10 px-3 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-primary)] text-[14px] text-[var(--text-primary)]";
const labelCls = "block text-[12px] font-semibold text-[var(--text-tertiary)] mb-1";
const sectionCls = "rounded-[var(--radius-md)] border border-[var(--border-default)] p-5 space-y-4";

function titleFromFileName(name: string): string {
  return name
    .replace(/\.pdf$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s*(copy|-\s*\d+)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function toInt(v: string): number {
  return Math.round(Number(v.replace(/,/g, "")) || 0);
}

function ListEditor({
  label,
  items,
  onChange,
  standard,
  placeholder,
}: {
  label: string;
  items: string[];
  onChange: (next: string[]) => void;
  standard?: string[];
  placeholder: string;
}) {
  const [draft, setDraft] = useState("");

  function add() {
    const v = draft.trim();
    if (!v) return;
    onChange([...items, v]);
    setDraft("");
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className={labelCls}>{label}</span>
        {standard && (
          <button
            type="button"
            onClick={() => onChange([...items, ...standard.filter((s) => !items.includes(s))])}
            className="text-[12px] font-semibold text-[var(--primary)] hover:underline"
          >
            Use standard list
          </button>
        )}
      </div>
      <ul className="space-y-2">
        {items.map((item, i) => (
          <li key={i} className="flex items-center gap-2">
            <input
              value={item}
              onChange={(e) => onChange(items.map((x, k) => (k === i ? e.target.value : x)))}
              className={inputCls}
              aria-label={`${label} item ${i + 1}`}
            />
            <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="p-2 text-[var(--text-tertiary)] disabled:opacity-30" aria-label="Move up">
              <Icon name="caret-up" size="sm" />
            </button>
            <button type="button" onClick={() => move(i, 1)} disabled={i === items.length - 1} className="p-2 text-[var(--text-tertiary)] disabled:opacity-30" aria-label="Move down">
              <Icon name="caret-down" size="sm" />
            </button>
            <button type="button" onClick={() => onChange(items.filter((_, k) => k !== i))} className="p-2 text-[var(--text-tertiary)] hover:text-[var(--error)]" aria-label="Remove">
              <Icon name="trash" size="sm" />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 mt-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={placeholder}
          className={inputCls}
        />
        <Button type="button" variant="white" size="sm" onClick={add}>
          <Icon name="plus" size="sm" /> Add
        </Button>
      </div>
    </div>
  );
}

function DaysEditor({ days, onChange }: { days: ItineraryDay[]; onChange: (next: ItineraryDay[]) => void }) {
  function update(i: number, patch: Partial<ItineraryDay>) {
    onChange(days.map((d, k) => (k === i ? { ...d, ...patch } : d)));
  }

  return (
    <div className="space-y-4">
      {days.map((day, i) => (
        <div key={i} className="rounded-[var(--radius-sm)] border border-[var(--border-default)] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-bold text-[var(--text-primary)] shrink-0 w-14">Day {i + 1}</span>
            <input
              value={day.title}
              onChange={(e) => update(i, { title: e.target.value })}
              placeholder="Sukkur to Larkana via Mohen Jo Daro"
              className={inputCls}
              aria-label={`Day ${i + 1} title`}
            />
            <button
              type="button"
              onClick={() => onChange(days.filter((_, k) => k !== i))}
              className="p-2 text-[var(--text-tertiary)] hover:text-[var(--error)]"
              aria-label={`Remove day ${i + 1}`}
            >
              <Icon name="trash" size="sm" />
            </button>
          </div>
          <ListEditor
            label="Plan"
            items={day.items}
            onChange={(items) => update(i, { items })}
            placeholder="08:30 am: Visit Faiz Mahal"
          />
        </div>
      ))}
      <Button type="button" variant="white" size="sm" onClick={() => onChange([...days, { title: "", items: [] }])}>
        <Icon name="plus" size="sm" /> Add day
      </Button>
    </div>
  );
}

// New trips only: upload the quote PDF first and let it fill the form.
function QuotePdfDrop({
  pdf,
  onUploaded,
  onRemove,
}: {
  pdf: { url: string; name: string } | null;
  onUploaded: (pdf: { url: string; name: string }) => Promise<void>;
  onRemove: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  async function handle(file: File) {
    setError(null);
    if (file.type !== "application/pdf") {
      setError("Choose a PDF file");
      return;
    }
    try {
      setStatus("Preparing upload...");
      const signed = await getDraftItineraryUploadUrl(file.size);
      if (!signed.ok) throw new Error(signed.error);
      setStatus(`Uploading ${(file.size / 1024 / 1024).toFixed(1)} MB...`);
      const put = await fetch(signed.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": "application/pdf" } });
      if (!put.ok) throw new Error(`Upload failed (HTTP ${put.status})`);
      setStatus("Reading itinerary...");
      await onUploaded({ url: signed.publicUrl, name: file.name });
      setStatus(null);
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <section className={sectionCls}>
      <div>
        <h2 className="text-[15px] font-bold text-[var(--text-primary)]">Quote PDF</h2>
        <p className="text-[12px] text-[var(--text-tertiary)] mt-0.5">Upload the quote you sent on WhatsApp. The itinerary and services fill in below for you to check.</p>
      </div>
      {pdf ? (
        <div className="flex items-center gap-3 p-3 rounded-[var(--radius-sm)] bg-[var(--bg-subtle)]">
          <Icon name="file-pdf" size="lg" color="var(--primary)" />
          <span className="text-[13px] text-[var(--text-primary)] truncate flex-1">{pdf.name}</span>
          <button type="button" onClick={onRemove} className="p-1 text-[var(--text-tertiary)] hover:text-[var(--error)]" aria-label="Remove PDF">
            <Icon name="trash" size="sm" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handle(f);
          }}
          disabled={!!status}
          className={`w-full flex flex-col items-center gap-2 py-8 rounded-[var(--radius-md)] border-2 border-dashed transition-colors ${
            dragging ? "border-[var(--primary)] bg-[var(--primary)]/5" : "border-[var(--border-default)] hover:border-[var(--primary)]"
          }`}
        >
          <Icon name="file-pdf" size="xl" color="var(--primary)" />
          <span className="text-[14px] font-semibold text-[var(--text-primary)]">{status ?? "Drop the quote PDF here or click to choose"}</span>
          <span className="text-[12px] text-[var(--text-tertiary)]">Optional. You can also fill everything by hand.</span>
        </button>
      )}
      <input ref={fileRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && handle(e.target.files[0])} />
      {error && <p className="text-[12px] text-[var(--error)]">{error}</p>}
    </section>
  );
}

export function CustomTripForm({ trip }: { trip?: CustomTrip }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [title, setTitle] = useState(trip?.title ?? "");
  const [startDate, setStartDate] = useState(trip?.startDate ?? "");
  const [endDate, setEndDate] = useState(trip?.endDate ?? "");
  const [travellers, setTravellers] = useState(trip?.travellers ? String(trip.travellers) : "");
  const [contactName, setContactName] = useState(trip?.contactName ?? "");
  const [contactEmail, setContactEmail] = useState(trip?.contactEmail ?? "");
  const [contactPhone, setContactPhone] = useState(trip?.contactPhone ?? "");
  const [total, setTotal] = useState(trip ? String(trip.totalAmount) : "");
  const [advance, setAdvance] = useState(trip ? String(trip.advanceAmount) : "");
  const [inclusions, setInclusions] = useState<string[]>(trip?.inclusions ?? STANDARD_INCLUSIONS);
  const [exclusions, setExclusions] = useState<string[]>(trip?.exclusions ?? STANDARD_EXCLUSIONS);
  const [days, setDays] = useState<ItineraryDay[]>(trip?.itinerary ?? []);
  const [notes, setNotes] = useState(trip?.notes ?? "");

  const [draftPdf, setDraftPdf] = useState<{ url: string; name: string } | null>(null);
  const [filling, setFilling] = useState(false);
  const [fillNote, setFillNote] = useState<string | null>(null);

  async function fillFromPdf() {
    if (!trip) return;
    const hasContent = days.length > 0 || inclusions.length > 0 || exclusions.length > 0;
    if (hasContent && !confirm("Replace the itinerary and included / not included lists with what is in the PDF?")) return;
    setFilling(true);
    setFillNote(null);
    const res = await readItineraryFromPdf(trip.ref);
    setFilling(false);
    if (!res.ok) {
      setFillNote(res.error);
      return;
    }
    if (res.itinerary.length > 0) setDays(res.itinerary);
    if (res.inclusions.length > 0) setInclusions(res.inclusions);
    if (res.exclusions.length > 0) setExclusions(res.exclusions);
    setFillNote(`Filled ${res.itinerary.length} days, ${res.inclusions.length} included and ${res.exclusions.length} not included items from the PDF. Review them, add day titles, then Save changes.`);
  }

  async function onDraftUploaded(pdf: { url: string; name: string }) {
    setDraftPdf(pdf);
    // The quote's file name is the trip title ("6 Day Hunza Skardu Spring Flight Isl.pdf").
    if (!title.trim()) setTitle(titleFromFileName(pdf.name));
    const res = await readItineraryFromDraftPdf(pdf.url);
    if (!res.ok) {
      setFillNote(`PDF attached, but ${res.error.charAt(0).toLowerCase()}${res.error.slice(1)} Fill the sections by hand.`);
      return;
    }
    if (res.itinerary.length > 0) setDays(res.itinerary);
    if (res.inclusions.length > 0) setInclusions(res.inclusions);
    if (res.exclusions.length > 0) setExclusions(res.exclusions);
    setFillNote(`Filled ${res.itinerary.length} days, ${res.inclusions.length} included and ${res.exclusions.length} not included items from the PDF. Add day titles and check them before creating the trip.`);
  }

  const totalN = toInt(total);
  const advanceN = toInt(advance);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const input: CustomTripInput = {
      title,
      startDate: startDate || null,
      endDate: endDate || null,
      travellers: travellers ? toInt(travellers) : null,
      contactName,
      contactEmail: contactEmail.trim() || null,
      contactPhone,
      totalAmount: totalN,
      advanceAmount: advanceN,
      inclusions: inclusions.map((s) => s.trim()).filter(Boolean),
      exclusions: exclusions.map((s) => s.trim()).filter(Boolean),
      itinerary: days.map((d) => ({ title: d.title.trim(), items: d.items.map((s) => s.trim()).filter(Boolean) })),
      notes: notes.trim() || null,
    };
    startTransition(async () => {
      const res = trip ? await updateCustomTrip(trip.ref, input) : await createCustomTrip(input, draftPdf);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (!trip && "ref" in res) {
        router.push(`/admin/custom-trips/${res.ref}`);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {!trip && (
        <QuotePdfDrop
          pdf={draftPdf}
          onUploaded={onDraftUploaded}
          onRemove={() => {
            if (draftPdf) deleteDraftItineraryPdf(draftPdf.url).catch(() => {});
            setDraftPdf(null);
            setFillNote(null);
          }}
        />
      )}
      <section className={sectionCls}>
        <h2 className="text-[15px] font-bold text-[var(--text-primary)]">Trip</h2>
        <div>
          <label className={labelCls} htmlFor="ct-title">Trip title</label>
          <input id="ct-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Spring in Hunza, 6 days by air" required className={inputCls} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className={labelCls} htmlFor="ct-start">Start date</label>
            <input id="ct-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ct-end">End date</label>
            <input id="ct-end" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ct-pax">Travellers</label>
            <input id="ct-pax" type="number" min={1} value={travellers} onChange={(e) => setTravellers(e.target.value)} className={inputCls} />
          </div>
        </div>
      </section>

      <section className={sectionCls}>
        <h2 className="text-[15px] font-bold text-[var(--text-primary)]">Client</h2>
        <div>
          <label className={labelCls} htmlFor="ct-name">Name</label>
          <input id="ct-name" value={contactName} onChange={(e) => setContactName(e.target.value)} required className={inputCls} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelCls} htmlFor="ct-phone">WhatsApp / phone</label>
            <input id="ct-phone" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="+92 300 1234567" required className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ct-email">Email (optional, receipts go here)</label>
            <input id="ct-email" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className={inputCls} />
          </div>
        </div>
      </section>

      <section className={sectionCls}>
        <h2 className="text-[15px] font-bold text-[var(--text-primary)]">Price</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelCls} htmlFor="ct-total">Total (PKR)</label>
            <input id="ct-total" inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value)} required className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ct-advance">Advance to confirm (PKR)</label>
            <input id="ct-advance" inputMode="numeric" value={advance} onChange={(e) => setAdvance(e.target.value)} placeholder="0 = full payment only" className={inputCls} />
          </div>
        </div>
        {totalN > 0 && (
          <p className="text-[13px] text-[var(--text-secondary)] tabular-nums">
            Client pays PKR {advanceN.toLocaleString()} to confirm, then PKR {Math.max(0, totalN - advanceN).toLocaleString()} balance.
          </p>
        )}
      </section>

      <section className={sectionCls}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-bold text-[var(--text-primary)]">Itinerary</h2>
            <p className="text-[12px] text-[var(--text-tertiary)] mt-0.5">Shown day by day on the client page and in the trip confirmation PDF.</p>
          </div>
          {trip?.itineraryPdfUrl && (
            <Button type="button" variant="white" size="sm" onClick={fillFromPdf} disabled={filling}>
              <Icon name="file-pdf" size="sm" /> {filling ? "Reading PDF..." : "Fill from PDF"}
            </Button>
          )}
        </div>
        {fillNote && <p className="text-[12px] text-[var(--text-secondary)] p-3 rounded-[var(--radius-sm)] bg-[var(--bg-subtle)]">{fillNote}</p>}
        <DaysEditor days={days} onChange={setDays} />
      </section>

      <section className={sectionCls}>
        <h2 className="text-[15px] font-bold text-[var(--text-primary)]">Services</h2>
        <ListEditor label="Included" items={inclusions} onChange={setInclusions} standard={STANDARD_INCLUSIONS} placeholder="Add an included service" />
        <ListEditor label="Not included" items={exclusions} onChange={setExclusions} standard={STANDARD_EXCLUSIONS} placeholder="Add an excluded item" />
      </section>

      <section className={sectionCls}>
        <label className={labelCls} htmlFor="ct-notes">Internal notes (only the team sees these)</label>
        <textarea id="ct-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className={`${inputCls} h-auto py-2`} />
      </section>

      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" size="md" disabled={pending}>
          {pending ? "Saving..." : trip ? "Save changes" : "Create trip"}
        </Button>
        {saved && <span className="text-[13px] text-[var(--success)]">Saved</span>}
        {error && <span className="text-[13px] text-[var(--error)]">{error}</span>}
      </div>
    </form>
  );
}

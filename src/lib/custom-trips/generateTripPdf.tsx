import "server-only";
import { Document, Page, Text, View, Image, StyleSheet, Font, renderToBuffer } from "@react-pdf/renderer";
import fs from "node:fs/promises";
import path from "node:path";
import {
  formatTripDates,
  PAYMENT_METHOD_LABELS,
  TRIP_PHASE_LABELS,
  tripPhase,
  type CustomTrip,
  type CustomTripPayment,
} from "./shared";

Font.registerHyphenationCallback((word) => [word]);

// Same palette as the package itinerary PDF (PDFs are not themed).
const GREEN = "#1E6A52";
const GREEN_DEEP = "#0F3A2C";
const GREEN_SOFT = "#F1F7F4";
const AMBER = "#B45309";
const GREY_BORDER = "#e5e7eb";
const GREY_TEXT = "#6b7280";
const BLACK = "#111111";

const s = StyleSheet.create({
  page: { paddingTop: 32, paddingBottom: 48, paddingHorizontal: 40, fontFamily: "Helvetica", fontSize: 10, color: BLACK, lineHeight: 1.4 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", borderBottomWidth: 2, borderBottomColor: GREEN, paddingBottom: 10 },
  logo: { height: 40, width: 150, objectFit: "contain" },
  brandMeta: { textAlign: "right", fontSize: 9, color: GREEN, lineHeight: 1.5 },

  eyebrow: { fontSize: 9, fontFamily: "Helvetica-Bold", color: GREEN, letterSpacing: 1.2, marginTop: 20 },
  title: { fontSize: 22, fontFamily: "Helvetica-Bold", marginTop: 6, lineHeight: 1.2 },
  sub: { fontSize: 10, color: GREY_TEXT, marginTop: 4 },

  metaGrid: { flexDirection: "row", marginTop: 16, backgroundColor: GREEN_SOFT, borderRadius: 4, padding: 12 },
  metaCell: { flex: 1 },
  metaLabel: { fontSize: 8, color: GREY_TEXT, letterSpacing: 0.8, textTransform: "uppercase" },
  metaValue: { fontSize: 11, marginTop: 3, fontFamily: "Helvetica-Bold" },

  section: { marginTop: 22 },
  sectionTitle: { fontSize: 13, fontFamily: "Helvetica-Bold", color: GREEN, borderBottomWidth: 1, borderBottomColor: GREEN, paddingBottom: 4 },

  invoice: { marginTop: 10, borderWidth: 1, borderColor: GREY_BORDER, borderRadius: 4 },
  invHead: { flexDirection: "row", justifyContent: "space-between", backgroundColor: GREEN_DEEP, paddingVertical: 8, paddingHorizontal: 12, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  invHeadText: { color: "#ffffff", fontSize: 8, fontFamily: "Helvetica-Bold", letterSpacing: 1 },
  invRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 6, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: GREY_BORDER },
  invDesc: { flex: 1, paddingRight: 12 },
  invSub: { fontSize: 8, color: GREY_TEXT, marginTop: 1 },
  invTotals: { paddingVertical: 8, paddingHorizontal: 12 },
  totRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 3 },
  balance: { flexDirection: "row", justifyContent: "space-between", marginTop: 6, paddingTop: 6, borderTopWidth: 1.5, borderTopColor: BLACK },

  day: { marginTop: 14, paddingLeft: 44, position: "relative" },
  dayBadge: { position: "absolute", left: 0, top: 0, width: 34, height: 34, borderRadius: 17, backgroundColor: GREEN, alignItems: "center", justifyContent: "center" },
  dayBadgeLbl: { color: "#ffffff", fontSize: 6, letterSpacing: 0.5 },
  dayBadgeNum: { color: "#ffffff", fontSize: 11, fontFamily: "Helvetica-Bold" },
  dayEyebrow: { fontSize: 8, color: GREY_TEXT, letterSpacing: 0.8 },
  dayTitle: { fontSize: 12, fontFamily: "Helvetica-Bold", marginTop: 1 },
  planRow: { flexDirection: "row", marginTop: 4 },
  planTime: { width: 58, color: GREY_TEXT },
  planText: { flex: 1 },

  listItem: { flexDirection: "row", marginTop: 5 },
  bullet: { width: 12, color: GREEN, fontFamily: "Helvetica-Bold" },
  listText: { flex: 1 },

  closing: { marginTop: 28, paddingTop: 12, borderTopWidth: 1, borderTopColor: GREY_BORDER, alignItems: "center" },
  closingBrand: { fontSize: 10, color: GREEN, fontFamily: "Helvetica-Bold" },
  closingText: { fontSize: 8, color: GREY_TEXT, marginTop: 3 },
});

async function loadLogo(): Promise<string | null> {
  try {
    const buf = await fs.readFile(path.join(process.cwd(), "public", "logo-day.png"));
    return `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

const pkr = (n: number) => `PKR ${n.toLocaleString("en-US")}`;
const fmtDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function dayDate(start: string | null, offset: number): string | null {
  if (!start) return null;
  const d = new Date(`${start}T00:00:00`);
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).toUpperCase();
}

function splitTime(line: string): { time: string | null; text: string } {
  const m = line.match(/^(\d{1,2}:\d{2}\s*[ap]\.?m\.?)\s*[:\-]\s*(.+)$/i);
  return m ? { time: m[1].toLowerCase(), text: m[2] } : { time: null, text: line };
}

// The client's trip confirmation: details, invoice with payments, day-by-day
// plan and services. Built from the trip row so it always matches the page.
export async function generateTripPdf(trip: CustomTrip, payments: CustomTripPayment[]): Promise<Buffer> {
  const logo = await loadLogo();
  const dates = formatTripDates(trip.startDate, trip.endDate);
  const balance = Math.max(0, trip.totalAmount - trip.amountPaid);
  const phase = TRIP_PHASE_LABELS[tripPhase(trip)];

  const doc = (
    <Document title={`${trip.title} (${trip.ref})`} author="Traverse Pakistan">
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          {logo ? <Image src={logo} style={s.logo} /> : <Text style={{ fontSize: 14, fontFamily: "Helvetica-Bold", color: GREEN }}>TRAVERSE PAKISTAN</Text>}
          <View style={s.brandMeta}>
            <Text>traversepakistan.com</Text>
            <Text>+92-321-6650670 · WhatsApp</Text>
            <Text>Office E-11/1, Islamabad</Text>
          </View>
        </View>

        <Text style={s.eyebrow}>TRIP CONFIRMATION · {trip.ref}</Text>
        <Text style={s.title}>{trip.title}</Text>
        <Text style={s.sub}>Prepared for {trip.contactName} · Issued {fmtDay(new Date().toISOString().slice(0, 10))}</Text>

        <View style={s.metaGrid}>
          <View style={s.metaCell}>
            <Text style={s.metaLabel}>Dates</Text>
            <Text style={s.metaValue}>{dates ?? "To be confirmed"}</Text>
          </View>
          <View style={s.metaCell}>
            <Text style={s.metaLabel}>Travellers</Text>
            <Text style={s.metaValue}>{trip.travellers ?? "-"}</Text>
          </View>
          <View style={s.metaCell}>
            <Text style={s.metaLabel}>Status</Text>
            <Text style={s.metaValue}>{phase}</Text>
          </View>
        </View>
        {trip.rescheduledAt && trip.rescheduledFromStart && (
          <Text style={{ ...s.sub, marginTop: 6 }}>
            Rescheduled from {formatTripDates(trip.rescheduledFromStart, trip.rescheduledFromEnd)}{trip.rescheduleNote ? `. ${trip.rescheduleNote}` : ""}
          </Text>
        )}

        <View style={s.section} wrap={false}>
          <Text style={s.sectionTitle}>Invoice</Text>
          <View style={s.invoice}>
            <View style={s.invHead}>
              <Text style={s.invHeadText}>DESCRIPTION</Text>
              <Text style={s.invHeadText}>PKR</Text>
            </View>
            <View style={s.invRow}>
              <View style={s.invDesc}>
                <Text style={{ fontFamily: "Helvetica-Bold" }}>{trip.title}</Text>
                <Text style={s.invSub}>{[dates, trip.travellers ? `${trip.travellers} ${trip.travellers === 1 ? "traveller" : "travellers"}` : null].filter(Boolean).join(" · ")}</Text>
              </View>
              <Text style={{ fontFamily: "Helvetica-Bold" }}>{trip.totalAmount.toLocaleString("en-US")}</Text>
            </View>
            {payments.map((p) => (
              <View key={p.id} style={s.invRow}>
                <View style={s.invDesc}>
                  <Text>Payment received</Text>
                  <Text style={s.invSub}>{PAYMENT_METHOD_LABELS[p.method]} · {fmtDay(p.paidOn)}{p.reference ? ` · Ref ${p.reference}` : ""}</Text>
                </View>
                <Text style={{ color: GREEN }}>-{p.amount.toLocaleString("en-US")}</Text>
              </View>
            ))}
            <View style={s.invTotals}>
              <View style={s.totRow}><Text style={{ color: GREY_TEXT }}>Total</Text><Text>{pkr(trip.totalAmount)}</Text></View>
              <View style={s.totRow}><Text style={{ color: GREY_TEXT }}>Paid</Text><Text style={{ color: GREEN }}>{pkr(trip.amountPaid)}</Text></View>
              <View style={s.balance}>
                <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 11 }}>Balance due</Text>
                <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 13, color: balance > 0 ? AMBER : GREEN }}>{pkr(balance)}</Text>
              </View>
            </View>
          </View>
        </View>

        {trip.itinerary.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionTitle}>Day-by-day itinerary</Text>
            {trip.itinerary.map((day, i) => {
              const date = dayDate(trip.startDate, i);
              return (
                <View key={i} style={s.day} wrap={false}>
                  <View style={s.dayBadge}>
                    <Text style={s.dayBadgeLbl}>DAY</Text>
                    <Text style={s.dayBadgeNum}>{i + 1}</Text>
                  </View>
                  {date && <Text style={s.dayEyebrow}>{date}</Text>}
                  {day.title ? <Text style={s.dayTitle}>{day.title}</Text> : null}
                  <View style={{ marginTop: 4 }}>
                    {day.items.map((line, k) => {
                      const { time, text } = splitTime(line);
                      return (
                        <View key={k} style={s.planRow}>
                          <Text style={s.planTime}>{time ?? ""}</Text>
                          <Text style={s.planText}>{text}</Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {trip.inclusions.length > 0 && (
          <View style={s.section} wrap={false}>
            <Text style={s.sectionTitle}>What&apos;s included</Text>
            {trip.inclusions.map((line, i) => (
              <View key={i} style={s.listItem}>
                <Text style={s.bullet}>+</Text>
                <Text style={s.listText}>{line}</Text>
              </View>
            ))}
          </View>
        )}

        {trip.exclusions.length > 0 && (
          <View style={s.section} wrap={false}>
            <Text style={s.sectionTitle}>Not included</Text>
            {trip.exclusions.map((line, i) => (
              <View key={i} style={s.listItem}>
                <Text style={{ ...s.bullet, color: GREY_TEXT }}>-</Text>
                <Text style={s.listText}>{line}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={s.closing} wrap={false}>
          <Text style={s.closingBrand}>Thank you for travelling with Traverse Pakistan</Text>
          <Text style={s.closingText}>4.9 rated · 1,300+ reviews · TripAdvisor Travelers&apos; Choice 2025</Text>
          <Text style={s.closingText}>Questions about your trip? WhatsApp +92-321-6650670 and quote {trip.ref}.</Text>
        </View>
      </Page>
    </Document>
  );

  return renderToBuffer(doc);
}

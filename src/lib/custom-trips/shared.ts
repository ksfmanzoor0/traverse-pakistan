// Client-safe custom-trip helpers (no server imports): used by the admin
// editor, the client trip page and the payment routes alike.

export const CUSTOM_TRIP_PREFIX = "CT-";

// "active" = automatic: the client-facing phase follows payments and dates.
// Any other value is an admin override shown to the client as-is.
export type CustomTripStatus = "active" | TripPhase;

export const CUSTOM_TRIP_STATUSES: CustomTripStatus[] = ["active", "tentative", "confirmed", "ongoing", "completed", "cancelled"];
export type PaymentMethod = "website" | "bank" | "cash" | "alfa_link" | "other";

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  website: "Paid on website",
  bank: "Bank transfer",
  cash: "Cash",
  alfa_link: "Alfa payment link",
  other: "Other",
};

// Methods admin can record by hand. "website" only ever comes from Alfa IPN.
export const MANUAL_PAYMENT_METHODS: PaymentMethod[] = ["bank", "cash", "alfa_link", "other"];

// Taken from the standard quote PDF so a new trip starts from the usual
// lists and admin only edits what differs.
export const STANDARD_INCLUSIONS = [
  "Accommodation",
  "Transport (inclusive of fuel and driver expense)",
  "Breakfast",
  "Complimentary invitation letter for visa facilitation",
];

export const STANDARD_EXCLUSIONS = [
  "Lunch and dinner",
  "Activities and entry tickets",
  "Travel insurance",
  "Extra cost due to unforeseen circumstances like road blocks, flight cancellations or medical emergency",
  "Visa fees",
  "Personal expenses such as laundry, tips, room service, telephone calls and mini-bar usage",
];

export type ItineraryDay = { title: string; items: string[] };

export type DownloadMode = "both" | "generated" | "uploaded";

export const DOWNLOAD_MODE_LABELS: Record<DownloadMode, string> = {
  both: "Both",
  generated: "Trip confirmation only",
  uploaded: "Uploaded PDF only",
};

// Which downloads the client page offers. An "uploaded only" trip with no
// upload falls back to the generated PDF so there is always something.
export function clientDownloads(trip: Pick<CustomTrip, "downloadMode" | "itineraryPdfUrl">): { generated: boolean; uploaded: boolean } {
  const hasUpload = !!trip.itineraryPdfUrl;
  if (trip.downloadMode === "generated") return { generated: true, uploaded: false };
  if (trip.downloadMode === "uploaded") return { generated: !hasUpload, uploaded: hasUpload };
  return { generated: true, uploaded: hasUpload };
}

export type CustomTrip = {
  ref: string;
  accessToken: string;
  userId: string | null;
  title: string;
  startDate: string | null;
  endDate: string | null;
  travellers: number | null;
  contactName: string;
  contactEmail: string | null;
  contactPhone: string;
  totalAmount: number;
  advanceAmount: number;
  amountPaid: number;
  status: CustomTripStatus;
  inclusions: string[];
  exclusions: string[];
  itinerary: ItineraryDay[];
  itineraryPdfUrl: string | null;
  itineraryPdfName: string | null;
  downloadMode: DownloadMode;
  notes: string | null;
  rescheduledAt: string | null;
  rescheduledFromStart: string | null;
  rescheduledFromEnd: string | null;
  rescheduleNote: string | null;
  paymentAttempts: number;
  createdAt: string;
};

export type CustomTripPayment = {
  id: string;
  amount: number;
  method: PaymentMethod;
  paidOn: string;
  reference: string | null;
  note: string | null;
  createdAt: string;
};

export type PaymentStage = "awaiting_advance" | "confirmed" | "paid";

export function paymentStage(trip: Pick<CustomTrip, "amountPaid" | "advanceAmount" | "totalAmount">): PaymentStage {
  if (trip.amountPaid >= trip.totalAmount) return "paid";
  if (trip.amountPaid > 0 && trip.amountPaid >= trip.advanceAmount) return "confirmed";
  return "awaiting_advance";
}

// What the client's next online payment charges: the rest of the advance
// first, then the balance.
export function nextDue(trip: Pick<CustomTrip, "amountPaid" | "advanceAmount" | "totalAmount">): { kind: "advance" | "balance"; amount: number } | null {
  const balance = trip.totalAmount - trip.amountPaid;
  if (balance <= 0) return null;
  if (trip.advanceAmount > 0 && trip.amountPaid < trip.advanceAmount) {
    return { kind: "advance", amount: trip.advanceAmount - trip.amountPaid };
  }
  return { kind: "balance", amount: balance };
}

// Today's date in Pakistan, as YYYY-MM-DD, so "ongoing" flips at local midnight.
export function pakistanToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
}

export type TripPhase = "tentative" | "confirmed" | "ongoing" | "completed" | "cancelled";

// What the client sees in the banner: the admin override if one is set,
// otherwise derived from payments and the trip dates.
export function tripPhase(
  trip: Pick<CustomTrip, "status" | "amountPaid" | "advanceAmount" | "totalAmount" | "startDate" | "endDate">,
  today = pakistanToday(),
): TripPhase {
  if (trip.status !== "active") return trip.status;
  const end = trip.endDate ?? trip.startDate;
  if (end && today > end) return "completed";
  if (trip.startDate && today >= trip.startDate) return "ongoing";
  return paymentStage(trip) === "awaiting_advance" ? "tentative" : "confirmed";
}

export const TRIP_PHASE_LABELS: Record<TripPhase, string> = {
  tentative: "Tentative",
  confirmed: "Confirmed",
  ongoing: "Ongoing",
  completed: "Completed",
  cancelled: "Cancelled",
};

export function tripPath(ref: string, token?: string): string {
  return token ? `/trip/${ref}?k=${encodeURIComponent(token)}` : `/trip/${ref}`;
}

export function formatTripDates(start: string | null, end: string | null): string | null {
  if (!start) return null;
  const fmt = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return end && end !== start ? `${fmt(start)} to ${fmt(end)}` : fmt(start);
}

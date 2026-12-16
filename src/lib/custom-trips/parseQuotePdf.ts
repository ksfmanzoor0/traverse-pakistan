import "server-only";
import { extractText, getDocumentProxy } from "unpdf";
import type { ItineraryDay } from "./shared";

export type ParsedQuote = {
  itinerary: ItineraryDay[];
  inclusions: string[];
  exclusions: string[];
};

// Headings in our quote decks are letter-spaced ("D AY 1", "S E R V I C E S"),
// so compare with all whitespace removed.
function squash(s: string): string {
  return s.replace(/\s+/g, "").toUpperCase();
}

// Bullet lines start an item; lines without a bullet continue the previous
// one (the deck wraps long lines).
function bulletItems(lines: string[]): string[] {
  const items: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = line.match(/^[•\-–·]\s*(.*)$/);
    if (bullet) items.push(bullet[1].trim());
    else if (items.length > 0) items[items.length - 1] = `${items[items.length - 1]} ${line}`;
  }
  return items.map((s) => s.replace(/\s+/g, " ").replace(/\s*&\s*/g, " & ").trim()).filter(Boolean);
}

const STOP_HEADINGS = ["SERVICESINCLUDED", "SERVICESEXCLUDED", "ESSENTIALS", "READOURREVIEWS", "REVIEWSONTRIPADVISOR", "TERMS&CONDITIONS", "SOMESUCCESSSTORIES"];

function sectionAfter(pageLines: string[], heading: string): string[] | null {
  const idx = pageLines.findIndex((l) => squash(l) === heading);
  if (idx < 0) return null;
  const rest = pageLines.slice(idx + 1);
  const stop = rest.findIndex((l) => STOP_HEADINGS.includes(squash(l)));
  return stop < 0 ? rest : rest.slice(0, stop);
}

// Reads a Traverse quote PDF (text, not scanned images) and pulls out the
// day-by-day plan plus the included / excluded services. Admin reviews the
// result before saving, so this only has to be close.
export async function parseQuotePdf(bytes: Uint8Array): Promise<ParsedQuote> {
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = (text as string[]).map((t) => t.split(/\r?\n/));

  const days = new Map<number, string[]>();
  let inclusions: string[] = [];
  let exclusions: string[] = [];

  for (const lines of pages) {
    const dayLine = lines.find((l) => /^DAY\d{1,2}$/.test(squash(l)));
    if (dayLine) {
      const n = Number(squash(dayLine).slice(3));
      const body = lines.filter((l) => l !== dayLine);
      days.set(n, [...(days.get(n) ?? []), ...bulletItems(body)]);
      continue;
    }
    const inc = sectionAfter(lines, "SERVICESINCLUDED");
    if (inc && inclusions.length === 0) inclusions = bulletItems(inc);
    const exc = sectionAfter(lines, "SERVICESEXCLUDED");
    if (exc && exclusions.length === 0) exclusions = bulletItems(exc);
  }

  const itinerary = [...days.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, items]) => ({
      title: "",
      items: items.map((i) => i.replace(/_*\s*end of tour\s*_*/i, "").trim()).filter(Boolean),
    }));

  return { itinerary, inclusions, exclusions };
}

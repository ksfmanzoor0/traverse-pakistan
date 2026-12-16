// Where a booking reference lives for the customer. Invitation letters and
// custom trips have their own pages; everything else is /bookings/[ref].
export function bookingHref(ref: string): string {
  if (ref.startsWith("INV-")) return `/invitation-letter/${ref}`;
  if (ref.startsWith("CT-")) return `/trip/${ref}`;
  return `/bookings/${ref}`;
}

/** Personal promo codes (PKR 14,000 off) only apply to packages of this many days or more. */
export const PROMO_MIN_PACKAGE_DAYS = 3;

export function packageAllowsPromo(durationDays: number | null | undefined): boolean {
  return (durationDays ?? 0) >= PROMO_MIN_PACKAGE_DAYS;
}

export const PROMO_SHORT_PACKAGE_ERROR = `Promo codes apply to packages of ${PROMO_MIN_PACKAGE_DAYS} days or more.`;

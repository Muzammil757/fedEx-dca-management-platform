// Shared number formatting for every page: rupees in the Indian compact
// style (K, L, Cr) and percentages to 1 decimal. Missing values show "–".

const MISSING = "–";

const isMissing = (value: number | null | undefined): value is null | undefined =>
  value === null || value === undefined || !Number.isFinite(value);

// Each unit is used while its rounded value stays below `below`.
const COMPACT_UNITS = [
  { size: 1e3, suffix: "K", below: 100 },
  { size: 1e5, suffix: "L", below: 100 },
  { size: 1e7, suffix: "Cr", below: Infinity },
] as const;

// ₹950, ₹12.5K, ₹4.0L, ₹2.6Cr.
export function formatInr(amount: number | null | undefined): string {
  if (isMissing(amount)) return MISSING;
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  if (Math.round(abs) < 1000) return `${sign}₹${Math.round(abs)}`;
  // Smallest unit that fits after rounding: 99,940 is ₹99.9K, 99,990 is ₹1.0L.
  for (const unit of COMPACT_UNITS) {
    const scaled = round1(abs / unit.size);
    if (scaled < unit.below) return `${sign}₹${scaled.toFixed(1)}${unit.suffix}`;
  }
  return MISSING;
}

// Full rupees for detail panels: ₹2,40,000, with paise only when there are
// any (₹1,23,456.50).
const inrWhole = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inrPaise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatInrExact = (amount: number): string =>
  (Math.round(amount * 100) % 100 === 0 ? inrWhole : inrPaise).format(amount);

// A 0–100 value: "71.1%".
export function formatPercent(value: number | null | undefined): string {
  if (isMissing(value)) return MISSING;
  return `${(Math.round(value * 10) / 10).toFixed(1)}%`;
}

// A 0–1 share: 0.7107 → "71.1%".
export const formatShare = (value: number | null | undefined): string =>
  isMissing(value) ? MISSING : formatPercent(value * 100);

// Round a 0–100 value to 1 decimal for charts and sorting.
export const round1 = (value: number): number => Math.round(value * 10) / 10;

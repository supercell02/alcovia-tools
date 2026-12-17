const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

export const MINUTE_MS = 60 * 1000
export const HOUR_MS = 60 * MINUTE_MS

/** Format an instant the way the dataset does: 2026-12-22T18:00:00+05:30 */
export function toIst(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 19) + '+05:30'
}

/** True for real YYYY-MM-DD dates only; rejects 2026-02-30, which Date would roll over. */
export function isRealDate(date: string): boolean {
  const ms = Date.parse(`${date}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(date)
}

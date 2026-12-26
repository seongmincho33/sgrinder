/** From this age on the list of known flaws is called old */
export const STALE_DAYS = 60

/** Whole days since a `YYYY-MM-DD` date */
export const daysOld = (date: string, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(`${date}T00:00:00Z`)) / 86_400_000))

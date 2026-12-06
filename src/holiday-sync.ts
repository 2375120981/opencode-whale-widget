import type { MainContext } from "@opencode/plugin/gui/main"
import { Schema } from "effect"
import { beijingYear, type HolidayCalendar } from "./pricing"

const hour = 3600000
const refreshAfter = 24 * hour
const retryAfter = 6 * hour
const timeout = 3500
type CalendarRequest = (url: string, options: RequestInit) => Promise<Response>

const dayMap = Schema.Record(Schema.String, Schema.Boolean)
export const holidayCalendarSchema = Schema.Record(Schema.String, dayMap)
const cacheSchema = Schema.Record(Schema.String, Schema.Struct({
  checkedAt: Schema.Number,
  days: dayMap,
}))

export function readAnnualCalendar(value: unknown, year: number) {
  if (!value || typeof value !== "object" || !("year" in value) || value.year !== year) return undefined
  if (!("papers" in value) || !Array.isArray(value.papers) || !value.papers.some((paper: unknown) => {
    if (typeof paper !== "string" || !URL.canParse(paper)) return false
    const { protocol, hostname } = new URL(paper)
    return protocol === "https:" && (hostname === "gov.cn" || hostname.endsWith(".gov.cn"))
  })) return undefined
  if (!("days" in value) || !Array.isArray(value.days) || value.days.length > 100) return undefined

  const days: Record<string, boolean> = {}
  for (const entry of value.days) {
    const date = entry?.date
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof entry.isOffDay !== "boolean") return undefined
    const timestamp = Date.parse(`${date}T00:00:00Z`)
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return undefined
    if (Math.abs(Number(date.slice(0, 4)) - year) > 1) return undefined
    if (days[date] !== undefined && days[date] !== entry.isOffDay) return undefined
    days[date] = entry.isOffDay
  }
  // The January notice alone can appear before the complete annual schedule.
  return days[`${year}-10-01`] === true ? days : undefined
}

async function downloadYear(year: number, signal: AbortSignal, request: CalendarRequest) {
  const sources = [
    `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`,
    `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
  ]
  for (const source of sources) {
    if (signal.aborted) return undefined
    try {
      const response = await request(source, {
        headers: { Accept: "application/json" },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      })
      if (!response.ok) continue
      const days = readAnnualCalendar(await response.json(), year)
      if (days) return days
    } catch {
      // Try the mirror, then let the caller keep the last known schedule.
    }
  }
}

export function createHolidaySync(ctx: Pick<MainContext, "signal" | "storage">, request: CalendarRequest) {
  const cache = ctx.storage.store("holidayCalendar", { schema: cacheSchema, initial: {} })
  const retryAt = new Map<number, number>()
  let pending: Promise<boolean> | undefined

  async function sync() {
    const now = Date.now()
    const current = beijingYear(now)
    const due = [current, current + 1].filter((year) => {
      const checked = cache.value[year]?.checkedAt
      return !(checked !== undefined && now >= checked && now - checked < refreshAfter)
        && now >= (retryAt.get(year) ?? 0)
    })
    const fresh = await Promise.all(due.map(async (year) => {
      const days = await downloadYear(year, ctx.signal, request)
      if (days) return [year, { checkedAt: Date.now(), days }] as const
      retryAt.set(year, Date.now() + retryAfter)
      return undefined
    }))
    const updates = fresh.filter((entry) => entry !== undefined)
    if (!updates.length || ctx.signal.aborted) return false
    cache.set({ ...cache.value, ...Object.fromEntries(updates) })
    return true
  }

  return {
    current: (): HolidayCalendar => Object.fromEntries(Object.entries(cache.value).map(([year, entry]) => [year, entry.days])),
    sync: () => pending ??= sync().finally(() => { pending = undefined }),
  }
}

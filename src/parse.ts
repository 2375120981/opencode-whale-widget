type Status = "ok" | "missing" | "auth" | "network" | "invalid" | "rate"
type Balance = { currency: string; total: string; granted: string; toppedUp: string }

function result(status: Status, balances: Balance[] = [], available = false) {
  return { status, balances, available }
}

export function parseBalance(body: { is_available?: unknown; balance_infos?: unknown } | null | undefined) {
  if (typeof body?.is_available !== "boolean" || !Array.isArray(body.balance_infos)) return result("invalid")
  const rows = new Map<string, Balance>()
  for (const row of body.balance_infos) {
    if (typeof row?.currency !== "string" || !/^[A-Z]{3}$/.test(row.currency)) continue
    const values = [row.total_balance, row.granted_balance, row.topped_up_balance]
    if (!values.every((value) => typeof value === "string" && /^-?\d{1,15}(?:\.\d{1,10})?$/.test(value))) continue
    const [total, granted, toppedUp] = values
    rows.set(row.currency, { currency: row.currency, total, granted, toppedUp })
  }
  const balances = [...rows.values()].sort((a, b) => a.currency.localeCompare(b.currency))
  return balances.length ? result("ok", balances, body.is_available) : result("invalid")
}

export function readAnnualCalendar(value: unknown, year: number) {
  if (!value || typeof value !== "object" || !("year" in value) || value.year !== year) return undefined
  if (!("papers" in value) || !Array.isArray(value.papers) || !value.papers.some((paper: unknown) => {
    return typeof paper === "string" && /^https:\/\/(?:[a-z0-9-]+\.)*gov\.cn\//i.test(paper)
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

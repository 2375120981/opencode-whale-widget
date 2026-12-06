import { env } from "node:process"
import type { MainContext } from "@opencode/plugin/gui/main"

type Status = "ok" | "missing" | "auth" | "network" | "invalid" | "rate"
type Balance = { currency: string; total: string; granted: string; toppedUp: string }

function result(status: Status, balances: Balance[] = [], available = false) {
  return { status, balances, available }
}

export async function loadBalance(ctx: MainContext) {
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(10000)])
  try {
    const key = await resolveKey(ctx, signal)
    if (!key) return result("missing")
    const response = await fetch("https://api.deepseek.com/user/balance", {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      redirect: "error",
      signal,
    })
    if (response.status === 401 || response.status === 403) return result("auth")
    if (response.status === 429) return result("rate")
    if (!response.ok) return result("network")
    const body = await response.json().catch(() => undefined)
    return parseBalance(body)
  } catch {
    return result("network")
  }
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

async function resolveKey(ctx: MainContext, signal: AbortSignal) {
  const environmentKey = env.DEEPSEEK_API_KEY?.trim()
  if (environmentKey) return environmentKey
  const integrationID = typeof ctx.options.integrationID === "string" ? ctx.options.integrationID : "deepseek"
  const credentials = await ctx.client.credential.list({ signal })
  const credential = credentials.find((item) => item.active && item.integrationID === integrationID)
  return credential?.value.type === "key" ? credential.value.key.trim() : undefined
}

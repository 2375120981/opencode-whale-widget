import type { ModelInfo, ProviderInfo, SessionMessageAssistant, SessionMessageInfo } from "@opencode/client"

const hour = 3600000
const beijingOffset = 8 * hour
const day = 24 * hour
const peakHours = [[9, 12], [14, 18]]
const holidayRanges = [
  ["2026-01-01", "2026-01-03"], ["2026-02-15", "2026-02-23"],
  ["2026-04-04", "2026-04-06"], ["2026-05-01", "2026-05-05"],
  ["2026-06-19", "2026-06-21"], ["2026-09-25", "2026-09-27"],
  ["2026-10-01", "2026-10-07"],
  ["2027-01-01", "2027-01-03"], ["2027-02-05", "2027-02-13"],
  ["2027-04-03", "2027-04-05"], ["2027-05-01", "2027-05-05"],
  ["2027-06-09", "2027-06-09"], ["2027-09-15", "2027-09-15"],
  ["2027-10-01", "2027-10-07"],
]

export function isPeak(timestamp: number) {
  const local = new Date(timestamp + beijingOffset)
  const weekday = local.getUTCDay()
  if (weekday === 0 || weekday === 6) return false
  const date = local.toISOString().slice(0, 10)
  if (holidayRanges.some(([first, last]) => first <= date && date <= last)) return false
  const currentHour = local.getUTCHours()
  return peakHours.some(([start, end]) => start <= currentHour && currentHour < end)
}

export function nextPeakChange(timestamp: number) {
  const current = isPeak(timestamp)
  const midnight = Math.floor((timestamp + beijingOffset) / day) * day - beijingOffset
  for (let date = midnight; date <= midnight + 12 * day; date += day) {
    for (const boundary of peakHours.flat()) {
      const candidate = date + boundary * hour
      if (candidate > timestamp && isPeak(candidate) !== current) return candidate
    }
  }
}

export function lastCompletedTurn(messages: readonly SessionMessageInfo[], revertID?: string) {
  let end = revertID ? messages.findIndex((message) => message.id === revertID) : messages.length
  for (let index = end - 1; index >= 0; index--) {
    if (messages[index].type !== "user") continue
    const entries = messages.slice(index + 1, end)
    end = index
    const steps = entries.filter((item): item is SessionMessageAssistant => item.type === "assistant")
    const last = steps.at(-1)
    if (!last) continue
    const idleAfterLast = entries.slice(entries.lastIndexOf(last) + 1).some((item) => item.type === "idle")
    if (idleAfterLast || (typeof last.time.completed === "number" && last.finish && last.finish !== "tool-calls")) return steps
  }
}

const flashModels = new Set(["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp", "deepseek-v4.1-flash", "deepseek-v4.1-flash-1017"])
const freeModels = new Set(["deepseek-v4.1-flash-free", "deepseek-v4-flash-free"])
const pricingStart = Date.parse("2026-09-19T00:00:00+08:00")

type TurnCost = { amount: number; estimated: boolean }

export function estimateTurn(steps: readonly SessionMessageAssistant[], models: readonly ModelInfo[], providers: readonly ProviderInfo[], integrationID: string): TurnCost | undefined {
  let amount = 0
  let estimated = false
  for (const step of steps) {
    const route = step.model.providerID
    const model = models.find((item) => item.providerID === route && item.id === step.model.id)
    const provider = providers.find((item) => item.id === route)
    const modelID = (model?.modelID ?? step.model.id).toLowerCase()
    const free = (route === "opencode" || provider?.canonical === "opencode") && freeModels.has(step.model.id.toLowerCase())
    if (free && (step.cost === undefined || step.cost === 0)) continue

    const baseURL = model?.settings?.baseURL ?? provider?.settings?.baseURL
    const defaultDeepSeek = route === "deepseek" || provider?.canonical === "deepseek" || provider?.integrationID === integrationID
    const direct = typeof baseURL === "string" ? URL.canParse(baseURL) && new URL(baseURL).hostname === "api.deepseek.com" : defaultDeepSeek
    const rate = flashModels.has(modelID) ? { hit: 0.02, miss: 1, output: 4 }
      : modelID === "deepseek-v4-pro" ? { hit: 0.15, miss: 4.5, output: 13.5 } : undefined
    if (!direct || !rate || step.time.created < pricingStart || !step.tokens) return undefined
    const { input, output, reasoning, cache } = step.tokens
    const peakMultiplier = isPeak(step.time.created) ? 2 : 1
    // OpenCode 2.4 records uncached input and visible output separately from cache and reasoning.
    amount += peakMultiplier * ((input + cache.write) * rate.miss + cache.read * rate.hit + (output + reasoning) * rate.output) / 1000000
    estimated = true
  }
  return { amount, estimated }
}

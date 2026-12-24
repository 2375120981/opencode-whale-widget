const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
import { parseBalance, readAnnualCalendar } from "./parse"
import { estimateTurn, lastCompletedTurn, isPeak, isProvisionalPeak, nextPeakChange, beijingYear, type HolidayCalendar } from "./pricing"

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
const two = (n: number) => String(n).padStart(2, "0")
function countdown(ms: number) {
  const s = Math.ceil(ms / 1000)
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(two).join(":")
}
function amount(n: string | number) {
  return Number(n).toFixed(6).replace(/(\.\d\d\d*?)0+$/, "$1")
}

module.exports = plugin.defineWindow(ctx => {
  const { Server, Http, Store, System, Sessions, Composer, Images } = ctx.services
  const integration = typeof ctx.options?.integrationID === "string" ? ctx.options.integrationID : "deepseek"
  const prefs = Store.Value("position", { left: false, y: 1, size: 72 })
  const cache = Store.Value("holidays", { at: 0, days: {} as HolidayCalendar })
  const whale = Images.Load("src/assets/whale.png")
  let pos = prefs.Get(), calendar = cache.Get().days
  let rows: ReturnType<typeof parseBalance>["balances"] = []
  let error = "", loading = false, updated = "", cost = "—", sessionKey = ""
  let width = 0, height = 0, resize = false, hold = 0, moving = false
  let point: { x: number, y: number } | undefined
  let start = { x: 0, y: 0, left: 0, top: 0, size: 0 }
  const refresh = () => { if (!task.signal.aborted) slot.Refresh() }

  async function get(path: string, session?: Session) {
    const res = await Server.RequestAsync("GET", "/api/" + path, undefined,
      { timeout: 10, directory: session?.directory, server: session?.serverId })
    if (!res.ok) throw Error("OpenCode request failed")
    return res.json?.data ?? res.json
  }

  async function balance() {
    if (loading) return
    loading = true
    refresh()
    try {
      if (!Server.IsLocal()) { error = "请连接本地 OpenCode 服务"; return }
      const credentials = await get("credential")
      const value = credentials.find((c: any) => c.active && c.integrationID === integration)?.value
      if (value?.type !== "key" || !value.key?.trim()) { error = "请连接 DeepSeek 官方 API Key"; rows = []; return }
      const res = await Http.FetchAsync({
        url: "https://api.deepseek.com/user/balance", timeout: 10,
        headers: { Authorization: "Bearer " + value.key.trim(), Accept: "application/json" }
      })
      if (!res.ok) {
        error = [401,403].includes(res.status) ? "请检查 DeepSeek API Key" :
          res.status === 429 ? "请求频繁，请稍后重试" : "余额查询失败，点击重试"
        return
      }
      const data = parseBalance(res.json ?? JSON.parse(res.text))
      if (data.status !== "ok") { error = "余额数据无效"; return }
      rows = data.balances
      error = data.available ? "" : "账户余额不足"
      updated = new Date(System.Now() + 28800000).toISOString().slice(11,16)
    } catch { error = "无法获取余额，点击重试" }
    finally { loading = false; refresh() }
  }

  async function holidays() {
    const now = System.Now()
    if (now - cache.Get().at < 86400000) return
    const year = beijingYear(now)
    const days = { ...calendar }
    let changed = false
    for (const y of [year, year + 1]) {
      for (const base of ["https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/", "https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/"]) {
        try {
          const res = await Http.FetchAsync({ url: base + y + ".json", timeout: 4 })
          const dates = res.ok && readAnnualCalendar(res.json ?? JSON.parse(res.text), y)
          if (dates) { days[y] = dates; changed = true; break }
        } catch { /* retain the cached schedule */ }
      }
    }
    if (changed) {
      calendar = days
      cache.Set({ at: now, days })
      sessionKey = ""
    }
  }

  async function turn() {
    const s = Sessions.Routed()
    if (!s) { sessionKey = ""; cost = "—"; return }
    const key = [s.serverId,s.id,s.messagesVersion,s.version].join("/")
    if (key === sessionKey || s.busy) return
    sessionKey = key
    cost = "—"
    try {
      const path = "session/" + Server.EncodeUri(s.id)
      const [messages, info] = await Promise.all([get(path + "/message?order=desc&limit=100", s), get(path, s)])
      const list = messages.map((m: any) => m.info ?? m)
      if (list[0]?.id > list.at(-1)?.id) list.reverse()
      const steps = lastCompletedTurn(list, info?.revert?.messageID)
      if (!steps) return
      const [models, providers] = await Promise.all([get("model", s), get("provider", s)])
      const result = estimateTurn(steps, models, providers, integration, calendar)
      if (key === sessionKey && result && Number.isFinite(result.amount))
        cost = (result.estimated ? "≈ ¥" : "¥") + amount(result.amount)
    } catch { /* no usable usage for this turn */ }
  }

  function drag(e: UiEvent) {
    const x = e.x ?? 0, y = e.y ?? 0
    if (e.phase === "down") {
      moving = false
      start = { x, y, left: pos.left ? 14 : width - pos.size - 14, top: 58 + pos.y * Math.max(0,height-pos.size-72), size: pos.size }
      hold = setTimeout(() => { if (!moving) { resize = true; refresh() } }, 500)
      return
    }
    const dx = x - start.x, dy = y - start.y
    if (Math.abs(dx) + Math.abs(dy) > 4) moving = true
    if (moving) {
      clearTimeout(hold)
      if (resize) pos = { ...pos, size: clamp(start.size - dy + (pos.left ? dx : -dx),44,160) }
      else point = { x: clamp(start.left+dx,14,width-pos.size-14), y: clamp(start.top+dy,58,height-pos.size-14) }
    }
    if (e.phase === "up") {
      clearTimeout(hold)
      if (point) pos = { ...pos, left: point.x + pos.size/2 < width/2, y: (point.y-58)/Math.max(1,height-pos.size-72) }
      point = undefined
      if (moving) prefs.Set(pos)
      else if (!resize) task.spawn(balance)
    }
    refresh()
  }

  const slot = ctx.AddSlot({
    id: "whale", at: "window.overlay",
    render(view, props) {
      width = props.width ?? 0
      height = props.height ?? 0
      if (!width || !height) return null
      const now = System.Now()
      const size = Math.min(pos.size, width-28, height-72)
      const x = point?.x ?? (pos.left ? 14 : width-size-14)
      const y = point?.y ?? 58 + pos.y * (height-size-72)
      const w = Math.min(272,width-28)
      const below = y < (height-size)/2
      const peak = isPeak(now, calendar)
      const tentative = isProvisionalPeak(now,calendar)
      const next = nextPeakChange(now,calendar)
      const period = (peak ? "高峰" : "空闲") + (tentative ? "（暂定）" : "") + (next ? "  " + countdown(next-now) : "")
      const line = (text:string, size=12, color:Color="text-base") => ui.text(text,{ size, color, noWrap:true, maxW:w-28 })
      const lines:UiNode[] = [line(Composer.Model()?.name || "未选模型",13,"text-strong")]
      for (const row of rows) {
        const symbol = row.currency === "CNY" ? "¥" : row.currency === "USD" ? "$" : ""
        lines.push(line(symbol + amount(row.total) + "  " + row.currency,21,"text-strong"),
          line("充值 " + amount(row.toppedUp) + "   ·   赠金 " + amount(row.granted),11,"text-weak"))
      }
      if (error || loading) lines.push(line(loading ? "正在刷新余额…" : error,12,loading?"text-weak":"status-warning"))
      lines.push(line("上一轮  " + cost,12), ui.row({align:"center",gap:10},[
        line(updated ? "更新于 " + updated : "",11,"text-weak"), ui.spacer({}),
        line(period,11,peak?"status-warning":"status-success")
      ]))
      const children:UiNode[] = []
      if (resize) children.push(ui.box({pin:{left:0,top:0},w:width,h:height,onPress:()=>{resize=false;refresh()}},[]))
      if (!point && !resize) children.push(ui.col({
        key:"balance", pin:{left:clamp(x+(pos.left?0:size-w),14,width-w-14), ...(below?{top:y+size+8}:{bottom:height-y+8})},
        w, maxH: Math.max(48,below?height-y-size-18:y-60), scrollY:true,
        fill:"surface-1",border:"border-base",borderWidth:1,radius:14,shadow:"overlay",px:13,py:11,gap:5
      },lines))
      // Center the visible PNG bounds (78,159)..(746,855) in a 716px square.
      // Leave 10px above and below the artwork for the resize outline.
      const scale = size / 716
      children.push(ui.box({
        key:"whale",pin:{left:x,top:y},w:size,h:size,cursor:"grab",onDrag:drag,
        label:"小鲸鱼，点击刷新，长按缩放",role:"button",
        ...(resize?{border:"accent" as Color,borderWidth:2,radius:10}:{})
      },[ui.image({
        image:whale, w:810*scale, h:1080*scale, fit:"contain",
        pin:{left:-54*scale,top:-149*scale}
      })]))
      return ui.frame({w:width,h:height},children)
    }
  })
  task.spawn(balance)
  task.spawn(holidays)
  task.spawn(turn)
  const tick = setInterval(() => { refresh(); task.spawn(turn) },1000)
  const poll = setInterval(() => task.spawn(balance),120000)
  const sync = setInterval(() => task.spawn(holidays),21600000)
  ctx.Disposing.Connect(() => { clearTimeout(hold); [tick,poll,sync].forEach(id=>clearInterval(id)) })
})

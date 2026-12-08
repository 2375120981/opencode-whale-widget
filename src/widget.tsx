import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from "solid-js"
import { Portal } from "solid-js/web"
import type { Persisted, TokenValue } from "@opencode/plugin/gui"
import type { bridge, Prefs } from "./gui"
import whaleImage from "./assets/whale.png?inline"
import { isPeak, isProvisionalPeak, nextPeakChange, type estimateTurn, type HolidayCalendar } from "./pricing"

const defaultSize = 72
const minimumSize = 44
const maximumSize = 160
const longPressDelay = 500
const inset = 14
const topInset = 58
const refreshInterval = 120000
const calendarInterval = 3600000
const statusMessages = {
  missing: "请在 OpenCode 中连接 DeepSeek 官方 API Key，或设置 DEEPSEEK_API_KEY。",
  auth: "DeepSeek 拒绝了当前 API Key。请检查 OpenCode 中连接的账户。",
  network: "暂时无法获取余额，请稍后重试。",
  invalid: "DeepSeek 未返回可显示的余额。",
  rate: "查询太频繁，请稍后再试。",
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
const money = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 6 })
const beijingTime = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" })

function formatCountdown(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0")).join(":")
}

function Amount(props: { value: string; currency: string }) {
  const [value, setValue] = createSignal(Number(props.value))
  createEffect(() => {
    const target = Number(props.value)
    const start = untrack(value)
    if (start === target || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(target)
      return
    }
    const started = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const progress = Math.min(1, (now - started) / 380)
      setValue(progress === 1 ? target : start + (target - start) * (1 - (1 - progress) ** 3))
      if (progress < 1) frame = requestAnimationFrame(tick)
    })
    onCleanup(() => cancelAnimationFrame(frame))
  })
  return <span>{props.currency === "CNY" ? "¥" : props.currency === "USD" ? "$" : `${props.currency} `}{money.format(value())}</span>
}

type WidgetProps = {
  data: TokenValue<typeof bridge>
  prefs: Persisted<Prefs, Prefs>
  turnCost: (calendar: HolidayCalendar) => ReturnType<typeof estimateTurn>
  modelName: () => string | undefined
}

export function Widget(props: WidgetProps) {
  const [pressed, setPressed] = createSignal(false)
  const [drag, setDrag] = createSignal<{ x: number; y: number }>()
  const [resizing, setResizing] = createSignal(false)
  const [resized, setResized] = createSignal<number>()
  const [now, setNow] = createSignal(Date.now())
  const [viewport, setViewport] = createSignal({ width: window.innerWidth, height: window.innerHeight })
  const [busy, setBusy] = createSignal(false)
  const [snapshot, setSnapshot] = createSignal<Awaited<ReturnType<typeof props.data.balance>>>()
  const [lastGood, setLastGood] = createSignal<Awaited<ReturnType<typeof props.data.balance>>>()
  const [lastUpdated, setLastUpdated] = createSignal<Date>()
  const controller = new AbortController()
  let root!: HTMLDivElement
  let gesture: { id: number; x: number; y: number; left: number; top: number; moved: boolean; held: boolean } | undefined
  let resizeGesture: { id: number; x: number; y: number; initial: number } | undefined
  let holdTimer: number | undefined
  let suppressClick = false

  const maxSize = () => Math.max(minimumSize, Math.min(maximumSize, viewport().width - 2 * inset, viewport().height - topInset - inset))
  const size = () => clamp(resized() ?? props.prefs.value.size ?? defaultSize, minimumSize, maxSize())
  const limits = () => ({
    left: inset,
    right: Math.max(inset, viewport().width - size() - inset),
    top: Math.min(topInset, Math.max(0, viewport().height - size() - inset)),
    bottom: Math.max(0, viewport().height - size() - inset),
  })
  const anchor = () => {
    const { left, right, top, bottom } = limits()
    const pref = props.prefs.value
    return { x: pref.side === "left" ? left : right, y: top + clamp(pref.height, 0, 1) * (bottom - top) }
  }
  const position = () => drag() ?? anchor()
  const panelBelow = () => position().y - topInset < viewport().height - position().y - size()
  const calendar = () => props.data.state() ?? {}
  const peak = createMemo(() => isPeak(now(), calendar()))
  const provisional = createMemo(() => isProvisionalPeak(now(), calendar()))
  const peakChange = createMemo(() => nextPeakChange(now(), calendar()))
  const turnCost = createMemo(() => props.turnCost(calendar()))
  const approximateChange = () => {
    const change = peakChange()
    return provisional() || (change !== undefined && isProvisionalPeak(change, calendar()))
  }
  const periodTitle = () => {
    const change = peakChange()
    if (change === undefined) return "按北京时间计算"
    return `北京时间 ${beijingTime.format(change)} ${approximateChange() ? "预计" : ""}切换为${peak() ? "空闲" : "高峰"}`
  }
  const countdown = () => {
    const change = peakChange()
    return change === undefined ? undefined : `${approximateChange() ? "约 " : ""}${formatCountdown(change - now())}`
  }
  const turnCostText = () => {
    const cost = turnCost()
    return cost ? `${cost.estimated ? "≈ " : ""}¥${money.format(cost.amount)}` : "—"
  }
  const balance = () => snapshot()?.status === "ok" ? snapshot() : lastGood()
  const message = () => {
    const status = snapshot()?.status
    return status && status !== "ok" ? statusMessages[status] : undefined
  }

  async function refresh() {
    if (busy() || controller.signal.aborted) return
    setBusy(true)
    try {
      const latest = await props.data.balance({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12500)]) })
      if (controller.signal.aborted) return
      setSnapshot(latest)
      if (latest.status === "ok") {
        setLastGood(latest)
        setLastUpdated(new Date())
      } else if (latest.status === "missing" || latest.status === "auth") {
        setLastGood(undefined)
        setLastUpdated(undefined)
      }
    } catch {
      if (!controller.signal.aborted) setSnapshot({ status: "network", balances: [], available: false })
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function begin(event: PointerEvent & { currentTarget: HTMLButtonElement }) {
    if (event.button !== 0 || !event.isPrimary) return
    suppressClick = false
    if (resizing()) return
    const { x, y } = position()
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, left: x, top: y, moved: false, held: false }
    setPressed(true)
    event.currentTarget.setPointerCapture(event.pointerId)
    holdTimer = window.setTimeout(() => {
      if (!gesture || gesture.moved) return
      gesture.held = true
      setPressed(false)
      setResizing(true)
    }, longPressDelay)
  }

  function move(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId || gesture.held) return
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    if (!gesture.moved && Math.hypot(dx, dy) < 5) return
    window.clearTimeout(holdTimer)
    gesture.moved = true
    const { left, right, top, bottom } = limits()
    setDrag({ x: clamp(gesture.left + dx, left, right), y: clamp(gesture.top + dy, top, bottom) })
  }

  function end(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId) return
    window.clearTimeout(holdTimer)
    const dropped = drag()
    suppressClick = gesture.moved || gesture.held || event.type !== "pointerup"
    if (dropped && event.type === "pointerup") {
      const { left, right, top, bottom } = limits()
      props.prefs.set({
        ...props.prefs.value,
        side: dropped.x < (left + right) / 2 ? "left" : "right",
        height: bottom === top ? 1 : clamp((dropped.y - top) / (bottom - top), 0, 1),
      })
    }
    gesture = undefined
    setPressed(false)
    setDrag(undefined)
  }

  function refreshFromWhale(event: MouseEvent) {
    if (suppressClick && event.detail !== 0) return
    void refresh()
  }

  function beginResize(event: PointerEvent & { currentTarget: HTMLButtonElement }) {
    if (!event.isPrimary || event.button !== 0) return
    resizeGesture = { id: event.pointerId, x: event.clientX, y: event.clientY, initial: size() }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveResize(event: PointerEvent) {
    if (!resizeGesture || resizeGesture.id !== event.pointerId) return
    const dx = event.clientX - resizeGesture.x
    const growX = props.prefs.value.side === "left" ? dx : -dx
    const growY = resizeGesture.y - event.clientY
    const travel = Math.abs(growX) >= Math.abs(growY) ? growX : growY
    setResized(clamp(resizeGesture.initial + travel, minimumSize, maxSize()))
  }

  function endResize(event: PointerEvent) {
    if (!resizeGesture || resizeGesture.id !== event.pointerId) return
    if (event.type === "pointerup" && resized() !== undefined) {
      props.prefs.set({ ...props.prefs.value, size: Math.round(size()) })
    }
    resizeGesture = undefined
    setResized(undefined)
  }

  onMount(() => {
    let clockTimer: number
    function tickClock() {
      const timestamp = Date.now()
      setNow(timestamp)
      clockTimer = window.setTimeout(tickClock, 1000 - timestamp % 1000)
    }
    function resize() { setViewport({ width: window.innerWidth, height: window.innerHeight }) }
    function finishResize() {
      resizeGesture = undefined
      setResized(undefined)
      setResizing(false)
    }
    function outside(event: PointerEvent) {
      if (!resizing()) return
      const target = event.target instanceof Element ? event.target.closest(".oc-whale__trigger, .oc-whale__resize-frame") : null
      if (!target || !root.contains(target)) finishResize()
    }
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape" && resizing()) finishResize()
    }
    function syncCalendar() {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
      void props.data.syncCalendar({ signal }).catch(() => {})
    }
    function syncClock() {
      setNow(Date.now())
      syncCalendar()
    }
    window.addEventListener("resize", resize)
    window.addEventListener("focus", syncClock)
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("keydown", keydown, true)
    tickClock()
    void refresh()
    syncCalendar()
    const timer = window.setInterval(() => void refresh(), refreshInterval)
    const calendarTimer = window.setInterval(syncCalendar, calendarInterval)
    onCleanup(() => {
      controller.abort()
      window.removeEventListener("resize", resize)
      window.removeEventListener("focus", syncClock)
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("keydown", keydown, true)
      window.clearTimeout(holdTimer)
      window.clearInterval(timer)
      window.clearInterval(calendarTimer)
      window.clearTimeout(clockTimer)
    })
  })

  return <Portal>
    <div ref={root} class="oc-whale" classList={{ "oc-whale--drag": !!drag(), "oc-whale--left": props.prefs.value.side === "left", "oc-whale--resizing": resizing() }}
      style={{ left: `${position().x}px`, top: `${position().y}px`, width: `${size()}px`, height: `${size()}px` }}>
      <button class="oc-whale__trigger" classList={{ "oc-whale__trigger--pressed": pressed() }}
        type="button" title="点击刷新，长按缩放，拖动移动" aria-label="DeepSeek 小鲸鱼，刷新余额" aria-busy={busy()}
        onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onClick={refreshFromWhale}
        onContextMenu={(event) => event.preventDefault()}>
        <img src={whaleImage} draggable={false} alt="" />
      </button>
      <Show when={resizing()}>
        <div class="oc-whale__resize-frame">
          <button type="button" aria-label="拖动缩放鲸鱼" class="oc-whale__resize-handle"
            onPointerDown={beginResize} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
              event.preventDefault()
              const direction = event.key === "ArrowUp" ? 1 : -1
              props.prefs.set({ ...props.prefs.value, size: clamp(size() + direction * 4, minimumSize, maxSize()) })
            }} />
        </div>
      </Show>
      <section class="oc-whale__bubble" classList={{ "oc-whale__bubble--below": panelBelow() }}
        style={{ "--whale-space": `${Math.max(65, (panelBelow() ? viewport().height - position().y - size() : position().y - topInset) - 12)}px` }}
        aria-label="DeepSeek 账户余额" aria-busy={busy()}>
        <header>
          <strong title={props.modelName()}>{props.modelName() ?? "未选模型"}</strong>
          <Show when={busy()}><small role="status">刷新中…</small></Show>
        </header>
        <div class="oc-whale__metrics">
          <div>
            <Show when={balance()}>
              {(data) => <>
                <For each={data().balances.map((row) => row.currency)}>
                  {(currency) => {
                    const row = () => data().balances.find((item) => item.currency === currency)
                    return <Show when={row()}>{(amounts) => <div class="oc-whale__balance">
                      <div class="oc-whale__total"><Amount value={amounts().total} currency={currency} /><small>{currency}</small></div>
                      <div class="oc-whale__detail">充值 <Amount value={amounts().toppedUp} currency={currency} /> · 赠金 <Amount value={amounts().granted} currency={currency} /></div>
                    </div>}</Show>
                  }}
                </For>
                <Show when={!data().available}><p class="oc-whale__notice">账户当前余额不足以调用 API。</p></Show>
              </>}
            </Show>
          </div>
          <div class="oc-whale__turn" title={turnCost()?.estimated ? "使用会话 Token 和 DeepSeek 人民币单价估算" : "上一轮已结束的对话"}>
            <small>上一轮</small>
            <strong>{turnCostText()}</strong>
          </div>
        </div>
        <div role="status">
          <Show when={message()}>{(text) => <p class="oc-whale__notice">{text()}</p>}</Show>
          <Show when={busy() && !snapshot()}><p>正在查询余额…</p></Show>
        </div>
        <div class="oc-whale__footer">
          <Show when={lastUpdated()}>{(updated) => <span class="oc-whale__updated">更新于 {updated().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</span>}</Show>
          <span class="oc-whale__period" classList={{ "oc-whale__period--peak": peak() }}
            title={periodTitle()}>
            <span>{provisional() ? "高峰时段（暂定）" : peak() ? "高峰时段" : "空闲时段"}</span>
            <Show when={peakChange() !== undefined}><span class="oc-whale__countdown">{countdown()}</span></Show>
          </span>
        </div>
      </section>
    </div>
  </Portal>
}

import { For, Show, createEffect, createSignal, onCleanup, onMount, untrack } from "solid-js"
import { Portal } from "solid-js/web"
import type { Persisted, TokenValue } from "@opencode/plugin/gui"
import type { bridge, Prefs } from "./gui"
import whaleImage from "./assets/whale.png?inline"

const size = 72
const inset = 14
const topInset = 58
const refreshInterval = 120000
const statusMessages = {
  missing: "请在 OpenCode 中连接 DeepSeek 官方 API Key，或设置 DEEPSEEK_API_KEY。",
  auth: "DeepSeek 拒绝了当前 API Key。请检查 OpenCode 中连接的账户。",
  network: "暂时无法获取余额，请稍后重试。",
  invalid: "DeepSeek 未返回可显示的余额。",
  rate: "查询太频繁，请稍后再试。",
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
const money = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 6 })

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

type WidgetProps = { data: TokenValue<typeof bridge>; prefs: Persisted<Prefs, Prefs> }

export function Widget(props: WidgetProps) {
  const [pressed, setPressed] = createSignal(false)
  const [drag, setDrag] = createSignal<{ x: number; y: number }>()
  const [viewport, setViewport] = createSignal({ width: window.innerWidth, height: window.innerHeight })
  const [busy, setBusy] = createSignal(false)
  const [snapshot, setSnapshot] = createSignal<Awaited<ReturnType<typeof props.data.balance>>>()
  const [lastGood, setLastGood] = createSignal<Awaited<ReturnType<typeof props.data.balance>>>()
  const [lastUpdated, setLastUpdated] = createSignal<Date>()
  const controller = new AbortController()
  let gesture: { id: number; x: number; y: number; left: number; top: number; moved: boolean } | undefined
  let suppressClick = false

  const limits = () => ({
    left: inset,
    right: Math.max(inset, viewport().width - size - inset),
    top: Math.min(topInset, Math.max(0, viewport().height - size - inset)),
    bottom: Math.max(0, viewport().height - size - inset),
  })
  const anchor = () => {
    const { left, right, top, bottom } = limits()
    const pref = props.prefs.value
    return { x: pref.side === "left" ? left : right, y: top + clamp(pref.height, 0, 1) * (bottom - top) }
  }
  const position = () => drag() ?? anchor()
  const panelBelow = () => position().y < viewport().height / 2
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
    const { x, y } = position()
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, left: x, top: y, moved: false }
    suppressClick = false
    setPressed(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId) return
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    if (!gesture.moved && Math.hypot(dx, dy) < 5) return
    gesture.moved = true
    const { left, right, top, bottom } = limits()
    setDrag({ x: clamp(gesture.left + dx, left, right), y: clamp(gesture.top + dy, top, bottom) })
  }

  function end(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId) return
    const dropped = drag()
    suppressClick = gesture.moved || event.type !== "pointerup"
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

  onMount(() => {
    function resize() { setViewport({ width: window.innerWidth, height: window.innerHeight }) }
    window.addEventListener("resize", resize)
    void refresh()
    const timer = window.setInterval(() => void refresh(), refreshInterval)
    onCleanup(() => {
      controller.abort()
      window.removeEventListener("resize", resize)
      window.clearInterval(timer)
    })
  })

  return <Portal>
    <div class="oc-whale" classList={{ "oc-whale--drag": !!drag(), "oc-whale--left": props.prefs.value.side === "left" }}
      style={{ left: `${position().x}px`, top: `${position().y}px` }}>
      <button class="oc-whale__trigger" classList={{ "oc-whale__trigger--pressed": pressed() }}
        type="button" title="拖动小鲸鱼，点击刷新余额" aria-label="DeepSeek 小鲸鱼，刷新余额" aria-disabled={busy()}
        onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onClick={refreshFromWhale}>
        <img src={whaleImage} draggable={false} alt="" />
      </button>
      <section class="oc-whale__bubble" classList={{ "oc-whale__bubble--below": panelBelow() }}
        style={{ "--whale-space": `${Math.max(65, (panelBelow() ? viewport().height - position().y - size : position().y - topInset) - 12)}px` }}
        aria-label="DeepSeek 账户余额">
        <header>
          <strong>DeepSeek 余额</strong>
          <button type="button" aria-disabled={busy()} onClick={() => void refresh()}>{busy() ? "刷新中…" : "刷新余额"}</button>
        </header>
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
        <div role="status">
          <Show when={message()}>{(text) => <p class="oc-whale__notice">{text()}</p>}</Show>
          <Show when={busy() && !snapshot()}><p>正在查询余额…</p></Show>
        </div>
        <Show when={lastUpdated()}>{(updated) => <p class="oc-whale__updated">更新于 {updated().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</p>}</Show>
      </section>
    </div>
  </Portal>
}

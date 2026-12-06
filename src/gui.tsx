import { Ipc, Plugin, Slot, Store, Style } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { Widget } from "./widget"
import { loadBalance } from "./balance"
import css from "./widget.css?inline"

const money = Schema.Struct({
  currency: Schema.String,
  total: Schema.String,
  granted: Schema.String,
  toppedUp: Schema.String,
})

export const bridge = Ipc.define({
  id: "opencode-whale-widget.data",
  methods: {
    balance: { output: Schema.Struct({
      status: Schema.Literals(["ok", "missing", "auth", "network", "invalid", "rate"]),
      balances: Schema.Array(money),
      available: Schema.Boolean,
    }) },
  },
})

const prefs = Schema.Struct({
  side: Schema.Literals(["left", "right"]),
  height: Schema.Number,
})
export type Prefs = typeof prefs.Type

export default Plugin.define({
  stores: { prefs: Store.global(prefs, { side: "right", height: 1 }) },
  main(ctx) {
    let pending: ReturnType<typeof loadBalance> | undefined
    ctx.provide(bridge, {
      balance: () => pending ??= loadBalance(ctx).finally(() => { pending = undefined }),
    })
  },
  setup(ctx) {
    ctx.add(Style, css)
    const data = ctx.main(bridge)
    ctx.add(Slot, {
      at: "window.bottom",
      render: () => <Widget data={data} prefs={ctx.stores.prefs} />,
    })
  },
})

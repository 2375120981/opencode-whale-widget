import { Ipc, Plugin, Slot, Store, Style } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { net } from "electron"
import { Widget } from "./widget"
import { loadBalance } from "./balance"
import { estimateTurn, lastCompletedTurn, type HolidayCalendar } from "./pricing"
import { createHolidaySync, holidayCalendarSchema } from "./holiday-sync"
import css from "./widget.css?inline"

const money = Schema.Struct({
  currency: Schema.String,
  total: Schema.String,
  granted: Schema.String,
  toppedUp: Schema.String,
})

export const bridge = Ipc.define({
  id: "opencode-whale-widget.data",
  state: holidayCalendarSchema,
  methods: {
    syncCalendar: {},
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
  size: Schema.optional(Schema.Number),
})
export type Prefs = typeof prefs.Type

export default Plugin.define({
  stores: { prefs: Store.global(prefs, { side: "right", height: 1 }) },
  main(ctx) {
    const calendar = createHolidaySync(ctx, (input, options) => net.fetch(input, options))
    let pending: ReturnType<typeof loadBalance> | undefined
    const provider = ctx.provide(bridge, {
      state: calendar.current,
      async syncCalendar() {
        if (await calendar.sync()) provider.changed()
      },
      balance: () => pending ??= loadBalance(ctx).finally(() => { pending = undefined }),
    })
  },
  setup(ctx) {
    ctx.add(Style, css)
    const data = ctx.main(bridge)
    const integrationID = typeof ctx.options.integrationID === "string" ? ctx.options.integrationID : "deepseek"
    const modelName = () => {
      const session = ctx.sessions.current()
      const selected = ctx.screen.current()?.composer.model()
      const persisted = session?.server.data.session.get(session.id)?.model
      const id = selected?.modelID ?? persisted?.id
      if (!id) return undefined
      const providerID = selected?.providerID ?? persisted?.providerID
      const models = session?.server.data.location.model.list(session.location)
      return models?.find((model) => model.providerID === providerID && model.id === id)?.name || id
    }
    const turnCost = (calendar: HolidayCalendar) => {
      const session = ctx.sessions.current()
      if (!session) return undefined
      const { session: sessions, location } = session.server.data
      const info = sessions.get(session.id)
      const steps = lastCompletedTurn(sessions.message.list(session.id), info?.revert?.messageID)
      if (!steps) return undefined
      return estimateTurn(steps, location.model.list(session.location) ?? [], location.provider.list(session.location) ?? [], integrationID, calendar)
    }
    ctx.add(Slot, {
      at: "window.bottom",
      render: () => <Widget data={data} prefs={ctx.stores.prefs} turnCost={turnCost} modelName={modelName} />,
    })
  },
})

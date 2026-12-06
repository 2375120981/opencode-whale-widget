import { Ipc, Plugin, Slot, Store, Style } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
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
    assets: { output: Schema.Struct({
      image: Schema.String,
      press: Schema.String,
      release: Schema.String,
    }) },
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
  sound: Schema.Boolean,
})
export type Prefs = typeof prefs.Type

async function asset(dir: string, name: string, mime: string, limit: number) {
  const path = join(dir, name)
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > limit) return ""
    const bytes = await readFile(path)
    if (bytes.length > limit) return ""
    if (mime === "image/png" && bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return ""
    return `data:${mime};base64,${bytes.toString("base64")}`
  } catch {
    return ""
  }
}

async function readAssets(override: unknown) {
  const dirs = typeof override === "string" && isAbsolute(override)
    ? [override]
    : ["desktop", "web"].map((profile) => join(homedir(), ".dsh", "profiles", profile, "node_modules", "dsh-whale-widget", "assets"))
  for (const dir of dirs) {
    const image = await asset(dir, "DSniang1.png", "image/png", 4 * 1024 * 1024)
    if (!image) continue
    const [press, release] = await Promise.all([
      asset(dir, "Ya1.mp3", "audio/mpeg", 256 * 1024),
      asset(dir, "Ya2.mp3", "audio/mpeg", 256 * 1024),
    ])
    return { image, press, release }
  }
  return { image: "", press: "", release: "" }
}

export default Plugin.define({
  stores: { prefs: Store.global(prefs, { side: "right", height: 1, sound: false }) },
  main(ctx) {
    let assets: ReturnType<typeof readAssets> | undefined
    let pending: ReturnType<typeof loadBalance> | undefined
    ctx.provide(bridge, {
      assets: () => assets ??= readAssets(ctx.options.assetsDir),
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

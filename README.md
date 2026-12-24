# OpenCode 小鲸鱼

DeepSeek 余额挂件，已在 OpenCode Desktop 2.6.7（Windows）验证。默认位于窗口右下角。拖动鲸鱼可吸附到左右边缘，长按鲸鱼出现调节框后，拖动鲸鱼可缩放，点击其他位置退出缩放。挂件会记住大小和位置。单击鲸鱼刷新余额，启动时也会查询，之后每两分钟自动刷新。

气泡标题随当前会话选中的模型更新。气泡还显示总余额、充值余额、赠金、上一轮已结束对话的人民币费用，以及 DeepSeek 官方 API 的当前计费时段。DeepSeek Flash 和 Pro 按该轮各步骤的 Token 用量和对应时段的人民币单价估算。OpenCode 的 DeepSeek Flash Free 线路显示 ¥0.00，缺少可计价用量或其他线路时显示 `—`。[DeepSeek 官方价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) · [OpenCode 免费模型](https://opencode.ai/docs/console/models/)

峰谷标记按北京时间计算，旁边的 `HH:MM:SS` 倒计时表示距下一次切换还有多久。周一至周五 09:00–12:00、14:00–18:00 为高峰，周末和节假日全天为空闲时段。插件会后台同步今年与明年的放假安排，已同步的数据可离线使用，首次离线启动也有 2026 和 2027 年的内置日期表。缺少整年日历时，可能落在节假日的高峰会标为「暂定」，对应费用显示 `—`。[holiday-cn 数据源](https://github.com/NateScarlet/holiday-cn) · [DeepSeek 官方计价规则](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/#模型细节)

## 安装

在全局 `opencode.json` 或 `opencode.jsonc` 的 `plugins` 数组**追加**下面的仓库地址，随后重新打开 OpenCode Desktop。Windows 默认配置目录是 `%USERPROFILE%\.config\opencode`。如需定位自定义配置目录，运行 `opencode debug paths config`。

```jsonc
{
  "plugins": ["github:2375120981/opencode-whale-widget"]
}
```

插件只需要 OpenCode Desktop，贴图随插件提供。已经通过 GitHub 安装旧版的用户可运行 `opencode plugin update` 后重新打开桌面端。

新版从 OpenCode 本地服务器读取 `deepseek` 集成的当前 API Key。自定义官方 DeepSeek 集成可通过 `options.integrationID` 指定其 ID。余额请求发往 `https://api.deepseek.com/user/balance`。

停用挂件可在 OpenCode 的「设置 → 扩展 → 插件」切换开关，或从 `plugins` 数组移除该项。

## 本地开发

新版使用原生 GUI 插件协议 1.23。仓库自带 `plugin.toml` 和编译后的 `init.js`，可在 `plugins` 中填写本地仓库目录，例如 `file:///D:/Plugins/opencode-whale-widget`。修改源码后，用 `npm ci --ignore-scripts` 安装开发依赖，再运行 `npm run build` 重新构建。构建入口为 `src/desktop.ts`，共用 `src/pricing.ts` 中的计价逻辑。`dist/gui-experimental.cjs` 是旧版 Electron 产物，新版不会加载它。

挂件交互参考 [DeepSeek Balance Whale Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)。当前贴图由用户提供，位于 `src/assets/whale.png`。

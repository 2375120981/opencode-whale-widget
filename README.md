# OpenCode 小鲸鱼

OpenCode Desktop 2.4.5 的 DeepSeek 余额挂件。默认位于窗口右下角，可拖到左右边缘并记住位置。余额气泡常驻显示总余额、充值余额和赠金。启动时自动查询，之后每两分钟刷新，也可点击挂件或气泡中的按钮手动刷新。

## 安装

在全局 `opencode.json` 或 `opencode.jsonc` 的 `plugins` 数组**追加**下面的仓库地址，随后重新打开 OpenCode Desktop。Windows 默认配置目录是 `%USERPROFILE%\.config\opencode`。如需定位自定义配置目录，运行 `opencode debug paths config`。

```jsonc
{
  "plugins": ["github:2375120981/opencode-whale-widget"]
}
```

插件只需要 OpenCode Desktop，贴图随插件提供。已经通过 GitHub 安装旧版的用户可运行 `opencode plugin update` 后重新打开桌面端。

查询使用桌面进程中的 `DEEPSEEK_API_KEY`，或者 OpenCode 本地服务器中 `deepseek` 集成的当前 API Key。自定义官方 DeepSeek 集成可通过 `options.integrationID` 指定其 ID。余额请求发往 `https://api.deepseek.com/user/balance`。

停用挂件可在 OpenCode 的「设置 → 扩展 → 插件」切换开关，或从 `plugins` 数组移除该项。

## 本地开发

仓库自带 `dist/gui-experimental.cjs`，可在 `plugins` 中填写本地仓库目录，例如 `file:///D:/Plugins/opencode-whale-widget`。修改源码后，用 `npm ci` 安装依赖，再运行 `npm run build` 重新构建。

挂件交互参考 [DeepSeek Balance Whale Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)。当前贴图由用户提供，位于 `src/assets/whale.png`。

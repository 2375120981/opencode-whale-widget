# OpenCode 小鲸鱼

OpenCode Desktop 2.4.5 的 DeepSeek 余额挂件。默认位于窗口右下角，可拖到左右边缘并记住位置。点击打开余额气泡，查看总余额、充值余额和赠金。气泡打开时每两分钟自动刷新，也可手动刷新。按压和松开音效默认关闭。

## 安装

在全局 `opencode.json` 或 `opencode.jsonc` 的 `plugins` 数组**追加**下面的仓库地址，随后重新打开 OpenCode Desktop。Windows 默认配置目录是 `%USERPROFILE%\.config\opencode`。如需定位自定义配置目录，运行 `opencode debug paths config`。

```jsonc
{
  "plugins": ["github:2375120981/opencode-whale-widget"]
}
```

插件从 DSH 的桌面或 Web 安装目录读取 `DSniang1.png`、`Ya1.mp3` 和 `Ya2.mp3`。本机已安装 DSH 桌面版小鲸鱼时可直接使用。自定义安装位置可在 `options.assetsDir` 填写原插件 `assets` 目录的绝对路径。

```jsonc
{
  "plugins": [
    {
      "package": "github:2375120981/opencode-whale-widget",
      "options": { "assetsDir": "D:/path/to/dsh-whale-widget/assets" }
    }
  ]
}
```

查询使用桌面进程中的 `DEEPSEEK_API_KEY`，或者 OpenCode 本地服务器中 `deepseek` 集成的当前 API Key。自定义官方 DeepSeek 集成可通过 `options.integrationID` 指定其 ID。余额请求发往 `https://api.deepseek.com/user/balance`。

停用挂件可在 OpenCode 的「设置 → 扩展 → 插件」切换开关，或从 `plugins` 数组移除该项。

## 本地开发

仓库自带 `dist/gui-experimental.cjs`，可在 `plugins` 中填写本地仓库目录，例如 `file:///D:/Plugins/opencode-whale-widget`。修改源码后，用 `npm ci` 安装依赖，再运行 `npm run build` 重新构建。

挂件交互和素材来自 [DeepSeek Balance Whale Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)。原图和音效由本地 DSH 安装提供，授权见 [素材来源说明](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget/blob/main/PROVENANCE.md)。

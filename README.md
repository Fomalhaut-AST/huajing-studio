# 画境：本地生图工作台

这是一个使用 Electron 封装的本地生图桌面程序，内置仅绑定 `127.0.0.1` 的服务，并使用 OpenAI 兼容接口。支持：

- 纯文字提示词
- 图片参考输入
- PDF、Word、文本、Markdown、CSV、JSON 等文件参考输入
- 文字、图片、文件混合输入
- `gpt-5.5` 文件解析与提示词润色
- `gpt-image-2` 专用生成与图片编辑
- 方形、竖图、横图，以及质量、格式、背景和数量选项
- 本地结果画廊和图片下载

便携版不需要安装，不调用外部浏览器，也不修改系统环境变量。API Key、历史和图片不打包进 EXE，只保存在当前 Windows 用户的数据目录。

## 启动

推荐使用标准安装包：

```text
dist\FigureCreate-1.1.0-Setup.exe
```

安装包采用中文分步向导，默认安装到 `C:\Program Files\FigureCreate`，需要管理员确认；可以修改安装目录，并会创建桌面和开始菜单中的“画境”快捷方式。可在 Windows“已安装的应用”中卸载，卸载默认保留 `%APPDATA%\FigureCreate` 中的配置和生成数据。

安装包 SHA-256：

```text
C4744700A4D95ACC4F51683A8ABB639BC6AEB9C8056C84397212FA5061ED79C4
```

不需要安装时，也可以直接使用便携版：

直接双击：

```text
dist\FigureCreate-1.1.0-portable.exe
```

首次运行若出现 Windows SmartScreen，请核对文件来源和下面的 SHA-256。当前构建未使用商业代码签名证书：

```text
1F07A45373BE44064AB047ECD96C039015B56C806F705156F561DC2B14ABB26C
```

需要继续使用浏览器版时，在 PowerShell 中运行：

```powershell
cd "figure_create"
.\start.ps1
```

脚本会打开 [http://127.0.0.1:4173](http://127.0.0.1:4173)。也可以使用：

```powershell
node server.js
```

桌面版首次启动会迁移现有配置；其他电脑首次运行时，在右上角“设置”中填写 API Key。

## 当前适配配置

默认值已按所给配置设置：

| 项目 | 值 |
| --- | --- |
| provider | `OpenAI` |
| base URL | `https://xuseny.online` |
| wire API | `responses` |
| 提示词/文件模型 | `gpt-5.5` |
| 润色模型 | `gpt-5.5` |
| 生图接口 | `Images API` |
| 生图模型 | `gpt-image-2` |
| 文字生图路径 | `/v1/images/generations` |
| 图片编辑路径 | `/v1/images/edits` |
| reasoning effort | `xhigh` |
| response storage | `store: false` |

Responses 接口用于提示词润色和文件资料整理。程序优先请求 `https://xuseny.online/responses`；只有该端点明确返回 `404` 或 `405` 时，才自动尝试 `https://xuseny.online/v1/responses`。

## 请求结构

默认的 Images API 模式按输入类型选择流程：

- 纯文字：直接交给 `gpt-image-2` 的 `/v1/images/generations`
- 含图片：图片交给 `gpt-image-2` 的 `/v1/images/edits`
- 含 PDF、Word、文本等文件：先由 `gpt-5.5` 通过 Responses 整理成完整提示词，再调用上述 Images 接口
- 图片和文件混合：文件由 `gpt-5.5` 整理，图片继续作为 edits 的直接参考输入

设置中仍保留“Responses 工具”模式，但它要求代理为 `gpt-5.5` 开通 `image_generation` 工具权限。

代理服务需要支持：

1. `POST /responses` 或 `POST /v1/responses`
2. `gpt-5.5` 模型
3. `gpt-image-2` 的 Images generations 和 edits 接口
4. 图片/文件形式的 Responses 输入，用于非图片资料整理

在可选的 Responses 工具模式中，如果代理仅接受精简工具定义，程序在收到明确的 `400` 工具参数错误后，会自动把工具参数降级为 `{ "type": "image_generation" }` 重试一次。

`network_access = "enabled"`、`windows_wsl_setup_acknowledged` 和 `[features].goals` 属于宿主/Codex 配置，不是 Responses 请求字段。它们会保留在本程序配置结构中，但不会错误地发送到模型 API。

## 数据位置

Electron 桌面版：

- 私有配置：`%APPDATA%\FigureCreate\config.local.json`
- 生成图片：`%APPDATA%\FigureCreate\data\generated\`
- 本地历史：`%APPDATA%\FigureCreate\data\history.json`

浏览器源码版仍使用项目目录下的 `config.local.json` 和 `data`。

界面中的“清空”会删除本程序保存的历史和生成图片，不影响其他目录。

## 测试

```powershell
pnpm test
pnpm run smoke:electron
```

测试不会访问模型服务，也不需要真实 API Key。

## 重新打包

```powershell
pnpm install
pnpm run dist:portable
pnpm run dist:installer
```

产物位于 `dist\FigureCreate-1.1.0-portable.exe` 和 `dist\FigureCreate-1.1.0-Setup.exe`。打包清单明确排除了私有配置、历史和生成图片。

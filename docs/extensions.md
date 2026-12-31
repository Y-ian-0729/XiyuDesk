# 汐屿组件扩展 v1

第三方作者可以把城市时钟、计时规则或检查清单写成一个 UTF-8 JSON 文件。接收方可以安装单个组件，也可以直接套用包含该组件的桌面主题。所有交互由汐屿内置的三种视图提供。

## 从一个样例开始

1. 选择 [世界时钟](examples/studio-clocks.widget.json)、[深度工作](examples/studio-sprint.widget.json) 或 [发布检查](examples/studio-checklist.widget.json)，另存为 `my-widget.widget.json`。
2. 用文本编辑器修改 `id`、名称、作者、说明、颜色与配置。下面是可以直接导入的会议计时器。
3. 在工作台打开「主题市场 → 导入」，选择文件或粘贴 JSON。核对信息后点「安装组件」。
4. 打开「组件库 → 实用组件」，添加新组件，调整尺寸和位置，点「保存布局」。
5. 在「主题市场 → 组件扩展」导出组件文件，或分享引用它的整套桌面。请确认自己有权分享全部文字与配置。

```json
{
  "version": 1,
  "id": "team-meeting",
  "name": "会议计时",
  "description": "每次会议 20 分钟",
  "author": "协作小组",
  "type": "timer",
  "accent": "gold",
  "config": {
    "minutes": 20,
    "breakMinutes": 0
  }
}
```

## 文件格式

单独的组件文件直接放一个对象，不加前缀。建议连同缩进、空格和换行控制在 4096 字节以内。通过校验后，汐屿会按下表的字段顺序生成紧凑 JSON，UTF-8 大小上限为 2048 字节。所有字段必填，顶层和子对象均不接受未声明的字段。请勿写入重复的字段名。

| 字段 | 规则 |
| --- | --- |
| `version` | 数字 `1`，表示接口版本 |
| `id` | 3 至 32 位，以小写英文字母开头，其余可用小写字母、数字和短横线。保留字为 `constructor` 和 `prototype` |
| `name` | 组件显示名称，最多 16 个字符 |
| `description` | 功能说明，最多 48 个字符 |
| `author` | 作者显示名称，最多 18 个字符，由作者自行填写 |
| `type` | `world-clock`、`timer` 或 `checklist` |
| `accent` | `tide` 潮汐青、`blue` 冰川蓝、`iris` 星云紫、`rose` 暮樱粉、`gold` 琥珀金或 `leaf` 青柠绿 |
| `config` | 与组件类型匹配的配置对象 |

名称、说明、作者、城市标签和清单条目都是单行纯文本，至少包含一个字母、汉字或数字，首尾不留空格。可用 Unicode 字母、组合标记、数字、普通空格和常用中英文标点，具体集合见 [校验器中的 label 函数](../web/extensions.js)。长度按 JavaScript 字符串的 UTF-16 单元数计算。

同一台工作台最多安装六个扩展。相同 ID 和相同配置可以复用。若两个作者使用相同的 ID 提供不同内容，工作台会报告冲突，避免覆盖现有组件。建议作者使用自己的名称前缀，例如 `north-team-meeting`。需让两份定义同时存在时，给新定义换一个 ID。

## 三种视图

### 世界时钟

```json
{
  "zones": [
    { "label": "杭州", "timeZone": "Asia/Shanghai" },
    { "label": "伦敦", "timeZone": "Europe/London" }
  ]
}
```

`zones` 包含 1 至 3 个城市。标签最多 12 个字符，并且互不重复。时区可用 `UTC` 或当前系统运行时支持的 IANA 时区名，如 `America/New_York`。工作台按时区换算当地日期和时间，自动处理夏令时。点击右上角按钮可切换 12 小时制和 24 小时制。日夜标志按当地 06 至 18 时划分。

### 计时器

```json
{ "minutes": 45, "breakMinutes": 10 }
```

`minutes` 为 1 至 180 的整数。`breakMinutes` 为 0 至 60 的整数，设为 0 时隐藏休息模式。可以启动、暂停、继续和重置。计时停止或暂停后可以切换模式，切换会重置本轮。隐藏组件时停止画面刷新，重新显示时按截止时间校准。组件隐藏期间不会弹出到时提示。

### 检查清单

```json
{ "items": ["核对数据", "确认标题", "预览排版"] }
```

`items` 包含 1 至 12 条不重复的纯文本，每条最多 40 个字符。点击条目可勾选或取消，顶部显示完成进度。重置按钮会清除全部勾选。

## 分享与权限

- **公开定义**随包分享。城市、计时参数、清单原文以及作者信息对接收方可见，请勿在这些字段中填写敏感信息。
- **运行状态**只在当前视图实例内保留，包括清单勾选、计时进度和时钟显示偏好。重新启动或重新创建视图会重置这些状态。需要长期保存个人任务时请用内置「待办事项」组件。
- **功能边界**由固定视图控制。v1 不接收 JavaScript、HTML、样式表、网络请求、文件路径或系统命令，也不提供 DSH 接口、会话内容、个人便签或本地文件访问能力。作者名称没有经过身份认证。

## 本地检查

在仓库根目录运行以下命令。将路径替换为自己的组件文件即可检查单个包。

```powershell
node --input-type=module -e "import {readFileSync} from 'node:fs'
import {decodePackage} from './web/themes.js'
const manifest=decodePackage(readFileSync(process.argv[1],'utf8'))
if (!manifest?.type) throw new Error('组件格式无效')
console.log(manifest.id, manifest.name)" docs/examples/studio-clocks.widget.json
```

接口和浏览器行为分别由以下测试覆盖。浏览器测试依赖仓库的 Playwright 与 Chromium，使用本机测试页面和模拟时间。

```powershell
node --test test/extensions.test.js
node test/extension-browser.cjs
```

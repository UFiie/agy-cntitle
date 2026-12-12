# agy-cntitle

> Antigravity 全局本地插件：在新建会话启动阶段，自动将纯英文或空白会话标题修改为简短、自然的简体中文。

## ✨ 核心特性

- **100% 基于官方公开能力**：仅使用 Antigravity 官方插件机制、`SessionStart` 生命周期钩子与本地 `ConversationService` HTTP+JSON 接口。
- **纯净安全**：不修改客户端、不读取私有数据库、不调用任何第三方接口。
- **零外部依赖 · 跨平台**：内置 Node.js（`agy-node` / `node`）与 Python 3 标准库双实现，开箱支持 **Windows / macOS / Linux**。
- **启动阶段静默完成**：
  - 仅在 `SessionStart` 触发一次，在首轮最终回复正文输出前完成标题修改（允许与首批工具并行执行）；
  - 不在回复结束后触发，也不在正文中提及标题修改操作。
- **智能保护与防覆盖**：
  - 保留已有中文标题与创建时预设/手动修改过的标题；
  - 若启动时标题暂为空白，自动等待数秒后复查，避免被系统异步标题生成覆盖；
  - 仅在标题为纯英文或空白时更新为简短、自然的简体中文标题；
  - 自动跳过 CLI 一次性命令（`antigravity-cli`）与子代理子会话。

## 📦 安装方式

### 方式一：直接克隆或下载到全局插件目录（推荐）

将本仓库放到 Antigravity 全局插件目录 `~/.gemini/config/plugins/agy-cntitle/` 即可自动生效，无需重启客户端：

```bash
# macOS / Linux
git clone https://github.com/UFiie/agy-cntitle.git ~/.gemini/config/plugins/agy-cntitle
```

```powershell
# Windows (PowerShell)
git clone https://github.com/UFiie/agy-cntitle.git "$HOME\.gemini\config\plugins\agy-cntitle"
```

### 方式二：使用 Antigravity CLI 安装

```bash
agy plugin install https://github.com/UFiie/agy-cntitle
```

安装完成后，可在 Antigravity 设置的 **Customizations / 插件管理** 中随时一键开关或卸载。

## ⚙️ 工作原理

```text
新建会话启动 (SessionStart)
  │
  ├─► CLI 一次性命令 / 子代理 / 已有预设标题 ──► 直接跳过
  │
  └─► 注入一次性启动指令（首轮正文输出前执行，可与首批工具并行）
        │
        ▼
      调用本地 ConversationService/GetConversation 检查当前标题
        ├─ 若标题为空 ──► 每 2 秒复查一次（最多 6 秒）
        ├─ 已有中文 / 非英文 / 手动预设 ──► 保持不变
        └─ 纯英文或仍为空白 ──► 调用 UpdateConversation 更新为简短简体中文标题
```

## 📁 目录结构

```text
agy-cntitle/
├── plugin.json               # Antigravity 插件清单
├── hooks.json                # SessionStart 生命周期钩子与跨平台运行时回退链
├── LICENSE                   # MIT License
├── README.md                 # 项目说明
└── scripts/
    ├── title_utils.mjs       # 中英文检测、CLI 识别、标题清洗与更新决策
    ├── session_start.mjs     # SessionStart 钩子脚本（Node.js 零依赖）
    ├── set_title.mjs         # 标题检查与更新脚本（Node.js 零依赖）
    ├── session_start.py      # SessionStart 钩子脚本（Python 3 标准库回退）
    └── set_title.py          # 标题检查与更新脚本（Python 3 标准库回退）
```

## 🔧 自定义参数（可选）

`set_title.mjs` / `set_title.py` 支持以下命令行参数：

| 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `--title` | 必填 | 目标简体中文标题 |
| `--wait-ms` | `2000` | 标题为空时的单次复查间隔（毫秒） |
| `--max-wait-ms` | `6000` | 标题为空时的最大等待时长（毫秒） |
| `--dry-run` | `false` | 仅输出判定结果，不实际修改标题 |

## 📄 License

[MIT](./LICENSE)

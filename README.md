<img align="right" src="assets/icon.svg" width="72" alt="潮汐">

# 潮汐 · Fish Tide for DSH

> **实验性版本 · 不提供长期维护**　DSH 移植版保留现有源码和安装包供试用，后续不承诺功能同步、兼容性适配或定期修复。长期维护仅面向 [AstrBot 版](https://github.com/jxy1761-bit/astrbot_plugin_fish_tide)。两版配置和数据不能直接互换。§n§n[下载实验版 v1.1.0](https://github.com/jxy1761-bit/dsh-fish-tide/releases/tag/v1.1.0) · [所有发行记录](https://github.com/jxy1761-bit/dsh-fish-tide/releases) · [全部 105 项设置](docs/settings.md) · [测试范围](docs/verification.md) · [问题反馈](https://github.com/jxy1761-bit/dsh-fish-tide/issues)

在 DeepSeek Harness（DSH）里，给角色留一份持续更新的生活记录。你可以看她现在累不累，上次答应了什么，还有哪些事情需要核实。

**默认纯陪伴**，无需游戏账号、向量模型或潮笺。初次安装未绑定会话，角色不会自行发送消息。

| 想做什么 | 从哪里开始 |
| --- | --- |
| 让角色了解自己的状态 | 调整九项心境参数与作息，决定是否把手账摘要交给模型 |
| 记住一句“明晚八点前把星图整理好” | 手工登记原话和期限，或开启送达后分析，由模型提取候选约定，再核对进度与凭据 |
| 给角色主动聊天的机会 | 限制时段、频率和每日上限，允许角色选择保持安静 |
| 保存日常点滴 | 设置纪念日，接入已有 Markdown 日记，按需打开计划架 |
| 接游戏或另一实例 | 按需配置外部观测、MCP 工具或配对，只读、唤醒、执行和分享分别授权 |

## 安装前确认

- 本仓库用于 DeepSeek Harness。AstrBot 用户请使用 [AstrBot 版潮汐](https://github.com/jxy1761-bit/astrbot_plugin_fish_tide)。两版配置、会话标识和数据库各自独立，安装脚本不导入历史数据。
- 已验证 Windows 上的 DSH 0.3.0-rc.2、Node.js 24.22.3。宿主需要 `node:sqlite` 及相应插件接口。安装脚本使用 PowerShell 7（`pwsh`）和 Windows 目录联接。无需 `npm install`。其他系统、宿主版本请先独立验证。
- 先运行一次目标 DSH 再完全退出。找到**该实例实际使用的** `DSH_HOME`，确认其中有 `profiles/desktop/package.json`，Web 端对应 `profiles/web/package.json`。备份 profile 和已有的 `fish-tide` 数据目录，另存日记与计划目录。
- 将插件放在长期保留的本地目录，避免临时目录和可被他人修改的位置。目录联接会让 DSH 直接加载这里的代码。不同实例请使用各自的主目录。

## 交给 Agent 一键部署

将以下内容发给能操作本机的 Agent。把尖括号里的路径换成实际位置，Web 端将 desktop 改为 web。

~~~text
请将 潮汐 Fish Tide v1.1.0 部署到我的 Windows DSH。
仓库 https://github.com/jxy1761-bit/dsh-fish-tide
目标 DSH_HOME = <已初始化且允许修改的 DSH 主目录>
目标 profile = desktop
插件父目录 = <长期保留的本地目录>

只处理以上目标。先确认 PowerShell 7、宿主兼容性、目标已退出且 profile 下存在 package.json。
路径不明、同名插件冲突或目标仍在运行时停止并说明原因。不要改其他实例、AstrBot、模型或数据库。
从该仓库克隆 v1.1.0 到父目录下的新目录 dsh-fish-tide。核对标签、package.json 的名称与版本。
阅读 README 和 install.ps1，备份目标 profile 及已有插件数据，不输出私密内容。
在仓库根目录执行 pwsh -NoProfile -File ./install.ps1 -DshHome "<实际主目录>" -Profile desktop -WhatIf
核对预览只作用于目标 profile 后，去掉 -WhatIf 执行一次。无需 npm install，不要关闭安全策略。
检查 dependencies、dsh.profile.bundles、node_modules 下的目录联接及其目标。
仅在已获授权时启动这个实例，验证设置页出现「潮汐」。不代发消息，不绑定会话，不启用额外权限。
报告版本、安装路径、备份位置、实际验证结果和回滚命令，提醒我在目标会话用 /tide_bind 绑定、/tide 检查。
~~~

## 手动安装

从[发行页](https://github.com/jxy1761-bit/dsh-fish-tide/releases/tag/v1.1.0)下载 `dsh-fish-tide-1.1.0.zip` 和 `SHA256SUMS.txt`。用 `Get-FileHash ./dsh-fish-tide-1.1.0.zip -Algorithm SHA256` 对照校验值，解压后进入含 `install.ps1` 和 `package.json` 的目录。也可以在长期保留的父目录执行以下 Git 命令，两种方式任选一种。

~~~powershell
git clone --depth 1 --branch v1.1.0 https://github.com/jxy1761-bit/dsh-fish-tide.git dsh-fish-tide
Set-Location ./dsh-fish-tide
~~~

在该目录打开 PowerShell 7。下例路径仅为示例，请换成实际主目录。这个变量只决定脚本目标，不会更改桌面快捷方式使用的主目录。

~~~powershell
$dshRoot = 'E:/DSH-Test'
$target = 'desktop'  # Web 实例改为 'web'
if (-not (Test-Path -LiteralPath "$dshRoot/profiles/$target/package.json")) { throw '目标尚未初始化或路径有误' }
pwsh -NoProfile -File ./install.ps1 -DshHome $dshRoot -Profile $target -WhatIf
~~~

核对预览中的路径后，在同一窗口执行安装。

~~~powershell
pwsh -NoProfile -File ./install.ps1 -DshHome $dshRoot -Profile $target
~~~

脚本在配置文件旁生成 `package.json.fish-backup-*`，添加 `dsh-fish-tide` 的 `link:` 依赖和 bundle，并在该 profile 的 `node_modules` 建立同名联接。重启目标桌面端或 Web 宿主，再打开设置。安装第二个插件时请串行执行。

## 首次使用与验收

1. 在目标会话发送 `/tide_bind`，也可以在命令后加空格和显示名。打开 **设置 → 潮汐 → 会话与权限**，核对会话 ID、人格预设和「纯陪伴」。
2. 发送 `/tide` 查看状态。在「约定记录」手工添加“明晚 20 点前整理观星清单”，选择实际截止日期、人工核验并保存。刷新面板核对原话、期限和进度。完成后可以手动结算。
3. 想让模型参考这些信息，再开启「将心境、作息与约定提供给模型」。想自动发现候选约定，再开启「开启送达后分析」。两项独立。
4. `/tide pause` 暂停自动操作，心境与作息仍会自然变化。`/tide resume` 恢复。`/tide_unbind` 解绑并保留档案。

### 接入自己的小日记

例如在 `DSH_HOME/journal/2026-08-12.md` 放一篇 UTF-8 测试日记。在「日记」填 `journal` 并开启「允许读取日记」，保存后按日期核对。仅给管理员看时，保持「允许模型查看手账」「允许模型追加日记」关闭。给模型读时在「模型工具」开启查看，需要写入再单独授权追加。无需定时任务。切到外部世界后使用另一组目录和授权。

## 日常使用

- **心境和作息**　在设置中展开对应分组。作息、主动联系和日记日期使用北京时间。固定就寝与起床时间都填才生效。允许自主休息后，不填作息模型使用睡前疲劳规则，填入一对有效的 DSH 提供商 ID 和模型 ID 才能定时评估短睡。调整九项基准不会强制重置已有档案。
- **送达后分析**　启用后，已完成对话、短期前文和活跃约定会交给分析模型。留空时尝试沿用当前会话。上下文注入、感受、梦境和潮笺联动可分开控制。核对重要事项请看原话和外部凭据，模型可能误判。可在原生面板添加、修改、完成、取消、复核和补救。无截止日的手工约定受保留天数限制。缺证据到期先免罚复核。
- **主动联系**　设置时间窗、冷却、最近来信有效期、频率和每日上限。有最近来信、绑定会话在线、当时清醒且评估明确同意才发起跟进。没有可用模型、回复无效或评估拒绝时保持沉默。跟进请求进入 DSH 不等于对方已读。
- **日记**　无需每天写作。选择当前模式的目录并授权读取。支持该层的 UTF-8 文件 YYYY-MM-DD.md，每篇最多 1 MiB。相对路径从 DSH_HOME 解析。仅供自己阅读可关闭手账工具。开启手账工具后，模型可用 fish_tide_look 查看已授权内容。只有另开追加权限后才提供 tide_diary_note。追加写入后回读核验。请使用专用普通目录。两种模式分别授权，不要指定同一目录。
- **计划**　开启后提供 tide_plan，支持添加、查看与结算。留空目录使用 DSH_HOME 下的 fish-plans。计划按会话、人格、模式分档。计划记录不能证明已经执行。

## 可选的外部服务

- **外部世界**　切换模式后展开外部世界分组，开启接口，填写自己的 HTTPS 服务根地址、服务签发的只读观看密钥或其环境变量名、两个不同的相对路径，如 v1/state 与 v1/notify。现状路径缺省 v1/now。本机调试可用回环 HTTP。状态需有带时区的当前时间 `time`、布尔值 `figure.asleep` 和整数 `money`。时间偏快超过 60 秒或滞后至少 180 秒会被拒绝。通知返回含 `items`、`cursor` 的对象，现状返回一行文本。详见 [接口实现](lib/world.js) 与 [本机协议示例](tests/world.test.mjs)。请先核对只读观测。仅认可来自系统、时间有效且可解析的完成事件作为账目。
- **唤醒和操作**　先核实 DSH 已配置自己的 MCP 工具，填写服务名。观看密钥与操作密钥分开。启用名单核验后，有「新增好友」约定时通过宿主调度 world_friends 的 list 操作。自动唤醒同时需要输出授权和自动开关。作息同步还要求作息同步开关、允许唤醒、在线会话和可操作的世界状态，会通过 DSH 的工具执行与审批流程请求 world_do 的 sleep 或 wake，再核对新观测。无执行接口的旧宿主只将指示交给会话。授权失败、状态不明时切勿反复触发。tide_budget 只管理模拟预算。切回纯陪伴停止世界观测并撤下专用工具。宿主历史与自行安装的 MCP 需独立管理。
- **配对**　双方使用相同模式、不同节点 ID、互填对端 ID 与服务根地址，使用专用随机令牌。默认仍经过宿主认证。若启用“允许使用配对令牌直连”，请两端使用 32 至 256 位无空格随机 ASCII 令牌并仅在可信网络开放。直连只覆盖配对专用路由。面板、日记、共同留言、模型发送、留存送达凭据和管理分别授权。模型发送使用 tide_share_note。两侧都需允许管理，对端还须分享面板，每张操作票据 180 秒内只能使用一次。超时请刷新核对，不要自动重发。
- **只读社区**　填写适配器地址、可选密钥环境变量及版面白名单。/tide_read 版面名 获取列表，追加序号 1 至 7 读取对应帖子。适配器需提供 GET /threads?board=… 和 GET /threads/{id}?board=…。不自动发帖。

数据保存在 DSH_HOME 下 fish-tide/settings.json 与 fish-tide/scopes 内。文件和数据库均为明文。密钥建议放在宿主环境变量中。分析、引用、配对和第三方服务按最小权限开启。

## 如何核验约定

在设置 → 潮汐 → 约定记录中选核验方式。普通事项选人工，管理员可核对原话并手动结算。启用分析会对候选变更做第二次判断，两次意见不一致时不自动变更。模型判断不构成送达凭据。时间使用 UTC+8。

- 写日记只接受工具追加当天日记并回读成功。补写往日内容不会兑现今天的任务。一个自然日凭据只能使用一次。
- 原文转达需要启用配对、共同留言、允许发送及当前模式的送达凭据。填写完整原文，标点也要一致。对端确认收到相同编号、来源和正文才能核销。请勿在核验原文里放入私人资料。此确认只说明对端已接收。
- 新增好友需要外部世界、正确的 MCP 服务名、名单授权、在线会话及可用的只读工具。首次完整名单作为基线，之后通常间隔 15 分钟核对，临近截止时最短 60 秒，受观测间隔影响。部分名单、重复编号、指定亲属和已使用的新增凭据不计。双向交谈、结识新友、拓展社交、持续交往依据双向记录判断。
- 缺少凭据时保留待核。转账、验证码等敏感事项不使用自动转达核验。不要把真实游戏接入公开演示实例。

## 接入其他桥接插件

使用内置共同留言无需设置数据库。接第三方桥时，先在配对中分别指定当前模式的桥接库、对话标识、对端节点和可信工具全名。只支持 DSH_HOME 内已有 SQLite 文件的相对路径，例如 bridge/messages.db。禁止跨目录和绝对路径。插件以只读方式查询 messages 表的 id、created_at（Unix 秒）、thread_id、kind、direction、status、text。不要指向生产库。

工具参数须有 text。DSH 成功结果的 value 或 value.structuredContent 需返回 id、thread_id、recipient、status 和 kind。status 取 delivered、received 或 received_final。kind 默认为原文转达。按同一会话、收件节点、原文、时间和消息编号比对 15 分钟内的出站审计行（chat、out、sent 或 delivered）。只排队不算。协商反馈另需 reply_id 和同会话已接收的相同原文。现场回报和到达报信需配置专用工具、外部世界授权和两分钟内能核对的现场地点。不兼容的协议会保留人工复核，不会凭工具名称直接结算。

## 与潮笺一起使用

可选装 [潮笺](https://github.com/jxy1761-bit/dsh-fish-recall)，在**同一 DSH 实例、同一会话和同一人格预设**下分别执行 `/tide_bind` 和 `/recall_bind`。两个插件各自只绑定一个目标会话。先核对 ID，再决定是否打开以下两项。

1. **设置 → 潮汐 → 送达后分析 → 允许潮笺联动与异议更正**。
2. **设置 → 潮笺 → 潮汐联动 → 引用潮汐行动回执**。

只有潮汐进入外部世界并取得可核对的回执后，检索才可能附带相关行动。纯陪伴仍可使用各自的日常功能。购买记录能证明当时买过，无法证明物品现在仍由谁持有。同实例联动无需开启跨实例配对。

## 数据、权限与排障

- **仅用于可信的单人环境。** 设置和 SQLite 数据为明文。不要公开管理端口、访问令牌、数据库、日记、未经脱敏的日志或带会话标识的截图。密钥优先填环境变量名，确保启动 DSH 的进程继承变量。更换后重启核对。
- 送达后分析会向模型发送对话片段与约定。上下文、工具返回、配对分享和外部操作也可能让内容离开本机。关闭不需要的权限。
- **设置页没有插件**　核对启动实例的主目录和 profile，确认联接目标未移动、配置含 bundle，完全退出再重开。若提示 `node:sqlite` 不可用，检查宿主自带运行时。仅升级系统 Node 可能无效。
- **已安装却没有效果**　在绑定对话执行 `/tide`，检查预设和开关。检查是否暂停、分析模型是否可用。纯陪伴看不到世界相关设置属于预期。
- **同名依赖冲突**　先找原安装目录并备份。不要覆盖或递归删除 `node_modules` 下的链接。旧安装脚本若带 `-Plugin` 参数，请指定 `-Plugin tide` 仅卸载本插件。

## 更新、卸载与回滚

1. 完全退出该实例。备份目标 profile 和上面列出的数据目录。保留旧插件文件夹。
2. 在原安装目录使用前文的 `$dshRoot` 和 `$target` 运行以下命令。先检查预览，再执行卸载。

~~~powershell
pwsh -NoProfile -File ./install.ps1 -DshHome $dshRoot -Profile $target -Uninstall -WhatIf
pwsh -NoProfile -File ./install.ps1 -DshHome $dshRoot -Profile $target -Uninstall
~~~

3. 只想卸载时重启即可。脚本保留源文件和数据。升级时在新目录按安装步骤重新登记，重启检查绑定、统计和设置。
4. 回滚时退出实例，用新目录的脚本卸载新版本，再从旧目录安装。发生数据迁移时先另存新数据，再恢复配套的旧备份。若配置写入异常，核对备份差异后仅恢复受影响的条目，避免覆盖其他插件的后续更改。

## 开发与反馈

在本仓库根目录用 Node 24 运行独立测试。测试使用合成数据和本地服务。

~~~powershell
node --test --test-concurrency=3 tests/*.test.mjs
~~~

将两个仓库以 `dsh-fish-tide` 和 `dsh-fish-recall` 为名放在同一父目录，切到 [潮汐仓库](https://github.com/jxy1761-bit/dsh-fish-tide) 根目录再运行 `node --test --test-concurrency=3 paired/*.test.mjs`。详见[联合验收记录](docs/verification.md)。世界、社区和外部桥接使用本地测试服务，接入自己的服务前需核对协议与权限。

遇到问题请在 [Issues](https://github.com/jxy1761-bit/dsh-fish-tide/issues) 提供 DSH 版本、插件版本、桌面或 Web、复现步骤和脱敏错误。感谢 Fish Heart 在生活状态和情绪管理方面提供的设计启发。

许可证为 [AGPL-3.0-only](LICENSE)。

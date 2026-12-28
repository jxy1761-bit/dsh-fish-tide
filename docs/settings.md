# DSH 原生设置索引

在设置中展开对应插件，修改后保存。这里的键名也可用于 cordis.patch.yml。空值表示未配置。密钥只显示是否已设置，不会由面板读回。数字范围包含两端。潮汐纯陪伴默认隐藏外部世界分组和专用字段。

## 潮汐 · 12 组，共 105 项

### 会话与权限（binding）

在目标会话发送 /tide_bind。纯陪伴和外部世界使用独立手账。更换模式不会清除宿主内已有的聊天历史。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 启用绑定 | binding.enabled | 开关 | 关 |
| 会话 ID | binding.owner_session | 文本 | 空 |
| 人格预设 ID | binding.persona_id | 文本 | 空 |
| 面板显示名 | binding.display_name | 文本 | 空 |
| 运行模式 | binding.mode | 选择 | 纯陪伴 |
| 将心境、作息与约定提供给模型 | binding.inject_context | 开关 | 关 |

### 外部世界（world）

先配置只读观测接口，再决定是否允许唤醒或同步作息。作息同步可能触发游戏动作。观看密钥与 MCP 操作密钥分开管理。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 启用外部世界接口 | world.enabled | 开关 | 关 |
| 服务地址 | world.base_url | 地址 | 空 |
| 观看密钥环境变量名 | world.api_key_env | 文本 | 空 |
| 观看密钥 | world.api_key | 密钥 | 空 |
| 状态路径 | world.state_path | 文本 | 空 |
| 通知路径 | world.notify_path | 文本 | 空 |
| 现状路径 | world.now_path | 文本 | v1/now |
| MCP 服务名 | world.mcp_server | 文本 | 空 |
| 有新增好友约定时只读核验好友名单 | world.roster | 开关 | 关 |
| 同步作息（需允许唤醒） | world.rest_sync | 开关 | 关 |
| 亲友标识 | world.social_kin | 文本 | 空 |
| 观测间隔（秒） | world.poll_seconds | 10 至 3600 | 60 |
| 允许唤醒消息进入会话 | world.wake_output | 开关 | 关 |
| 允许自动唤醒 | world.auto_wake | 开关 | 关 |
| 空闲时长（分钟） | world.idle_min | 1 至 1440 | 5 |
| 唤醒间隔（分钟） | world.gap_min | 0 至 1440 | 5 |
| 每日唤醒上限 | world.day_max | 1 至 1000 | 200 |

### 送达后分析（analysis）

启用后会把已完成的对话和相关约定交给分析模型。分析提供商与模型留空时沿用当前会话。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 开启送达后分析 | analysis.enabled | 开关 | 关 |
| 分析提供商 ID | analysis.provider | 文本 | 空 |
| 分析模型 ID | analysis.model | 文本 | 空 |
| 请求超时（秒） | analysis.analysis_timeout | 5 至 120 | 35 |
| 近文有效期（分钟） | analysis.context_minutes | 1 至 120 | 15 |
| 手动约定上限（0 不限） | analysis.manual_limit | 0 至 100 | 0 |
| 无截止日手动约定保留天数 | analysis.manual_days | 1 至 365 | 14 |
| 生成私人体会 | analysis.reflect_enabled | 开关 | 关 |
| 生成醒后梦境 | analysis.dream_enabled | 开关 | 关 |
| 允许潮笺联动与异议更正 | analysis.recall_enabled | 开关 | 关 |

### 心境参数（mood）

九项基准值的范围为 0 至 100。调整基准会影响以后的回落和新档案，保留当前状态。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 开心 | mood.base_joy | 0 至 100 | 55 |
| 压力 | mood.base_stress | 0 至 100 | 15 |
| 疲劳 | mood.base_fatigue | 0 至 100 | 28 |
| 社交 | mood.base_social | 0 至 100 | 48 |
| 依恋 | mood.base_attachment | 0 至 100 | 50 |
| 好奇 | mood.base_curiosity | 0 至 100 | 52 |
| 反思 | mood.base_reflection | 0 至 100 | 48 |
| 责任 | mood.base_duty | 0 至 100 | 50 |
| 亲近 | mood.base_intimacy | 0 至 100 | 50 |
| 情绪变化幅度（%） | mood.mood_scale | 0 至 200 | 100 |
| 压力半衰期（小时） | mood.stress_half | 1 至 168 | 5 |
| 开心半衰期（小时） | mood.joy_half | 1 至 168 | 18 |
| 每小时疲劳增加 | mood.fatigue_gain | 0 至 20 | 3 |
| 每小时疲劳恢复 | mood.fatigue_relief | 1 至 30 | 10 |
| 配对正向反馈（%） | mood.peer_effect | 0 至 100 | 25 |
| 受挫后反馈（%） | mood.peer_after_setback | 0 至 100 | 10 |
| 受挫影响时长（分钟） | mood.peer_setback_minutes | 0 至 1440 | 120 |
| 配对每小时累计上限（%） | mood.peer_hour_limit | 0 至 500 | 50 |

### 作息与自主休息（schedule）

使用北京时间，可跨午夜。固定作息留空即关闭。指定提供商和模型启用定时评估，留空使用就寝前疲劳规则。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 就寝时间 | schedule.bedtime | 时间 | 空 |
| 起床时间 | schedule.wake | 时间 | 空 |
| 聊天后保持清醒（分钟） | schedule.chat_minutes | 1 至 120 | 20 |
| 允许自主评估休息 | schedule.rest_enabled | 开关 | 关 |
| 评估间隔（分钟） | schedule.rest_interval | 10 至 180 | 30 |
| 作息与感受提供商 ID | schedule.rest_provider | 文本 | 空 |
| 作息与感受模型 ID | schedule.rest_model | 文本 | 空 |

### 主动联系（outreach）

仅在允许时段内评估。评估模型可决定保持沉默，实际回复由绑定会话生成。时段使用北京时间。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 允许主动联系 | outreach.contact | 开关 | 关 |
| 联系评估提供商 ID | outreach.contact_provider | 文本 | 空 |
| 联系评估模型 ID | outreach.contact_model | 文本 | 空 |
| 允许开始时间 | outreach.contact_start | 时间 | 空 |
| 允许结束时间 | outreach.contact_end | 时间 | 空 |
| 最小静默间隔（分钟） | outreach.contact_gap | 1 至 10080 | 60 |
| 每日次数上限 | outreach.contact_limit | 1 至 100 | 6 |
| 检查间隔（分钟） | outreach.contact_poll | 1 至 1440 | 5 |
| 来信有效期（小时） | outreach.max_idle_hours | 1 至 168 | 24 |

### 日记（diary）

可选。仅访问指定目录这一层的 YYYY-MM-DD.md，单篇最多 1 MiB。两种模式的目录与权限分开设置。仅供管理员阅读时，关闭手账工具和追加权限。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 允许读取日记 | diary.enabled | 开关 | 关 |
| 日记目录 | diary.folder | 文本 | 空 |
| 允许模型追加日记 | diary.write_enabled | 开关 | 关 |
| 外部世界专用日记目录 | diary.world_folder | 文本 | 空 |
| 外部世界允许读取日记 | diary.world_enabled | 开关 | 关 |
| 外部世界允许模型追加日记 | diary.world_write | 开关 | 关 |

### 计划架（plan）

目录可用绝对路径或相对 DSH_HOME 的路径。留空使用 fish-plans。计划按模式和会话分开存放。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 启用计划工具 | plan.enabled | 开关 | 关 |
| 计划目录 | plan.folder | 文本 | 空 |
| 外部世界启用计划工具 | plan.world_enabled | 开关 | 关 |
| 外部世界计划目录 | plan.world_folder | 文本 | 空 |

### 模型工具（tools）

在绑定会话中授权。预算工具只调整游戏内计划，不执行交易。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 允许模型查看手账 | tools.look | 开关 | 关 |
| 允许调整模拟预算 | tools.budget_tool_enabled | 开关 | 关 |

### 纪念日（calendar）

完整日期按年提醒，可留空。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 角色生日 | calendar.birthday | 日期 | 空 |
| 相识日期 | calendar.met | 日期 | 空 |

### 跨实例配对（pairing）

两端使用相同模式和配对令牌，分别填写节点 ID。日记、面板、共同留言和管理权限独立授权。直连限双方共享的随机令牌（至少 32 位），只连接可信实例。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 启用配对 | pairing.enabled | 开关 | 关 |
| 本机节点 ID | pairing.node_id | 文本 | 空 |
| 对端节点 ID | pairing.peer_node | 文本 | 空 |
| 对端地址 | pairing.peer_url | 地址 | 空 |
| 令牌环境变量名 | pairing.token_env | 文本 | 空 |
| 配对令牌 | pairing.token | 密钥 | 空 |
| 向对端分享本机面板 | pairing.panel_share | 开关 | 关 |
| 允许对端管理 | pairing.allow_manage | 开关 | 关 |
| 开启共同留言 | pairing.shared_notes | 开关 | 关 |
| 允许对端读取日记 | pairing.peer_diary | 开关 | 关 |
| 请求超时（秒） | pairing.timeout | 1 至 30 | 5 |
| 允许使用配对令牌直连 | pairing.direct | 开关 | 关 |
| 允许模型向对端留言 | pairing.send_notes | 开关 | 关 |
| 留存共同留言的送达凭据 | pairing.receipts | 开关 | 关 |
| 纯陪伴桥接库（相对 DSH_HOME，可留空） | pairing.companion_peer_database | 文本 | 空 |
| 外部世界桥接库（相对 DSH_HOME，可留空） | pairing.peer_database | 文本 | 空 |
| 桥接对话标识 | pairing.peer_session | 文本 | 空 |
| 可信转达工具全名（逗号分隔） | pairing.peer_send_tools | 文本 | 空 |
| 可信现场回报工具全名 | pairing.peer_report_tool | 文本 | 空 |
| 外部世界留存共同留言的送达凭据 | pairing.world_receipts | 开关 | 关 |

### 只读社区（community）

仅通过 /tide_read 读取允许的版面，不自动发帖。版面名使用逗号分隔或每行一个。

| 名称 | 键名 | 类型或范围 | 初始值 |
|---|---|---|---|
| 启用只读浏览 | community.enabled | 开关 | 关 |
| 社区适配器地址 | community.base_url | 地址 | 空 |
| 密钥环境变量名 | community.api_key_env | 文本 | 空 |
| 允许的版面 | community.boards | 列表 | 空列表 |

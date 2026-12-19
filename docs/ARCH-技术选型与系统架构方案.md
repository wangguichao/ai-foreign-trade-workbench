# AI 外贸工作台技术选型与系统架构方案

2026-12-19 · v0.2 · 已拍板基线 · 依据 [PRD v0.3](PRD-AI外贸工作台需求文档.md) §4–8 与 [六模块 GitHub 调研](RESEARCH-GitHub开源模块借鉴调研.md)

**已选方案 A。** TypeScript 全栈 Monorepo 采用模块化单体，API 与 Worker 独立运行，共用 PostgreSQL 事务边界。首个验收流程用一件模拟汽配商品，从原图、适配依据、双语草稿、人工确认走到模拟发布和回执查证。通过后按授权接入 WordPress 测试站、Facebook Page 和 X，再回查询盘来源。

2026-12-19 的五项决定见 §8，更新 [PRD](PRD-AI外贸工作台需求文档.md) §9 对应工程待决项。本文描述目标设计。当前仍为文档与离线原型，尚未运行应用栈、联调模型或渠道，PRD §2 的商家准入证据仍缺。

## 1　方案比较与取舍

A 采用 pnpm 工作区、Next.js 工作台、Node.js 上的 NestJS API 与独立 BullMQ Worker。PostgreSQL 负责事务、唯一约束和审计，Redis 承担调度、限流与短期缓存，私有 S3 兼容存储保管对象。按需加 Python FastAPI + rembg 进程。Better Auth、Vercel AI SDK 与 Gotenberg 仍为可选组件，版本与许可复核后再绑定。

B 保留 Next.js，主后端改 FastAPI + SQLAlchemy + Alembic，独立 Python Worker 用 Celery + Redis，OpenAPI 生成前端客户端。保留同样的 PostgreSQL、对象存储、渲染服务及业务约束，身份服务通过标准协议接入。视觉任务仍隔离资源。

| 维度 | A 统一 TypeScript | B Python 主后端 |
| --- | --- | --- |
| 开发速度 | 表单、渠道载荷、校验契约可共享，适合首期多页面和审批 | 提取和视觉试验更直接，需维护 OpenAPI 与前端同步 |
| AI 生态 | 结构化文案有 SDK，生图走模型适配器，本地分割可独立部署 | 模型推理、分割和批处理集中，需限制重任务抢占 API |
| 模块复用 | Postiz、Payload、BullMQ 等源码结构更接近，许可仍逐项核实 | rembg、LiteLLM 等集成路径短，社媒与任务适配需另写 |
| 维护成本 | 主流程一个类型系统，仍要管队列和可选 Python 运行时 | 熟悉 Python 的团队更易排查推理，跨语言契约需额外维护 |
| P1 到 P4 | 发布和审批可复用至单证，金额须显式使用十进制库 | Decimal 适合核算，仍需同等的幂等、审计与凭证模型 |

取样中 Postiz、Twenty、Medusa、Payload、Directus、BullMQ 和 Vercel AI SDK 的 GitHub 主语言均为 TypeScript。数据库和队列根据本项目需要选择，未据此推断各仓库共用相同技术栈。保留 B 作为比较记录。独立 PIM／ERP 只在商家已有系统能承接主流程时另评估，避免双写商品与审批。

## 2　四层职责与工程边界

| 层 | 借鉴或复用 | 本项目必须控制的边界 |
| --- | --- | --- |
| 可插拔导入与连接器 | Cogsend 的目标判定、SocialClaw 的参数校验、Mixpost 的排期，按账号声明能力 | 自研授权文件映射、单位、异常队列、独立凭据、目标识别和查证。连接器只返回观察结果 |
| AI 辅助与脱敏 | AI SDK 结构化输出、rembg 分割，后续可评估 LiteLLM | 自研用途与区域白名单、脱敏、证据对照、提示词版本和成本限制，模型只读获准数据 |
| 确定性核心领域 | PIM 属性族、CRM 对象关系和订单模块分工 | 自研行业规则、预检、人工确认、发布状态机、利润重算、四节点和资金核销，只有领域命令能推进状态 |
| 版本化凭证与审计库 | PostgreSQL 与私有对象存储，Gotenberg 渲染 | 自研不可变版本、来源关联、审批事件、导出清单和时间线。渲染器只消费已冻结的数据 |

```text
Web 工作台 ──→ /v1 API 网关（会话、作用域、动作、请求 ID）
授权表单／回调 ─→ 验签和去重入口 ──→ 领域命令 ←── 网关
                                   │
             P1 01 商品模板、02 营销发布、10 集成治理
             P2 03 线索、04 沟通、05 采购报价
             P3 06 生产单证、07 仓配售后
             P4 08 资金利润、09 合规规则
                                   ↓
   私有 S3 ←── 凭证服务 ←── PostgreSQL（版本、审批、尝试、审计、outbox）
                                   ↓
                       中继 → Redis / BullMQ
                                   ↓
                Worker（领取后回查领域状态与权限）
                ├─ 生成 → 脱敏网关 → 可选视觉进程／获准模型
                ├─ 排期、发布与核查 → WordPress／Facebook Page／X
                └─ 导出 → 离线资源 → Gotenberg → 私有 S3
      结果、回执与异常 ──→ 领域命令 → 追加事件及可查询状态
```

**拟议目录**（尚未创建）。模块只通过公开命令、查询和事件协作，禁止跨域直接写表。

```text
apps/
  web/                   工作台、原文对照、审批、核查队列
  api/                   会话、访问策略、接口、回调
  worker/                outbox 中继、排期、查证、生成、导出
packages/
  contracts/             /v1、事件、字段与渠道载荷定义
  domains/
    catalog/ marketing/ governance/       01 02 10
    leads/ communication/ quoting/        03 04 05（P2）
    orders/ fulfillment/                  06 07（P3）
    settlement/ compliance/               08 09（P4）
  connectors/            文件导入、WordPress、Meta、X
  ai/                    输入策略、提示词、结构与证据校验
  evidence/              版本链、对象引用、审计与导出
  persistence/           SQL 迁移、事务、行级策略、发件箱
  calculation/           十进制、单位、汇率与舍入策略
services/vision/         可选 Python 图像服务
```

## 3　PostgreSQL 数据蓝图（§5A.1–2）

**作用域。** 下表用 E 代表非空 (tenant_id, entity_id)，S 代表 (E, store_id, workspace)。workspace 限 B2B、B2C。U 表示唯一约束，I 表示查询索引。业务记录均带 created_by、created_at，服务身份也实名登记。内部不透明 ID 建议 UUID，外部 ID 用 text 保留前导零，时间用 timestamptz，接口 UTC ISO 8601，展示按店铺时区。

主体内共享记录以 E 建组合主键，店铺表以 S 建组合主键，引用同层对象用同范围组合外键，S 引用共享对象用 E 外键并检查可见授权。共享事实、包装、证书、图稿和禁词，售价、费用、履约承诺及可见内容独立存 S。岗位参与授权，避免同一商品因不同岗位重复建档。

**版本。** 可修订对象拆稳定头表与只追加版本表。版本表 U(作用域,version_id)、U(作用域,业务 ID,version_no)，保存 previous_version_id、change_reason，前序复合外键限定同一业务 ID。首版前序为空，续版锁头按 expected_version_id 比较，追加后切换 current_version_id，冲突返回 409。历史禁止改删，核验、撤销和更正均追加事件，当前状态是可重建投影。

| 记录与范围 | 关键列与约束 | 访问或联动 |
| --- | --- | --- |
| 身份与连接 | entities、stores 校验上下级。role_grants 用 U(S,user_id,role_id,action)，主体级另设 entity_grants。connector_accounts 用 U(S,channel,external_account_id)，账号内部 ID 在租户内唯一 | I(S,user_id,action)，保存授权范围、有效期、状态、凭据引用和最近校验时间。岗位有资料员、运营、负责人、管理员，分别维护事实、生成、确认和管理连接 |
| ProductMaster · E | products 头 U(E,sku)，product_versions 存 product_id、中英文名、规格、材质、基本与包装单位、units_per_pack、moq、moq_unit、lead_days、lead_basis、证书引用、共享禁词、pack_version_id | 已知换算和 MOQ 必须正，整件限整数。事实表按版本及字段路径存值、单位、source_ref、verification、verified_by、verified_at，缺项附原因与补证人 |
| IndustryPack · E | industry_pack_versions 用 U(E,pack_code,version_no)，含生效时间、schema、glossary、banned_terms、checks、prompts。product_extensions 用 U(E,product_version_id,pack_version_id) | extension_values 用 JSONB，按模板版本逻辑分区。补证任务 U(E,product_version_id,pack_version_id,field_key)，I(E,owner_id,due_at) |
| MediaAsset · E | media_versions 记录 asset_id、kind、sha256、object_ref、mime、byte_size、width_px、height_px。media_parents 逐一关联父版本，rights_reviews 追加范围、起止、license_ref、结论、审核人及时间 | I(E,sha256) 只查重，不继承授权。每版独立核验，取所有来源区域、渠道和有效期交集，左闭右开。店铺可见性另授权 |
| MarketingDraft · S | draft_versions 绑定 draft_id、product_version_id、pack_version_id、market、locale、campaign_id、owner_id、generation_id、model_ref、prompt_version、evidence_map。draft_assets 按序连素材版本 | I(S,product_version_id,owner_id)，每个片段指向已核实事实、原文位置与译文。换输入另建版本 |
| ChannelContentVersion · S | content_versions 的 content_version_id 即 version_id，保存 draft_version_id、商品、模板、图序与替代文本、channel、account_id、target_type、locale、payload、tracking_url、payload_hash | I(S,draft_version_id,channel)。同事务校验快照与草稿一致。preflight_reports、approval_events 以内容版本、账号、动作索引，当前有效审批由事件派生 |
| PublishAttempt · S | publish_attempts 保存 attempt_id、connector_account_id、target_key、content_version_id、action、approval_id、idempotency_key、request_hash、status、submitted_at、checked_at、retry_count | U(E,store_id,connector_account_id,target_key,content_version_id,action)，另 U(tenant_id,connector_account_id,idempotency_key)。I(status,next_check_at) 供受限调度器取到期项 |
| 调用与回执 · S | attempt_calls 用 U(S,attempt_id,seq)，记录阶段、时间、媒体引用、错误码、retry_after、receipt_ref。external_objects 按租户、账号、对象类型、external_post_id 唯一，保存可得 URL | 尝试与远端对象多对一，允许同一草稿转公开。回调 U(tenant_id,connector_account_id,event_id)。outbox 用 event_id 唯一，I(delivered_at,available_at) |
| AuditEvent · E，店铺动作附 S | audit_events 只追加 event_id、request_id、操作者、角色、动作、时间、对象、前后版本、结果、理由码和脱敏证据引用 | U(E,event_id)，I(E,object_id,occurred_at,event_id)，I(E,request_id)。拒绝和失败独立留痕，业务回滚不得抹去拒绝记录 |

数量、金额与汇率用 NUMERIC，接口十进制字符串，显式携带单位、币种、汇率方向、日期与来源。未知存 null，禁用浮点或以零填空。依据商家精度样本再定精度上限和舍入阶段。JSONB 仅放扩展值、规则定义、内容快照等可变结构，十进制扩展值按规范字符串解析为 NUMERIC 后计算。高频条件按模板和键建表达式索引，跨字段检索有实测需求再加 GIN。金额、隔离键、外键与状态不埋在 JSON 中。

**模板切换。** 字段定义含 key、label、type、unit、required_if、ai_policy、source_path、owner_role，条件只允许已定义键和市场、渠道的受限表达式。后台编译为校验和表单描述，禁止任意脚本。通用版核材质和件／箱，汽配版照录带前导零的 OE 号和有据车型年份，替换件核声明与品牌授权。五金家居展示尺寸时核表面处理及上下公差（mm），需安装时核说明。

切换时只复用同义、同型、同单位字段，保留旧分区和来源，换回重新核验。合并共享和当前模板禁词，逐项派缺件及期限。共享变更列出受影响草稿和负责人，使相关未执行确认立即失效，已发布快照保留。执行时按当前依赖版本再比对，避免异步通知滞后。

## 4　从原图到审批锁版（§5A.3、§5A.4）

内部 /v1 使用 JSON，文件用 multipart，响应含 request_id 和资源标识。列表按范围和游标分页。异步受理返回 202 与 GET /jobs/{id} 或尝试查询地址。错误返回 code、field、retryable、owner_role。越权 403，版本或幂等冲突 409，业务校验失败 422。

1. **建档与上传。** GET /industry-packs/{code}/versions/{version} 取定义，POST /products 或 /products/{id}/versions 条件写。POST /media 流式限长，服务端验文件签名、MIME、解码、静态帧和像素预算。首期 JPEG、PNG、WebP 每张至多 10 MiB，超限 413，非法或损坏 415。服务端计算 SHA-256，私有原件封存，副本去 EXIF。新图 pending_review，仅内部预览。POST /media/{version}/reviews 附授权证据，范围完整才可 approved，到期 expired。
2. **生成。** POST /drafts 分渠道排队。先过滤未授权字段，再查商家、用途、区域、供应商与素材授权。遮蔽联系人、面单、客户标识、成本和账号，无法可靠处理则停外发。可选本地抠图、裁切、换背景，禁止增配件、标识、认证或改变孔位，原图并排核对，派生图重新验权。提示词按版本只读 verified 且允许照录或翻译的事实，图中文字视为数据。模型无审批、发布和取密权限。
3. **比对与修订。** 每个渠道独立返回草稿、引用键、原文、译文、图序与 alt_text。结构校验后逐项比对数字、单位、适配范围、声明和来源，人工核实译文。失败保留前版与其他成功稿，缺项只在内部显示。POST /contents/{id}/versions 处理人工改稿和重生成。
4. **预检。** POST /contents/{version}/preflight 核标题、正文、SEO、图中文字、替代文本、链接、媒体和目标限制，保存 report_id、rule_version、checked_at 及逐项 code、path、severity、evidence_ref、owner、resolution。必填缺失、无依据承诺、禁词、侵权风险、译文未核、权属或范围不符、格式超限均阻断。汽配售后替换件须明确 Compatible 或 Replacement。非必需缺项省略并提示。
5. **确认。** POST /contents/{version}/approvals 由负责人看最终图文、市场、账号、目标、动作、追踪链接和报告后决定。服务端重算规范化摘要，覆盖上述内容、素材版本与顺序、规则及报告，记录确认人和时间。事实、模板、素材、文案、渠道、账号、链接变化必须另存新版并重检重批，撤权和过期立即阻断。审批只对指定版本与动作有效，未确认时有效审批为空。

## 5　发布、排期与结果未知时的恢复（§5A.4–5）

**受理。** POST /publish-attempts 要求 Idempotency-Key。先鉴权，target_key 采用账号内稳定目标标识，首次创建用持久化逻辑对象 ID，禁止空值和双击时随机换目标。request_hash 绑定作用域、账号、目标、动作、内容与摘要。审批 ID 是独立授权证据，每次执行均校验。相同键同摘要返回原尝试，异摘要 409。不同键撞业务唯一约束时同请求返回已有尝试，冲突返回 409。只读 GET /publish-attempts/{id} 展示回执、错误及下次核查时间。

**事务与消费。** 事务内锁定当前依赖、报告、授权和确认，复核后同时插入尝试、审计和 outbox 事件。排期按店铺时区确认后存 UTC 到期时间。中继投递 BullMQ 成功才标记投递，崩溃可重复投递，队列只含作用域和引用。按租户及账号限速，按 attempt_id 条件领取、租约与递增令牌防旧消费者回写。数据库扫描未决项弥补队列丢失，先查状态再决定命令。

**外部副作用。** 执行前重查角色、审批、依赖、素材期限、目标、令牌、配额与预算。先持久化调用序号和发送阶段，再在事务外请求，禁用写请求的通用自动重试。媒体逐件落账，按账号、版本、用途复用仍有效且已证实的媒体 ID。发帖另存响应和证据。写前标记后崩溃、租约丢失或写后未存回执均先查证，不假设平台支持幂等头。失去租约的旧进程须停发，未排除在途请求前禁止并发补发。

| 状态 | 触发与恢复动作 |
| --- | --- |
| pending_receipt | 已占位待发、在途、超时或不明。区分未调用和可能已调用。后者按账号、时间窗、外部 ID／版本、摘要及链接查询，记录 checked_at、next_check_at 和依据。无读权、无结果或多匹配均转运营核查，禁止重发及同时走人工包 |
| succeeded | 核对账号、对象、动作、外部 ID 与状态凭证。回调先验签再去重，迟到失败不得反转成功。远端 draft 只算草稿推送成功 |
| failed | 明确失败或已证实未创建，记录脱敏原因。仅可恢复的错误按 Retry-After、退避与上限复验后沿原键补试，建议最多两次。超限转人工。修改内容须新版本、新确认、新键 |
| draft_fallback | 确知未发出或遭拒且缺授权、配额或预算时保留草稿。恢复需重新确认并在原尝试追加调用和审批关联。转人工须另批导出，冻结原发送计划，避免双发 |

**渠道契约。** 按 PRD §5A.5 的文档基线定义 authorize、refresh、upload、submit、lookup、verifyCallback 能力，逐账号标记可用项。缺少查证能力就人工核查。下表为拟议映射，接入前按当期官方规范和实授权限复核。

| 输出 | 操作与可证明的结果 |
| --- | --- |
| WordPress | 校验 HTTPS 白名单和目标能力，独立低权限 Application Password。先 /wp-json/wp/v2/media，再 posts 或 pages，正文含净化规格表、图库和 CTA。仅写已注册可写 SEO 字段。WooCommerce 单独核钥匙权限与 SKU 映射，走 /wp-json/wc/v3/products，禁改未批价格库存。回读 ID、状态和链接。草稿转公开另批，同 ID 更新前核远端修改时间，冲突转人工 |
| Facebook Page | 固定已核 Graph 版本，仅用所选主页的 Page Token，核应用及人员权限。文字链接走 /feed，单图说明走 /photos，二选一。区分媒体与帖子 ID，留可得永久链接 |
| X | 商家应用 OAuth 2.0 + PKCE S256，核 state、回调和读写、媒体、刷新范围。先取媒体 ID 再 POST /2/tweets，留 data.id。按 PRD 标准帖加权 280，网址按 23，首期最多 4 张静态图，实际限制取更低，超限交回修改。无预算禁充值或换号 |
| Facebook 群组／个人号 | 只导出含图片、文本、规则提示、追踪链接与版本清单的 ZIP，禁止托管 Cookie 或模拟发帖 |
| 目录册 | 已确认封面、章节、规格表及联系入口生成 PDF 草稿和版本清单。渲染隔离网络，禁止任意外部资源，留模板版本与文件摘要 |
| 开发信 | 仅单封主题、称谓、正文、签名和 CTA 草稿，未知称谓由人工补齐，禁止自动群发 |

POST /contents/{version}/exports 复用全部内容、权属、未决发送和权限检查，按目标范围与动作另验审批，生成短时下载引用。下载时再鉴权，记录导出清单与结果。人工发布另附链接或凭证，下载不代表发布。

## 6　归因、隔离与审计（§5A.6–7）

**来源。** campaigns 用 U(E,utm_campaign)，构建内容前预分配版本 ID。公开随机标识分别映射稳定 product_id 和 content_version_id。tracking_url 仅取白名单 HTTPS 页面，统一编码，保留无冲突查询参数，拒绝重复键与敏感值。参数小写，值限小写英数字、下划线、短横线。utm_source 与 utm_medium 仅允许 wordpress/site、x/social、facebook_page/social、facebook_group/social、facebook_profile/social、catalogue/pdf、email/email。

授权表单由连接确定范围，保存 source_event_id、occurred_at、五参数及脱敏原始依据。source_events 用 U(E,source_connection_id,source_event_id)。按内容版反查商品、活动、渠道、店铺、发布回执或对应交付凭证，一致才关联 P2 询盘。缺参、伪造、冲突或未证实来源留待核实。点击不能证明买家或成交。

**纵深隔离。** 入口按会话确定租户，逐次验证主体、店铺、工作区、岗位和动作，默认拒绝。事务内设本地作用域，普通应用与 Worker 数据库角色不得绕过行级安全，连接复用时禁止残留上下文。列表、搜索、缓存键、附件、队列、导出和审计查询沿用同一策略，禁止信任前端传入范围。对象桶私有，下载代理逐次核权，越权 403 并记录最小拒绝摘要。

**凭据。** 业务表只放密钥引用。独立凭据服务用 KMS 封装按租户、账号隔离的数据密钥，密文关联作用域与版本，只有对应连接器按需短时解密。刷新按账号互斥，轮换按版本条件写，撤销使缓存和待发任务失效。已知到期前建议 7 天提醒，未知定期复核。令牌不得进客户端、日志、异常、队列或模型。模型输出视为待核数据，按商家约定执行保留、清除与留证。

**全量动作审计。** 成功、失败、拒绝及撤销均记脱敏摘要。覆盖登录、权限及角色变化、受限读取、下载与审计访问，导入、去重、核实、模板和补证，上传拒绝、权属、脱敏、外发判断、生成费用及改稿，预检、审批复位、排队、发送、超时、核查、重试、降级、导出与人工凭证，连接续期、预算、归因冲突、保留及清除。敏感载荷与审计摘要分储。按渠道观测生成耗时、排队时间、回执延迟、未决数、降级率、拒绝原因与单稿费用，预算、保留周期、容量、延迟与恢复目标待样本测量。

## 7　跨阶段兼容与验收

P1 固定 product_id、product_version_id、content_version_id、tracking_url、entity_id、workspace、store_id、campaign_id、attempt_id 和 audit_events 关联。事件信封含 event_id、event_type、schema_version、occurred_at、request_id、作用域、aggregate_id、version_id 与 evidence_ref。跨进程仅传标识，消费者按权限回查，按 (consumer,event_id) 去重并与本地写同事务提交。先增加可选字段或新表，遇不兼容变更并行保留旧事件读取与回填校验，禁止改写旧凭证。目标是逐步扩展，不能在没有真实数据和联调前承诺零重构。

| 阶段与事件示例 | 增量表和接入路径 | 进入下一阶段的证据 |
| --- | --- | --- |
| P1 · ContentApproved、PublishSucceeded、SourceReceived | 01、02、10 先贯通版本、授权、审计与来源。回执只记录已核结果 | 授权测试站从询盘反查确认版、图权和原文。同品切两模板保留旧值、补证及失效确认。双击仅一对象，超时无重复，撤权停发，跨店读与导出拒绝并留痕 |
| P2 · InquiryLinked、QuoteConfirmed | 03、04 用来源事件挂 leads、parties、party_roles、messages，疑似同名人工核实，三主体差异只触发核实。05 加 quote_versions、cost_lines、change_requests，关联原话、供应商回价、单位和承担方 | §6 A 模拟订单 1,000 件，预计收入人民币 70,000 元，成本 61,000 元，贡献利润率 12.86%。15% 底线用 61,000 ÷ 0.85 ÷ 7 ÷ 1,000 向上取到美分为 USD 10.26／件。缺运费停算，客户书面确认前不更新生产 |
| P3 · HandoverConfirmed、StockMoved | 06 据确认报价加 orders、document_versions、milestones，绑定样品、图稿、验收和 PI／CI／PL。07 加 batches、custody_events、stock_moves、claims，按批次、箱、节点、原始行去重 | §6 B 发货、交接、签收、上架分别存证。在途、待上架、可售、冻结、退件待检分账。1,000 件首上 960 件，24 件待检，16 件需核实短少。确认后申请人民币 800 元，获批 600 元仍待到账 |
| P4 · PaymentAllocated、ReviewRequired | 08 加 bank_entries、allocations、fx_rates、fee_allocations，09 加 rule_versions、review_tasks，10 开放经授权导入和事件 | 每笔同币分配总额加未分配额等于可分配额。实际到账人民币 600 元后短少净差 200 元，待检另跟。按 §7 五类场景导出受限凭证与复核任务 |

贡献利润为净收入减归属本单变动成本，已扣费用不得重复扣，零净收入利润率无定义。交易币、结算币、人民币折算分别留依据，记录费用归属与入账期，区分预计、出账与实收。规则按地区、品类、渠道、主体、生效区间及来源版本判断，覆盖 9810、GPSR、低值小包、素材授权和拒付。分类未知暂停确定税额。定价、交期、收款账户变更、退款、发货放行、报关及税务申报必须由有权人确认，外部账号变更须独立渠道核实，禁止自动改写。对外消息须负责人确认。

技术验收与商家验证分开。先记录汽配商家各渠道改稿时间、阻断与来源缺口，再用五金家居样本验证复用。按有效回复、样品请求、试单与贡献利润观察结果。P2 重投入前按 §2、§5 复核重复问题、下一单复用与付费证据，成熟工具配置能闭环时优先集成。

## 8　2026-12-19 已确认的五项工程决策

| 决策 | 执行范围 | 验收与边界 |
| --- | --- | --- |
| 1 · 方案 A | pnpm 管理 TypeScript Monorepo，Next.js Web、NestJS API、BullMQ Worker、PostgreSQL、Redis、私有 S3/MinIO | Web 与服务共享契约。PostgreSQL 保存业务状态，队列只负责投递 |
| 2 · 首个脚手架 | 完成 Web + API + Worker、PostgreSQL 迁移、商品与行业模板、模拟生成与模拟发布查证 | 同步绑定 [五项门禁](COMMAND-PLAYBOOK.md) `lint`、`typecheck`、`test`、`build`、`formula-test`。随后接入真实 WordPress、Facebook Page、X，逐渠道核权 |
| 3 · OpenAI 官方优先 | 文案与结构化输出选官方文本模型。高精度编辑、复杂布局优先 Sunburst，快速迭代生成优先 Flare | 仅在批准外发范围、预算及可用凭据均满足后启用。缺任一条件默认离线模拟 |
| 4 · Git 与公开同步 | 已授权首次本地基线提交和在 [wangguichao](https://github.com/wangguichao) 下创建公开 GitHub 仓库并首次同步 | 本轮止于本地提交。最终审核人逐文件确认隐私、密钥与发布范围后，下一步建仓同步，再启动脚手架。后续推送及生产接入按各自授权执行 |
| 5 · 开发机 Docker Compose 环境 | 用脱敏样本分容器运行方案 A。部署前按用户授权暂停开发机上其他运行中的 Docker 项目，仅保留本项目运行 | 部署时记录原运行清单，保留容器和数据卷。使用独立持久卷、备份与恢复验证。当前不操作环境，外部回调和生产库另行授权 |

### 模型配置与离线验收

服务端由环境变量读取供应商端点 `OPENAI_BASE_URL`、文本模型 `OPENAI_TEXT_MODEL`、默认图像模型 `OPENAI_IMAGE_MODEL=gpt-image-2.5-sunburst` 和快速生成模型 `OPENAI_IMAGE_FAST_MODEL=gpt-image-2.5-flare`。模型 ID 依据 [OpenAI 图像指南](https://developers.openai.com/api/docs/guides/image-generation)，接入前核实账号可用性。端点需通过许可清单校验，密钥由部署环境单独注入。不得自动改用其他端点或模型。

在无密钥或未授权外发的环境中，用固定样本生成标明模拟的双语草稿、预览图与事实引用，确认前拒绝模拟发送。确认后重复提交只产生一个模拟对象。模拟写入后超时，应先进入待查证，再按原尝试查回同一回执。修改商品或模板须重批。全过程可离线复现，不能据此判定真实渠道发布或模型效果已通过。

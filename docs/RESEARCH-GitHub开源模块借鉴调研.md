# GitHub 开源与公开源码项目分模块借鉴调研

2026-12-19（北京时间） · 对应 [PRD v0.3](PRD-AI外贸工作台需求文档.md) §5、§5A、§8 · [架构基线 v0.2](ARCH-技术选型与系统架构方案.md)

**建议先借用五个边界清晰的组件。** Better Auth 处理登录，BullMQ 调度任务，Vercel AI SDK 组织结构化输出，rembg 提供可选本地抠图，Gotenberg 渲染目录。方案 A 优先借鉴 Cogsend 的发布目标判定与 SocialClaw 的设置校验，自建渠道连接器。商品事实、权属、审批、外部回执与后续财务凭证留在同一领域模型，避免在多个平台重复维护授权和版本。

本轮仅核验公开仓库元数据与代码结构，尚未安装运行。授权合规由业务方统筹处理。BullMQ 已选入方案 A，其余采用方式仍为建议，未将候选代码引入项目，未下载权重或接入平台。公开可读范围含附加条款与商业目录，不能一概视为可自由分发。采用前按 §8 冻结版本和实际目录，核对依赖、模型权重、修改、部署、托管和分发方式及履约责任。

## 取数与判读

六组原有 23 库，本次扩充模块 1 的 10 库，共 33 库。模块 1 全部 13 库重新取数，其他模块保留同日首轮记录。按组用本机 GitHub CLI 发起只读 GET。各行仓库链接显示完整 URL，Stars 为取数时 stargazers_count，语言为 GitHub 主语言，Push 取 pushed_at，模块 1 保留 UTC 时分秒，其余列 UTC 日期（任意分支推送可能改变该值）。仅 parcelvoy/platform 为 archived=true。推送与星数只作维护线索，不能证明稳定性、效果或接口权限。

```powershell
$repo = 'gitroomhq/postiz-app'
$meta = gh api "repos/$repo" | ConvertFrom-Json
gh api "repos/$repo/git/trees/$($meta.default_branch)?recursive=1" --jq '.truncated'
gh api "repos/$repo/contents/libraries/nestjs-libraries/src/integrations/social/x.provider.ts" -H 'Accept: application/vnd.github.raw+json'
```

逐库检查默认分支树并抽读下列源码入口，链接指向可变分支，未锁定依赖版本。Twenty 树返回 truncated=true，仅使用返回树已见路径和成功读取的文件。SPDX 列直录 license.spdx_id，NOASSERTION 表示自动识别未给出确定结果，同行另列实读根许可。本次增补按默认分支递归树返回的 SHA 用 `contents/{path}?ref={sha}` 读取根许可全文和源码，模块 1 均为 truncated=false。采集明细、树 SHA 与命令见交接盘点。

## 1　海外内容发布、社媒排期与营销自动化 · P1 域 02、10；P2 域 03、04

**方案 A 优先参考 Cogsend 和 SocialClaw。** 同一份商品草稿先按渠道生成不同版本，再按账号确认。举例说，WordPress 只获准写草稿、Facebook Page 发布成功、X 超时，应分开显示三种结果。运营只能查证 X 的原尝试，不能一键重发整组。

| 路线 | 适合参考的设计 | 方案 A 取舍 |
| --- | --- | --- |
| 全功能社媒平台 · Postiz / Mixpost / TryPost（AGPL） | Postiz 按平台拆 provider，Mixpost 按账号处理限流，TryPost 让 REST 与 MCP 共用创建动作 | 参考职责划分，自研 NestJS 命令与账号作业。审批只交给有权人员，AI 不能通过工具直接发布。不移植整个平台 |
| 轻量适配层 · Postiz-cheap / Cogsend / SocialClaw / Chronex（MIT，JS/TS） | 首选 Cogsend 的 `publish-plan.ts`、`providers/facebook.ts`、`providers/x.ts` 和 SocialClaw 的 `publish-settings.mjs`。另看 Postiz-cheap 的配置表和 Chronex 的排期扫描 | 共享包定义能力和允许参数，API 预检并冻结版本，BullMQ Worker 逐目标执行。平台规则另按官方文档维护，数据库记录每次调用与回执 |
| 营销自动化 · Mautic / Parcelvoy | Mautic 按线索事件重排触达，Parcelvoy 将订阅查询与分批投递分开 | 留到 Phase 2 评估。按来源记录同意范围、退订和频次，执行前复核。Phase 1 开发信只出单封草稿 |

将授权、刷新、媒体上传、写帖、查询和验签拆为能力。以账号为单位串行续期，凭据失效就停队，排期到点重新检查。媒体和发帖分别落账。源码抽读无法证明端到端幂等。写入结果未知时只查证，缺查询权限或多匹配交人工核查。

### 社媒发布与排期

| 仓库与主语言 | Stars | Push（UTC） | SPDX 与许可说明 | 源码入口与借鉴点 | 建议方式 |
| --- | ---: | --- | --- | --- | --- |
| [https://github.com/gitroomhq/postiz-app](https://github.com/gitroomhq/postiz-app) · TypeScript | 44129 | 2026-12-18T07:56:57Z | [AGPL-3.0](https://github.com/gitroomhq/postiz-app/blob/main/LICENSE) | [`libraries/nestjs-libraries/src/integrations/social/x.provider.ts`](https://github.com/gitroomhq/postiz-app/blob/main/libraries/nestjs-libraries/src/integrations/social/x.provider.ts)。X provider 中的 refresh-token 分支、uploadMediaEntries 与 social.abstract.ts 可拆出统一适配器。对照同目录 wordpress、facebook 实现，另建回执核对。 | 源码架构借鉴 |
| [https://github.com/inovector/mixpost](https://github.com/inovector/mixpost) · Vue | 4038 | 2026-12-18T13:06:57Z | [AGPL-3.0](https://github.com/inovector/mixpost/blob/main/LICENSE.md) | [`src/Jobs/AccountPublishPostJob.php`](https://github.com/inovector/mixpost/blob/main/src/Jobs/AccountPublishPostJob.php)。前端 Vue，后端 PHP。RunScheduledPosts 按排期触发，账号作业有 retryAfter 延后入口，另见 RefreshesAccessToken。只让已知可重试的拒绝进入延后分支。 | 源码架构借鉴 |
| [https://github.com/trypostit/trypost](https://github.com/trypostit/trypost) · PHP | 1705 | 2026-12-18T22:32:44Z | [AGPL-3.0](https://github.com/trypostit/trypost/blob/main/LICENSE.md) | [`app/Jobs/PublishToSocialPlatform.php`](https://github.com/trypostit/trypost/blob/main/app/Jobs/PublishToSocialPlatform.php)、[`app/Mcp/Tools/Post/CreatePostTool.php`](https://github.com/trypostit/trypost/blob/main/app/Mcp/Tools/Post/CreatePostTool.php)、[`app/Http/Controllers/Api/PostController.php`](https://github.com/trypostit/trypost/blob/main/app/Http/Controllers/Api/PostController.php)。团队 REST API 与 MCP 创建工具调用 CreatePosts。发布作业包含权限范围检查、令牌刷新及结果记录。让不同入口共用一套版本与审批检查。 | 借鉴命令边界 |
| [https://github.com/cogsend/cogsend](https://github.com/cogsend/cogsend) · TypeScript | 320 | 2026-12-14T01:59:21Z | [MIT](https://github.com/cogsend/cogsend/blob/main/LICENSE) | [`src/lib/server/publish-plan.ts`](https://github.com/cogsend/cogsend/blob/main/src/lib/server/publish-plan.ts)、[`src/lib/server/providers/facebook.ts`](https://github.com/cogsend/cogsend/blob/main/src/lib/server/providers/facebook.ts)、[`src/lib/server/providers/x.ts`](https://github.com/cogsend/cogsend/blob/main/src/lib/server/providers/x.ts)。pickTargetWinner、classifyConnections 处理同稿多目标和在途冲突。Facebook 区分主页验证、上传与 feed，X 分离授权交换和身份验证。按目标锁定已确认版本，补查证与审计。 | 优先参考 TypeScript 适配器 |
| [https://github.com/ndesv21/socialclaw](https://github.com/ndesv21/socialclaw) · JavaScript | 118 | 2026-10-12T14:41:21Z | [MIT](https://github.com/ndesv21/socialclaw/blob/main/LICENSE) | [`src/lib/providers.mjs`](https://github.com/ndesv21/socialclaw/blob/main/src/lib/providers.mjs)、[`src/lib/publish-settings.mjs`](https://github.com/ndesv21/socialclaw/blob/main/src/lib/publish-settings.mjs)。统一 X、Facebook Page、LinkedIn 与 WordPress 的渠道标识。WordPress 区分 post/page 和草稿、公开等状态。移入类型化预检，禁用静默裁剪和默认公开。 | 优先参考设置校验 |
| [https://github.com/SamurAIGPT/postiz-cheap](https://github.com/SamurAIGPT/postiz-cheap) · JavaScript | 1472 | 2026-12-14T04:52:46Z | [MIT](https://github.com/SamurAIGPT/postiz-cheap/blob/main/LICENSE) | [`src/lib/integrations/social-manager.js`](https://github.com/SamurAIGPT/postiz-cheap/blob/main/src/lib/integrations/social-manager.js)、[`src/app/api/posts/route.js`](https://github.com/SamurAIGPT/postiz-cheap/blob/main/src/app/api/posts/route.js)、[`src/app/api/ai/generate/route.js`](https://github.com/SamurAIGPT/postiz-cheap/blob/main/src/app/api/ai/generate/route.js)。PLATFORMS_CONFIG 声明媒体类型等限制，buildSystemPrompt 按渠道和语气组稿。GET 路由包含到期处理和 MuAPI 调用，不沿用读请求触发发布的设计。 | 仅借鉴配置和写帖参数 |
| [https://github.com/prncexe/chronex](https://github.com/prncexe/chronex) · TypeScript | 28 | 2026-05-27T09:30:31Z | [MIT](https://github.com/prncexe/chronex/blob/main/LICENSE) | [`apps/chronex-worker/src/index.ts`](https://github.com/prncexe/chronex/blob/main/apps/chronex-worker/src/index.ts)、[`apps/chronex-client/src/lib/oauthMapper/connect.ts`](https://github.com/prncexe/chronex/blob/main/apps/chronex-client/src/lib/oauthMapper/connect.ts)、[`apps/chronex-client/src/components/fileUpload.tsx`](https://github.com/prncexe/chronex/blob/main/apps/chronex-client/src/components/fileUpload.tsx)。客户端分开 OAuth 入口和 B2 上传，Worker 定时扫描近期任务并延迟入队。参考分工，在本项目用事务发件箱和 BullMQ 实现，另防重复领取。 | 5 月后未见推送，设计参考 |
| [https://github.com/wanghaisheng/easy-uploader](https://github.com/wanghaisheng/easy-uploader) · Python | 387 | 2026-05-13T05:04:37Z | [MIT](https://github.com/wanghaisheng/easy-uploader/blob/master/LICENSE) | [`examples/batch_files_in_excel_youtube.py`](https://github.com/wanghaisheng/easy-uploader/blob/master/examples/batch_files_in_excel_youtube.py)、[`upgenius/youtube/youtube_upload.py`](https://github.com/wanghaisheng/easy-uploader/blob/master/upgenius/youtube/youtube_upload.py)。批量核对表格、视频和缩略图，上传器使用 Playwright 操作页面。无头浏览器自动发帖存在账号风控，不托管会话，不绕过官方 API。 | 5 月后未见推送，仅借鉴导入预检 |

### 线索培育与邮件触达

| 仓库与主语言 | Stars | Push（UTC） | SPDX 与许可说明 | 源码入口与借鉴点 | 建议方式 |
| --- | ---: | --- | --- | --- | --- |
| [https://github.com/mautic/mautic](https://github.com/mautic/mautic) · PHP | 11252 | 2026-12-17T22:01:08Z | [NOASSERTION](https://github.com/mautic/mautic/blob/8.x/LICENSE.txt)，根许可声明 GPL v3 或更高，另列第三方作品 | [`app/bundles/CampaignBundle/Executioner/ScheduledExecutioner.php`](https://github.com/mautic/mautic/blob/8.x/app/bundles/CampaignBundle/Executioner/ScheduledExecutioner.php)、[`app/bundles/EmailBundle/Model/SendEmailToContact.php`](https://github.com/mautic/mautic/blob/8.x/app/bundles/EmailBundle/Model/SendEmailToContact.php)。ScheduledExecutioner 重新校验计划并调整执行时间，SendEmailToContact 单独处理联系人及发送失败。参考按线索保留触达依据和失败原因。 | Phase 2 评估集成 |
| [https://github.com/parcelvoy/platform](https://github.com/parcelvoy/platform) · TypeScript | 539 | 2025-09-04T15:42:24Z | [MIT](https://github.com/parcelvoy/platform/blob/main/LICENSE.txt) | [`apps/platform/src/campaigns/CampaignEnqueueSendsJob.ts`](https://github.com/parcelvoy/platform/blob/main/apps/platform/src/campaigns/CampaignEnqueueSendsJob.ts)、[`apps/platform/src/subscriptions/SubscriptionService.ts`](https://github.com/parcelvoy/platform/blob/main/apps/platform/src/subscriptions/SubscriptionService.ts)。活动任务加锁、按批分发，订阅服务按用户查状态。借鉴触达前复核订阅，退订后拦截尚未执行的任务。 | 已归档，仅作历史设计参考 |

### 电商 SEO 与内容工作流

| 仓库与主语言 | Stars | Push（UTC） | SPDX 与许可说明 | 源码入口与借鉴点 | 建议方式 |
| --- | ---: | --- | --- | --- | --- |
| [https://github.com/nexscope-ai/eCommerce-Skills](https://github.com/nexscope-ai/eCommerce-Skills) · Python | 1736 | 2026-12-04T08:12:58Z | [MIT](https://github.com/nexscope-ai/eCommerce-Skills/blob/main/LICENSE) | [`etsy-seo/scripts/analyzer.py`](https://github.com/nexscope-ai/eCommerce-Skills/blob/main/etsy-seo/scripts/analyzer.py)。Etsy 分析脚本分开检查标题、标签和描述，汇总改稿建议。优先用于设计按字段返回的 SEO 提示，评分不作为平台排名证据。 | 优先参考规则拆分 |
| [https://github.com/YuriCrystal/n8n-marketing-flows](https://github.com/YuriCrystal/n8n-marketing-flows) · 未识别（null） | 188 | 2026-06-27T16:53:22Z | [MIT](https://github.com/YuriCrystal/n8n-marketing-flows/blob/main/LICENSE) | [`templates/59-seo-rewrite.local-ollama.json`](https://github.com/YuriCrystal/n8n-marketing-flows/blob/main/templates/59-seo-rewrite.local-ollama.json)。JSON 模板从手动输入到本地 Ollama 请求和结果整理。仅作流程对照，不能据模板名推定 SEO 效果。 | 不引入运行时 |
| [https://github.com/n8n-io/n8n](https://github.com/n8n-io/n8n) · TypeScript | 214623 | 2026-12-19T05:44:11Z | [NOASSERTION](https://github.com/n8n-io/n8n/blob/master/LICENSE.md)，Sustainable Use，.ee 文件或目录及非 master 分支另有限制 | [`packages/nodes-base/nodes/Wordpress/Wordpress.node.ts`](https://github.com/n8n-io/n8n/blob/master/packages/nodes-base/nodes/Wordpress/Wordpress.node.ts)。Wordpress 节点区分创建、更新与查询，另有 Facebook、Twitter 节点。参考操作参数映射，保留业务审批与调度唯一入口。 | 不建议整库引入 |

## 2　商品主数据与行业模板 · P1 域 01

先用受限字段定义生成 JSON Schema 与表单，服务端按同版规则验证。按字段、语言、版本绑定原文证据。独立 PIM 适合已有属性治理团队的商家，需建立同步、主键映射和冲突队列。首期统一应用更容易让模板切换与审批失效同事务完成。

| 仓库与主语言 | Stars | Push（UTC） | SPDX 与许可说明 | 源码入口与借鉴点 | 建议方式 |
| --- | ---: | --- | --- | --- | --- |
| [https://github.com/payloadcms/payload](https://github.com/payloadcms/payload) · TypeScript | 46332 | 2026-12-19 | [MIT](https://github.com/payloadcms/payload/blob/main/LICENSE.md) | [`packages/payload/src/fields/config/types.ts`](https://github.com/payloadcms/payload/blob/main/packages/payload/src/fields/config/types.ts)。字段类型含 localized、jsonSchema 等配置，联读 packages/payload/src/versions 与 uploads。借字段元数据驱动表单，版本与权属另存。 | 源码架构借鉴 |
| [https://github.com/directus/directus](https://github.com/directus/directus) · TypeScript | 39013 | 2026-12-19 | [NOASSERTION](https://github.com/directus/directus/blob/main/license)，Monospace Sustainable Core License 1.0（自称 MSCL-1.0-GPL） | [`api/src/services/versions.ts`](https://github.com/directus/directus/blob/main/api/src/services/versions.ts)。VersionsService 的 verifyHash、getVersionSaves 配合 fields.ts、translations.ts 思路，给修订加冲突提示，避免动态改业务表。 | 源码架构借鉴 |
| [https://github.com/unopim/unopim](https://github.com/unopim/unopim) · PHP | 11274 | 2026-12-18 | [MIT](https://github.com/unopim/unopim/blob/3.x/LICENSE) | [`packages/Webkul/Attribute/src/Models/AttributeFamily.php`](https://github.com/unopim/unopim/blob/3.x/packages/Webkul/Attribute/src/Models/AttributeFamily.php)。PHP 属性族 customAttributesByGroup 与按 localeCode 汇总入口，适合组织行业分组和双语标签。 | 源码架构借鉴 |
| [https://github.com/akeneo/pim-community-dev](https://github.com/akeneo/pim-community-dev) · PHP | 1055 | 2026-11-29 | [NOASSERTION](https://github.com/akeneo/pim-community-dev/blob/main/LICENCE.txt)，Open Software License 3.0（OSL-3.0） | [`src/Akeneo/Pim/Structure/Component/Model/Family.php`](https://github.com/akeneo/pim-community-dev/blob/main/src/Akeneo/Pim/Structure/Component/Model/Family.php)。Family 维护 AttributeRequirement，按产品族组织必填项。借完整度检查，避免独立同步商品和两套审批。 | 不建议整库引入 |
| [https://github.com/pimcore/pimcore](https://github.com/pimcore/pimcore) · PHP | 3900 | 2026-12-18 | [NOASSERTION](https://github.com/pimcore/pimcore/blob/2026.x/LICENSE.md)，Pimcore Open Core License（POCL） | [`models/DataObject/Localizedfield.php`](https://github.com/pimcore/pimcore/blob/2026.x/models/DataObject/Localizedfield.php)。Localizedfield 提供回退开关，结合 models/Asset.php、Version.php 参考多语和资产版本。关键译文禁用静默回退。 | 不建议整库引入 |

## 3　AI 工作流、模型网关与商品图 · P1 域 02

先本地去元数据、检查遮蔽、提取前景，合成背景时锁定商品像素并核对原图。模型只取获准的已核实字段，结构化返回每个渠道的片段、事实键和译文。引用缺失、实物失真或权属待核即拦截。SDK 校验结构无法证明事实正确。

| 仓库与主语言 | Stars | Push（UTC） | SPDX 与许可说明 | 源码入口与借鉴点 | 建议方式 |
| --- | ---: | --- | --- | --- | --- |
| [https://github.com/langgenius/dify](https://github.com/langgenius/dify) · Python | 163318 | 2026-12-19 | [NOASSERTION](https://github.com/langgenius/dify/blob/main/LICENSE)，修改版 Apache 2.0，含多租户及标识条件 | [`api/core/workflow/llm_node.py`](https://github.com/langgenius/dify/blob/main/api/core/workflow/llm_node.py)。DifyLLMNode 扩展基础 LLMNode。借工作流节点入参和输出分工，先把提示词版本与外发授权放本地。 | 不建议整库引入 |
| [https://github.com/vercel/ai](https://github.com/vercel/ai) · TypeScript | 28642 | 2026-12-18 | [NOASSERTION](https://github.com/vercel/ai/blob/main/LICENSE)，Apache-2.0 | [`packages/ai/src/generate-text/output.ts`](https://github.com/vercel/ai/blob/main/packages/ai/src/generate-text/output.ts)。generate-text/output.ts 定义 object、array 输出，配 packages/provider 抽象。为每种渠道定义返回结构，再校验来源键。 | 直接依赖 SDK/服务 |
| [https://github.com/BerriAI/litellm](https://github.com/BerriAI/litellm) · Python | 65307 | 2026-12-19 | [NOASSERTION](https://github.com/BerriAI/litellm/blob/main/LICENSE)，MIT，litellm/enterprise/ 另计 | [`litellm/router.py`](https://github.com/BerriAI/litellm/blob/main/litellm/router.py)。router.py 将选择与故障处理委托 RouterCore，另见 litellm/proxy/guardrails。多供应商时评估独立代理，禁止跨授权自动回退。 | 源码架构借鉴 |
| [https://github.com/ZhengPeng7/BiRefNet](https://github.com/ZhengPeng7/BiRefNet) · Python | 4548 | 2026-12-15 | [MIT](https://github.com/ZhengPeng7/BiRefNet/blob/main/LICENSE) | [`models/birefnet.py`](https://github.com/ZhengPeng7/BiRefNet/blob/main/models/birefnet.py)。BiRefNet 和 Decoder 是前景分割模型入口。仅列为遮罩质量对照，另核权重、算力与孔位保真，不承担场景生图。 | 源码架构借鉴 |
| [https://github.com/danielgatis/rembg](https://github.com/danielgatis/rembg) · Python | 26268 | 2026-12-18 | [MIT](https://github.com/danielgatis/rembg/blob/main/LICENSE.txt) | [`rembg/bg.py`](https://github.com/danielgatis/rembg/blob/main/rembg/bg.py)。bg.remove 与 rembg/sessions/birefnet_general.py 可放在本地图像进程，用同一接口换分割会话，权重另审。 | 直接依赖 SDK/服务 |

## 4　CRM、买家图谱与共享收件箱 · P2 域 03、04

先按来源事件去重，再对疑似重复的联系人展示匹配依据，人工确认后才建立关系。会话保留原文位置、附件与可见范围。交易中的签约、付款、收货分别建边，不能因联系人重复就合并公司或认定欺诈。

| 仓库与主语言 | Stars | Push（UTC） | SPDX 与许可说明 | 源码入口与借鉴点 | 建议方式 |
| --- | ---: | --- | --- | --- | --- |
| [https://github.com/twentyhq/twenty](https://github.com/twentyhq/twenty) · TypeScript | 62425 | 2026-12-19 | [NOASSERTION](https://github.com/twentyhq/twenty/blob/main/LICENSE)，主体 AGPLv3 含额外许可，Enterprise 标记另计，部分包 MIT | [`packages/twenty-server/src/engine/api/common/common-query-runners/common-find-duplicates-query-runner.service.ts`](https://github.com/twentyhq/twenty/blob/main/packages/twenty-server/src/engine/api/common/common-query-runners/common-find-duplicates-query-runner.service.ts)。CommonFindDuplicatesQueryRunnerService 和 engine/metadata-modules/object-metadata 可供对象关系与候选查重参考。 | 仅作 Phase 2+ 备选 |
| [https://github.com/chatwoot/chatwoot](https://github.com/chatwoot/chatwoot) · Ruby | 41646 | 2026-12-18 | [NOASSERTION](https://github.com/chatwoot/chatwoot/blob/develop/LICENSE)，核心 MIT Expat，enterprise/ 与第三方另计 | [`app/models/contact_inbox.rb`](https://github.com/chatwoot/chatwoot/blob/develop/app/models/contact_inbox.rb)。ContactInbox 关联 contact、inbox 与 source_id，连到 conversation.rb、message.rb。按来源保留线索和会话。 | 仅作 Phase 2+ 备选 |
| [https://github.com/frappe/crm](https://github.com/frappe/crm) · JavaScript | 4153 | 2026-12-18 | [AGPL-3.0](https://github.com/frappe/crm/blob/develop/LICENSE) | [`crm/fcrm/doctype/crm_lead/crm_lead.py`](https://github.com/frappe/crm/blob/develop/crm/fcrm/doctype/crm_lead/crm_lead.py)。JavaScript 为主，Python 端 convert_to_deal 与 create_deal 适合参考线索转商机映射，保留转化前来源。 | 仅作 Phase 2+ 备选 |

## 5　报价、订单、仓配与多币种 · P2–4 域 05–08

沿用模块边界和台账结构，自研单位换算、变更重算、利润底线、费用归属和核销。对同批发货、交接、签收、上架逐节点关联原始数量与凭证，区分待检、短少与可售。申请、获批、实际到账分别入账，前两项不得计实收。

| 仓库与主语言 | Stars | Push（UTC） | SPDX 与许可说明 | 源码入口与借鉴点 | 建议方式 |
| --- | ---: | --- | --- | --- | --- |
| [https://github.com/medusajs/medusa](https://github.com/medusajs/medusa) · TypeScript | 37767 | 2026-12-19 | [NOASSERTION](https://github.com/medusajs/medusa/blob/develop/LICENSE)，MIT，ENTERPRISE-LICENSE.md 指定材料除外 | [`packages/modules/pricing/src/services/pricing-module.ts`](https://github.com/medusajs/medusa/blob/develop/packages/modules/pricing/src/services/pricing-module.ts)。pricing-module.ts 的 calculatePrices 调用与 packages/modules/order、inventory 分工，借价格上下文和订单分界，利润另算。 | 仅作 Phase 2+ 备选 |
| [https://github.com/frappe/erpnext](https://github.com/frappe/erpnext) · Python | 42269 | 2026-12-18 | [GPL-3.0](https://github.com/frappe/erpnext/blob/develop/license.txt) | [`erpnext/accounts/doctype/payment_entry/payment_entry.py`](https://github.com/frappe/erpnext/blob/develop/erpnext/accounts/doctype/payment_entry/payment_entry.py)。Payment Entry 区分源与目标汇率，联读 selling/doctype/quotation、stock/doctype/batch。借收款关联，外贸分摊单独设计。 | 仅作 Phase 2+ 备选 |
| [https://github.com/inventree/InvenTree](https://github.com/inventree/InvenTree) · Python | 8219 | 2026-12-18 | [MIT](https://github.com/inventree/InvenTree/blob/master/LICENSE) | [`src/backend/InvenTree/stock/models.py`](https://github.com/inventree/InvenTree/blob/master/src/backend/InvenTree/stock/models.py)。StockItem.batch 与 stock/status_codes.py 提供批号与状态组织参照，补上交接凭证和待检原因。 | 仅作 Phase 2+ 备选 |

## 6　工程底座 · P1–4 域 10 及单证

P1 优先用 PostgreSQL 事务发件箱配 BullMQ，由业务库决定能否重发。Better Auth 供身份，主体、店铺、岗位及审计自建。Gotenberg 在受限网络中只收本地打包的模板资源。跨月履约等待和多步补偿增多后再比较 Temporal 的运行成本。

| 仓库与主语言 | Stars | Push（UTC） | SPDX 与许可说明 | 源码入口与借鉴点 | 建议方式 |
| --- | ---: | --- | --- | --- | --- |
| [https://github.com/better-auth/better-auth](https://github.com/better-auth/better-auth) · TypeScript | 31141 | 2026-12-19 | [MIT](https://github.com/better-auth/better-auth/blob/main/LICENSE.md) | [`packages/better-auth/src/plugins/organization/access/statement.ts`](https://github.com/better-auth/better-auth/blob/main/packages/better-auth/src/plugins/organization/access/statement.ts)。organization/access 的 defaultStatements、newRole 可表达动作集，叠加主体店铺授权，禁止组织管理员自动读取全部凭证。 | 直接依赖 SDK/服务 |
| [https://github.com/taskforcesh/bullmq](https://github.com/taskforcesh/bullmq) · TypeScript | 9685 | 2026-12-19 | [MIT](https://github.com/taskforcesh/bullmq/blob/master/LICENSE) | [`src/classes/worker.ts`](https://github.com/taskforcesh/bullmq/blob/master/src/classes/worker.ts)。worker.ts 的 stalled 事件与 job.ts、queue.ts 分工适合 Redis 排期和恢复通知。作业重新领取时先读数据库调用阶段。 | 直接依赖 SDK/服务 |
| [https://github.com/temporalio/temporal](https://github.com/temporalio/temporal) · Go | 25158 | 2026-12-19 | [MIT](https://github.com/temporalio/temporal/blob/main/LICENSE) | [`service/history/handler.go`](https://github.com/temporalio/temporal/blob/main/service/history/handler.go)。History Handler 有启动、记录任务开始和完成入口，配 service/matching 研究长流程恢复。引入需另评估服务运维。 | 仅作 Phase 2+ 备选 |
| [https://github.com/gotenberg/gotenberg](https://github.com/gotenberg/gotenberg) · Go | 13815 | 2026-12-18 | [MIT](https://github.com/gotenberg/gotenberg/blob/main/LICENSE) | [`pkg/modules/chromium/routes.go`](https://github.com/gotenberg/gotenberg/blob/main/pkg/modules/chromium/routes.go)。Chromium 的 HTML 转换路由支持页眉页脚模板入口，另有 pkg/modules/libreoffice。建议先渲染目录 PDF，后续套用已确认 PI、CI、PL。 | 直接依赖 SDK/服务 |

## PRD §8 四项版本复核

以下日期取 releases 的 published_at（UTC）。同一仓库可能并行维护多个系列，GitHub 的 latest 返回值不能直接作为升级选择。

| 候选 | 原列版本，与发布记录相符 | 采集时 releases/latest |
| --- | --- | --- |
| frappe/crm | [v16.9.0](https://github.com/frappe/crm/releases/tag/v16.9.0) · 2026-12-15 | [v15.1.3](https://github.com/frappe/crm/releases/tag/v15.1.3) · 2026-12-18 |
| frappe/erpnext | [v16.64.0](https://github.com/frappe/erpnext/releases/tag/v16.64.0) · 2026-12-17 | [v15.129.3](https://github.com/frappe/erpnext/releases/tag/v15.129.3) · 2026-12-17 |
| chatwoot/chatwoot | [v4.21.0](https://github.com/chatwoot/chatwoot/releases/tag/v4.21.0) · 2026-12-17 | [v4.21.0](https://github.com/chatwoot/chatwoot/releases/tag/v4.21.0) · 2026-12-17 |
| medusajs/medusa | [v2.24.3](https://github.com/medusajs/medusa/releases/tag/v2.24.3) · 2026-12-17 | [v2.25.0](https://github.com/medusajs/medusa/releases/tag/v2.25.0) · 2026-12-18 |

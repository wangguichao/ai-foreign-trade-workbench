# AI 外贸工作台原型图册

从[预览站](index.html)切换页面与缩放，也可直接打开下表的 HTML 或 PNG。[总体 PRD](../PRD-AI外贸工作台需求文档.md) §5 定义模块与分期，§6 定义两例金额和状态闸门。[项目准则](../../AGENTS.md)规定资料、权限与发布范围。

“远帆工作台”为原型演示示例产品名。全部界面使用模拟示例数据。上传图片仅在本页临时预览；切换页面或刷新会重置本地演示。PNG 记录默认视图，交互中的其他状态见 HTML。

| 页面 | PRD 模块与阶段 | 业务定位与操作 | 交互源 | 高清图 |
| --- | --- | --- | --- | --- |
| 平台架构与演进路线 | 全部十域／Phase 1–4 | 三层架构、十个业务域与四阶段路线，点击阶段卡进入核心页 | [HTML](wireframes/01-ia-roadmap.html) | [PNG](images/01-ia-roadmap.png) |
| 核心业务闭环 | 全部十域／Phase 1–4 | 四段业务交接、人工闸门与凭证回路，点击进入场景 | [HTML](wireframes/02-core-flow-wireframe.html) | [PNG](images/02-core-flow-wireframe.png) |
| 岗位决策首页 | 岗位决策／Phase 1–4 | 切换批零工作区与六类角色，检查依据及负责人的变化 | [HTML](screens/01-dashboard.html) | [PNG](images/03-ui-dashboard.png) |
| AI 营销工作室 | 01、02、10／Phase 1 | 上传本地图片、切换模板与六种内容格式，复核后模拟发布或打包 | [HTML](screens/02-ai-marketing-studio.html) | [PNG](images/04-ui-marketing-studio.png) |
| 商品主数据 | 01、02、05／Phase 1–2 | 切换行业包对照扩展字段，展开图稿与验货版本依据 | [HTML](screens/03-product-master.html) | [PNG](images/05-ui-product-master.png) |
| 报价变更重算 | 03、04、05、06／Phase 2 | 切换原价、底线反算、去加急及运费未知方案 | [HTML](screens/04-quote-change-recalc.html) | [PNG](images/06-ui-quote-recalc.png) |
| 海外仓批次对账 | 06、07、08／Phase 3 | 切换申请、获批、到账时点，追踪可核销金额 | [HTML](screens/05-warehouse-reconcile.html) | [PNG](images/07-ui-warehouse-reconcile.png) |
| 资金与合规中枢 | 08、09、10／Phase 4 | 展开多单分摊依据与规则边界，查看五类规则的责任人 | [HTML](screens/06-finance-compliance.html) | [PNG](images/08-ui-finance-compliance.png) |

## 侧栏入口与演示范围

十个业务模块中，以下四个入口暂时复用现有页面。独立业务页面仍属规划，点击后显示目标页面的选中状态。

| 侧栏入口 | 当前跳转 | 可查看的环节 |
| --- | --- | --- |
| 线索与 CRM | [报价变更重算](screens/04-quote-change-recalc.html) | 从客户变更进入报价处理 |
| 沟通与翻译 | [报价变更重算](screens/04-quote-change-recalc.html) | 查看客户原话及变更依据 |
| 订单与单证 | [核心业务闭环](wireframes/02-core-flow-wireframe.html) | Phase 3 生产交接和单证规划 |
| 集成与治理 | [平台架构与演进路线](wireframes/01-ia-roadmap.html) | 共享底座与集成路线 |

营销页底部演示条可切换三种渠道结果。编辑后的事实仅供即时对照，勾选复核模拟人工核实。上传与生成仅在本页演示。资金页可切换岗位，财务可下载模拟的脱敏摘要，运营触发拒绝记录。浏览器内的权限演示不提供服务端隔离。

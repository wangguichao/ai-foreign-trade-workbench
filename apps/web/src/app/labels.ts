import {
  aiErrors,
  templates,
  type Channel,
  type Role,
  type Data,
  type Scenario,
} from '@ftw/contracts'

export const channels: Record<Channel, string> = {
  wordpress: 'WordPress 独立站',
  facebook_page: 'Facebook 专页',
  x: 'X',
  facebook_group: 'Facebook 群组图文包',
  facebook_profile: '个人号图文包',
  catalogue: '商品目录册',
  email: '外贸开发信',
}
export const direct: Channel[] = ['facebook_page', 'x', 'wordpress']
export const manual: Channel[] = ['facebook_group', 'facebook_profile', 'catalogue', 'email']
export const roles: Record<Role, string> = {
  负责人: '管理店铺、团队与渠道，核准营销、报价、书面确认、订单与仓配，确认发货放行',
  运营: '跟进营销发布、询盘和报价，建单、登记仓配与索赔凭证',
  资料员: '维护商品档案、核实依据、上传素材、生成单证并签收指定节点',
  管理员: '管理店铺、团队、渠道与合规规则，查阅业务与审计记录',
  财务: '核销资金、核实收款变更、复核合规与导出脱敏凭证，查阅审计',
}
export function permissions(role: Role) {
  const owner = role === '负责人',
    operator = owner || role === '运营',
    editor = owner || role === '资料员'
  return {
    owner,
    operator,
    editor,
    upload: editor || operator,
    dispatch: operator,
    documents: editor || operator,
  }
}
export const scenarios: Record<Scenario, string> = {
  ok: '正常发布成功',
  unauthorized: '渠道未授权（自动转草稿）',
  timeout_then_reconcile: '网络超时（等待回执查证）',
}
export const industries = { general: '通用工贸', auto: '汽配', hardware_home: '五金 / 家居' }
const fields = templates().flatMap((pack) => pack.schema)
export const fieldName = (key: string) =>
  fields.find((field) => field.key === key)?.label || '商品参数'
export const stamp = (value: string, timeZone = 'Asia/Shanghai') =>
  new Date(value).toLocaleString('zh-CN', { timeZone, hour12: false })
export type Attempt = Data<'attempt'>
export const eastern = 'America/New_York'
export const beijing = 'Asia/Shanghai'
export function zones(home: string) {
  const names: Record<string, string> = {
    [eastern]: '美东',
    'America/Los_Angeles': '美西',
    'Europe/London': '伦敦',
    [beijing]: '北京',
  }
  return Array.from(new Set([home, ...Object.keys(names)]), (zone) => ({
    zone,
    label: (zone === home ? '店铺默认 · ' : '') + (names[zone] ? names[zone] + ' ' : '') + zone,
  }))
}
export const statuses = {
  scheduled: ['定时待发', 'scheduled'],
  cancelled: ['已取消', 'cancelled'],
  succeeded: ['已发布', 'ok'],
  pending_receipt: ['等待平台回执', 'warn'],
  failed: ['发布失败', 'bad'],
  draft_fallback: ['已转存草稿', 'info'],
}
export const reasons: Record<string, string> = {
  invalid_sheet: '请检查表头、文件格式和行列。支持首张工作表纯值或 UTF-8 CSV，请移除公式。',
  sheet_sensitive: '检测到疑似敏感凭据，请移除后重试',
  sheet_rows: '单次最多导入 500 行，请拆分表格',
  preview_changed: '预检后文件或商品已变化，请重新预检',
  sheet_size: '表格不能超过 5 MiB',
  sheet_mapping: '请核对列名，每个字段映射到不同的列',
  unknown_sku: '未找到该 SKU，请先建立商品档案',
  allocation_limit: '手续费或累计分配超出流水可用金额，请检查余额',
  invalid_fx: '请填写有效汇率、来源和日期，人民币汇率固定为 1',
  currency_mismatch: '请使用流水原币拆配',
  claim_mismatch: '请先核实索赔到账事件、流水号、关联订单与折算金额',
  duplicate_refund: '退款已记录，请核查原单，避免重复扣减',
  batch_mismatch: '发运批次与订单不符',
  mask_account: '请移除完整账号，只保留脱敏尾号',
  verification_required: '请先通过独立渠道核实并登记另一份凭证',
  missing_evidence: '仍有缺项或数量不符，请先补证并核对',
  no_rule: '该交易日或条件没有适用规则，请联系管理员',
  quote_not_confirmed: '请重新选择已获书面确认的最新报价',
  artwork_changed: '图稿与确认版不一致，请回到报价核对',
  shipment_released: '该订单已经放行，不能再次操作',
  handover_incomplete: '请补齐生产交接资料与单证',
  milestone_pending: '请先签收生产、验货和装柜节点',
  release_required: '关联订单尚未获负责人放行',
  batch_binding: '请核对商品和订单剩余的可发件数',
  receipt_conflict: '相同编号已有不同内容，请核实原始凭证',
  claim_locked: '此批次已确认短少，原始记录已锁定',
  node_qty: '请先录入发货箱单，并核对本节点累计件数',
  stock_short: '该状态的库存不足，请核对分账明细',
  invalid_move: '上架须登记回执，待检转出须有检验结论',
  nodes_incomplete: '请先核齐四个交接节点',
  gap_mismatch: '请核对已登记待检量，待检与确认短少之和应等于首报差异',
  claim_sequence: '请刷新并依次登记申请、批复和实际到账',
  claim_date: '申请日期不得晚于举证期限，后续日期不得早于上一凭证',
  invalid_merge: '请选取另一条尚未合并过其他线索的记录',
  source_pair: '来源连接和事件编号需一同填写',
  source_product: '来源关联的商品不一致，请先核实',
  lead_archived: '原线索已归档，请切换到保留的线索',
  piece_unit: '按件报价时，每单位应为 1 件',
  quote_binding: '请核对线索和商品，已有报价不能转移',
  quote_approval_required: '请先由负责人核准当前版本',
  attachment_integrity: '附件原件与存证指纹不符，请联系管理员核验。',
  attachment_mime: '文件内容与附件类型不符，请选择有效的 PDF、PNG、JPEG 或 WebP。',
  already_confirmed: '此版本已确认，请刷新查看状态',
  missing_fee: '卖方费用尚未补齐，请先询价并追加版本',
  message_state: '请核对最新稿件，回复获批后才能导出或登记发送',
  ai_permission: '请确认已脱敏并获准交给当前文本模型',
  payment_verification: '涉及收款资料，请先填写独立渠道核验凭证',
  ...aiErrors,
  login_rate: '登录请求太频繁，请稍后再试',
  ai_quota_exceeded: '本次申请超出今日或本月 AI 剩余额度，请在店铺与渠道查看用量或联系管理员。',
  password_change_required: '请先修改初始密码。',
  reset_self: '请通过个人密码修改自己的密码。',
  auth_required: '会话已过期，请重新登录',
  invalid_login: '邮箱或密码不正确，或账号不可用',
  invalid_credentials: '渠道凭据不完整，请核对授权方式与必填项',
  credential_unavailable: '凭据加密配置不可用，请联系管理员检查密钥',
  weak_password: '请输入与原密码不同的至少 8 位非空密码',
  own_account: '不能停用当前账号',
  last_owner: '请保留至少一位在职负责人',
  media_archived: '该素材已归档，请重新选择',
  x_media_scope_missing:
    '当前 X 授权缺少图片上传权限 media.write，请在 X 控制台补齐权限或改用 OAuth 1.0a，或移除图片后纯文字发布',
  media_rights: '实时生图前请负责人核实参考图的渠道、美国市场和期限授权',
  scope_denied: '当前岗位或店铺没有此权限',
  size_limit: '图片不能超过 10 MiB',
  invalid_file: '请选择有效的图片文件',
  invalid_mime: '请选择 PNG、JPEG 或 WebP 图片',
  invalid_image: '无法读取图片，请换用符合要求的静态图片',
  validation: '请检查必填项和输入格式',
  unsafe_copy: '请移除敏感信息、外部链接或不可见控制字符，追踪链接将自动追加',
  field_type: '请核对商品参数的格式和单位',
  unique_conflict: '记录已存在，请核对编号、关联版本或凭证是否重复',
  stale_version: '已有新版本，请刷新后重新编辑',
  stale_product: '商品或草稿已更新，请重新生成',
  approval_mismatch: '预检报告已变更，请重新核对',
  preflight_blocked: '预检未通过，请核对商品、译文和素材授权',
  approval_required: '确认已失效，请重新预检并定稿',
  approval_invalid: '确认已失效，请重新核实版本与权限',
  invalid_schedule: '请将发布时间设在 1 分钟至 90 天后',
  cannot_cancel: '当前状态已变更，无法取消。请核对最新发布记录',
  publish_mode_changed: '发布模式已变化，请刷新并重新核对渠道',
  idempotency_conflict: '相同来源或提交编号已存在，请核对原记录',
  unauthorized: '渠道或岗位授权不足，请联系管理员',
  timeout: '平台响应超时，请先查证回执，避免重复发布',
  manual_check: '暂未匹配回执，请运营人工核实',
  invalid_request: '请求内容不完整',
  service_error: '服务暂时不可用，请稍后再试',
  response_contract: '返回内容不完整，请稍后再试',
  invalid_key: '提交标识无效',
  invalid_cursor: '列表已更新，请刷新',
  immutable_sku: '已有商品的 SKU 不可修改',
  pack_not_found: '未找到对应行业模板',
}

export const findingTips: Record<string, string> = {
  banned_term: '核对行业与商品禁用词',
  unsupported_claim: '移除无依据的承诺或认证宣称',
  media_rights: '核实素材权属、市场、渠道和有效期',
  missing_fact: '补齐参数与已核实依据',
  missing_reference: '检查核验状态及引用权限',
  aftermarket_statement: '核对替换件声明及适配依据',
  format_limit: '字数或图片数量超限',
  translation_unverified: '核对英文译文与原始证据',
  stale_product: '商品或草稿已更新，请重新生成',
  digest_mismatch: '内容或追踪链接与原版不符，请重新生成',
}

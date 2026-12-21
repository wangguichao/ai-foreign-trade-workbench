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
  负责人: '管理店铺、团队与渠道，建档、上传与确认素材、棚拍、创作与微调、预检定稿、发布与查证',
  运营: '上传素材、棚拍、创作与微调、预检、发布已定稿内容与查证',
  资料员: '维护商品档案、核实依据、上传素材',
  管理员: '管理店铺、团队与渠道连接，查阅业务与审计记录',
  财务: '仅查阅合规操作记录，无法编辑或审批',
}
export function permissions(role: Role) {
  const owner = role === '负责人',
    operator = owner || role === '运营',
    editor = owner || role === '资料员'
  return { owner, operator, editor, upload: editor || operator, dispatch: operator }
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
  ...aiErrors,
  login_rate: '登录请求太频繁，请稍后再试',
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
  unique_conflict: '记录已存在，请检查商品编号或成员邮箱',
  stale_version: '已有新版本，请刷新后重新编辑',
  stale_product: '商品或草稿已更新，请重新生成',
  approval_mismatch: '预检报告已变更，请重新核对',
  preflight_blocked: '预检未通过，请核对商品、译文和素材授权',
  approval_required: '确认已失效，请重新预检并定稿',
  approval_invalid: '确认已失效，请重新核实版本与权限',
  invalid_schedule: '请将发布时间设在 1 分钟至 90 天后',
  cannot_cancel: '当前状态已变更，无法取消。请核对最新发布记录',
  publish_mode_changed: '发布模式已变化，请刷新并重新核对渠道',
  idempotency_conflict: '同版已提交，请在发布记录查看原回执',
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

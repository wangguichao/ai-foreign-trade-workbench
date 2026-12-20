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
  运营: '上传素材、生成草稿、预检、发布与查证',
  资料员: '维护商品档案、核实依据、上传素材',
  负责人: '复核授权、预检、确认定稿、发布与查证',
  管理员: '管理渠道连接，查阅业务与审计记录',
  财务: '仅查阅合规操作记录，无法编辑或审批',
}
export function permissions(role: Role) {
  const owner = role === '负责人',
    operator = role === '运营',
    editor = role === '资料员'
  return { owner, operator, editor, upload: editor || operator, dispatch: operator || owner }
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
export const stamp = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
export type Attempt = Data<'attempt'>
export const statuses = {
  succeeded: ['已发布', 'ok'],
  pending_receipt: ['等待平台回执', 'warn'],
  failed: ['发布失败', 'bad'],
  draft_fallback: ['已转存草稿', 'info'],
}
export const reasons: Record<string, string> = {
  ...aiErrors,
  media_rights: '实时生图前请负责人核实参考图的渠道、美国市场和期限授权',
  scope_denied: '当前岗位或店铺没有此权限',
  size_limit: '图片不能超过 10 MiB',
  invalid_file: '请选择有效的图片文件',
  invalid_mime: '请选择 PNG、JPEG 或 WebP 图片',
  invalid_image: '无法读取图片，请换用符合要求的静态图片',
  validation: '请检查必填项和输入格式',
  field_type: '请核对商品参数的格式和单位',
  unique_conflict: '记录已存在，请检查商品编号',
  stale_version: '已有新版本，请刷新后重新编辑',
  stale_product: '商品或草稿已更新，请重新生成',
  approval_mismatch: '预检报告已变更，请重新核对',
  preflight_blocked: '预检未通过，请核对商品、译文和素材授权',
  approval_required: '确认已失效，请重新预检并定稿',
  approval_invalid: '确认已失效，请重新核实版本与权限',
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

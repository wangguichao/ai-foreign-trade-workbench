import { IndustryPack, Channel, type Pack } from './index'
type Field = Pack['schema'][number]
function field(
  key: string,
  label: string,
  type: Field['type'],
  unit: string | null,
  required_if: Field['required_if'],
  owner_role: string,
  ai_policy: Field['ai_policy'] = 'translate',
): Field {
  return { key, label, type, unit, required_if, owner_role, ai_policy, source_path: key }
}
function pack(
  code: string,
  label: string,
  schema: Field[],
  glossary: Record<string, string>,
  banned: string[],
  prompt: string,
  trigger: string,
) {
  return IndustryPack.parse({
    pack_code: code,
    label,
    version_no: '1.0',
    effective_from: '2026-12-19T00:00:00Z',
    schema,
    glossary,
    banned_terms: banned,
    prompts: Object.fromEntries(Channel.options.map((c) => [c, prompt])),
    checks: [{ code: code + '_01', trigger, severity: 'block', owner: schema[0].owner_role }],
  })
}
export function buildPacks() {
  return [
    pack(
      'general',
      '通用工贸',
      [
        field('material', '材质', 'text', null, 'always', '资料员'),
        field('units_per_pack', '装箱数', 'positive', '件/箱', 'always', '资料员', 'copy'),
      ],
      { 法兰: 'flange', 不锈钢: 'Stainless steel' },
      ['绝对防锈', '终身免维护'],
      '按已核实规格列参数表，缺证书省略认证宣称',
      '基础规格、箱规及 MOQ 单位',
    ),
    pack(
      'auto',
      '汽配',
      [
        field('oe_no', 'OE 号', 'text', null, 'fitment', '产品经理', 'copy'),
        field('fitments', '适配车型及年份', 'fitments', '年', 'fitment', '产品经理', 'copy'),
        field('aftermarket_statement', '售后替换声明', 'text', null, 'aftermarket', '产品经理'),
        field('brand_review', '品牌授权复核依据', 'text', null, 'fitment', '产品经理', 'deny'),
      ],
      { 替换件: 'Replacement' },
      ['全车型通用', '原厂正品', 'Genuine'],
      '只照录有据车型年份及 Compatible with 或 Replacement for 声明',
      '适配表版本及品牌授权',
    ),
    pack(
      'hardware_home',
      '五金 / 家居',
      [
        field('finish', '表面处理', 'text', null, 'dimensions', '质检'),
        field('tolerance_mm', '上下偏差', 'tolerance', 'mm', 'dimensions', '质检', 'copy'),
        field('installation', '安装说明', 'text', null, 'installation', '质检'),
      ],
      { 表面处理: 'surface finish', 拉丝: 'Brushed' },
      ['永不褪色', '医用级'],
      '仅列已核验表面处理与安装条件，禁止推断寿命',
      '检测报告及安装说明',
    ),
  ]
}

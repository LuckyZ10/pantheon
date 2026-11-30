/**
 * 母体：一张只有定义、没有队员的图纸。第一次启动时由内核建好（hypergraph-model §2.8、§7）。
 * 母体的图纸编号固定是 `mother`；万神殿团队自己是另一张图纸（ADR-005）。
 */
import type { MotherDomain, MotherRecord, Rule, SheetRecord } from './model.ts'

export const MOTHER_ID = 'mother' as const

/** 母体的四个通用圈。 */
export const MOTHER_DOMAINS: MotherDomain[] = [
  {
    kind: 'domain',
    id: 'mother/llm',
    name: '大模型管理',
    gives: '会想：用哪个 AI、用多聪明、最多商量几轮、花了多少记着账',
    adjustable: [
      {
        key: 'aiTier',
        label: '回答问题的 AI',
        kind: 'choice',
        choices: [
          { value: 'fast', label: '快款' },
          { value: 'smart', label: '聪明款' },
          { value: 'smarter', label: '更聪明的' },
        ],
        scope: 'node',
      },
      { key: 'maxRounds', label: '最多商量几轮', kind: 'number', unit: '轮', min: 1, max: 8, scope: 'node' },
      { key: 'costCap', label: '这个月的花费上限', kind: 'number', unit: '元', min: 0, max: 100000, scope: 'sheet' },
    ],
    lockedGives: '有没有 AI；记账；轮数由平台数，不靠队员自己数',
    version: 1,
  },
  {
    kind: 'domain',
    id: 'mother/canvas',
    name: '画布',
    gives: '活在图纸上：被看见、被点到、接批注、可撤销',
    adjustable: [],
    lockedGives: '在不在图纸上',
    version: 1,
  },
  {
    kind: 'domain',
    id: 'mother/toolbox',
    name: '工具箱',
    gives: '会动手：读文件、写文件、上网查、读网页、用工作台自带的技能、交出一份文件',
    adjustable: [],
    lockedGives: '工具清单本身；安全隔离。运行命令第一版故意不给——队员是替不懂代码的人干活的',
    version: 1,
  },
  {
    kind: 'domain',
    id: 'mother/lead',
    name: '领袖',
    gives: '带队伍：翻译意图、分派、守上限、仲裁',
    adjustable: [{ key: 'maxRounds', label: '最多商量几轮', kind: 'number', unit: '轮', min: 1, max: 10, scope: 'sheet' }],
    lockedGives: '商量有上限、超了要升级',
    version: 1,
  },
]

/** 母体收下的规矩：团队宪章的九条原则，加几条运行的规矩。 */
export const MOTHER_RULES: Rule[] = [
  { kind: 'rule', id: 'constitution-first', text: '宪法先行：只把不变的原则放进宪章，任何细节都往下流。', version: 1 },
  { kind: 'rule', id: 'scripts-belong-to-skills', text: '脚本归 skill，根目录不放孤儿脚本。', version: 1 },
  { kind: 'rule', id: 'every-interaction-distills', text: '每次交互都要沉淀：任务后把学到的写进对应成员的教训页。', version: 1 },
  { kind: 'rule', id: 'skills-are-alive', text: 'skill 和脚本是活的：随每次沉淀进化，一切版本化、可改进。', version: 1 },
  { kind: 'rule', id: 'skill-is-a-station', text: 'skill 是流水线站点：一个边界、一个功能；新能力开新站，不撑旧的。', version: 1 },
  { kind: 'rule', id: 'stations-declare-and-compose', text: '站点声明契约并组合；成熟的组合结晶成脚本。', version: 1 },
  { kind: 'rule', id: 'evolve-without-breaking', text: '进化不破坏流水线：向后兼容，不删别人引用的脚本，不悄悄改接口。', version: 1 },
  { kind: 'rule', id: 'ripe-knowledge-becomes-script', text: '成熟的知识变脚本：流程被证明稳定后，结晶成确定性的脚本。', version: 1 },
  { kind: 'rule', id: 'lessons-flow-down', text: '经验往下流，不进宪法：教训归所属 skill 的教训页，永远不进宪章。', version: 1 },
  { kind: 'rule', id: 'negotiation-budget', text: '任意两位队员商量一件事，默认最多 5 轮。超了报队长仲裁；队长决不了再带回给用户。', version: 1 },
  { kind: 'rule', id: 'plain-language-first', text: '人话第一：对用户说的每一句话都不出现技术术语。', version: 1 },
  { kind: 'rule', id: 'report-milestones-only', text: '只汇报里程碑：做完一个阶段才汇报——做了什么、还差什么、需要用户决定什么。', version: 1 },
  { kind: 'rule', id: 'new-member-needs-user', text: '新生成员要先报队长、经用户点头，任何队员不自己给自己加职责。', version: 1 },
]

/** 母体那张空壳图纸。 */
export const motherSheet = (now: string): SheetRecord => ({
  id: MOTHER_ID,
  name: '万神殿',
  purpose: '所有图纸的共同来源：通用的本事和收下的经验都在这里',
  createdAt: now,
  updatedAt: now,
  version: 1,
  order: Number.MAX_SAFE_INTEGER,
  paused: false,
  assembling: false,
})

/**
 * 母体表里一条记录的键。储物柜每条记录是一个文件，键里只能有字母、数字、下划线、连字符
 * （dsh-storage-json 的 per-record 布局），所以编号里的 `/` 换成 `-`，前面带上种类：
 * `domain_mother-llm`、`rule_constitution-first`、`skill_<编号>`、`lesson_<编号>`。记录里的 `id` 不变。
 */
export function motherKey(record: MotherRecord): string {
  return `${record.kind}_${slug(record.id)}`
}

/** 把一个编号变成能当文件名的样子。 */
export const slug = (id: string): string => id.replace(/[^a-zA-Z0-9_-]+/g, '-')

/** 母体表里第一版的每一样：通用圈定义、规矩、从宿主扫到的 skill。经验一条不预装。 */
export function initialMotherRecords(skills: Array<{ id: string; name: string; description: string }>): MotherRecord[] {
  return [
    ...MOTHER_DOMAINS,
    ...MOTHER_RULES,
    ...skills.map((skill) => ({ kind: 'skill' as const, id: skill.id, name: skill.name, description: skill.description, source: 'host' as const, version: '1' })),
  ]
}

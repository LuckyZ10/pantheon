/**
 * 队伍出生被拒（W242 定，Daedalus；W250 修）：内核这一侧。
 *
 * 宿主里既没配路线、也没有默认模型时，适配层不在宿主里建会话，把原因记在图纸档案上（noteBirthRefused）。
 * 这里不碰宿主，只验内核从那一条记录推出来的每一样都对：
 *   - 图纸说“需要你”（排在“正在组队”前面——被拒的队伍 assembling 还是真）；
 *   - 底栏只写那一句；队长那个圈的名牌照旧写圈名（长句不进名牌）；总目录“需要我”数上它；
 *   - 跟队员说、跟圈说、开始：回的都是记下的那两句，不是“稍等”；
 *   - 别的命令照常能办，办完原因还在（它该留到队伍真的生出来）；
 *   - 队伍合上（sealCaptain）时清掉；重开内核它还在（记在档案上，不只在内存里）。
 *   - 页头下那条常驻说明（SheetView.standingNotice，W284）：跟着那一条记录来和走，原因键是 birth-refused，两行都是整句。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Kernel, createMemoryStore, type AgentPort, type TeamSpec } from '../src/index.ts'
import type { SheetSummary, SheetView } from '../../contract/src/index.ts'

/** 不说话的队员口子：只数送出去的话。 */
function countingAgents(): AgentPort & { sent: number } {
  const self = {
    sent: 0,
    async send() { self.sent += 1; return { messageId: `m${self.sent}` } },
    status() { return { live: true, running: false } },
    async conversation() { return [] },
    async availableTools() { return [] },
    async listSkills() { return [] },
    events: { onMessage: () => () => {}, onStatus: () => () => {}, onError: () => () => {} },
  }
  self satisfies AgentPort
  return self
}

const SPEC: TeamSpec = {
  id: 'demo',
  name: '做 PPT',
  purpose: '做一份汇报用的 PPT',
  captain: { name: '队长', duty: '带队伍', charter: '你是队长。', bounds: '' },
  members: [
    { name: '甲', duty: '管资料', charter: '你是甲。', bounds: '' },
    { name: '乙', duty: '出图', charter: '你是乙。', bounds: '' },
  ],
}

/** 这两句话是测试自己的（内核不硬编码产品那两句——那是适配层 phrases.ts 的事）。 */
const SAID = { message: '现在用不了 AI：这支队伍还没配 AI', whatYouCanDo: '去设置里选一个模型' }

let seq = 0
const command = (kernel: Kernel, type: string, payload: Record<string, unknown>) =>
  kernel.command({ commandId: `c${++seq}`, sheetId: SPEC.id, type, payload } as Parameters<Kernel['command']>[0])

/** 账上有一支还没出生的队伍（importTeam 之后、一位都没生），然后出生被拒、原因记上。 */
async function refusedTeam() {
  const store = createMemoryStore()
  const agents = countingAgents()
  const kernel = new Kernel({ store, agents, log: { info: () => {}, warn: () => {}, error: (m) => console.error(m) } })
  await kernel.start()
  await kernel.importTeam(SPEC)
  const team = kernel.teamOf(SPEC.id)!
  await kernel.noteBirthRefused(SPEC.id, SAID)
  return { kernel, store, agents, captain: team.captain!, members: team.members }
}

const viewOf = async (kernel: Kernel): Promise<SheetView> => kernel.read('getSheet', { id: SPEC.id }) as Promise<SheetView>
const rowOf = async (kernel: Kernel): Promise<SheetSummary | undefined> => (await kernel.read('listSheets', {}) as SheetSummary[]).find((s) => s.id === SPEC.id)
const refusal = (receipt: Awaited<ReturnType<Kernel['command']>>) => receipt.ok ? undefined : receipt.error
/** 名牌上的圈名（照 projectDomain 的规则）：继承的圈写母体那个的名字，自己的圈写自己的。 */
const domainName = (store: ReturnType<typeof createMemoryStore>, id: string): string => {
  const domain = store.domains.get(id)!
  const origin = domain.origin
  if (origin.kind === 'own') return domain.name
  for (const [, record] of store.mother.entries()) {
    if (record.kind === 'domain' && record.id === origin.from) return record.name
  }
  return domain.name
}

test('出生被拒：图纸说“需要你”（不是“正在组队”），底栏写那一句、名牌照旧写圈名，总目录数上它', async () => {
  const { kernel, store } = await refusedTeam()
  try {
    // 档案上：原因在、队伍还是“在组队”（它确实没生出来）、队长没有会话编号。
    const sheet = store.sheets.get(SPEC.id)!
    assert.deepEqual(sheet.birthRefused, { ...SAID, at: sheet.birthRefused!.at })
    assert.equal(sheet.assembling, true)
    assert.equal(store.nodes.get(kernel.teamOf(SPEC.id)!.captain!.id)!.sessionId, undefined)
    // 整张图纸。
    const view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'needs-you', '排在“正在组队”前面')
    assert.equal(view.sheet.assembling, true, '“在组队”这一位照实说，不骗人')
    assert.equal(view.statusLine, SAID.message, '底栏只写那一句')
    // 页头正下方那条常驻说明：两行都是整句，界面照抄、不拼；原因键是“出生被拒”。
    assert.deepEqual(view.standingNotice, { reason: 'birth-refused', message: SAID.message, whatYouCanDo: SAID.whatYouCanDo })
    // 名牌不换字：那句长话放进去会被卡片压住（Athena 定稿，W280）。名牌还是队长那个圈、写的还是圈名。
    assert.equal(view.captain.name, domainName(store, `${SPEC.id}-captain`), '名牌照旧写圈名')
    assert.equal(view.captain.name, '领袖', '就是用户平时看到的那块牌子')
    assert.notEqual(view.captain.name, SAID.message, '那句“现在怎么了”不进名牌')
    assert.notEqual(view.captain.name, SAID.whatYouCanDo, '那句“你能做什么”也不进名牌')
    assert.equal(view.captain.ownerId, kernel.teamOf(SPEC.id)!.captain!.id, '名牌还是队长那个圈')
    assert.equal(view.canRun, false)
    // 总目录。
    const row = await rowOf(kernel)
    assert.equal(row?.status, 'needs-you')
    assert.equal(row?.counts.needsYou, 1, '“需要我”数上它')
  } finally {
    kernel.dispose()
  }
})

test('出生被拒：跟队员说、跟圈说、开始，回的都是记下的那两句——不是“稍等”，也没人收到话', async () => {
  const { kernel, agents, captain, members } = await refusedTeam()
  try {
    const captainDomain = (await viewOf(kernel)).captain
    const receipts = [
      await command(kernel, 'node.talk', { nodeId: captain.id, text: '在吗' }),
      await command(kernel, 'node.talk', { nodeId: members[0]!.id, text: '在吗' }),
      await command(kernel, 'domain.talk', { domainId: captainDomain.id, text: '在吗' }),
      await command(kernel, 'run.start', { id: SPEC.id, input: '做一份 PPT' }),
    ]
    receipts.forEach((receipt, i) => {
      assert.deepEqual(refusal(receipt), { code: 'needs-you', message: SAID.message, whatYouCanDo: SAID.whatYouCanDo }, `第 ${i + 1} 条该被拒、回那两句；实际：${JSON.stringify(receipt)}`)
    })
    assert.equal(agents.sent, 0, '被拒的话不该送出去')
    // 没被拒的那条路不受影响：这四条一个字都没记进改动流（它们没办成）。
    assert.equal(kernel.edgesOf(SPEC.id).length, 2, '图纸上的连线原样')
  } finally {
    kernel.dispose()
  }
})

test('出生被拒：别的命令照常能办，办完原因还在——它该留到队伍真的生出来', async () => {
  const { kernel, store } = await refusedTeam()
  try {
    const renamed = await command(kernel, 'sheet.rename', { id: SPEC.id, name: '汇报用的 PPT' })
    assert.equal(renamed.ok, true, `改名该办成；实际：${JSON.stringify(renamed)}`)
    assert.equal(store.sheets.get(SPEC.id)!.name, '汇报用的 PPT')
    assert.deepEqual(store.sheets.get(SPEC.id)!.birthRefused, { ...SAID, at: store.sheets.get(SPEC.id)!.birthRefused!.at }, '原因没被改名抹掉')
    assert.equal((await viewOf(kernel)).statusLine, SAID.message, '底栏还是那一句')
    const reopened = await command(kernel, 'sheet.open', { id: SPEC.id })
    assert.equal(reopened.ok, true)
    assert.equal(store.sheets.get(SPEC.id)!.birthRefused?.message, SAID.message, '打开图纸也抹不掉它')
  } finally {
    kernel.dispose()
  }
})

test('出生成功（队长合上）时清掉：图纸回到“一切正常”，名牌前后都是圈名', async () => {
  const { kernel, store, agents } = await refusedTeam()
  try {
    // 配好模型之后：队长、队员一位一位生出来。
    const team = kernel.teamOf(SPEC.id)!
    await kernel.attachSession(team.captain!.id, 's-captain')
    for (const member of team.members) await kernel.attachSession(member.id, `s-${member.id}`)
    assert.equal(store.sheets.get(SPEC.id)!.birthRefused?.message, SAID.message, '队长合上之前它还在（队伍还没齐）')
    assert.equal((await viewOf(kernel)).standingNotice?.reason, 'birth-refused', '说明也还在')
    await kernel.sealCaptain(SPEC.id)
    assert.equal(store.sheets.get(SPEC.id)!.birthRefused, undefined, '合上时清掉')
    assert.ok(!('birthRefused' in store.sheets.get(SPEC.id)!), '档案上这一位整个没了，不是留个空的')
    assert.equal(store.sheets.get(SPEC.id)!.assembling, false)
    const view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'idle')
    assert.notEqual(view.statusLine, SAID.message)
    assert.equal(view.standingNotice, undefined, '说明跟着原因一起没了：字段不在，不是留一句空的')
    assert.equal(view.captain.name, domainName(store, `${SPEC.id}-captain`), '名牌是圈名')
    assert.equal(view.captain.name, '领袖', '和被拒的时候是同一块牌子')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 0)
    assert.equal(agents.sent, 0)
  } finally {
    kernel.dispose()
  }
})

test('重开内核：原因还在（记在档案上，不只在内存里）；同一句再记一回不重写', async () => {
  const { kernel, store, agents } = await refusedTeam()
  const recorded = store.sheets.get(SPEC.id)!.birthRefused!
  kernel.dispose()
  const reopened = new Kernel({ store, agents, log: { info: () => {}, warn: () => {}, error: (m) => console.error(m) } })
  try {
    await reopened.start()
    assert.deepEqual(store.sheets.get(SPEC.id)!.birthRefused, recorded, '重开之后原样在')
    assert.equal((await viewOf(reopened)).statusLine, SAID.message)
    assert.deepEqual((await viewOf(reopened)).standingNotice, { reason: 'birth-refused', ...SAID }, '说明也还在（从档案上推出来的）')
    // 同两句再记一回（每次启动都会走到）：时刻不动、不重写。
    await reopened.noteBirthRefused(SPEC.id, SAID)
    assert.deepEqual(store.sheets.get(SPEC.id)!.birthRefused, recorded, '同两句不重写')
    // 第二句改了字：换成新的。
    await reopened.noteBirthRefused(SPEC.id, { ...SAID, whatYouCanDo: '去“设置 → 模型”里选一个' })
    assert.equal(store.sheets.get(SPEC.id)!.birthRefused?.whatYouCanDo, '去“设置 → 模型”里选一个', '第二句改了要换上新那句')
    assert.equal(refusal(await command(reopened, 'node.talk', { nodeId: reopened.teamOf(SPEC.id)!.captain!.id, text: '在吗' }))?.whatYouCanDo, '去“设置 → 模型”里选一个', '说话被拒回的是新的那句')
    assert.equal((await viewOf(reopened)).standingNotice?.whatYouCanDo, '去“设置 → 模型”里选一个', '说明的第二行也换成新那句')
  } finally {
    reopened.dispose()
  }
})

test('没被拒的图纸不受影响：没有原因就是原来的样子', async () => {
  const store = createMemoryStore()
  const kernel = new Kernel({ store, agents: countingAgents(), log: { info: () => {}, warn: () => {}, error: (m) => console.error(m) } })
  await kernel.start()
  try {
    await kernel.importTeam(SPEC)
    // 刚搬进来、还没出生：还是“正在组队”，和以前一样。
    const view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'assembling')
    assert.notEqual(view.statusLine, SAID.message)
    assert.equal(view.standingNotice, undefined, '没被拒就没有常驻说明')
    // 名牌写的是圈名：队长那个圈继承母体的圈，名字取母体那个（“领袖”），不是图纸名、也不是队长的名字。
    assert.equal(view.captain.name, domainName(store, `${SPEC.id}-captain`), '名牌写圈名')
    assert.notEqual(view.captain.name, SAID.message)
    assert.equal((await rowOf(kernel))?.counts.needsYou, 0)
    assert.equal(refusal(await command(kernel, 'run.start', { id: SPEC.id }))?.code, 'assembling', '没被拒的图纸，“开始”还是回“正在组队”')
  } finally {
    kernel.dispose()
  }
})

/**
 * 队员接的是 Bot 本人时，内核按 Bot 编号认人、不按会话编号（「七位接上图纸」步 1；怎么拆、每条怎么验见 docs/handoff/w291-conclusion.md）。
 * （设计稿是 Daedalus 的，没进这个仓库——这里不引它的章节号。）
 *
 * Bot 的对话会换段：压缩一次换一个会话编号，Bot 编号从出生起不变。所以带 botId 的队员，宿主拿**新段**的编号来问
 * 「这是哪位队员」时，档案上没有这个编号——只有现问适配层（sessionBot：这个会话是哪个 Bot 的）才认得出。
 *
 * 这里验内核这一侧：
 *   ① 认得出：新段编号经 sessionBot 翻成 Bot 编号，nodeOfSession / briefing 都到同一位；
 *   ② 换段还认得出，而且每次都现问（问两次就查两次——不存结果。存下来就是按旧编号认人）；
 *   ③ 不填口子 ＝ 以前的行为：同样的新段编号认不出，出生出来的队员照旧按会话编号认；
 *   ④ 两条索引一个真相：按会话编号（档案上记的）和经 Bot 编号（现问的）找到同一位；搬进来的档案上带 botId。
 * 步 2（A2）内核这一侧，在文件后半：
 *   ⑤ 调队员口子时把 botId 原样带出去（refOf）——内核自己不读它，适配层拿它问名单“此刻住在哪”；
 *   ⑥ 口子说这位够不着（status.unreachable）：画成“需要你”、底栏数上它、不写“一切正常”；
 *   ⑦ 够不着的队员，对话面板照样打得开。
 * 「这个 Bot 现在住哪」（botSession）内核没有读它的地方，这里不验——那是适配层的事（适配层 test/attach-bots.test.ts）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Kernel, createMemoryStore, type AgentPort, type NodeRecord, type NodeRef, type TeamSpec } from '../src/index.ts'
import type { Conversation, SheetSummary, SheetView } from '../../contract/src/index.ts'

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

/** 队长和甲接的是 Bot 本人；乙是出生出来的。 */
const SPEC: TeamSpec = {
  id: 'bots',
  name: '接上七位',
  purpose: '图纸上的队员接现在的 Bot 本人',
  captain: { name: '队长', duty: '带队伍', charter: '你是队长。', bounds: '', botId: 'session-aaaa-1111' },
  members: [
    { name: '甲', duty: '管资料', charter: '你是甲。', bounds: '', botId: 'session-bbbb-2222' },
    { name: '乙', duty: '出图', charter: '你是乙。', bounds: '' },
  ],
}
const JIA_BOT = SPEC.members[0].botId!
/** 甲出生时住过的会话（档案上记着的“上次住在哪”），和后来换到的新段。 */
const JIA_OLD_SESSION = 'sess-jia-old'
const JIA_NEW_SESSION = 'sess-jia-new'

/** 适配层填的口子：会话编号 → Bot 编号。数它被问了几次（验“每次都现问”）。 */
function roster() {
  const self = {
    asked: 0,
    /** 哪个会话是哪个 Bot 的；只有当前段在表上（旧段换走后就不在当前段表上了）。 */
    sessions: new Map<string, string>([[JIA_NEW_SESSION, JIA_BOT]]),
    sessionBot(sessionId: string): string | undefined { self.asked += 1; return self.sessions.get(sessionId) },
  }
  return self
}
type Roster = ReturnType<typeof roster>

const quiet = { info: () => {}, warn: () => {}, error: (m: string) => console.error(m) }
const newKernel = (store: ReturnType<typeof createMemoryStore>, agents: AgentPort, ports?: Roster) =>
  new Kernel({ store, agents, log: quiet, ...(ports === undefined ? {} : { sessionBot: (s: string) => ports.sessionBot(s) }) })

/** 账上有一支队伍。withOldSession 时甲的档案上记着它出生时的旧会话（和 attachSession 做的一样）；记录都是事后从账上重读的。 */
async function team(ports?: Roster, options: { withOldSession?: boolean; agents?: AgentPort } = {}) {
  const store = createMemoryStore()
  const agents = options.agents ?? countingAgents()
  const kernel = newKernel(store, agents, ports)
  await kernel.start()
  await kernel.importTeam(SPEC)
  if (options.withOldSession !== false) await kernel.attachSession(kernel.teamOf(SPEC.id)!.members[0].id, JIA_OLD_SESSION)
  const pick = (name: string): NodeRecord => {
    for (const [, record] of store.nodes.entries()) if (record.sheetId === SPEC.id && record.name === name) return record as NodeRecord
    throw new Error(`no node named ${name} on ${SPEC.id}`)
  }
  return { kernel, store, agents, captain: pick('队长'), jia: pick('甲'), yi: pick('乙') }
}

test('① 认得出：带 botId 的队员换了一段，宿主拿新段编号来问，经 sessionBot 翻成 Bot 编号找到同一位', async () => {
  const ports = roster()
  const { kernel, jia } = await team(ports)
  // 档案上记的是旧段；新段不在会话索引里
  assert.equal(jia.sessionId, JIA_OLD_SESSION)
  assert.equal(jia.botId, JIA_BOT)
  // 新段编号 → 同一位队员（不是 undefined，也不是别人）
  const found = kernel.nodeOfSession(JIA_NEW_SESSION)
  // botId 是步 2（A2）加进 NodeRef 的：内核经 refOf 原样带出去给适配层、自己不读——适配层送话前拿它问名单“此刻住在哪”。
  assert.deepEqual(found, { sheetId: SPEC.id, nodeId: jia.id, sessionId: JIA_OLD_SESSION, kind: 'worker', name: '甲', duty: jia.duty, botId: JIA_BOT })
  // 旧段编号照旧认得出（它还在会话索引里）
  assert.equal(kernel.nodeOfSession(JIA_OLD_SESSION)?.nodeId, jia.id)
  // 底稿也是同一位的
  const briefing = kernel.briefing(JIA_NEW_SESSION)
  assert.equal(briefing?.name, '甲')
  assert.equal(briefing?.charter, jia.charter)
})

test('② 换段还认得出，而且每次都现问：换到第三段，再问还到甲；问几次就查几次', async () => {
  const ports = roster()
  const { kernel, jia } = await team(ports)
  assert.equal(kernel.nodeOfSession(JIA_NEW_SESSION)?.nodeId, jia.id)
  assert.equal(ports.asked, 1)
  // 再问同一个：还是去问适配层（没存结果）
  assert.equal(kernel.briefing(JIA_NEW_SESSION)?.name, '甲')
  assert.equal(ports.asked, 2)
  // 又压缩了一次，换到第三段；上一段不再是当前段
  const THIRD = 'sess-jia-third'
  ports.sessions = new Map([[THIRD, JIA_BOT]])
  assert.equal(kernel.nodeOfSession(JIA_NEW_SESSION), undefined, '上一段换走了、适配层不再认它——内核不靠存下来的结果认人')
  assert.equal(kernel.nodeOfSession(THIRD)?.nodeId, jia.id)
  assert.equal(ports.asked, 4)
  assert.equal(kernel.briefing(THIRD)?.name, '甲')
})

test('③ 不填口子 ＝ 以前的行为：带 botId 的队员拿新段编号问，认不出；出生出来的队员照旧按会话编号认', async () => {
  const { kernel, captain, jia, yi } = await team()
  // 新段：认不出（以前没有这条路）
  assert.equal(kernel.nodeOfSession(JIA_NEW_SESSION), undefined)
  assert.equal(kernel.briefing(JIA_NEW_SESSION), undefined)
  // 旧段（档案上记着的）：照旧认得出——带了 botId 不妨碍今天这条路
  assert.equal(kernel.nodeOfSession(JIA_OLD_SESSION)?.nodeId, jia.id)
  // 乙是出生出来的、不带 botId：记上会话就认得出
  assert.equal(yi.botId, undefined)
  await kernel.attachSession(yi.id, 'sess-yi')
  assert.equal(kernel.nodeOfSession('sess-yi')?.nodeId, yi.id)
  // 队长接的是 Bot、档案上没会话：按会话问不到（和以前没出生一样）
  assert.equal(captain.botId, SPEC.captain.botId)
  assert.equal(kernel.nodeOfSession('sess-captain-x'), undefined)
})

test('④ 两条索引一个真相：按会话编号（档案上记的）和经 Bot 编号（现问的）到同一位；重开内核两条都还在', async () => {
  const { store, agents, jia } = await team()
  // 搬进来时档案上就带 botId
  assert.equal(store.nodes.get(jia.id)?.botId, JIA_BOT)
  // 重开：填上口子
  const ports = roster()
  const reopened = newKernel(store, agents, ports)
  await reopened.start()
  const bySession = reopened.nodeOfSession(JIA_OLD_SESSION)
  const byBot = reopened.nodeOfSession(JIA_NEW_SESSION)
  assert.equal(bySession?.nodeId, jia.id)
  assert.deepEqual(byBot, bySession, '两条路到的是同一位、同一份底稿')
})

test('④ 搬进来的档案上带 botId：队长和甲有，乙没有；有它的那两位，记录里就多这一个键', async () => {
  // 谁都没 attachSession：记录就是 importTeam 写下的样子
  const { captain, jia, yi } = await team(undefined, { withOldSession: false })
  assert.equal(captain.botId, SPEC.captain.botId)
  assert.equal(jia.botId, JIA_BOT)
  assert.equal('botId' in yi, false, '不带 botId 的队员，记录里连这个键都没有（不是写了个 undefined）')
  // 把 botId 拿掉，队长和甲的记录里没有乙没有的键
  const { botId: _c, ...captainRest } = captain
  const { botId: _j, ...jiaRest } = jia
  for (const key of Object.keys(captainRest)) assert.ok(key in yi, `队长的记录多了一个乙没有的键：${key}`)
  for (const key of Object.keys(jiaRest)) assert.ok(key in yi, `甲的记录多了一个乙没有的键：${key}`)
  for (const key of Object.keys(yi)) assert.ok(key in jiaRest, `乙的记录多了一个甲没有的键：${key}`)
  // 不填 botId 的 spec 搬进来，记录里也没有这个键
  const bare = createMemoryStore()
  const bareKernel = newKernel(bare, countingAgents())
  await bareKernel.start()
  await bareKernel.importTeam({ ...SPEC, captain: { name: '队长', duty: '带队伍', charter: '你是队长。', bounds: '' }, members: [{ name: '甲', duty: '管资料', charter: '你是甲。', bounds: '' }] })
  for (const [, record] of bare.nodes.entries()) assert.equal('botId' in record, false)
})

// ================================================================
// 步 2 · A2：内核这一侧——botId 原样带出去；够不着的队员画成“需要你”
// ================================================================

/** 这一句是测试自己的（产品那句在适配层 phrases.ts，定稿权在 Athena）。 */
const LOST = '找不到「甲」现在的聊天'

/** 说得出“够不着”的队员口子：lost 里记着 Bot 编号的队员，status 回 unreachable；还记下 send 收到的每一位（NodeRef）。 */
function reachAgents(): AgentPort & { lost: Set<string>; refs: NodeRef[] } {
  const self = {
    sent: 0,
    lost: new Set<string>(),
    refs: [] as NodeRef[],
    async send(node: NodeRef) { self.sent += 1; self.refs.push(node); return { messageId: `m${self.sent}` } },
    status(node: NodeRef) {
      return node.botId !== undefined && self.lost.has(node.botId) ? { live: false, running: false, unreachable: LOST } : { live: true, running: false }
    },
    async conversation() { return [] },
    async availableTools() { return [] },
    async listSkills() { return [] },
    events: { onMessage: () => () => {}, onStatus: () => () => {}, onError: () => () => {} },
  }
  self satisfies AgentPort
  return self
}

const viewOf = (kernel: Kernel): Promise<SheetView> => kernel.read('getSheet', { id: SPEC.id }) as Promise<SheetView>
const rowOf = async (kernel: Kernel): Promise<SheetSummary | undefined> => ((await kernel.read('listSheets', {})) as SheetSummary[]).find((s) => s.id === SPEC.id)
const say = (kernel: Kernel, nodeId: string, text: string) => kernel.command({ commandId: `talk-${Math.random()}`, sheetId: SPEC.id, type: 'node.talk', payload: { nodeId, text } })

test('⑤ A2：内核调队员口子时把 botId 原样带出去——档案上有才带，没有的连键都没有；旧段编号照旧带着（内核不替谁判断它新不新）', async () => {
  const agents = reachAgents()
  const { kernel, jia, yi } = await team(undefined, { agents })
  await kernel.attachSession(yi.id, 'sess-yi')
  // 查得到的那一位（nodeOfSession）带着
  assert.equal(kernel.nodeOfSession(JIA_OLD_SESSION)?.botId, JIA_BOT)
  assert.equal('botId' in kernel.nodeOfSession('sess-yi')!, false, '乙不带 botId：不多出这个键')
  // 送话时口子收到的那一位也带着：内核 27 处都经 refOf，这里验 send 这一条
  await kernel.sealCaptain(SPEC.id)
  const receipt = await say(kernel, jia.id, '在吗')
  assert.equal(receipt.ok, true, `话该交给口子；实际：${JSON.stringify(receipt)}`)
  assert.deepEqual(agents.refs.at(-1), { sheetId: SPEC.id, nodeId: jia.id, sessionId: JIA_OLD_SESSION, kind: 'worker', name: '甲', botId: JIA_BOT })
  await say(kernel, yi.id, '在吗')
  assert.deepEqual(agents.refs.at(-1), { sheetId: SPEC.id, nodeId: yi.id, sessionId: 'sess-yi', kind: 'worker', name: '乙' })
  kernel.dispose()
})

test('⑥ A2：口子说这位够不着——名牌画成“需要你”、说明是那一句；图纸“需要你”；底栏数上它、不写“一切正常”；总目录“需要我”数上它；找回来了就回到原样', async () => {
  const agents = reachAgents()
  const { kernel, jia, yi } = await team(undefined, { agents })
  await kernel.sealCaptain(SPEC.id)
  try {
    // 没人够不着：和以前一模一样
    assert.equal((await viewOf(kernel)).statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 0)
    // 甲够不着了
    agents.lost.add(JIA_BOT)
    let view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'needs-you')
    assert.deepEqual(view.nodes.find((n) => n.id === jia.id)?.badge, { state: 'needs-you', label: '需要你', note: LOST })
    assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.state, 'idle', '别的队员照旧')
    assert.equal(view.statusLine, '1 位队员找不到，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.status, 'needs-you')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 1, '总目录的“需要我”数上它')
    // 队长也够不着：两位
    agents.lost.add(SPEC.captain.botId!)
    view = await viewOf(kernel)
    assert.equal(view.statusLine, '2 位队员找不到，需要你看一眼 · 1 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 2)
    assert.equal(agents.refs.length, 0, '内核没有因为“够不着”自己去送什么——拒不拒是口子的事')
    // 找回来了：回到原样，一句不多
    agents.lost.clear()
    assert.equal((await viewOf(kernel)).statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 0)
  } finally {
    kernel.dispose()
  }
})

test('⑥ A2：图纸暂停着也照画——暂停解决不了它（和“商量了太多轮”一个待遇）；别的队员还是“暂停”', async () => {
  const agents = reachAgents()
  const { kernel, store, jia, yi } = await team(undefined, { agents })
  await kernel.sealCaptain(SPEC.id)
  try {
    await store.sheets.update(SPEC.id, (s) => ({ ...s, paused: true }))
    agents.lost.add(JIA_BOT)
    const view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'needs-you', '暂停的图纸上还是“需要你”')
    assert.deepEqual(view.nodes.find((n) => n.id === jia.id)?.badge, { state: 'needs-you', label: '需要你', note: LOST })
    assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.state, 'paused', '乙照旧是“暂停”')
    // 暂停的图纸本来就不写“等着接活”（暂停着的队员不算空闲）；只多出“找不到”这一截
    assert.equal(view.statusLine, '1 位队员找不到，需要你看一眼 · 继承 3 个圈')
  } finally {
    kernel.dispose()
  }
})

test('⑦ A2：够不着的队员，对话面板照样打得开——读不到话就是空的，状态带着那一句，不报错', async () => {
  const agents = reachAgents()
  const { kernel, jia } = await team(undefined, { agents })
  await kernel.sealCaptain(SPEC.id)
  try {
    agents.lost.add(JIA_BOT)
    const conversation = await kernel.read('getConversation', { sheetId: SPEC.id, target: JSON.stringify({ kind: 'node', id: jia.id }) }) as Conversation
    assert.deepEqual(conversation.messages, [], '它的话读不到：空的，不是报错')
    assert.deepEqual(conversation.status, { state: 'needs-you', note: LOST }, '面板顶上带着那一句，用户看得出为什么是空的')
    assert.equal(conversation.canSend, true, '面板照旧能发——发出去被拒时回的是口子那两句（适配层验）')
  } finally {
    kernel.dispose()
  }
})

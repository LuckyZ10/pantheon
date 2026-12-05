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
 * 步 2（A3）内核这一侧，在文件最后：
 *   ⑧ 口子说“够不着”的那一位，撞上「还没出生，稍等」那八道闸（说话、跟圈说、加人、开始、换人、交活、提异议、派活）——
 *      改回口子那两句，不再说“稍等”（等多久都不会自己出生）；口子不说 ＝ 以前，原句一个字不变；
 *   ⑨ 队长找不到那一相：图纸“需要你”、队长名牌照旧写圈名、底栏点名队长、开始的按钮暗着；找回来了全复原；
 *   ⑩ 出生被搁下的队员（口子说 held）：名牌照旧“需要你”，底栏另数一句“还没出生”，不和“找不到”混在一起；
 *   ⑪ 内核每一处送话都经 refOf（Theseus 步 1 清单②那 21 处）。
 * 工具挂不上时出声但放行（Hermes 12-04 定），内核这一侧，在文件最后：
 *   ⑫ 接上来的队员身上工具没挂全（口子说 toolsIncomplete）：画成“需要你”，底栏另数一句、不和“找不到”混在一起；队长没挂全时名牌照旧写圈名（不写长句）；
 *   ⑬ 图纸暂停着也照画；
 *   ⑭ 队长的工具没挂全时点“开始”：不拦——话照常送到、照常记开始了一轮；同时留话（一条提示 + 过程记录里一笔“要你看”）；
 *   ⑮ 队长还冷着、挂不上要到叫醒它那一刻才知道（宿主重启之后就是这样）：第一次点就留话——队长的工具状态在话送到之后才读。
 * 队员的状态是叠着算的（project.ts 的 deriveNode；验证审指出这个先后没有测试守着），在文件最后：
 *   ⑯ 同一位身上叠着两样以上时名牌写哪句：照现有的先后写死——不在了 → 够不着 → 工具没挂全 → 身上带着没解决的事 → 暂停；
 *   ⑰ 出错和够不着／没挂全同在一张图上时底栏说哪句：只说出错那一句（这种组合口径未定——照现状写死，不是定了）。
 * 「这个 Bot 现在住哪」（botSession）内核没有读它的地方，这里不验——那是适配层的事（适配层 test/attach-bots.test.ts）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Kernel, KernelError, createMemoryStore, type AgentPort, type AgentStatus, type NodeRecord, type NodeRef, type TeamSpec } from '../src/index.ts'
import type { Conversation, ErrorShape, Push, SheetSummary, SheetView } from '../../contract/src/index.ts'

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

/** 这两句是测试自己的（产品那两句在适配层 phrases.ts，定稿权在 Athena）。 */
const LOST = { message: '找不到「甲」现在的聊天', whatYouCanDo: '去对话列表里点开甲一次' } as const
/** 队长够不着那两句（同上，A3 用）。 */
const CAPTAIN_LOST = { message: '找不到「队长」现在的聊天', whatYouCanDo: '去对话列表里点开队长一次' } as const
/** 出生被搁下的队员那一句（适配层 BIRTH_HELD 的测试版）。 */
const HELD = '还没上岗：队长找不到，没人派它出来'
/** 接上来的队员身上工具没挂全那两句（适配层 ATTACHED_TOOLS_INCOMPLETE 的测试版）；队长那两句同上。 */
const SHORT = { message: '这位队员接不了图上的活', whatYouCanDo: '把插件关掉再打开' } as const
const CAPTAIN_SHORT = { message: '队长派不了活', whatYouCanDo: '把插件关掉再打开' } as const

/**
 * 说得出“够不着”的队员口子：lost 里记着 Bot 编号的队员，status 回 unreachable（带着那两句）；held 里记着队员编号的，
 * status 回 unreachable 带 held（还没出生、出生被搁下——适配层 heldBirths 那一句）；short 里记着队员编号的，
 * status 回 toolsIncomplete（接上来的 Bot 本人，工具没挂全、放行了——活没活照实说）；还记下 send 收到的每一位（NodeRef）。
 */
function reachAgents(): AgentPort & { lost: Map<string, { message: string; whatYouCanDo?: string }>; held: Set<string>; short: Map<string, { message: string; whatYouCanDo?: string }>; refs: NodeRef[] } {
  const self = {
    sent: 0,
    /** Bot 编号 → 此刻够不着时口子说的那两句。 */
    lost: new Map<string, { message: string; whatYouCanDo?: string }>(),
    /** 出生被搁下的队员编号。 */
    held: new Set<string>(),
    /** 队员编号 → 它身上工具没挂全时口子说的那两句。 */
    short: new Map<string, { message: string; whatYouCanDo?: string }>(),
    refs: [] as NodeRef[],
    async send(node: NodeRef) { self.sent += 1; self.refs.push(node); return { messageId: `m${self.sent}` } },
    status(node: NodeRef): AgentStatus {
      const lost = node.botId === undefined ? undefined : self.lost.get(node.botId)
      if (lost !== undefined) return { live: false, running: false, unreachable: lost }
      if (self.held.has(node.nodeId)) return { live: false, running: false, unreachable: { message: HELD }, held: true }
      const short = self.short.get(node.nodeId)
      if (short !== undefined) return { live: true, running: false, toolsIncomplete: short }
      return { live: true, running: false }
    },
    // 有 spawn：不然 node.add 第一步就回“还没做好”，守不到它那道闸（A3）。这两组测试里没人真出生。
    async spawn() { throw new Error('nobody is born in these tests') },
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
    agents.lost.set(JIA_BOT, LOST)
    let view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'needs-you')
    assert.deepEqual(view.nodes.find((n) => n.id === jia.id)?.badge, { state: 'needs-you', label: '需要你', note: LOST.message })
    assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.state, 'idle', '别的队员照旧')
    assert.equal(view.statusLine, '1 位队员找不到，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.status, 'needs-you')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 1, '总目录的“需要我”数上它')
    // 队长也够不着：两位（A3 起底栏点名队长——树根不在线和一位队员不在线不是一回事）
    agents.lost.set(SPEC.captain.botId!, CAPTAIN_LOST)
    view = await viewOf(kernel)
    assert.equal(view.statusLine, '队长和另 1 位队员找不到，需要你看一眼 · 1 位队员等着接活 · 继承 3 个圈')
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
    agents.lost.set(JIA_BOT, LOST)
    const view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'needs-you', '暂停的图纸上还是“需要你”')
    assert.deepEqual(view.nodes.find((n) => n.id === jia.id)?.badge, { state: 'needs-you', label: '需要你', note: LOST.message })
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
    agents.lost.set(JIA_BOT, LOST)
    const conversation = await kernel.read('getConversation', { sheetId: SPEC.id, target: JSON.stringify({ kind: 'node', id: jia.id }) }) as Conversation
    assert.deepEqual(conversation.messages, [], '它的话读不到：空的，不是报错')
    assert.deepEqual(conversation.status, { state: 'needs-you', note: LOST.message }, '面板顶上带着那一句，用户看得出为什么是空的')
    assert.equal(conversation.canSend, true, '面板照旧能发——发出去被拒时回的是口子那两句（适配层验）')
  } finally {
    kernel.dispose()
  }
})

// ================================================================
// 步 2 · A3：内核这一侧——口子说“够不着”的那一位，撞上「还没出生，稍等」的闸时改回口子那两句；口子不说 ＝ 以前
// ================================================================

/** 档案上记着的旧段 / 出生时的会话（attachSession 做的事）：这几条测试里给“要开口说话、要派活”的那两位用。 */
const CAPTAIN_OLD_SESSION = 'sess-captain-old'
const YI_SESSION = 'sess-yi'
/** 队长的 Bot 编号。 */
const CAPTAIN_BOT = SPEC.captain.botId!

/**
 * 一支「已经合上」的队伍，像适配层搬进来之后的样子：队长合上了（sealCaptain），不算在组队；
 * 档案上谁有会话由调用方定。默认谁都没有——接上来的两位查不到、出生出来的那位还没生时就是这样。
 */
async function sealedTeam(agents: AgentPort, sessions: { captain?: string; yi?: string } = {}) {
  const made = await team(undefined, { agents, withOldSession: false })
  if (sessions.captain !== undefined) await made.kernel.attachSession(made.captain.id, sessions.captain)
  if (sessions.yi !== undefined) await made.kernel.attachSession(made.yi.id, sessions.yi)
  await made.kernel.sealCaptain(SPEC.id)
  return made
}

type Refusal = Pick<ErrorShape, 'code' | 'message' | 'whatYouCanDo'>
/** 一次被拒：命令回执、工具那边的拒绝，都收成 { code, message, whatYouCanDo }。没被拒就当场失败。 */
async function refusalOf(attempt: () => Promise<unknown>): Promise<Refusal> {
  let outcome: unknown
  try {
    outcome = await attempt()
  } catch (error) {
    if (!(error instanceof KernelError)) throw error
    return { code: error.code, message: error.message, ...(error.whatYouCanDo === undefined ? {} : { whatYouCanDo: error.whatYouCanDo }) }
  }
  const receipt = outcome as { ok: boolean; error: Refusal }
  assert.equal(receipt.ok, false, `该被拒；实际：${JSON.stringify(outcome)}`)
  return receipt.error
}

/** 以前那八道闸的原话里跟着的那半句。 */
const WAIT = '稍等'

interface Gate {
  /** 测试名里那道闸叫什么。 */
  title: string
  /** 队伍的档案：谁有会话（要开口说话、要派活的那两位才要）。 */
  sessions?: { captain?: string; yi?: string }
  /** 哪一位够不着（Bot 编号），口子说的那两句。 */
  lost: string
  words: { message: string; whatYouCanDo?: string }
  /** 撞闸的那一下。 */
  hit: (made: Awaited<ReturnType<typeof sealedTeam>>) => Promise<unknown>
  /** 口子不说时，以前回的原话（照 kernel.ts 那道闸抄的）。 */
  before: Refusal
}

const GATES: Gate[] = [
  {
    title: '跟甲说话（node.talk）',
    lost: JIA_BOT,
    words: LOST,
    hit: ({ kernel, jia }) => say(kernel, jia.id, '在吗'),
    before: { code: 'assembling', message: '「甲」还没上岗', whatYouCanDo: WAIT },
  },
  {
    title: '加一位队员（node.add）——新队员得由队长派出来',
    lost: CAPTAIN_BOT,
    words: CAPTAIN_LOST,
    hit: ({ kernel }) => kernel.command({ commandId: 'add', sheetId: SPEC.id, type: 'node.add', payload: { name: '丙', duty: '搭把手', at: { x: 10, y: 10 } } }),
    before: { code: 'assembling', message: '队长还没上岗，加不了人', whatYouCanDo: WAIT },
  },
  {
    title: '跟队长那个圈说话（domain.talk）',
    lost: CAPTAIN_BOT,
    words: CAPTAIN_LOST,
    hit: ({ kernel }) => kernel.command({ commandId: 'talk-domain', sheetId: SPEC.id, type: 'domain.talk', payload: { domainId: `${SPEC.id}-captain`, text: '队长在吗' } }),
    before: { code: 'assembling', message: '「队长」还没上岗', whatYouCanDo: WAIT },
  },
  {
    title: '开始一轮（run.start）',
    lost: CAPTAIN_BOT,
    words: CAPTAIN_LOST,
    hit: ({ kernel }) => kernel.command({ commandId: 'run', sheetId: SPEC.id, type: 'run.start', payload: { id: SPEC.id, input: '出个图' } }),
    before: { code: 'assembling', message: '「队长」还没上岗', whatYouCanDo: WAIT },
  },
  {
    title: '把一件活换给甲（task.reassign）',
    sessions: { captain: CAPTAIN_OLD_SESSION, yi: YI_SESSION },
    lost: JIA_BOT,
    words: LOST,
    hit: async ({ kernel, yi, jia }) => {
      const held = await kernel.assignTask(CAPTAIN_OLD_SESSION, { nodeId: yi.id, title: '乙的活', brief: { what: '出图', forWhom: '队长', caresMost: '别拖' } })
      return kernel.command({ commandId: 'move', sheetId: SPEC.id, type: 'task.reassign', payload: { taskId: held.taskId, to: jia.id } })
    },
    before: { code: 'assembling', message: '「甲」还没上岗', whatYouCanDo: WAIT },
  },
  {
    title: '队长把一件活交给甲（handOver）',
    sessions: { captain: CAPTAIN_OLD_SESSION },
    lost: JIA_BOT,
    words: LOST,
    hit: ({ kernel }) => kernel.handOver(CAPTAIN_OLD_SESSION, `${SPEC.id}-task-1`, { key: 'page-1', what: '第 1 页的图' }),
    before: { code: 'assembling', message: '下游这位还没上岗', whatYouCanDo: WAIT },
  },
  {
    title: '乙在线上提异议，上游是队长（raiseIssue）',
    sessions: { yi: YI_SESSION },
    lost: CAPTAIN_BOT,
    words: CAPTAIN_LOST,
    hit: ({ kernel }) => kernel.raiseIssue(YI_SESSION, `${SPEC.id}-task-2`, '缺一份数据', '请补数据', 'call-raise'),
    before: { code: 'assembling', message: '「队长」还没上岗', whatYouCanDo: WAIT },
  },
  {
    title: '队长派活给甲（assignTask）',
    sessions: { captain: CAPTAIN_OLD_SESSION },
    lost: JIA_BOT,
    words: LOST,
    hit: ({ kernel, jia }) => kernel.assignTask(CAPTAIN_OLD_SESSION, { nodeId: jia.id, title: '甲的活', brief: { what: '整理资料', forWhom: '队长', caresMost: '别漏' } }),
    before: { code: 'assembling', message: '「甲」还没上岗', whatYouCanDo: WAIT },
  },
]

for (const [index, gate] of GATES.entries()) {
  test(`⑧ A3.${index + 1} ${gate.title}：口子说够不着 → 回口子那两句（needs-you），不说“还没出生，稍等”；口子不说 → 原句一个字不变`, async () => {
    // 口子说这位此刻够不着：等多久都不会自己出生，“稍等”是骗人——回口子那两句。
    const agents = reachAgents()
    const lost = await sealedTeam(agents, gate.sessions)
    try {
      agents.lost.set(gate.lost, gate.words)
      assert.deepEqual(await refusalOf(() => gate.hit(lost)), { code: 'needs-you', ...gate.words })
    } finally {
      lost.kernel.dispose()
    }
    // 口子不说（没装 DS Bot 的宿主、出生出来的队员）＝ 以前：那道闸一个字不变。
    const plain = await sealedTeam(reachAgents(), gate.sessions)
    try {
      assert.deepEqual(await refusalOf(() => gate.hit(plain)), gate.before)
    } finally {
      plain.kernel.dispose()
    }
  })
}

test('⑨ A3 队长找不到那一相：图纸“需要你”、队长名牌照旧写圈名、底栏点名队长、开始的按钮暗着（和内核拒绝开始是同一个判断）；真去开始，一个字不记；找回来了全复原', async () => {
  const agents = reachAgents()
  const { kernel, store, yi } = await sealedTeam(agents)
  try {
    // 队长找得到（口子不说）：和以前一模一样。名牌写的是圈名：队长那个圈继承自母体的「领袖」，名字跟母体走
    let view = await viewOf(kernel)
    assert.equal(view.captain.name, '领袖', '队长名牌写的是圈名')
    assert.equal(view.canRun, true)
    // 队长找不到了
    agents.lost.set(CAPTAIN_BOT, CAPTAIN_LOST)
    view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'needs-you')
    assert.equal((await rowOf(kernel))?.statusLabel, '需要你', '总目录卡片上写“需要你”')
    // 名牌不换字，照旧写圈名（Athena 07 号的 H 节：长句进名牌会被卡片压住；合主线时把主线的做法带进来，队长挂不上工具那一支早就这样了）。
    // 那句“现在怎么了”在底栏里。
    assert.equal(view.captain.name, '领袖', '队长名牌照旧写圈名')
    assert.notEqual(view.captain.name, CAPTAIN_LOST.message, '那句长话不进名牌')
    assert.deepEqual(view.nodes.find((n) => n.id === yi.id)?.badge, { state: 'idle', label: '空闲', note: '等着接活' }, '够得着的队员照旧')
    assert.equal(view.statusLine, '队长找不到，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈', '底栏点名队长')
    assert.equal(view.canRun, false, '开始的话送不到：按钮暗着')
    // 真去开始：内核拒，回那两句；图纸上、账上、口子那儿一个字不记
    const changesBefore = [...store.changes.entries()].length
    assert.deepEqual(await refusalOf(() => kernel.command({ commandId: 'run', sheetId: SPEC.id, type: 'run.start', payload: { id: SPEC.id, input: '出个图' } })), { code: 'needs-you', ...CAPTAIN_LOST })
    assert.equal(store.sheets.get(SPEC.id)?.run, undefined, '图纸上没有这一轮')
    assert.equal([...store.changes.entries()].length, changesBefore, '账上一笔没多')
    assert.equal(agents.refs.length, 0, '话没交出去')
    // 找回来了：全复原，一句不多
    agents.lost.clear()
    view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'idle')
    assert.equal(view.captain.name, '领袖')
    assert.equal(view.statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
    assert.equal(view.canRun, true)
  } finally {
    kernel.dispose()
  }
})

test('⑩ A3 出生被搁下的队员（口子说 held）：名牌照旧“需要你”写那一句、图纸“需要你”、总目录数上它；底栏另数一句“还没出生”，不和“找不到”混在一起，也不写“一切正常”', async () => {
  const agents = reachAgents()
  const { kernel, yi } = await sealedTeam(agents)
  try {
    assert.equal((await viewOf(kernel)).statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
    agents.held.add(yi.id)
    let view = await viewOf(kernel)
    assert.deepEqual(view.nodes.find((n) => n.id === yi.id)?.badge, { state: 'needs-you', label: '需要你', note: HELD })
    assert.equal(view.sheet.status, 'needs-you')
    assert.equal(view.statusLine, '1 位队员还没上岗，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 1)
    // 和“找不到”同在一张图上：两截分开说，各数各的
    agents.lost.set(JIA_BOT, LOST)
    view = await viewOf(kernel)
    assert.equal(view.statusLine, '1 位队员找不到，需要你看一眼 · 1 位队员还没上岗，需要你看一眼 · 1 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 2)
  } finally {
    kernel.dispose()
  }
})

test('⑪ Theseus 清单②：内核每一处送话都经 refOf——botId 带得出去，适配层才认得出这位是接上来的本人（没有一处自己拼 NodeRef）', () => {
  const source = readFileSync(new URL('../src/kernel.ts', import.meta.url), 'utf8')
  // 数的是源码里 `agents.send(` 出现几处、其中几处第一个参数是 refOf(。两数相等 ＝ 没有一处自己拼 NodeRef。
  // 「不拿档案上的旧段去送」不在这条里：那是适配层 send 的事，A2①② 在假宿主上守（话落在当前段、旧段一条没有）。
  const sends = source.match(/agents\.send\(/g)?.length ?? 0
  const viaRef = source.match(/agents\.send\(refOf\(/g)?.length ?? 0
  assert.ok(sends > 0, '内核里该有送话的地方（这个数是 0 说明这条测试读错了文件）')
  assert.equal(viaRef, sends, `共 ${sends} 处 agents.send，其中 ${viaRef} 处第一个参数是 refOf(...)；别的那几处要改成 refOf，不然带 botId 的队员认不出来`)
})

test('⑫ 接上来的队员身上工具没挂全（口子说 toolsIncomplete）：名牌“需要你”写那一句、图纸“需要你”、底栏另数一句——不和“找不到”混在一起，也不写“一切正常”；总目录数上它；队长没挂全时底栏点名队长、队长名牌照旧写圈名；补上了就回到原样', async () => {
  const agents = reachAgents()
  const { kernel, captain, jia, yi } = await team(undefined, { agents })
  await kernel.sealCaptain(SPEC.id)
  try {
    assert.equal((await viewOf(kernel)).statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 0)
    // 队长名牌本来是圈名
    const plate = (await viewOf(kernel)).captain.name
    assert.notEqual(plate, CAPTAIN_SHORT.message)
    // 甲的工具没挂全
    agents.short.set(jia.id, SHORT)
    let view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'needs-you')
    assert.deepEqual(view.nodes.find((n) => n.id === jia.id)?.badge, { state: 'needs-you', label: '需要你', note: SHORT.message })
    assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.state, 'idle', '别的队员照旧')
    assert.equal(view.statusLine, '1 位队员接不了图上的活，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.status, 'needs-you')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 1, '总目录的“需要我”数上它')
    // 它够得着：开始不拦（Hermes 12-04 定）——点开始时留话说这一轮派不出去，见 ⑭
    assert.equal(view.canRun, true)
    // 队长也没挂全：底栏点名队长；队长的名牌**照旧写圈名、不写长句**（Hermes 12-04 定，改掉上一版“和找不到同一个做法”——
    // 那个写法也正被改掉：Athena 07 的 H 节写“名牌不换字”，长句进名牌会被卡片压住）。为什么、怎么办走底栏、点开始时留的话、页头下那条说明。
    agents.short.set(captain.id, CAPTAIN_SHORT)
    view = await viewOf(kernel)
    assert.equal(view.statusLine, '队长和另 1 位队员接不了图上的活，需要你看一眼 · 1 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 2)
    assert.equal(view.captain.name, plate, '队长名牌照旧写圈名，不写那一句')
    // 和“找不到”“还没出生”同在一张图上：三截分开说，各数各的
    agents.lost.set(JIA_BOT, LOST)
    agents.held.add(yi.id)
    view = await viewOf(kernel)
    assert.equal(view.statusLine, '1 位队员找不到，需要你看一眼 · 1 位队员还没上岗，需要你看一眼 · 队长派不了活，需要你看一眼 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 3)
    // 补上了：回到原样，一句不多
    agents.short.clear()
    agents.lost.clear()
    agents.held.clear()
    assert.equal((await viewOf(kernel)).statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 0)
    assert.equal((await viewOf(kernel)).captain.name, plate, '队长名牌回到圈名')
  } finally {
    kernel.dispose()
  }
})

test('⑬ 工具没挂全的队员，图纸暂停着也照画——暂停解决不了它；别的队员还是“暂停”', async () => {
  const agents = reachAgents()
  const { kernel, store, jia, yi } = await team(undefined, { agents })
  await kernel.sealCaptain(SPEC.id)
  try {
    await store.sheets.update(SPEC.id, (s) => ({ ...s, paused: true }))
    agents.short.set(jia.id, SHORT)
    const view = await viewOf(kernel)
    assert.equal(view.sheet.status, 'needs-you', '暂停的图纸上还是“需要你”')
    assert.deepEqual(view.nodes.find((n) => n.id === jia.id)?.badge, { state: 'needs-you', label: '需要你', note: SHORT.message })
    assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.state, 'paused', '乙照旧是“暂停”')
    // 暂停的图纸本来就不写“等着接活”；只多出“接不了图上的活”这一截
    assert.equal(view.statusLine, '1 位队员接不了图上的活，需要你看一眼 · 继承 3 个圈')
  } finally {
    kernel.dispose()
  }
})

/** 账上一支合了队的队伍（队长住在一段会话里，够得着）；日志收下来，推送也收下来。⑭⑮ 用。 */
const start = async (agents: AgentPort) => {
  const store = createMemoryStore()
  const lines: string[] = []
  const kernel = new Kernel({ store, agents, log: { info: () => {}, warn: (m: string) => lines.push(m), error: (m: string) => lines.push(m) } })
  await kernel.start()
  await kernel.importTeam(SPEC)
  const captain = kernel.teamOf(SPEC.id)!.captain!
  await kernel.attachSession(captain.id, 'sess-captain')
  await kernel.sealCaptain(SPEC.id)
  const pushes: Push[] = []
  kernel.subscribe((push) => { pushes.push(push) })
  return { kernel, store, captain, lines, pushes }
}
const run = (kernel: Kernel) => kernel.command({ commandId: `run-${Math.random()}`, sheetId: SPEC.id, type: 'run.start', payload: { id: SPEC.id, input: '出个图' } })
/** 过程记录里归“要你看”的那几笔（点“开始”时留的话）。 */
const leftWords = async (kernel: Kernel) => ((await kernel.read('getLog', { sheetId: SPEC.id })) as Array<{ text: string; kind: string }>).filter((entry) => entry.text.startsWith('开始了一轮，可是'))

/**
 * 冷着的队长（宿主重启之后就是这样）：叫醒它（send）之前，口子说不出它挂没挂全；叫醒之后才说得出——和真适配层一样
 * （挂工具在叫醒那一步，挂不上那时候才记账）。记录谁被叫醒过（队员编号）。
 */
function coldCaptain(phrases: { message: string; whatYouCanDo?: string }): { port: AgentPort; woken: string[]; refs: NodeRef[] } {
  const base = reachAgents()
  const woken: string[] = []
  const port = {
    ...base,
    async send(...args: Parameters<AgentPort['send']>) { woken.push(args[0].nodeId); return base.send(...args) },
    status(node: NodeRef): AgentStatus { return woken.includes(node.nodeId) ? { ...base.status(node), toolsIncomplete: phrases } : base.status(node) },
  }
  port satisfies AgentPort
  return { port, woken, refs: base.refs }
}

test('⑭ 队长的工具没挂全时点“开始”：不拦——话照常送到队长、照常记成开始了一轮；同时留话：一条提示说的是口子那句（队长派不了活），过程记录里多一笔“要你看”，日志写一行真话；队长挂全时点开始，这三样都没有', async () => {
  // 队长没挂全
  {
    const agents = reachAgents()
    const { kernel, store, captain, lines, pushes } = await start(agents)
    try {
      agents.short.set(captain.id, CAPTAIN_SHORT)
      assert.equal((await viewOf(kernel)).canRun, true, '按钮亮着：不拦')
      const sentBefore = agents.refs.length
      const receipt = await run(kernel)
      assert.equal(receipt.ok, true, `不拦；实际 ${JSON.stringify(receipt)}`)
      // 话到了队长手里，这一轮照常记下
      assert.equal(agents.refs.length, sentBefore + 1)
      assert.equal(agents.refs.at(-1)?.nodeId, captain.id)
      assert.ok(store.sheets.get(SPEC.id)?.run !== undefined, '图纸上记着这一轮')
      // 留话之一：一条提示（界面上摆在图纸页顶部居中，主线既有的），说的是口子那一句——队长派不了活、怎么办；这一笔不可撤销，提示上不带“撤销”
      const toasts = pushes.filter((push): push is Extract<Push, { kind: 'toast' }> => push.kind === 'toast')
      assert.equal(toasts.length, 1, '只提示这一条')
      assert.equal(toasts[0]?.text, CAPTAIN_SHORT.message)
      assert.equal(toasts[0]?.undoable, false)
      assert.equal(toasts[0]?.changeId, receipt.ok ? receipt.changeId : undefined, '提示挂在这一轮那一笔上')
      // 留话之二：过程记录里一笔，归“要你看”（界面也从这条路读）
      assert.deepEqual((await leftWords(kernel)).map((entry) => entry.text), [`开始了一轮，可是${CAPTAIN_SHORT.message}`])
      assert.equal((await leftWords(kernel))[0]?.kind, 'need')
      // 真话（谁、为什么）也写进日志
      const truth = `kernel: captain "队长" (${captain.id} on ${SPEC.id}) started a run with its tools incomplete; nothing can be handed out in this run: ${CAPTAIN_SHORT.message}`
      assert.equal(lines.filter((line) => line === truth).length, 1, `日志该有这一行；实际：\n${lines.join('\n')}`)
    } finally {
      kernel.dispose()
    }
  }
  // 队长挂全：正常的开始，这三样都没有
  {
    const { kernel, lines, pushes } = await start(reachAgents())
    try {
      const receipt = await run(kernel)
      assert.equal(receipt.ok, true, JSON.stringify(receipt))
      assert.equal(pushes.filter((push) => push.kind === 'toast').length, 0, '正常的开始不弹提示')
      assert.equal((await leftWords(kernel)).length, 0, '过程记录里没有这一笔')
      assert.equal(lines.some((line) => line.includes('tools incomplete')), false)
    } finally {
      kernel.dispose()
    }
  }
})

test('⑮ 队长还冷着、挂不上要到叫醒它那一刻才知道（宿主重启之后点“开始”就是这样；隔离宿主实跑出来的）：第一次点就留话——一条提示、过程记录里一笔“要你看”、日志一行，和队长早就挂着的时候一样；话照常送到、这一轮照常记下；提示是在话送到之后读的（不等队长读完）', async () => {
  const agents = coldCaptain(CAPTAIN_SHORT)
  const { kernel, store, captain, lines, pushes } = await start(agents.port)
  try {
    // 点之前：队长冷着，没人叫过它，口子还说不出它挂没挂全——图上什么都不显示（和真宿主重启之后一样）
    assert.deepEqual(agents.woken, [], '点之前没人叫过它')
    const before = await viewOf(kernel)
    assert.notEqual(before.sheet.status, 'needs-you', '点之前图上没有“需要你”')
    assert.doesNotMatch(before.statusLine, /派不了活/, '点之前底栏也没说')
    assert.equal(before.canRun, true, '按钮亮着：不拦')
    const receipt = await run(kernel)
    assert.equal(receipt.ok, true, `不拦；实际 ${JSON.stringify(receipt)}`)
    // 这一次点才把它叫活；话到了它手里，这一轮照常记下
    assert.deepEqual(agents.woken, [captain.id], '这一次点才把它叫活')
    assert.equal(agents.refs.at(-1)?.nodeId, captain.id)
    assert.ok(store.sheets.get(SPEC.id)?.run !== undefined, '图纸上记着这一轮')
    // 第一次点就留话（以前内核在叫醒之前读，读到的是“还没记下”，这三样要到第二次点才出）
    const toasts = pushes.filter((push): push is Extract<Push, { kind: 'toast' }> => push.kind === 'toast')
    assert.equal(toasts.length, 1, '第一次点就提示这一条')
    assert.equal(toasts[0]?.text, CAPTAIN_SHORT.message)
    assert.equal(toasts[0]?.undoable, false)
    assert.equal(toasts[0]?.changeId, receipt.ok ? receipt.changeId : undefined, '提示挂在这一轮那一笔上')
    assert.deepEqual((await leftWords(kernel)).map((entry) => entry.text), [`开始了一轮，可是${CAPTAIN_SHORT.message}`])
    assert.equal((await leftWords(kernel))[0]?.kind, 'need')
    const truth = `kernel: captain "队长" (${captain.id} on ${SPEC.id}) started a run with its tools incomplete; nothing can be handed out in this run: ${CAPTAIN_SHORT.message}`
    assert.equal(lines.filter((line) => line === truth).length, 1, `日志该有这一行；实际：\n${lines.join('\n')}`)
    // 留完话图上也记成“需要你”（口子这时候说得出）
    const after = await viewOf(kernel)
    assert.equal(after.sheet.status, 'needs-you')
    assert.match(after.statusLine, /^队长派不了活，需要你看一眼/)
  } finally {
    kernel.dispose()
  }
})

// ================================================================
// 队员的状态是叠着算的：同一位身上两样以上都有时名牌写哪句；出错和别的毛病同在一张图上时底栏说哪句
// ================================================================

/** 一般出错时“你能做什么”那一句（内核现有的；kernel.test.ts 里也是这个）。 */
const PROBLEM_HINT = '过一会儿再看；还在的话，看看过程记录'
/** 内核记那条系统说明要先拿位置，晚几毫秒；等它落定再收摊。 */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20))
/** 图纸暂停着、身上没别的毛病的队员的名牌。 */
const PAUSED = { state: 'paused', label: '先停着', note: '你让它先停着，随时可以继续' }

/**
 * 能把好几样叠在同一位身上的队员口子（⑯⑰ 用）。reachAgents 自己就按“够不着先说”排了序，量不出内核的先后——
 * said 里记着队员编号 → 口子对它的整份回答（原样回，几样一起给也行），没记的走 reachAgents 那套。
 * 另外把内核登记的出错监听收下来：fail 照 kernel.test.ts 的做法挨个叫一遍
 * （它身上那件没解决的事由内核自己立，测试不碰内核的内存）。
 */
function stackingAgents() {
  const base = reachAgents()
  /** 队员编号 → 口子的整份回答。 */
  const said = new Map<string, AgentStatus>()
  const errorListeners = new Set<Parameters<AgentPort['events']['onError']>[0]>()
  const port: AgentPort = {
    ...base,
    status(node: NodeRef): AgentStatus { return said.get(node.nodeId) ?? base.status(node) },
    events: { ...base.events, onError(listener) { errorListeners.add(listener); return () => errorListeners.delete(listener) } },
  }
  return {
    port,
    said,
    lost: base.lost,
    held: base.held,
    short: base.short,
    refs: base.refs,
    /** 宿主报这位队员出错了（一般出错那一路：不带“没有可用的 AI”那两句）。 */
    fail(sessionId: string, problem: string): void { for (const listener of errorListeners) listener(sessionId, problem) },
  }
}

test('⑯ 同一位身上叠着两样以上时名牌写哪句——照 deriveNode 现有的先后：不在了 → 够不着 → 工具没挂全 → 身上带着没解决的事 → 暂停。排在前面的说了，后面的让位；页头下的说明、总目录“一位一件”不丢；不在了就全不算', async () => {
  const agents = stackingAgents()
  const { kernel, store, jia, yi } = await team(undefined, { agents: agents.port })
  await kernel.sealCaptain(SPEC.id)
  const PROBLEM = '连不上 AI'
  /** 名牌后面那一句（不带名字，卡片上有）。 */
  const NOTE = `遇到一个问题：${PROBLEM}`
  /** 页头下的说明的第一行（带名字）。 */
  const SAID = `「甲」遇到一个问题：${PROBLEM}`
  /** 甲的名牌、页头下的说明、图纸状态、总目录数上它几件——一次读齐。 */
  const look = async () => {
    const view = await viewOf(kernel)
    return {
      badge: view.nodes.find((n) => n.id === jia.id)?.badge,
      notice: view.standingNotice,
      status: view.sheet.status,
      needsYou: (await rowOf(kernel))?.counts.needsYou,
    }
  }
  /** 甲身上带着那件没解决的事的整段时间里，这三样一直不变（名牌让不让位是另一回事）。 */
  const stillCarrying = (seen: Awaited<ReturnType<typeof look>>): void => {
    assert.deepEqual(seen.notice, { reason: 'node-problem', message: SAID, whatYouCanDo: PROBLEM_HINT }, '页头下的说明一直是甲那件：名牌让了位，这两句不丢')
    assert.equal(seen.status, 'needs-you', '图纸一直是“需要你”')
    assert.equal(seen.needsYou, 1, '总目录“一位一件”：甲身上叠着几样都只算一件')
  }
  try {
    // 只暂停这一样：甲“先停着”
    await store.sheets.update(SPEC.id, (s) => ({ ...s, paused: true }))
    let seen = await look()
    assert.deepEqual(seen.badge, PAUSED)
    assert.equal((await viewOf(kernel)).statusLine, '一切正常 · 继承 3 个圈')
    // 甲出错了：暂停让位——名牌“需要你”，写它身上那件事
    agents.fail(JIA_OLD_SESSION, PROBLEM)
    await settle()
    seen = await look()
    assert.deepEqual(seen.badge, { state: 'needs-you', label: '需要你', note: NOTE }, '“身上带着没解决的事”排在“暂停”前面')
    assert.deepEqual((await viewOf(kernel)).nodes.find((n) => n.id === yi.id)?.badge, PAUSED, '没带标记的队员照旧“先停着”')
    stillCarrying(seen)
    // 甲的工具也没挂全：名牌换成那两句的第一句，“遇到一个问题”让位
    agents.short.set(jia.id, SHORT)
    seen = await look()
    assert.deepEqual(seen.badge, { state: 'needs-you', label: '需要你', note: SHORT.message }, '“工具没挂全”排在“身上带着没解决的事”前面')
    stillCarrying(seen)
    // 甲又够不着了：名牌换成“找不到”那两句的第一句
    agents.lost.set(JIA_BOT, LOST)
    seen = await look()
    assert.deepEqual(seen.badge, { state: 'needs-you', label: '需要你', note: LOST.message }, '“够不着”排在“工具没挂全”“身上带着没解决的事”“暂停”前面')
    stillCarrying(seen)
    // 口子把“够不着”“没挂全”一起报（口子约定不同时给，见 ports.ts；真一起给了）：内核也按“够不着”先。
    // 上一步量不出这一条——reachAgents 自己就先报够不着。
    agents.lost.clear()
    agents.said.set(jia.id, { live: false, running: false, unreachable: LOST, toolsIncomplete: SHORT })
    seen = await look()
    assert.deepEqual(seen.badge, { state: 'needs-you', label: '需要你', note: LOST.message }, '够不着和没挂全一起报：“够不着”排在“工具没挂全”前面')
    stillCarrying(seen)
    // 够不着好了：回到“没挂全”那句
    agents.said.clear()
    seen = await look()
    assert.deepEqual(seen.badge, { state: 'needs-you', label: '需要你', note: SHORT.message })
    stillCarrying(seen)
    // 工具补上了：回到“遇到一个问题”那句（图纸还暂停着，还是它先）
    agents.short.clear()
    seen = await look()
    assert.deepEqual(seen.badge, { state: 'needs-you', label: '需要你', note: NOTE })
    stillCarrying(seen)
    // 图纸也恢复了：还是那一句；乙回到“等着接活”
    await store.sheets.update(SPEC.id, (s) => ({ ...s, paused: false }))
    seen = await look()
    assert.deepEqual(seen.badge, { state: 'needs-you', label: '需要你', note: NOTE })
    assert.deepEqual((await viewOf(kernel)).nodes.find((n) => n.id === yi.id)?.badge, { state: 'idle', label: '空闲', note: '等着接活' })
    stillCarrying(seen)
    // 甲不在了（那件没解决的事还带着，口子也照样报它够不着、没挂全）：全不算——名牌“空闲 / 不在了”，
    // 页头下的说明没了，总目录不数它，底栏照少了一位算。内核今天没有让队员离队的命令（departedAt 只有档案上带来的），
    // 这里照上面暂停那两步的做法直接改档案。
    agents.said.set(jia.id, { live: false, running: false, unreachable: LOST, toolsIncomplete: SHORT })
    assert.equal((await look()).badge?.note, LOST.message, '还在的时候：照旧“够不着”先')
    await store.nodes.update(jia.id, (n) => ({ ...n, departedAt: new Date().toISOString() }))
    const gone = await viewOf(kernel)
    assert.deepEqual(gone.nodes.find((n) => n.id === jia.id)?.badge, { state: 'idle', label: '空闲', note: '不在了' }, '“不在了”排在最前面')
    assert.equal(gone.nodes.find((n) => n.id === jia.id)?.departed, true)
    assert.equal(gone.standingNotice, undefined, '走了的队员身上带没带着标记，都不是这张图纸现在的事')
    assert.equal(gone.sheet.status, 'idle')
    assert.equal(gone.statusLine, '一切正常 · 2 位队员等着接活 · 继承 3 个圈', '底栏照少了一位算：不数“找不到”，也不说它那件事')
    assert.equal((await rowOf(kernel))?.counts.needsYou, 0)
  } finally {
    kernel.dispose()
  }
})

test('⑰ 出错和够不着／没挂全同在一张图上：底栏只说出错那一句，“找不到”“还没上岗”“派不了活”那几截都不数了；总目录照旧一位一件（这种组合口径未定——照现状写死，不是定了怎么说）', async () => {
  const PROBLEM = '连不上 AI'
  // 错叠在“找不到”那一位身上
  {
    const agents = stackingAgents()
    const { kernel, captain, yi } = await team(undefined, { agents: agents.port })
    await kernel.sealCaptain(SPEC.id)
    try {
      // 没人出错：三截分开说，各数各的（和 ⑫ 最后那张图一样）
      agents.lost.set(JIA_BOT, LOST)
      agents.held.add(yi.id)
      agents.short.set(captain.id, CAPTAIN_SHORT)
      let view = await viewOf(kernel)
      assert.equal(view.statusLine, '1 位队员找不到，需要你看一眼 · 1 位队员还没上岗，需要你看一眼 · 队长派不了活，需要你看一眼 · 继承 3 个圈')
      assert.equal(view.standingNotice, undefined)
      assert.equal((await rowOf(kernel))?.counts.needsYou, 3)
      // 甲出错了：底栏只剩这一句
      agents.fail(JIA_OLD_SESSION, PROBLEM)
      await settle()
      view = await viewOf(kernel)
      const SAID = `「甲」遇到一个问题：${PROBLEM}`
      assert.equal(view.statusLine, SAID, '图上有一位带着没解决的事：底栏只说这一句，别的几截不数')
      assert.deepEqual(view.standingNotice, { reason: 'node-problem', message: SAID, whatYouCanDo: PROBLEM_HINT })
      assert.equal(view.sheet.status, 'needs-you')
      assert.equal((await rowOf(kernel))?.counts.needsYou, 3, '总目录不因此少数：一位一件，还是三件')
      assert.deepEqual(view.nodes.find((n) => n.id === yi.id)?.badge, { state: 'needs-you', label: '需要你', note: HELD }, '名牌各写各的，不受底栏影响')
    } finally {
      kernel.dispose()
    }
  }
  // 错落在没叠别的毛病的那一位身上（队长），也一样
  {
    const agents = stackingAgents()
    const { kernel, captain, yi } = await team(undefined, { agents: agents.port })
    await kernel.attachSession(captain.id, CAPTAIN_OLD_SESSION)
    await kernel.sealCaptain(SPEC.id)
    try {
      agents.lost.set(JIA_BOT, LOST)
      agents.held.add(yi.id)
      assert.equal((await viewOf(kernel)).statusLine, '1 位队员找不到，需要你看一眼 · 1 位队员还没上岗，需要你看一眼 · 1 位队员等着接活 · 继承 3 个圈')
      agents.fail(CAPTAIN_OLD_SESSION, PROBLEM)
      await settle()
      const view = await viewOf(kernel)
      assert.equal(view.statusLine, `「队长」遇到一个问题：${PROBLEM}`, '不管错落在哪一位身上，底栏都只说出错那一句')
      assert.equal(view.standingNotice?.message, `「队长」遇到一个问题：${PROBLEM}`)
      assert.equal((await rowOf(kernel))?.counts.needsYou, 3)
    } finally {
      kernel.dispose()
    }
  }
})

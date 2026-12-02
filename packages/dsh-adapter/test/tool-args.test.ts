/**
 * 工具参数的翻译：模型给的松散 JSON → 内核要的严格形状。
 *
 * 只测这一层，因为它是真正容易错的地方，而且它不 import DSH、本机跑得起来。
 * tools.ts 本身依赖 @deepseek-ai/dsh-tools（宿主包，按 peer 声明装在 packages/dsh-adapter/node_modules 里）；
 * “工具定义合不合宿主的规矩、队长队员各自挂上了没有”由 test/tools-mount.test.ts 用宿主真的工具服务证明。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { translateAssign } from '../src/tool-args.ts'

test('task_assign 参数：原样翻给内核，可选的没给就不带', () => {
  const { input, droppedFacts } = translateAssign({
    node_id: 'demo-m1', title: '重排第 3 页', what: '重排', for_whom: '乙', cares_most: '页码对',
    edge_id: 'demo-task-1', write_scope: { facts: [{ kind: 'edge', id: 'demo-task-1' }], workspace: 'shared' },
    deadline_ms: 60000, cost_cap: 3,
  })
  assert.equal(droppedFacts, 0)
  assert.equal(input.nodeId, 'demo-m1')
  assert.equal(input.title, '重排第 3 页')
  assert.deepEqual(input.brief, { what: '重排', forWhom: '乙', caresMost: '页码对' })
  assert.equal(input.edgeId, 'demo-task-1')
  assert.deepEqual(input.writeScope, { facts: [{ kind: 'edge', id: 'demo-task-1' }], workspace: 'shared' })
  assert.equal(input.deadlineMs, 60000)
  assert.equal(input.costCap, 3)
})

test('不填 write_scope：只写自己的文件夹、不改图上的东西（§2.10 第 2 条默认）；可选的没给就不带', () => {
  const { input } = translateAssign({ node_id: 'demo-m1', title: '一件普通的活', what: '做', for_whom: '我', cares_most: '快' })
  assert.deepEqual(input.writeScope, { facts: [], workspace: 'own' })
  assert.equal('edgeId' in input, false)
  assert.equal('deadlineMs' in input, false)
  assert.equal('costCap' in input, false)
})

test('不合规的 fact 丢掉、不崩；数出来告诉队长，不悄悄吞', () => {
  const { input, droppedFacts } = translateAssign({
    node_id: 'x', title: 't', what: '', for_whom: '', cares_most: '',
    write_scope: {
      facts: [
        { kind: 'edge', id: 'ok-1' },      // 合规
        { kind: 'edge' },                   // 缺 id
        { kind: 'nonsense', id: 'x' },      // kind 不认
        { id: 'x' },                        // 缺 kind
        'garbage',                          // 根本不是对象
        null,
      ],
      workspace: 'whatever',                // 不是 'shared' 就当 own
    },
  })
  assert.deepEqual(input.writeScope.facts, [{ kind: 'edge', id: 'ok-1' }])
  assert.equal(droppedFacts, 5)
  assert.equal(input.writeScope.workspace, 'own')
})

test('write_scope 不是对象、facts 不是数组：都当没填，不崩', () => {
  for (const bad of [undefined, null, 'text', 42, { facts: 'nope' }]) {
    const { input } = translateAssign({ node_id: 'x', title: 't', what: '', for_whom: '', cares_most: '', write_scope: bad })
    assert.deepEqual(input.writeScope, { facts: [], workspace: 'own' })
  }
})

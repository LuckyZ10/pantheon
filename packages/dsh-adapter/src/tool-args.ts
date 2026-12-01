/**
 * 工具参数的翻译：把模型给的松散 JSON 翻成内核要的严格形状。
 *
 * 单独成文件、不 import DSH，是为了能测——tools.ts 依赖 @deepseek-ai/dsh-tools，
 * 在这个仓库里解析不到（它只在真宿主的 profile 里才有），所以那边只能做类型检查。
 * 真正容易错的是这一层：模型给的东西不合规时要丢掉、不能崩，也不能悄悄编一个。
 */

export type AssignArgs = Record<string, unknown>

export interface AssignInput {
  nodeId: string
  title: string
  brief: { what: string; forWhom: string; caresMost: string }
  edgeId?: string
  writeScope: { facts: Array<{ kind: 'edge' | 'node' | 'domain'; id: string }>; workspace: 'own' | 'shared' }
  deadlineMs?: number
  costCap?: number
}

/** 一条不合规的 fact 被丢掉了。调用方可以据此告诉模型“你写的哪里没被采纳”，不悄悄吞掉。 */
export interface TranslatedAssign {
  input: AssignInput
  droppedFacts: number
}

const ANCHOR_KINDS = new Set(['edge', 'node', 'domain'])

export function translateAssign(args: AssignArgs): TranslatedAssign {
  const scope = (args['write_scope'] ?? {}) as { facts?: unknown; workspace?: unknown }
  const rawFacts = Array.isArray(scope.facts) ? scope.facts : []
  const facts: AssignInput['writeScope']['facts'] = []
  for (const f of rawFacts) {
    const r = f as { kind?: unknown; id?: unknown } | null
    if (r !== null && typeof r?.kind === 'string' && ANCHOR_KINDS.has(r.kind) && typeof r?.id === 'string') {
      facts.push({ kind: r.kind as 'edge' | 'node' | 'domain', id: r.id })
    }
  }
  return {
    input: {
      nodeId: String(args['node_id'] ?? ''),
      title: String(args['title'] ?? ''),
      brief: { what: String(args['what'] ?? ''), forWhom: String(args['for_whom'] ?? ''), caresMost: String(args['cares_most'] ?? '') },
      ...(args['edge_id'] === undefined ? {} : { edgeId: String(args['edge_id']) }),
      writeScope: { facts, workspace: scope.workspace === 'shared' ? 'shared' : 'own' },
      ...(typeof args['deadline_ms'] === 'number' ? { deadlineMs: args['deadline_ms'] } : {}),
      ...(typeof args['cost_cap'] === 'number' ? { costCap: args['cost_cap'] } : {}),
    },
    droppedFacts: rawFacts.length - facts.length,
  }
}

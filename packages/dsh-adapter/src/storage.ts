/**
 * 储物柜：内核的九张业务表 + 一张内部表，落成 DSH 储物柜里的一个 domain（persistence-versioning.md §1）。
 * 内核只认表的动作，不认储物柜是谁；这里把宿主的表原样递给它。
 */
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { PANTHEON_DOMAIN, PANTHEON_TABLES } from '../../core/src/index.ts'
import type { StorePort } from '../../core/src/index.ts'
import type { DshContext, DshDomain, DshDomainSpec } from './dsh.ts'

/** 声明这个 domain：名字 `pantheon`、第 1 版、每条记录一个文档（一张图纸坏了只坏那张）。 */
export function pantheonDomainSpec(): DshDomainSpec {
  return defineDomain({
    name: PANTHEON_DOMAIN.name,
    version: PANTHEON_DOMAIN.version,
    layout: 'per-record',
    tables: {
      sheets: domainTable(PANTHEON_TABLES.sheets),
      nodes: domainTable(PANTHEON_TABLES.nodes),
      roles: domainTable(PANTHEON_TABLES.roles),
      edges: domainTable(PANTHEON_TABLES.edges),
      domains: domainTable(PANTHEON_TABLES.domains),
      annotations: domainTable(PANTHEON_TABLES.annotations),
      negotiations: domainTable(PANTHEON_TABLES.negotiations),
      tasks: domainTable(PANTHEON_TABLES.tasks),
      changes: domainTable(PANTHEON_TABLES.changes),
      mother: domainTable(PANTHEON_TABLES.mother),
      meta: domainTable(PANTHEON_TABLES.meta),
    },
  }) as unknown as DshDomainSpec
}

/** 打开它，交出内核要的样子。 */
export async function openPantheonStore(ctx: DshContext): Promise<{ store: StorePort; close(): Promise<void> }> {
  const facility = ctx.storageDomain
  if (facility === undefined) throw new Error('this host has no storage domain (dsh-storage-domain)')
  const domain: DshDomain = await facility.open(pantheonDomainSpec())
  const store = {
    sheets: domain.table('sheets'),
    nodes: domain.table('nodes'),
    roles: domain.table('roles'),
    edges: domain.table('edges'),
    domains: domain.table('domains'),
    annotations: domain.table('annotations'),
    negotiations: domain.table('negotiations'),
    tasks: domain.table('tasks'),
    changes: domain.table('changes'),
    mother: domain.table('mother'),
    meta: domain.table('meta'),
  } as unknown as StorePort
  return { store, close: () => domain.close() }
}

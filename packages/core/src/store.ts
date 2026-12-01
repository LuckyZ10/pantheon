/**
 * 内核和“储物柜”之间的话。内核不知道储物柜是谁（DSH 的 domain、内存、以后的别的什么），
 * 只认这几张表、这几个动作。形状和 DSH 储物柜的表一模一样，所以 DSH 适配层
 * 把宿主的表原样递进来就行，不用包一层。
 *
 * 三条规矩（persistence-versioning.md §1.2）：没有跨表的事务、没有二级索引、键都是单段字符串。
 * 所以一条命令要改几张表时，先记改动、再一张一张写；读“这位队员在哪些圈”走内存里的反查索引。
 */
import type {
  AnnotationRecord,
  ChangeRecord,
  DomainRecord,
  EdgeRecord,
  MetaRecord,
  MotherRecord,
  NegotiationRecord,
  NodeRecord,
  RoleRecord,
  SheetRecord,
  TaskRecord,
} from './model.ts'

export interface KvTablePort<K extends string = string, V = unknown> {
  /** 同步读一条；没有就是 undefined。 */
  get(key: K): V | undefined
  /** 全表的快照。 */
  entries(): IterableIterator<[K, V]>
  keys(): IterableIterator<K>
  readonly size: number
  /** 落盘之后才回。 */
  put(key: K, value: V): Promise<void>
  /** 原来有就删、回 true；本来就没有回 false。 */
  delete(key: K): Promise<boolean>
  /** 原子的读改写；键不存在抛错。 */
  update(key: K, fn: (current: V) => V): Promise<V>
}

export interface StorePort {
  sheets: KvTablePort<string, SheetRecord>
  nodes: KvTablePort<string, NodeRecord>
  roles: KvTablePort<string, RoleRecord>
  edges: KvTablePort<string, EdgeRecord>
  domains: KvTablePort<string, DomainRecord>
  annotations: KvTablePort<string, AnnotationRecord>
  negotiations: KvTablePort<string, NegotiationRecord>
  /** 任务与锁（W87）。锁是改动流里的事实；这张表是它落下来的样子，重启从 changes 重建。 */
  tasks: KvTablePort<string, TaskRecord>
  changes: KvTablePort<string, ChangeRecord>
  mother: KvTablePort<string, MotherRecord>
  meta: KvTablePort<string, MetaRecord>
}

/** 一张内存里的储物柜：测试用，也给还没接宿主的时候顶着。 */
export function createMemoryStore(): StorePort {
  function table<K extends string, V>(): KvTablePort<K, V> {
    const map = new Map<K, V>()
    return {
      get: (key) => map.get(key),
      entries: () => [...map.entries()][Symbol.iterator](),
      keys: () => [...map.keys()][Symbol.iterator](),
      get size() { return map.size },
      async put(key, value) { map.set(key, structuredClone(value)) },
      async delete(key) { return map.delete(key) },
      async update(key, fn) {
        if (!map.has(key)) throw new Error(`no record '${key}' to update`)
        const next = fn(map.get(key) as V)
        map.set(key, structuredClone(next))
        return structuredClone(next)
      },
    }
  }
  return {
    sheets: table(),
    nodes: table(),
    roles: table(),
    edges: table(),
    domains: table(),
    annotations: table(),
    negotiations: table(),
    tasks: table(),
    changes: table(),
    mother: table(),
    meta: table(),
  }
}

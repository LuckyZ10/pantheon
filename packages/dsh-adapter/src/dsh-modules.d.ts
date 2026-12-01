/**
 * 我们真用到的那几个 DSH 包的最小声明（手抄的，每一条都注着出处）。只是让这份代码不用把 DSH 的包拉下来
 * 就能自己说清楚“我要什么”；真正的对不对，靠在真宿主里跑（见 dsh.ts 的说明）。
 *
 * 为什么是手抄、不直接用宿主包里真的类型声明：试过。让类型检查去读 node_modules 里 @deepseek-ai/* 的真类型，
 * 类型检查的内存涨到 6GB 也跑不完（dsh-storage-domain 的类型声明一路牵出整个宿主）。所以这里留着最小结构。
 *
 * 代价要知道：手抄的声明“什么都收”。tools.ts 里 task_assign 的参数写法不合宿主的规矩，在这里一点错都不报，
 * 而宿主真的 defineTool 一构造就抛——五个队长工具因此在真宿主上一个都没挂上过，没人发现。
 * 所以凡是“宿主会核一遍”的东西（工具定义的参数写法、作用域里挂不挂得上），行为由 test/tools-mount.test.ts
 * 用宿主真的工具服务证明；这里的类型只证明我们自己前后一致。
 */
declare module '@deepseek-ai/dsh-storage-domain' {
  export function defineDomain<S extends import('./dsh.ts').DshDomainSpec>(spec: S): S
  export function domainTable<K extends string, V>(schema: { parse(value: unknown): V }): { valueSchema: { parse(value: unknown): V } }
}
declare module '@deepseek-ai/dsh-llm' {
  export function createUserMessage(input: { content: readonly import('./dsh.ts').DshContentBlock[]; source: { kind: string } }): import('./dsh.ts').DshMessage
}
declare module '@deepseek-ai/dsh-tools' {
  export function defineTool<T extends import('./dsh.ts').DshToolDefinition>(definition: T): T
}

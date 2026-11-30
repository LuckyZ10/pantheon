/**
 * 我们真用到的那几个 DSH 包的最小声明。只是让这份代码不用把 DSH 的包拉下来就能自己说清楚“我要什么”；
 * 真正的对不对，靠在真宿主里跑（见 dsh.ts 的说明）。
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

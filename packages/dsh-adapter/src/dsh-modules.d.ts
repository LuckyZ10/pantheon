/**
 * 我们真用到的那几个 DSH 包的最小声明（手抄的）。只是让这份代码不用把 DSH 的包拉下来就能自己说清楚“我要什么”；
 * 真正的对不对，靠在真宿主里跑（见 dsh.ts 的说明）。每块上面注着宿主那边真的声明在哪个文件。
 *
 * 为什么是手抄、不直接用宿主包里真的类型声明：
 *   - 宿主包带着真类型（lib/types/*.d.ts），但和这里写的形状差得远。比如 defineTool，宿主真的是
 *     (options: DefineToolOptions<S, O>) => ToolDefinition（以 0.2.2-rc.5 为准），这里是 (definition: T) => T——
 *     换成真类型不是开个开关，是要把调用处的写法都改一遍的活。
 *   - 之前试过一回让类型检查去读真类型，内存涨到 6GB 也没跑完（大概是 dsh-storage-domain 的类型一路牵出整个宿主）。
 *     那是当时在机器上看到的，没留下记录，这一回没有重试。
 *
 * 要知道它是环境声明：这个文件在，类型检查对这几个模块名看到的就是这里的手抄，真的类型反而被遮住——连 import()
 * 的类型一起。所以 test/tools-mount.test.ts 里用宿主真的 ToolsService 只能拿到运行时，类型是按最小形状手写的。
 *
 * 代价：手抄的声明“什么都收”。tools.ts 里 task_assign 的参数写法不合宿主的规矩，在这里一点错都不报，而宿主真的 defineTool
 * 一构造就抛——五个队长工具因此在真宿主上一个都没挂上过，没人发现。所以凡是“宿主会核一遍”的东西（工具定义的参数写法、
 * 作用域里挂不挂得上），行为由 test/tools-mount.test.ts 用宿主真的工具服务证明；这里的类型只证明我们自己前后一致。
 */

/** 宿主那边：dsh-storage-domain 的 lib/types/spec.d.ts（真的 domainTable 收 ZodType、回 DomainTableSpec，和这里不同）。 */
declare module '@deepseek-ai/dsh-storage-domain' {
  export function defineDomain<S extends import('./dsh.ts').DshDomainSpec>(spec: S): S
  export function domainTable<K extends string, V>(schema: { parse(value: unknown): V }): { valueSchema: { parse(value: unknown): V } }
}

/** 宿主那边：dsh-llm 的 lib/types/message.d.ts。 */
declare module '@deepseek-ai/dsh-llm' {
  export function createUserMessage(input: { content: readonly import('./dsh.ts').DshContentBlock[]; source: { kind: string } }): import('./dsh.ts').DshMessage
}

/** 宿主那边：dsh-tools 的 lib/types/schema.d.ts（真的签名见文件头）。 */
declare module '@deepseek-ai/dsh-tools' {
  export function defineTool<T extends import('./dsh.ts').DshToolDefinition>(definition: T): T
}

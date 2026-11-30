/**
 * 契约的类型。只有类型，没有任何运行时值——界面 `import type` 就从这里拿。
 *
 * 源头在 ./schema.ts（zod 声明，类型由它推出）。运行时要校验，从
 * `pantheon-contract/schema` 拿 schema；要真实现，从 `pantheon-contract/client` 拿。
 */
export type * from './schema.ts'

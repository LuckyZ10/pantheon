/**
 * Host 侧入口（DeepSeek Harness 的 `exports["."]`）。
 *
 * 第一版“壳”只有界面，Host 这边什么都不做：Atlas 的内核（HTTP 路由 + 推送流）来了
 * 以后在这个文件里注册。现在导出一个空的 apply，是为了让包的形状从一开始就是对的。
 *
 * 规矩（调研 A、ds-bot-plugin-dev）：不认领 id: bot，不用 local-* 前缀，不改 profile 里的文件。
 */

/** @param {import('@deepseek-ai/cordis').Context} _ctx */
export function apply(_ctx) {
  // 空。界面包经 package.json 的 dsh.client 段被发现，不从这里加载。
}

export const inject = []
export const name = 'pantheon-dsh'

// esbuild 把 .css 当 text 读入（见 scripts/build-client.mjs），tsc 需要知道它是什么
declare module '*.css' {
  const text: string
  export default text
}

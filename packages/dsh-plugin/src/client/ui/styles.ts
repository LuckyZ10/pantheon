/**
 * 样式：全部取自宿主主题变量（--dsw-alias-*），一个自定颜色都不写。
 * 照 Athena 的《设计语言-样式册.html》和 01-设计语言.md 抄。
 *
 * 为什么用字符串而不是 CSS 文件：界面包按“惰性工厂”打成一个 client.js，
 * 样式跟着走、在 apply 里挂、卸载时摘（ui-plugin.md：资源放在 apply 里并返回清理）。
 * 所有类名前缀 pt-，不和宿主或其他插件撞。
 */

/** 画布骨架 React Flow 自带的变量 → 逐个映射到宿主变量（调研 A 2.1“跟随明暗主题”） */
const FLOW_VARS = `
.pt-flow{
  --xy-background-color:transparent;
  --xy-edge-stroke:var(--dsw-alias-label-caption);
  --xy-edge-stroke-selected:var(--dsw-alias-state-business-primary);
  --xy-edge-stroke-width:2;
  --xy-connectionline-stroke:var(--dsw-alias-state-business-primary);
  --xy-handle-background-color:var(--dsw-alias-state-business-primary);
  --xy-handle-border-color:var(--dsw-alias-bg-layer-1);
  --xy-minimap-background-color:var(--dsw-alias-bg-layer-1);
  --xy-node-border-radius:12px;
  --xy-node-background-color:var(--dsw-alias-bg-layer-1);
  --xy-node-color:var(--dsw-alias-label-primary);
  --xy-node-stroke:var(--dsw-alias-border-l2);
  --xy-node-boxshadow-focused:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent);
  --xy-attribution-background-color:transparent;
  --xy-controls-button-background-color:var(--dsw-alias-button-floating-fill);
  --xy-controls-button-background-color-hover:var(--dsw-alias-interactive-bg-hover);
  --xy-controls-button-color:var(--dsw-alias-label-secondary);
  --xy-controls-button-border-color:var(--dsw-alias-border-l3);
}
.pt-flow .xy-attribution{display:none}
/* 线上的标签（断开了 · 点这里接回 / 攒着 N 件）要能点：React Flow 把 viewport（节点+线）放在 z-index:2，
   标签层默认 auto，会被卡片盖住。提到 viewport 上面；标签只在有东西时才出现 */
.pt-flow .react-flow__edgelabel-renderer{z-index:3;pointer-events:none}
.pt-flow .react-flow__edgelabel-renderer>*{pointer-events:auto}
.pt-flow .react-flow__pane{cursor:grab}
.pt-flow .react-flow__pane.dragging{cursor:grabbing}
.pt-flow .react-flow__node{font-family:inherit}
.pt-flow .react-flow__edge.selectable:hover .react-flow__edge-path{stroke:var(--dsw-alias-state-business-primary);stroke-width:3}
.pt-flow .react-flow__edge.selected .react-flow__edge-path{stroke:var(--dsw-alias-state-business-primary);stroke-width:3}
`

export const CSS = FLOW_VARS + `
/* ===== 色相槽位：后台给 0–4，这里映射到宿主的五个色相；深色跟着宿主切到 400 档 ===== */
.pt-page,.pt-status,.pt-toc{
  --pt-hue-0:var(--dsw-static-deepseek-500);--pt-hue-1:var(--dsw-static-violet-600);--pt-hue-2:var(--dsw-static-green-500);--pt-hue-3:var(--dsw-static-amber-600);--pt-hue-4:var(--dsw-static-blue-500);
}
body[data-ds-dark-theme] .pt-page,body[data-ds-dark-theme] .pt-status,body[data-ds-dark-theme] .pt-toc{
  --pt-hue-0:var(--dsw-static-deepseek-400);--pt-hue-1:var(--dsw-static-violet-400);--pt-hue-2:var(--dsw-static-green-400);--pt-hue-3:var(--dsw-static-amber-400);--pt-hue-4:var(--dsw-static-blue-400);
}
/* 深色下圈的底色透明度提一点（Athena 03 号文“已知瑕疵”第二条） */
body[data-ds-dark-theme] .pt-zone.own{background:color-mix(in srgb,var(--h) 14%,transparent)}

@keyframes pt-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.7)}}
@keyframes pt-dash{to{stroke-dashoffset:-12}}
@keyframes pt-born{from{transform:scale(.5);opacity:0}to{transform:none;opacity:1}}

/* ===== 图纸页：中间图纸 + 右边自带对话面板（300～380） ===== */
.pt-page{position:relative;flex:1;display:grid;grid-template-columns:minmax(0,1fr) 340px;grid-template-rows:minmax(0,1fr);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;min-width:0;min-height:0}
.pt-page.nopanel{grid-template-columns:minmax(0,1fr)}
@media (max-width:1100px){.pt-page{grid-template-columns:minmax(0,1fr) 300px}}
.pt-center{position:relative;display:grid;grid-template-rows:44px auto 1fr;min-width:0;min-height:0}
.pt-notice{grid-row:2;display:flex;align-items:flex-start;gap:10px;padding:10px 16px;background:var(--dsw-alias-bg-layer-1);border-bottom:.5px solid var(--dsw-alias-border-l3);font-size:13px;line-height:1.6}
.pt-notice .dot{flex:none;width:9px;height:9px;margin-top:6px;border-radius:50%;background:var(--dsw-alias-state-error-primary)}
.pt-notice p{margin:0;font-weight:600}
.pt-notice p+p{margin-top:1px;font-weight:400;color:var(--dsw-alias-label-secondary)}

/* 顶栏：照宿主 chead。选择器带 .pt-page，压过 React Flow 自带样式里的 button 重置 */
.pt-page .pt-head{display:flex;align-items:center;gap:6px;padding:0 12px;background:var(--dsw-alias-bg-base);border-bottom:.5px solid var(--dsw-alias-border-l3);font-size:13px;z-index:12;height:44px}
.pt-page .pt-head .pt-tocbtn{height:30px;padding:0 10px;border-radius:8px;border:0;background:transparent;color:var(--dsw-alias-label-primary);font-weight:600;display:inline-flex;align-items:center;gap:6px;font-size:13.5px;white-space:nowrap;flex:none}
.pt-page .pt-head .pt-tocbtn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-page .pt-head .pt-name{height:30px;padding:0 10px;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-primary);font-weight:600;font-size:13.5px;white-space:nowrap}
.pt-page .pt-head .pt-name:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-page .pt-head .pt-cnt{font-size:12px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.pt-page .pt-head .pt-sp{flex:1}
.pt-btn{position:relative;height:30px;padding:0 12px;border-radius:8px;border:1px solid transparent;font-size:13px;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:6px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);white-space:nowrap;font-family:inherit;cursor:pointer}
.pt-btn:hover{background:var(--dsw-alias-button-primary-hover)}
.pt-btn.ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-primary)}
.pt-btn.ghost:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-btn.line{background:transparent;border-color:var(--dsw-alias-border-l4);color:var(--dsw-alias-label-primary)}
.pt-btn.line:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-btn.on{background:var(--dsw-alias-button-ghost-active-fill);border-color:var(--dsw-alias-button-ghost-active-border)}
.pt-btn:disabled{opacity:.4;cursor:default}
.pt-btn svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.pt-btn.danger{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}
.pt-btn.talk{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}

/* 悬停提示：每个按钮一句人话 */
.pt-tip::after{content:attr(data-tip);position:absolute;left:50%;top:calc(100% + 9px);transform:translateX(-50%);background:var(--dsw-alias-tooltip-bg);color:var(--dsw-alias-tooltip-label);font-size:12.5px;font-weight:500;padding:5px 9px;border-radius:8px;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .12s;z-index:80}
.pt-tip::before{content:"";position:absolute;left:50%;top:calc(100% + 4px);transform:translateX(-50%) rotate(45deg);width:10px;height:10px;background:var(--dsw-alias-tooltip-bg);opacity:0;pointer-events:none;transition:opacity .12s;z-index:81}
.pt-tip:hover::after,.pt-tip:hover::before{opacity:1;transition-delay:.35s}

/* 画布：点阵底 */
.pt-canvas{grid-row:3;position:relative;background-color:var(--dsw-alias-bg-module-platform);background-image:radial-gradient(var(--dsw-alias-border-l3) 1.2px,transparent 1.3px);background-size:22px 22px;min-height:0}

/* ===== 队员卡片：默认 212×94，含边框和留白，与画布给的尺寸一致 ===== */
.pt-card{position:relative;box-sizing:border-box;width:100%;min-height:100%;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;box-shadow:var(--dsw-shadow-lv1);padding:12px;display:flex;gap:10px;align-items:center;transition:box-shadow .2s;cursor:pointer;font-family:inherit;text-align:left;color:var(--dsw-alias-label-primary)}
.pt-card.sel{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent),var(--dsw-shadow-lv1,0 0 0 transparent)}
.pt-card.fixing{border-color:var(--dsw-alias-state-warn-primary);box-shadow:0 0 0 4px color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent),var(--dsw-shadow-1)}
.pt-card.born{animation:pt-born .45s cubic-bezier(.2,.8,.2,1)}
.pt-card .lcol{display:flex;flex-direction:column;align-items:center;gap:4px;flex:none}
.pt-card .av{width:42px;height:42px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:17px;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--h) 16%,transparent)}
.pt-card .mcol{min-width:0;flex:1;padding-right:2px}
/* 角标“正在工作”四个字会和名字打架：有角标时，名字区右侧给它让出位置。
   212 − 24 内边距 − 42 头像 − 10 间距 = 136 给文字；让 58 给角标，还剩 78 放名字 */
.pt-card:has(.pt-pill.working,.pt-pill.negotiating,.pt-pill.needs-you,.pt-pill.fixing) .mcol{padding-right:58px}
.pt-card:has(.pt-pill.done) .mcol{padding-right:40px}
.pt-card .pt-pill{top:7px;right:8px;padding:0 7px;font-size:11.5px;gap:3px}
.pt-card .nm{font-size:14.5px;font-weight:600;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pt-card .jb{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:3px}
.pt-card .bd{display:flex;gap:3px;height:12px}
.pt-card .bd i{width:12px;height:12px;border-radius:50%;background:var(--c);border:2px solid var(--dsw-alias-bg-layer-1);display:block}
.pt-pill{position:absolute;top:8px;right:10px;display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap;background:var(--dsw-alias-bg-multi-select);color:var(--dsw-alias-label-secondary)}
.pt-pill i{width:6px;height:6px;border-radius:50%;background:currentColor}
.pt-pill.idle{background:var(--dsw-alias-bg-multi-select);color:var(--dsw-alias-label-secondary)}
.pt-pill.working{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary)}.pt-pill.working i{animation:pt-pulse 1.2s ease-in-out infinite}
.pt-pill.negotiating{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}.pt-pill.negotiating i{animation:pt-pulse .8s ease-in-out infinite}
.pt-pill.needs-you{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}.pt-pill.needs-you i{animation:pt-pulse .6s ease-in-out infinite}
.pt-pill.fixing{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}.pt-pill.fixing i{animation:pt-pulse .8s ease-in-out infinite}
.pt-pill.done,.pt-pill.ok{background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 14%,transparent);color:var(--dsw-alias-state-done-primary)}
.pt-pill.paused,.pt-pill.queued{background:var(--dsw-alias-bg-multi-select);color:var(--dsw-alias-label-secondary)}
.pt-card .hoard{position:absolute;left:12px;bottom:-10px;display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:999px;background:var(--dsw-alias-bg-multi-select);border:1px dashed var(--dsw-alias-label-secondary);color:var(--dsw-alias-label-primary);font-size:11.5px;font-weight:600;white-space:nowrap}
.pt-card.captain .av{box-shadow:inset 0 0 0 2px var(--dsw-alias-label-primary)}
/* 连线的两头（React Flow 的 handle）。下面那个 = 原型里的“交给…”小圆点，悬停才出现；上面那个接的，藏在卡片边里 */
.pt-flow .pt-handle{width:20px;height:20px;border-radius:50%;background:var(--dsw-alias-bg-layer-1);border:2px solid var(--dsw-alias-label-primary);opacity:0;transition:opacity .15s}
.pt-flow .pt-handle-out{bottom:-10px}
.pt-flow .pt-handle-in{top:-10px;border-color:var(--dsw-alias-label-caption);opacity:0}
.pt-flow .react-flow__node:hover .pt-handle-out{opacity:1}
.pt-flow .pt-handle:hover{background:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}

/* 选中时卡片上方的小工具条。它在 ViewportPortal 里，继承 viewport 的 pointer-events:none，
   要显式打开，不然看得见点不到（pane 在上面把事件收走了） */
.pt-ctools{display:inline-flex;gap:2px;padding:3px;border-radius:10px;background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l3);box-shadow:var(--dsw-shadow-2);white-space:nowrap;z-index:5;pointer-events:all;cursor:default}
.pt-note,.pt-pop{pointer-events:all}
.pt-ctools button{height:26px;padding:0 9px;border:0;border-radius:7px;background:transparent;font-size:12.5px;color:var(--dsw-alias-label-primary);font-family:inherit;cursor:pointer;display:inline-flex;align-items:center}
.pt-ctools button:hover{background:var(--dsw-alias-interactive-bg-hover)}

/* 小菜单 */
.pt-menu{position:fixed;min-width:160px;background:var(--dsw-menu-surface-fill);backdrop-filter:blur(12px);border-radius:10px;box-shadow:var(--dsw-shadow-2);padding:4px;border:.5px solid var(--dsw-alias-border-l3);z-index:90;color:var(--dsw-alias-label-primary);font-size:13px}
.pt-menu button{display:block;width:100%;text-align:left;padding:7px 10px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer}
.pt-menu button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-menu button.last{color:var(--dsw-alias-state-error-primary)}
.pt-menu button:disabled{color:var(--dsw-alias-label-caption);cursor:default}

/* ===== 连线 ===== */
.pt-edge .ln{fill:none;stroke:var(--dsw-alias-label-caption);stroke-width:2}
.pt-edge .arrow{fill:var(--dsw-alias-label-caption)}
.pt-edge.sel .ln,.pt-edge:hover .ln{stroke:var(--dsw-alias-state-business-primary);stroke-width:3}
.pt-edge.sel .arrow,.pt-edge:hover .arrow{fill:var(--dsw-alias-state-business-primary)}
.pt-edge.busy .ln{stroke:var(--dsw-alias-state-business-primary);stroke-width:2.5}.pt-edge.busy .arrow{fill:var(--dsw-alias-state-business-primary)}
.pt-edge.talk .ln{stroke:var(--dsw-alias-state-warn-primary);stroke-width:2.5;stroke-dasharray:7 5;animation:pt-dash 1s linear infinite}.pt-edge.talk .arrow{fill:var(--dsw-alias-state-warn-primary)}
.pt-edge.cut .ln{stroke:var(--dsw-alias-label-caption);stroke-width:2;stroke-dasharray:4 6}
.pt-edge.cut .arrow{fill:var(--dsw-alias-label-caption);opacity:.5}
.pt-elab{position:absolute;display:inline-flex;align-items:center;max-width:260px;height:24px;padding:0 9px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l3);font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:var(--dsw-shadow-1);transform:translate(-50%,-50%);pointer-events:none}
.pt-cutchip{position:absolute;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);border:1.5px solid var(--dsw-alias-label-secondary);color:var(--dsw-alias-label-primary);font-size:12.5px;font-weight:600;transform:translate(-50%,-50%);white-space:nowrap;box-shadow:var(--dsw-shadow-1);cursor:pointer;font-family:inherit}
.pt-cutchip:hover{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}
.pt-cutchip svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}

/* ===== 圈：框（虚线淡彩） / 继承圈（实线带锁，底色极淡） / 母体队伍自己的固定圈（实线，不带锁） / 队长的框（实线） ===== */
.pt-zone{position:absolute;z-index:-1;box-sizing:border-box;border-radius:16px;pointer-events:none}
.pt-zone-tags{position:absolute;z-index:4;pointer-events:none}
.pt-zone.own{border:2px dashed var(--h);background:color-mix(in srgb,var(--h) 11%,transparent)}
.pt-zone.inherited{border:1.5px solid color-mix(in srgb,var(--dsw-alias-label-primary) 42%,transparent);background:color-mix(in srgb,var(--h) 4%,transparent)}
/* 万神殿队伍那张上的三个圈（ADR-017 D3）：实线，和继承圈一个底色，但不带锁、不写“继承” */
.pt-zone.fixed{border:1.5px solid color-mix(in srgb,var(--dsw-alias-label-primary) 42%,transparent);background:color-mix(in srgb,var(--dsw-alias-label-primary) 3%,transparent)}
.pt-zone.captain{border:2.5px solid var(--h);background:color-mix(in srgb,var(--h) 7%,transparent)}
.pt-zone-tags .pt-tag{pointer-events:auto;position:absolute;left:16px;top:0;transform:translateY(-50%);box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;max-width:calc(100% - 32px);height:26px;padding:0 10px 0 9px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);border:1.5px solid var(--h);color:var(--dsw-alias-label-primary);font-size:12px;font-weight:600;white-space:nowrap;box-shadow:var(--dsw-shadow-1);cursor:pointer;font-family:inherit}
/* 三个小签共用最外圈框线。各自按内容取宽，名字太长时在签内省略。 */
.pt-zone-tags .pt-tag-row{position:absolute;left:16px;right:16px;top:0;display:flex;gap:10px;transform:translateY(-50%)}
.pt-zone-tags .pt-tag-row .pt-tag{position:static;transform:none;min-width:0;max-width:min(320px,50%)}
.pt-zone-tags .pt-tag.inherited,.pt-zone-tags .pt-tag.fixed{height:22px;border-radius:6px}
.pt-zone-tags .pt-tag.inherited{background:var(--dsw-alias-tooltip-bg);color:var(--dsw-alias-tooltip-label);border-color:var(--dsw-alias-tooltip-bg)}
.pt-zone-tags .pt-tag.fixed{background:var(--dsw-alias-bg-layer-1);border-color:color-mix(in srgb,var(--dsw-alias-label-primary) 42%,transparent)}
.pt-zone-tags button.pt-tag:hover,.pt-zone-tags button.pt-tag:focus-visible,.pt-zone-tags button.pt-tag[aria-expanded="true"]{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.pt-zone-tags .pt-tag.captain{height:24px;cursor:default}
.pt-zone-tags .pt-tag-name{min-width:0;overflow:hidden;text-overflow:ellipsis}
.pt-zone-tags .pt-tag i{flex:none;width:8px;height:8px;border-radius:50%;background:var(--h)}
.pt-zone-tags .pt-tag small{font-weight:500;opacity:.7;font-size:11.5px}
.pt-zone-tags .pt-tag svg{flex:none;width:11px;height:11px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.pt-zone-tags .pt-zc{flex:none;padding-left:8px;border-left:1px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary);font-weight:500}

/* ===== 批注：钉在图上的小纸条 ===== */
.pt-note{position:absolute;width:216px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-left-width:3px;border-radius:10px;padding:8px 10px;box-shadow:var(--dsw-shadow-1);font-size:12.5px;line-height:1.45;color:var(--dsw-alias-label-primary);z-index:4}
.pt-note .nh{display:flex;align-items:center;gap:6px;font-weight:600;font-size:12px;margin-bottom:3px}
.pt-note .nh .st{margin-left:auto;font-size:11px;padding:1px 6px;border-radius:6px;font-weight:600}
.pt-note.wait{border-left-color:var(--dsw-alias-label-caption)}.pt-note.wait .st{background:var(--dsw-alias-bg-multi-select);color:var(--dsw-alias-label-secondary)}
.pt-note.doing{border-left-color:var(--dsw-alias-state-warn-primary)}.pt-note.doing .st{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.pt-note.done{border-left-color:var(--dsw-alias-state-success-primary)}.pt-note.done .st{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}
.pt-note.cancel{border-left-color:var(--dsw-alias-label-caption);opacity:.6}.pt-note.cancel .st{background:var(--dsw-alias-bg-multi-select);color:var(--dsw-alias-label-secondary)}
.pt-note .rep{margin-top:6px;padding-top:6px;border-top:.5px dashed var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary)}
.pt-note .rep b{color:var(--dsw-alias-link);font-weight:600}
.pt-note .pin{position:absolute;left:-7px;top:12px;width:12px;height:12px;border-radius:50%;background:var(--dsw-alias-label-primary);box-shadow:0 0 0 3px var(--dsw-alias-bg-module-platform)}
.pt-note .pin.doing{background:var(--dsw-alias-state-warn-primary)}.pt-note .pin.done{background:var(--dsw-alias-state-success-primary)}
.pt-note .acts{display:flex;gap:6px;margin-top:6px}
.pt-note .acts button{border:0;background:transparent;padding:0;font-size:12px;color:var(--dsw-alias-link);font-weight:600;cursor:pointer;font-family:inherit}
.pt-note .acts button.mut{color:var(--dsw-alias-label-tertiary);font-weight:500}

/* ===== 浮层 ===== */
.pt-pop{position:absolute;width:300px;background:var(--dsw-alias-bg-layer-1);border-radius:12px;box-shadow:var(--dsw-shadow-2);padding:16px;border:.5px solid var(--dsw-alias-border-l3);z-index:50;color:var(--dsw-alias-label-primary)}
.pt-pop h4{margin:0 0 4px;font-size:14.5px}
.pt-pop .sub{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-bottom:10px}
.pt-pop textarea{width:100%;min-height:72px;border:1px solid var(--dsw-alias-border-l4);border-radius:8px;padding:9px 10px;font-size:13.5px;line-height:1.5;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);resize:vertical;font-family:inherit}
.pt-pop textarea:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent)}
.pt-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.pt-chip{height:26px;padding:0 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l4);font-size:12.5px;display:inline-flex;align-items:center;color:var(--dsw-alias-label-secondary);background:transparent;white-space:nowrap;cursor:pointer;font-family:inherit}
.pt-chip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.pt-pop .row{display:flex;align-items:center;justify-content:space-between;margin-top:12px;gap:8px}
.pt-pop .mut{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.pt-pop .opt{width:100%;display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l4);border-radius:10px;background:transparent;font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary);margin-top:8px;text-align:left;cursor:pointer;font-family:inherit}
.pt-pop .opt small{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:500}
.pt-pop .opt:hover{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 7%,transparent)}
.pt-pop .opt.danger{color:var(--dsw-alias-state-error-primary)}
.pt-pop label{display:block;font-size:12.5px;color:var(--dsw-alias-label-secondary);margin:10px 0 5px}
.pt-pop input{width:100%;height:34px;border:1px solid var(--dsw-alias-border-l4);border-radius:8px;padding:0 10px;font-size:13.5px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:inherit}
.pt-pop input:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent)}

/* 圈设置浮层按图纸区域限高。名牌靠近下沿时向上挪，给标题和设置留出滚动空间。 */
.pt-domain-anchor{
  position:absolute;top:clamp(0px,var(--pt-domain-y,0px),max(0px,100% - 160px));bottom:8px;z-index:20;pointer-events:none;
  display:flex;flex-direction:column
}
.pt-pop.pt-domain-pop{
  position:relative;width:320px;min-height:0;padding:14px 16px 16px;pointer-events:auto;
  overflow-y:auto;overscroll-behavior-y:contain;scroll-padding-top:32px
}
.pt-domain-pop header{
  position:sticky;top:0;z-index:1;background:var(--dsw-alias-bg-layer-1);box-shadow:0 -14px var(--dsw-alias-bg-layer-1);
  display:flex;align-items:center;justify-content:space-between;gap:8px
}
.pt-domain-pop header h4{margin:0;min-width:0;overflow-wrap:anywhere}
.pt-domain-pop header .pt-btn{flex:none;height:24px;padding:0 6px;font-size:12px}
.pt-domain-pop>p{margin:6px 0 12px;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.pt-domain-setting{margin-top:10px}
.pt-domain-setting>label{display:block;font-size:12.5px;color:var(--dsw-alias-label-secondary);margin-bottom:5px}
.pt-domain-setting form{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
/* 没办成：琥珀色的点 + “再试一次”，在“应用”旁边（06 §5.5）。办成了：一句回执。 */
.pt-retry{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:600 12.5px/1 inherit;font-family:inherit;cursor:pointer}
.pt-retry i{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-warn-primary)}
.pt-receipt{font-size:12.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.pt-domain-setting input{flex:1;min-width:0;height:32px;border:1px solid var(--dsw-alias-border-l4);border-radius:8px;padding:0 10px;font-size:13.5px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:inherit}
.pt-domain-setting input:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent)}
.pt-domain-setting form>span{font-size:12.5px;color:var(--dsw-alias-label-tertiary);flex:none}
.pt-domain-setting form .pt-btn{height:28px;padding:0 10px;font-size:12.5px;flex:none;white-space:nowrap}
.pt-domain-setting form select{flex:1;min-width:0;width:auto}
.pt-domain-setting select{width:100%;height:32px;border:1px solid var(--dsw-alias-border-l4);border-radius:8px;padding:0 10px;font-size:13.5px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:inherit}
.pt-domain-setting select:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent)}
.pt-domain-setting input:disabled,.pt-domain-setting select:disabled{opacity:.55;cursor:default}
.pt-domain-setting [role="alert"]{margin:6px 0 0;font-size:12px;line-height:1.45;color:var(--dsw-alias-state-error-primary)}

.pt-toast{position:absolute;left:50%;top:14px;transform:translateX(-50%);display:flex;align-items:center;gap:12px;height:38px;padding:0 6px 0 14px;background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label);border-radius:10px;font-size:13px;box-shadow:var(--dsw-shadow-2);white-space:nowrap;z-index:40;animation:pt-born .2s ease-out}
.pt-toast b{color:var(--dsw-alias-toast-action);font-weight:600;padding:4px 8px;border-radius:6px;cursor:pointer}
.pt-toast b.mut{color:inherit;opacity:.7}
.pt-toasts{position:absolute;inset:0;pointer-events:none;z-index:40}
.pt-toasts>*{pointer-events:auto}

/* ===== 对话面板：照宿主右侧栏 ===== */
.pt-panel{position:relative;background:var(--dsw-alias-bg-base);border-left:.5px solid var(--dsw-alias-border-l3);display:flex;flex-direction:column;min-height:0;color:var(--dsw-alias-label-primary)}
.pt-ph{padding:12px 14px 10px;display:flex;gap:10px;align-items:center;border-bottom:.5px solid var(--dsw-alias-border-l3);flex:none}
.pt-ph .av{width:38px;height:38px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:16px;flex:none;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--h) 16%,transparent)}
.pt-ph .nm{font-size:15px;font-weight:600;line-height:1.3}
.pt-ph .jb{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin-top:2px}
.pt-ph .x{margin-left:auto;width:28px;height:28px;border-radius:8px;border:0;background:transparent;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);font-size:14px;cursor:pointer}
.pt-ph .x:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-pstatus{margin:10px 12px 0;padding:8px 10px;border-radius:10px;background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font-size:12.5px;line-height:1.4;display:flex;gap:6px;align-items:flex-start;flex:none}
.pt-pstatus i{flex:none;width:7px;height:7px;border-radius:50%;background:currentColor;margin-top:5px;animation:pt-pulse 1.2s ease-in-out infinite}
.pt-pstatus.idle{background:var(--dsw-alias-bg-multi-select);color:var(--dsw-alias-label-secondary)}.pt-pstatus.idle i{animation:none}
.pt-pstatus.fixing,.pt-pstatus.negotiating{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.pt-pstatus.needs-you{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}
.pt-ptabs{display:flex;gap:4px;padding:8px 12px;border-bottom:.5px solid var(--dsw-alias-border-l3);flex:none}
.pt-ptab{height:28px;padding:0 10px;border-radius:8px;border:0;background:transparent;font-size:13px;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;cursor:pointer;font-family:inherit}
.pt-ptab.on{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:600}
.pt-ptab .fresh{margin-left:6px;font-size:11px;padding:1px 6px;border-radius:6px;background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary)}
.pt-pbody{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px;min-height:0}
.pt-msg{max-width:310px;padding:9px 12px;border-radius:14px;font-size:13.5px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
.pt-msg.a{background:var(--dsw-specific-bubble);border-bottom-left-radius:4px;align-self:flex-start;color:var(--dsw-alias-label-primary)}
.pt-msg.u{background:var(--dsw-alias-bg-multi-select);border-bottom-right-radius:4px;align-self:flex-end;color:var(--dsw-alias-label-primary)}
.pt-msg.sys{align-self:center;background:transparent;color:var(--dsw-alias-label-tertiary);font-size:12px;padding:0 8px}
.pt-rec{align-self:stretch;background:var(--dsw-alias-bg-multi-select);border:.5px solid var(--dsw-alias-border-l3);border-radius:10px;padding:8px 10px;font-size:12.5px;line-height:1.45;color:var(--dsw-alias-label-secondary);display:flex;justify-content:space-between;gap:8px;align-items:center}
.pt-rec b{color:var(--dsw-alias-link);font-weight:600;white-space:nowrap;cursor:pointer}
.pt-empty{color:var(--dsw-alias-label-tertiary);font-size:13px;text-align:center;margin:auto;padding:20px;line-height:1.6}
.pt-pin{padding:8px 12px 12px;border-top:.5px solid var(--dsw-alias-border-l3);flex:none}
.pt-pin .pt-chips{margin-bottom:8px}
.pt-pin .box{min-height:40px;border:1px solid var(--dsw-alias-border-l4);border-radius:12px;display:flex;align-items:center;padding:0 5px 0 12px;font-size:13.5px;gap:8px}
.pt-pin .box.focus{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}
.pt-pin textarea{flex:1;border:0;background:transparent;resize:none;font:inherit;font-size:13.5px;color:var(--dsw-alias-label-primary);min-height:20px;max-height:120px;padding:9px 0;outline:none;font-family:inherit;scrollbar-width:none}
.pt-pin textarea::-webkit-scrollbar{display:none}
.pt-pin .box .pt-btn{height:28px;padding:0 10px;font-size:12.5px;border-radius:8px;flex:none}
.pt-req{display:flex;gap:8px;align-items:flex-start;background:var(--dsw-alias-card-fill);border:.5px solid var(--dsw-alias-border-l3);border-radius:12px;padding:9px 10px;font-size:13.5px;line-height:1.45}
.pt-req .n{flex:none;width:20px;height:20px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l4);font-size:11.5px;font-weight:700;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary)}
.pt-req .tx{flex:1}
.pt-req .rm{border:0;background:transparent;padding:0;font-size:12.5px;color:var(--dsw-alias-state-error-primary);font-weight:600;cursor:pointer;font-family:inherit}
.pt-note-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:1.5}

/* ===== 总目录 ===== */
.pt-toc{position:relative;flex:1;min-height:0;overflow:auto;background:var(--dsw-alias-bg-module-platform);padding:18px 24px 28px;color:var(--dsw-alias-label-primary)}
.pt-toc .wrap{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:12px}
.pt-toc h2{margin:4px 0 0;font-size:17px}
.pt-toc .sub{font-size:13px;color:var(--dsw-alias-label-secondary)}
/* 没读到图册：一块说人话的提示，红点 + 一句原因 + 一个“再试一次”。不画任何数字。 */
.pt-offline{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-state-error-primary);border-radius:12px;padding:12px 14px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.pt-offline b{font-size:14px;color:var(--dsw-alias-label-primary)}
.pt-offline .pt-btn{margin-left:auto;height:26px;padding:0 10px;font-size:12.5px}
.pt-status-retry{margin-left:8px;height:20px;padding:0 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:600 12px/1 inherit;font-family:inherit;cursor:pointer}
.pt-status-retry:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-filters{display:flex;gap:6px;flex-wrap:wrap}
.pt-filters button{height:26px;padding:0 11px;border-radius:999px;border:1px solid var(--dsw-alias-border-l3);background:transparent;color:var(--dsw-alias-label-secondary);font:500 12.5px/1 inherit;font-family:inherit;cursor:pointer;white-space:nowrap}
.pt-filters button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-filters button[aria-pressed="true"]{background:var(--dsw-alias-bg-multi-select);border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary);font-weight:600}
/* 序号：从 01 起（06 §1） */
.pt-seq{flex:none;align-self:center;min-width:22px;font-size:13px;font-weight:600;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.pt-cardrow{background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l3);border-radius:12px;padding:12px;display:flex;gap:12px;box-shadow:var(--dsw-shadow-1);cursor:pointer;text-align:left;font-family:inherit;color:inherit;width:100%}
.pt-cardrow:hover{background:var(--dsw-alias-card-fill-hover)}
.pt-cardrow.on{border-color:var(--dsw-alias-state-business-primary)}
.pt-thumb{flex:none;width:120px;height:84px;border-radius:8px;background:var(--dsw-alias-bg-module-platform);border:.5px solid var(--dsw-alias-border-l3);position:relative;overflow:hidden;background-image:radial-gradient(var(--dsw-alias-border-l3) 1px,transparent 1.1px);background-size:10px 10px}
.pt-thumb i{position:absolute;border-radius:3px;background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l3);display:block}
.pt-cardrow .nm{font-size:14px;font-weight:600}
.pt-cardrow .ds{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin:2px 0 6px;line-height:1.4}
.pt-cardrow .ps{display:flex;gap:4px;flex-wrap:wrap}
.pt-cardrow .mt{font-size:11.5px;color:var(--dsw-alias-label-tertiary);margin-top:6px}
.pt-sp-tag{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:6px;font-size:11.5px;font-weight:600;background:var(--dsw-alias-bg-multi-select);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.pt-sp-tag i{width:6px;height:6px;border-radius:50%;background:currentColor}
.pt-sp-tag.busy{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary)}
.pt-sp-tag.talk{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.pt-sp-tag.need{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}
.pt-sp-tag.pit{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.pt-sp-tag.done{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}
.pt-sp-tag.lesson{background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 14%,transparent);color:var(--dsw-alias-state-done-primary)}

/* ===== 底部状态栏 ===== */
.pt-status{display:flex;align-items:center;gap:8px;padding:0 16px;height:34px;background:var(--dsw-alias-bg-base);border-top:.5px solid var(--dsw-alias-border-l3);font-size:13px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden}
.pt-status .dot{width:9px;height:9px;border-radius:50%;background:var(--dsw-alias-state-success-primary);flex:none}
.pt-status .dot.idle{background:var(--dsw-alias-state-idle-primary)}
.pt-status .dot.busy{background:var(--dsw-alias-state-business-primary);animation:pt-pulse 1.2s ease-in-out infinite}
.pt-status .dot.talk{background:var(--dsw-alias-state-warn-primary);animation:pt-pulse .8s ease-in-out infinite}
.pt-status .dot.need{background:var(--dsw-alias-state-error-primary);animation:pt-pulse .6s ease-in-out infinite}
.pt-status b{color:var(--dsw-alias-label-primary);font-weight:600}
.pt-status .sp{flex:1}

/* 左侧栏入口 */
.pt-picon{width:16px;height:16px;display:block}
.pt-picon svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}

@media (prefers-reduced-motion:reduce){.pt-page *,.pt-toc *,.pt-status *{animation:none!important;transition:none!important}}

/* 对话面板：更早的话 / 出错提示 */
.pt-older{align-self:center;height:26px;padding:0 12px;border-radius:999px;border:1px solid var(--dsw-alias-border-l4);background:transparent;color:var(--dsw-alias-link);font-size:12.5px;font-weight:600;cursor:pointer;font-family:inherit;flex:none}
.pt-older:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pt-older:disabled{opacity:.5;cursor:default}
.pt-perr{display:flex;align-items:flex-start;gap:8px;margin:0 0 8px;padding:8px 10px;border-radius:10px;background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);font-size:12.5px;line-height:1.45}
.pt-perr button{margin-left:auto;border:0;background:transparent;padding:0;font:inherit;font-weight:600;color:inherit;cursor:pointer;flex:none}

`

let styleEl: HTMLStyleElement | null = null

/** 把样式挂到页面；返回清理函数。flowCss 是 React Flow 自带的那份（由调用方以 text 读入）。 */
export function mountStyles(flowCss: string): () => void {
  if (styleEl) return () => {}
  styleEl = document.createElement('style')
  styleEl.setAttribute('data-pantheon', 'sheet')
  styleEl.textContent = flowCss + '\n' + CSS
  document.head.appendChild(styleEl)
  return () => {
    styleEl?.remove()
    styleEl = null
  }
}

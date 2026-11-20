const CSS = /* css */ `
.mc-root{position:relative;box-sizing:border-box;background:var(--mc-background);color:var(--mc-text);font-family:var(--mc-font);font-size:var(--mc-font-size);border-radius:calc(var(--mc-radius) * 2);overflow:hidden;border:1px solid var(--mc-border);-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none;outline:none}
.mc-root *,.mc-root *::before,.mc-root *::after{box-sizing:border-box}
.mc-root button{font:inherit;color:inherit}
.mc-section+.mc-section{border-top:1px solid var(--mc-border)}

/* ---------- transport ---------- */
.mc-transport{display:flex;align-items:center;gap:6px;padding:0 10px;height:44px;background:var(--mc-panel);min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain}
.mc-transport::-webkit-scrollbar{display:none}
.mc-transport>*{flex-shrink:0}
.mc-transport>.mc-title,.mc-transport>.mc-status{flex-shrink:1}
.mc-transport .mc-title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1;padding-left:6px}
.mc-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;min-width:30px;padding:0 8px;border:0;border-radius:var(--mc-radius);background:transparent;color:var(--mc-text);cursor:pointer;opacity:.85;transition:background .12s,opacity .12s}
@media (hover:hover){.mc-btn:hover{background:rgba(127,127,127,.16);opacity:1}}
.mc-btn.mc-on{color:var(--mc-accent);opacity:1}
.mc-btn-play{background:rgba(127,127,127,.14);position:relative}
.mc-btn-play.mc-buffering::after{content:"";position:absolute;top:2px;bottom:2px;left:50%;aspect-ratio:1;box-sizing:border-box;border-radius:50%;border:2px solid rgba(127,127,127,.25);border-top-color:var(--mc-accent);transform:translateX(-50%);animation:mc-spin .8s linear infinite;pointer-events:none}
@keyframes mc-spin{to{transform:translateX(-50%) rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.mc-btn-play.mc-buffering::after{animation-duration:2.4s}}
.mc-btn svg{display:block}
.mc-btn.mc-busy{opacity:.5;cursor:progress;animation:mc-pulse 1s ease-in-out infinite alternate}
@keyframes mc-pulse{to{opacity:.25}}
.mc-menu{position:fixed;z-index:2147483000;min-width:132px;padding:4px;display:flex;flex-direction:column;background:var(--mc-panel,#1e1f24);color:var(--mc-text,#e8e8ea);font-family:var(--mc-font,system-ui,sans-serif);font-size:var(--mc-font-size,13px);border:1px solid var(--mc-border,rgba(127,127,127,.3));border-radius:calc(var(--mc-radius,6px) * 1.5);box-shadow:0 10px 30px rgba(0,0,0,.35);user-select:none;-webkit-user-select:none;animation:mc-cp-in .12s ease-out}
.mc-menu-label{padding:4px 10px 6px;color:var(--mc-text-dim,#9a9aa2);font-size:.85em}
.mc-menu-item{display:block;width:100%;text-align:left;padding:6px 10px;border:0;border-radius:var(--mc-radius,6px);background:transparent;color:inherit;font:inherit;cursor:pointer;outline:none}
.mc-menu-item:hover,.mc-menu-item:focus-visible{background:rgba(127,127,127,.18)}
.mc-menu-item:disabled{opacity:.4;cursor:default;background:transparent}
.mc-time{font-variant-numeric:tabular-nums;color:var(--mc-text-dim);white-space:nowrap;padding:0 6px}
.mc-time b{color:var(--mc-text);font-weight:500}
.mc-status{color:var(--mc-text-dim);font-size:.9em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-status.mc-error{color:#ff8a80}
.mc-spacer{flex:1}

/* ---------- arrangement ---------- */
.mc-arr{position:relative;display:flex;flex-direction:column;background:var(--mc-lane)}
.mc-arr-top{display:flex;flex:none;background:var(--mc-panel);border-bottom:1px solid var(--mc-border)}
.mc-corner{flex:none;display:flex;align-items:center;gap:4px;padding:0 8px;border-right:1px solid var(--mc-border);overflow:hidden;min-width:0}
.mc-corner .mc-title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-left:4px;min-width:0;flex:1}
.mc-ruler-wrap{position:relative;flex:1;min-width:0;cursor:pointer}
.mc-ruler-wrap canvas{display:block}
.mc-arr-body{position:relative;overflow-y:auto;overflow-x:hidden;flex:1;scrollbar-width:thin}
.mc-row{display:flex;position:relative;border-bottom:1px solid var(--mc-border)}
.mc-row:last-child{border-bottom:0}
.mc-header{flex:none;position:relative;display:flex;gap:8px;padding:6px 10px 6px 8px;background:var(--mc-panel);border-right:1px solid var(--mc-border);cursor:pointer;min-width:0;overflow:hidden}
.mc-row.mc-selected .mc-header{background:var(--mc-selected)}
.mc-strip{flex:none;width:4px;border-radius:2px;align-self:stretch;margin:2px 0}
.mc-pickable{cursor:pointer}
.mc-strip.mc-pickable{position:relative}
.mc-strip.mc-pickable::after{content:"";position:absolute;inset:0 -5px}
@media (hover:hover){.mc-strip.mc-pickable:hover{box-shadow:0 0 0 2px rgba(255,255,255,.25)}}
@media (hover:hover){.mc-chip i.mc-pickable:hover{box-shadow:0 0 0 2px rgba(127,127,127,.5)}}

/* ---------- color popover (appended to body) ---------- */
.mc-cp{position:fixed;z-index:2147483000;box-sizing:border-box;width:216px;padding:10px;display:flex;flex-direction:column;gap:10px;background:var(--mc-panel);color:var(--mc-text);font-family:var(--mc-font);font-size:var(--mc-font-size);border:1px solid var(--mc-border);border-radius:calc(var(--mc-radius) * 2);box-shadow:0 10px 30px rgba(0,0,0,.35);user-select:none;-webkit-user-select:none;animation:mc-cp-in .12s ease-out}
.mc-cp *{box-sizing:border-box}
@keyframes mc-cp-in{from{opacity:0;transform:translateY(-4px) scale(.98)}}
.mc-cp-sv{position:relative;height:130px;border-radius:var(--mc-radius);cursor:crosshair;touch-action:none}
.mc-cp-hue{position:relative;height:12px;border-radius:6px;cursor:pointer;touch-action:none;background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
.mc-cp-thumb{position:absolute;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.4),0 1px 3px rgba(0,0,0,.4);transform:translate(-50%,-50%);pointer-events:none}
.mc-cp-hue .mc-cp-thumb{top:50%}
.mc-cp-row{display:flex;gap:8px;align-items:center}
.mc-cp-preview{flex:none;width:28px;height:28px;border-radius:var(--mc-radius);border:1px solid var(--mc-border)}
.mc-cp-hex{flex:1;min-width:0;height:28px;padding:0 8px;font:inherit;font-variant-numeric:tabular-nums;color:var(--mc-text);background:var(--mc-lane);border:1px solid var(--mc-border);border-radius:var(--mc-radius);outline:none;user-select:text;-webkit-user-select:text}
.mc-cp-hex:focus{border-color:var(--mc-accent)}
.mc-cp-swatches{display:grid;grid-template-columns:repeat(10,1fr);gap:4px}
.mc-cp-swatch{aspect-ratio:1;padding:0;border:0;border-radius:4px;cursor:pointer}
@media (hover:hover){.mc-cp-swatch:hover{box-shadow:0 0 0 2px var(--mc-text)}}
.mc-h-main{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:space-around;gap:4px}
.mc-h-row{display:flex;align-items:center;gap:6px;min-width:0}
.mc-h-name{flex:1;min-width:0;font-weight:600;font-size:1.08em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-h-spacer{flex:1}
.mc-h-sub{flex:1;min-width:0;color:var(--mc-text-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-tog{border:0;background:transparent;color:var(--mc-text-dim);font-weight:600;width:24px;height:22px;border-radius:4px;cursor:pointer;padding:0;font-size:.95em}
@media (hover:hover){.mc-tog:hover{background:rgba(127,127,127,.18);color:var(--mc-text)}}
.mc-tog.mc-mute.mc-on{background:var(--mc-mute);color:#1a1a1a}
.mc-tog.mc-solo.mc-on{background:var(--mc-solo);color:#1a1a1a}
.mc-fader{position:relative;flex:none;width:82px;height:24px;border-radius:5px;background:rgba(127,127,127,.12);overflow:hidden;cursor:ew-resize;font-variant-numeric:tabular-nums;touch-action:pan-y}
.mc-fader-fill{position:absolute;inset:0 auto 0 0;opacity:.55}
.mc-fader-label{position:relative;display:flex;align-items:center;justify-content:center;height:100%;font-size:.92em;gap:3px}
.mc-fader-label i{font-style:normal;color:var(--mc-text-dim)}
.mc-pan{position:relative;flex:none;width:42px;height:24px;border-radius:5px;background:rgba(127,127,127,.12);display:flex;align-items:center;justify-content:center;cursor:ew-resize;font-size:.92em;font-variant-numeric:tabular-nums;overflow:hidden;touch-action:pan-y}
.mc-pan-mark{position:absolute;top:4px;bottom:4px;width:2px;border-radius:1px;background:var(--mc-text-dim);opacity:.6}
.mc-compact .mc-h-row.mc-h-ctrl{display:none}
.mc-compact .mc-h-main{justify-content:center}
.mc-h-narrow .mc-fader,.mc-h-narrow .mc-pan{display:none}
/* narrow header (mixer hidden): name gets the full first line, instrument + M/S share the second */
.mc-h-narrow .mc-row:not(.mc-compact) .mc-h-main:not(.mc-h-custom){display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-content:space-around;column-gap:4px;row-gap:2px}
.mc-h-narrow .mc-row:not(.mc-compact) .mc-h-main:not(.mc-h-custom) .mc-h-row{display:contents}
.mc-h-narrow .mc-row:not(.mc-compact) .mc-h-main:not(.mc-h-custom) .mc-h-name{grid-column:1/-1}
.mc-h-narrow .mc-row:not(.mc-compact) .mc-h-main:not(.mc-h-custom) .mc-h-sub{grid-row:2;grid-column:1;align-self:center}
.mc-h-narrow .mc-row:not(.mc-compact) .mc-h-main:not(.mc-h-custom) .mc-mute{grid-row:2;grid-column:2}
.mc-h-narrow .mc-row:not(.mc-compact) .mc-h-main:not(.mc-h-custom) .mc-solo{grid-row:2;grid-column:3}
.mc-lane{position:relative;flex:1;min-width:0;cursor:default}
.mc-lane canvas{position:absolute;inset:0;display:block}
.mc-playhead-clip{position:absolute;top:0;bottom:0;right:0;overflow:hidden;pointer-events:none;z-index:5}
.mc-hresize{position:absolute;top:0;bottom:0;width:7px;margin-left:-4px;cursor:col-resize;z-index:6;touch-action:none}
.mc-hresize::after{content:"";position:absolute;top:0;bottom:0;left:3px;width:1px;background:var(--mc-accent);opacity:0;transition:opacity .15s}
.mc-hresize:hover::after,.mc-hresize.mc-dragging::after{opacity:.8}
.mc-hresize.mc-hresize-edge{margin-left:0;width:6px}
.mc-hresize.mc-hresize-edge::after{left:0;width:2px}
.mc-playhead{position:absolute;top:0;bottom:0;width:1px;background:var(--mc-playhead);will-change:transform;box-shadow:0 0 0 .5px rgba(0,0,0,.25)}
.mc-playhead::before{content:"";position:absolute;top:0;left:-5px;border:5.5px solid transparent;border-top:7px solid var(--mc-playhead)}
.mc-empty-header{cursor:default;align-items:center;justify-content:center}
.mc-empty-header-text{color:var(--mc-text-dim);font-size:12px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-empty{flex:1;display:flex;align-items:center;justify-content:center;padding:0 16px;text-align:center;color:var(--mc-text-dim)}

/* ---------- piano roll ---------- */
.mc-pr{position:relative;display:flex;flex-direction:column;background:var(--mc-lane)}
.mc-pr-bar{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--mc-background);border-bottom:1px solid var(--mc-border);min-height:44px;flex-wrap:wrap}
.mc-crumb{display:flex;gap:8px;align-items:center;font-size:1.08em;white-space:nowrap}
.mc-crumb span{color:var(--mc-text-dim)}
.mc-seg{display:inline-flex;background:var(--mc-panel);border-radius:calc(var(--mc-radius) + 2px);padding:3px;gap:2px}
.mc-seg button{border:0;background:transparent;padding:5px 12px;border-radius:var(--mc-radius);color:var(--mc-text-dim);cursor:pointer;font-size:1.02em}
.mc-seg button.mc-on{background:var(--mc-selected);color:var(--mc-text)}
.mc-pr-top{display:flex;flex:none;border-bottom:1px solid var(--mc-border);background:var(--mc-panel)}
.mc-pr-body{position:relative;display:flex;flex:none;overflow:hidden}
.mc-pr-keys{flex:none;position:relative;cursor:pointer;border-right:1px solid var(--mc-border)}
.mc-pr-grid{position:relative;flex:1;min-width:0}
.mc-pr-grid canvas,.mc-pr-keys canvas{position:absolute;left:0;top:0;display:block}
.mc-pr-sidebar{flex:none;overflow-y:auto;overflow-x:hidden;background:var(--mc-panel);border-right:1px solid var(--mc-border);scrollbar-width:thin}
.mc-pr-sidebar .mc-header{flex:1;border-right:0}
.mc-pr-sb-corner{color:var(--mc-text-dim)}
.mc-pr-sb-empty{padding:16px 8px}
.mc-fall{position:relative;display:flex;flex-direction:column;background:var(--mc-lane)}
.mc-fall-body{position:relative;display:flex;flex-direction:column;flex:none;overflow:hidden}
.mc-fall-area,.mc-fall-keys{position:relative;flex:none}
.mc-fall-keys{cursor:pointer}
.mc-fall-area canvas,.mc-fall-keys canvas{position:absolute;left:0;top:0;display:block}
.mc-legend{display:flex;flex-wrap:wrap;gap:6px;padding:8px 10px;border-top:1px solid var(--mc-border);background:var(--mc-panel)}
.mc-chip{display:inline-flex;align-items:center;gap:7px;padding:4px 9px 4px 7px;border-radius:999px;background:rgba(127,127,127,.12);cursor:pointer;border:1px solid transparent;font-size:.95em;transition:opacity .12s,background-color .2s}
.mc-chip i{width:10px;height:10px;border-radius:3px;display:block}
.mc-chip.mc-off{opacity:.4}
.mc-chip.mc-soloed{border-color:var(--mc-solo)}
.mc-chip.mc-hot{background:rgba(127,127,127,.26)}
.mc-tooltip{position:fixed;left:0;top:0;z-index:2147483000;pointer-events:none;box-sizing:border-box;background:rgba(10,10,10,.92);color:#eee;padding:6px 8px;border-radius:6px;font-size:12px;line-height:1.45;white-space:nowrap;border:1px solid rgba(255,255,255,.08);box-shadow:0 4px 14px rgba(0,0,0,.3)}
.mc-tooltip b{font-weight:600}

/* ---------- touch (coarse pointer): bigger targets ---------- */
@media (pointer:coarse){
.mc-btn{height:36px;min-width:36px}
.mc-transport{height:48px;gap:2px;padding:0 6px}
.mc-tog{width:30px;height:28px}
.mc-fader,.mc-pan{height:28px}
.mc-chip{padding:7px 12px 7px 9px}
.mc-chip i{width:12px;height:12px}
.mc-seg button{padding:8px 14px}
.mc-menu-item{padding:10px 12px}
.mc-hresize{width:20px;margin-left:-10px}
.mc-hresize::after{left:10px}
.mc-hresize.mc-hresize-edge{margin-left:0;width:14px}
.mc-hresize.mc-hresize-edge::after{left:0}
.mc-strip.mc-pickable::after{inset:0 -10px}
.mc-cp-hue{height:20px;border-radius:10px}
.mc-cp-thumb{width:20px;height:20px}
}
`;

let injected = false;
let disabled = false;
/**
 * Inject the stylesheet once (idempotent). Call `injectStyles(false)` before creating any view to opt out
 * globally and ship your own CSS (see {@link STYLESHEET}).
 */
export function injectStyles(enabled = true): void {
  if (!enabled) disabled = true;
  if (disabled || injected || typeof document === "undefined") return;
  injected = true;
  const style = document.createElement("style");
  style.setAttribute("data-midicanvas", "");
  style.textContent = CSS;
  document.head.prepend(style);
}

/** The raw stylesheet, if you prefer to bundle it yourself. */
export const STYLESHEET = CSS;

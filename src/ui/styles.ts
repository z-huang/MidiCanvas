const CSS = /* css */ `
/* derived scales: radius sm/md/lg, type sm/md/lg (see theme.ts FONT_SCALE) */
.mc-root,.mc-menu,.mc-cp,.mc-tooltip{--mc-radius-sm:calc(var(--mc-radius,6px) * .67);--mc-radius-lg:calc(var(--mc-radius,6px) * 2);--mc-font-size-sm:calc(var(--mc-font-size,13px) * .9);--mc-font-size-lg:calc(var(--mc-font-size,13px) * 1.08)}
.mc-root{position:relative;box-sizing:border-box;background:var(--mc-background);color:var(--mc-text);font-family:var(--mc-font);font-size:var(--mc-font-size);border-radius:var(--mc-radius-lg);overflow:hidden;border:1px solid var(--mc-border);-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none;outline:none}
.mc-root *,.mc-root *::before,.mc-root *::after{box-sizing:border-box}
.mc-root button{font:inherit;color:inherit}
/* keyboard focus: one ring for every control (mouse clicks don't show it) */
.mc-root :focus-visible,.mc-menu :focus-visible,.mc-cp :focus-visible{outline:2px solid var(--mc-accent);outline-offset:1px}
.mc-root:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--mc-accent)}
.mc-strip.mc-pickable:focus-visible{outline-offset:2px}
.mc-section+.mc-section{border-top:1px solid var(--mc-border)}

/* ---------- transport ---------- */
.mc-transport{display:flex;align-items:center;gap:6px;padding:0 10px;height:44px;background:var(--mc-panel);min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain}
.mc-transport::-webkit-scrollbar{display:none}
.mc-transport>*{flex-shrink:0}
.mc-transport>.mc-title,.mc-transport>.mc-status{flex-shrink:1}
.mc-transport .mc-title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1;padding-left:6px}
.mc-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;min-width:30px;padding:0 8px;border:0;border-radius:var(--mc-radius);background:transparent;color:var(--mc-text);cursor:pointer;opacity:.85;transition:background .12s,opacity .12s}
@media (hover:hover){.mc-btn:hover{background:var(--mc-hover);opacity:1}}
.mc-btn.mc-on{color:var(--mc-accent);opacity:1}
.mc-btn-play{background:var(--mc-control);position:relative}
.mc-btn-play.mc-buffering::after{content:"";position:absolute;top:2px;bottom:2px;left:50%;aspect-ratio:1;box-sizing:border-box;border-radius:50%;border:2px solid var(--mc-border);border-top-color:var(--mc-accent);transform:translateX(-50%);animation:mc-spin .8s linear infinite;pointer-events:none}
@keyframes mc-spin{to{transform:translateX(-50%) rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.mc-btn-play.mc-buffering::after{animation-duration:2.4s}}
.mc-btn svg{display:block}
.mc-btn.mc-busy{opacity:.5;cursor:progress;animation:mc-pulse 1s ease-in-out infinite alternate}
@keyframes mc-pulse{to{opacity:.25}}
.mc-menu{position:fixed;z-index:2147483000;min-width:132px;padding:4px;display:flex;flex-direction:column;background:var(--mc-panel,#1c1c1c);color:var(--mc-text,#e8e8e8);font-family:var(--mc-font,system-ui,sans-serif);font-size:var(--mc-font-size,13px);border:1px solid var(--mc-border,#2a2a2a);border-radius:var(--mc-radius-lg);box-shadow:0 10px 30px rgba(0,0,0,.35);user-select:none;-webkit-user-select:none;animation:mc-cp-in .12s ease-out}
.mc-menu-label{padding:4px 10px 6px;color:var(--mc-text-dim,#8a8a8a);font-size:var(--mc-font-size-sm)}
.mc-menu-item{display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:6px 10px;border:0;border-radius:var(--mc-radius,6px);background:transparent;color:inherit;font:inherit;cursor:pointer;outline:none}
.mc-menu-item:hover,.mc-menu-item:focus-visible{background:var(--mc-hover,rgba(255,255,255,.09))}
.mc-menu-icon{display:flex;flex:none;color:var(--mc-text-dim,#8a8a8a)}
.mc-menu-icon svg{display:block}
.mc-menu-text{flex:1;white-space:nowrap}
.mc-menu-check{flex:none;width:1em;margin-left:12px;color:var(--mc-accent,#8fb0ff);text-align:center}
.mc-menu-item:disabled{opacity:.4;cursor:default;background:transparent}
.mc-time{font-variant-numeric:tabular-nums;color:var(--mc-text-dim);white-space:nowrap;padding:0 6px}
.mc-time b{color:var(--mc-text);font-weight:500}
.mc-status{color:var(--mc-text-dim);font-size:var(--mc-font-size-sm);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-status.mc-error{color:var(--mc-danger)}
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
@media (hover:hover){.mc-strip.mc-pickable:hover{box-shadow:0 0 0 2px color-mix(in srgb,var(--mc-text) 30%,transparent)}}
@media (hover:hover){.mc-chip i.mc-pickable:hover{box-shadow:0 0 0 2px color-mix(in srgb,var(--mc-text) 30%,transparent)}}

/* ---------- color popover (appended to body) ---------- */
.mc-cp{position:fixed;z-index:2147483000;box-sizing:border-box;width:216px;padding:10px;display:flex;flex-direction:column;gap:10px;background:var(--mc-panel);color:var(--mc-text);font-family:var(--mc-font);font-size:var(--mc-font-size);border:1px solid var(--mc-border);border-radius:var(--mc-radius-lg);box-shadow:0 10px 30px rgba(0,0,0,.35);user-select:none;-webkit-user-select:none;animation:mc-cp-in .12s ease-out}
.mc-cp *{box-sizing:border-box}
@keyframes mc-cp-in{from{opacity:0;transform:translateY(-4px) scale(.98)}}
.mc-cp-sv{position:relative;height:130px;border-radius:var(--mc-radius);cursor:crosshair;touch-action:none}
.mc-cp-hue{position:relative;height:12px;border-radius:999px;cursor:pointer;touch-action:none;background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
.mc-cp-thumb{position:absolute;width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.4),0 1px 3px rgba(0,0,0,.4);transform:translate(-50%,-50%);pointer-events:none}
.mc-cp-hue .mc-cp-thumb{top:50%}
.mc-cp-row{display:flex;gap:8px;align-items:center}
.mc-cp-preview{flex:none;width:28px;height:28px;border-radius:var(--mc-radius);border:1px solid var(--mc-border)}
.mc-cp-hex{flex:1;min-width:0;height:28px;padding:0 8px;font:inherit;font-variant-numeric:tabular-nums;color:var(--mc-text);background:var(--mc-lane);border:1px solid var(--mc-border);border-radius:var(--mc-radius);outline:none;user-select:text;-webkit-user-select:text}
.mc-cp-hex:focus{border-color:var(--mc-accent)}
.mc-cp-swatches{display:grid;grid-template-columns:repeat(10,1fr);gap:4px}
.mc-cp-swatch{aspect-ratio:1;padding:0;border:0;border-radius:var(--mc-radius-sm);cursor:pointer}
@media (hover:hover){.mc-cp-swatch:hover{box-shadow:0 0 0 2px var(--mc-text)}}
.mc-h-main{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:space-around;gap:4px}
.mc-h-row{display:flex;align-items:center;gap:6px;min-width:0}
.mc-h-name{flex:1;min-width:0;font-weight:600;font-size:var(--mc-font-size-lg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-h-spacer{flex:1}
.mc-h-sub{flex:1;min-width:0;color:var(--mc-text-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-tog{border:0;background:var(--mc-control);color:var(--mc-text-dim);font-weight:600;width:24px;height:24px;border-radius:var(--mc-radius-sm);cursor:pointer;padding:0;font-size:var(--mc-font-size-sm)}
@media (hover:hover){.mc-tog:hover{background:var(--mc-hover);color:var(--mc-text)}}
.mc-tog.mc-mute.mc-on{background:var(--mc-mute);color:#1a1a1a}
.mc-tog.mc-solo.mc-on{background:var(--mc-solo);color:#1a1a1a}
.mc-fader{--mc-fader-knob:12px;position:relative;flex:none;width:82px;height:24px;border-radius:var(--mc-radius-sm);background:var(--mc-control);overflow:hidden;cursor:ew-resize;font-variant-numeric:tabular-nums;touch-action:pan-y}
.mc-fader-fill{position:absolute;inset:0 auto 0 0;background:color-mix(in srgb,var(--mc-text) 14%,transparent)}
.mc-fader-label{position:relative;display:flex;align-items:center;justify-content:center;height:100%;font-size:var(--mc-font-size-sm);gap:3px}
.mc-fader-label i{font-style:normal;color:var(--mc-text-dim)}
/* pan knob (trackheader.ts): face, ±135° track, value arc in the track color, pointer */
.mc-pan{position:relative;flex:none;width:24px;height:24px;border-radius:50%;cursor:ns-resize;touch-action:none}
.mc-pan svg{display:block;width:100%;height:100%;overflow:visible}
.mc-knob-face{fill:var(--mc-control)}
.mc-knob-track{fill:none;stroke:color-mix(in srgb,var(--mc-text) 16%,transparent);stroke-width:2.5;stroke-linecap:round}
.mc-knob-value{fill:none;stroke-width:2.5;stroke-linecap:round}
.mc-knob-pointer{stroke:var(--mc-text);stroke-width:2;stroke-linecap:round}
.mc-pan.mc-centered .mc-knob-pointer{stroke:var(--mc-text-dim)}
@media (hover:hover){.mc-pan:hover .mc-knob-face{fill:var(--mc-hover)}}
/* held on the magnetic center while dragging: a snap guide in the accent color */
.mc-pan.mc-snap{box-shadow:0 0 0 1px var(--mc-accent)}
.mc-fader.mc-snap{box-shadow:0 0 0 1px var(--mc-accent)}
.mc-fader-metered.mc-snap,.mc-fader-knobbed.mc-snap{box-shadow:none}
.mc-fader-metered.mc-snap .mc-fader-knob,.mc-fader-knobbed.mc-snap .mc-fader-knob{box-shadow:0 0 0 1.5px var(--mc-accent)}
.mc-pan.mc-snap .mc-knob-pointer{stroke:var(--mc-accent)}
/* value bubble while dragging */
.mc-pan.mc-dragging::after{content:attr(data-value);position:absolute;right:calc(100% + 6px);top:50%;transform:translateY(-50%);padding:2px 6px;border-radius:var(--mc-radius-sm);background:var(--mc-tooltip);color:var(--mc-tooltip-text);font-size:var(--mc-font-size-sm);font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.25)}
/* header density by row height (trackheader.ts headerDensity): full / medium / compact / tiny */
.mc-medium .mc-header{padding-top:4px;padding-bottom:4px}
.mc-compact .mc-header{padding-top:2px;padding-bottom:2px}
.mc-medium .mc-fader,.mc-medium .mc-pan{display:none}
.mc-medium .mc-h-main:not(.mc-h-custom){display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-content:center;column-gap:4px;row-gap:1px;line-height:1.2}
.mc-medium .mc-h-main:not(.mc-h-custom) .mc-h-row{display:contents}
.mc-medium .mc-h-main:not(.mc-h-custom) .mc-h-name{grid-row:1;grid-column:1}
.mc-medium .mc-h-main:not(.mc-h-custom) .mc-h-sub{grid-row:2;grid-column:1;font-size:var(--mc-font-size-sm)}
.mc-medium .mc-h-main:not(.mc-h-custom) .mc-mute{grid-row:1/3;grid-column:2;align-self:center}
.mc-medium .mc-h-main:not(.mc-h-custom) .mc-solo{grid-row:1/3;grid-column:3;align-self:center}
.mc-compact .mc-h-row.mc-h-ctrl,.mc-medium .mc-h-custom .mc-h-row.mc-h-ctrl{display:none}
.mc-compact .mc-h-main,.mc-medium .mc-h-custom{justify-content:center}
.mc-tiny .mc-header{padding-top:0;padding-bottom:0}
.mc-tiny .mc-tog{display:none}
.mc-tiny .mc-h-name{font-size:var(--mc-font-size-sm);font-weight:500}
.mc-tiny .mc-strip{margin:2px 0}
.mc-h-narrow .mc-fader,.mc-h-narrow .mc-pan{display:none}
/* narrow header (mixer hidden): name gets the full first line, instrument + M/S share the second */
.mc-h-narrow .mc-row:not(.mc-compact):not(.mc-medium) .mc-h-main:not(.mc-h-custom){display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-content:space-around;column-gap:4px;row-gap:2px}
.mc-h-narrow .mc-row:not(.mc-compact):not(.mc-medium) .mc-h-main:not(.mc-h-custom) .mc-h-row{display:contents}
.mc-h-narrow .mc-row:not(.mc-compact):not(.mc-medium) .mc-h-main:not(.mc-h-custom) .mc-h-name{grid-column:1/-1}
.mc-h-narrow .mc-row:not(.mc-compact):not(.mc-medium) .mc-h-main:not(.mc-h-custom) .mc-h-sub{grid-row:2;grid-column:1;align-self:center}
.mc-h-narrow .mc-row:not(.mc-compact):not(.mc-medium) .mc-h-main:not(.mc-h-custom) .mc-mute{grid-row:2;grid-column:2}
.mc-h-narrow .mc-row:not(.mc-compact):not(.mc-medium) .mc-h-main:not(.mc-h-custom) .mc-solo{grid-row:2;grid-column:3}
/* level meter (meter.ts): channels side by side (vertical) or stacked (horizontal), clip mark at the loud end */
.mc-meter{display:flex;gap:1px;pointer-events:auto}
.mc-meter-chs{flex:1;display:flex;gap:1px;min-width:0;min-height:0}
.mc-meter-ch{position:relative;flex:1;background:var(--mc-control);border-radius:1px;overflow:hidden}
.mc-meter-fill{position:absolute;inset:0}
.mc-meter-hold{position:absolute;background:var(--mc-text);opacity:0}
.mc-meter-clip{flex:none;border-radius:1px;background:var(--mc-control);cursor:pointer}
.mc-meter-clip.mc-on{background:var(--mc-meter-high)}
.mc-meter-v{flex-direction:column}
.mc-meter-v .mc-meter-clip{height:3px}
.mc-meter-v .mc-meter-hold{left:0;right:0;height:1px;transform:translateY(1px)}
.mc-meter-h .mc-meter-chs{flex-direction:column}
.mc-meter-h .mc-meter-clip{order:1;width:3px}
.mc-meter-h .mc-meter-hold{top:0;bottom:0;width:1px;transform:translateX(-1px)}
.mc-meter-strip{flex:none;width:7px;align-self:stretch;margin:2px -4px 2px -2px}
.mc-meter-slot{display:none;flex:none;width:7px;margin:0 -4px 0 -2px}
.mc-root:has(.mc-meter-strip) .mc-meter-slot{display:block}
.mc-tiny .mc-meter-strip{margin-top:1px;margin-bottom:1px}
/* the knob fader (no meter) looks like meter "fader" without the meter: a knob marks the gain. The dB value shows in a
   bubble over the knob that follows it on hover / drag / focus with faderTooltip (mc-fader-tip; under it when the fader
   is in the top header row), so the knob and meter stay in sight while adjusting */
.mc-fader-metered,.mc-fader-knobbed{overflow:visible}
.mc-fader-metered .mc-fader-fill,.mc-fader-knobbed .mc-fader-fill{display:none}
.mc-fader-knobbed.mc-fader-filled .mc-fader-fill{display:block;width:calc(3px + var(--mc-fader-pos,0) * (100% - 6px - var(--mc-fader-knob)) + var(--mc-fader-knob) / 2);border-radius:var(--mc-radius-sm) 0 0 var(--mc-radius-sm)}
/* an upright rounded rect (width --mc-fader-knob), inset 3px on every side, also at either end; same corner radius as the
   fader and M / S (strictly concentric corners would be 1px: too sharp to read as rounded) */
.mc-fader-knob{position:absolute;top:3px;bottom:3px;left:calc(3px + var(--mc-fader-pos,0) * (100% - 6px - var(--mc-fader-knob)));width:var(--mc-fader-knob);border-radius:var(--mc-radius-sm);background:var(--mc-key-white);box-shadow:0 0 0 1px var(--mc-border),0 1px 2px var(--mc-border);pointer-events:none}
.mc-fader-metered .mc-fader-label,.mc-fader-knobbed .mc-fader-label{position:absolute;z-index:2;left:calc(3px + var(--mc-fader-pos,0) * (100% - 6px - var(--mc-fader-knob)) + var(--mc-fader-knob) / 2);bottom:calc(100% + 4px);height:auto;transform:translateX(-50%);padding:2px 6px;border-radius:var(--mc-radius-sm);background:var(--mc-tooltip);color:var(--mc-tooltip-text);white-space:nowrap;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.25);opacity:0;visibility:hidden;transition:opacity .12s,visibility .12s}
.mc-fader-below .mc-fader-label{bottom:auto;top:calc(100% + 4px)}
.mc-fader-metered .mc-fader-label i,.mc-fader-knobbed .mc-fader-label i{color:inherit;opacity:.7}
.mc-fader-tip:hover .mc-fader-label,.mc-fader-tip:active .mc-fader-label,.mc-fader-tip:focus-visible .mc-fader-label{opacity:1;visibility:visible}
.mc-meter-fader{position:absolute;inset:0;border-radius:var(--mc-radius-sm);overflow:hidden;pointer-events:none;opacity:.85}
.mc-meter-fader .mc-meter-ch{background:transparent}
.mc-meter-fader .mc-meter-clip{position:absolute;top:0;right:0;bottom:0;z-index:1;width:3px;background:transparent;pointer-events:auto}
.mc-meter-fader .mc-meter-clip.mc-on{background:var(--mc-meter-high)}
.mc-meter-fader .mc-meter-hold{background:var(--mc-text-dim)}
.mc-meter-master{flex:none;width:96px;height:12px;margin:0 6px;align-self:center}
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
.mc-empty-header-text{color:var(--mc-text-dim);font-size:var(--mc-font-size-sm);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-empty{flex:1;display:flex;align-items:center;justify-content:center;padding:0 16px;text-align:center;color:var(--mc-text-dim)}

/* ---------- piano roll ---------- */
.mc-pr{position:relative;display:flex;flex-direction:column;background:var(--mc-lane)}
.mc-pr-bar{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--mc-background);border-bottom:1px solid var(--mc-border);min-height:44px;flex-wrap:wrap}
.mc-crumb{display:flex;gap:8px;align-items:center;font-size:var(--mc-font-size-lg);white-space:nowrap}
.mc-crumb span{color:var(--mc-text-dim)}
.mc-seg{display:inline-flex;background:var(--mc-panel);border-radius:calc(var(--mc-radius) + 3px);padding:3px;gap:2px}
.mc-seg button{border:0;background:transparent;padding:5px 12px;border-radius:var(--mc-radius);color:var(--mc-text-dim);cursor:pointer}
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
.mc-chip{display:inline-flex;align-items:center;gap:7px;padding:4px 9px 4px 7px;border-radius:999px;background:var(--mc-control);cursor:pointer;border:1px solid transparent;font-size:var(--mc-font-size-sm);transition:opacity .12s,background-color .2s}
.mc-chip i{width:10px;height:10px;border-radius:50%;display:block}
.mc-chip.mc-off{opacity:.4}
.mc-chip.mc-soloed{border-color:var(--mc-solo)}
.mc-chip.mc-hot{background:var(--mc-selected)}
.mc-tooltip{position:fixed;left:0;top:0;z-index:2147483000;pointer-events:none;box-sizing:border-box;background:var(--mc-tooltip,rgba(10,10,10,.92));color:var(--mc-tooltip-text,#eee);padding:6px 8px;border-radius:var(--mc-radius);font-size:var(--mc-font-size-sm);line-height:1.45;white-space:nowrap;border:1px solid var(--mc-border,rgba(255,255,255,.08));box-shadow:0 4px 14px rgba(0,0,0,.3)}
.mc-tooltip b{font-weight:600}

/* ---------- touch (coarse pointer): bigger targets ---------- */
@media (pointer:coarse){
.mc-btn{height:36px;min-width:36px}
.mc-transport{height:48px;gap:2px;padding:0 6px}
.mc-tog{width:30px;height:28px}
.mc-fader{height:28px;--mc-fader-knob:14px}
.mc-pan{width:28px;height:28px}
.mc-chip{padding:7px 12px 7px 9px}
.mc-chip i{width:12px;height:12px}
.mc-seg button{padding:8px 14px}
.mc-menu-item{padding:10px 12px}
.mc-hresize{width:20px;margin-left:-10px}
.mc-hresize::after{left:10px}
.mc-hresize.mc-hresize-edge{margin-left:0;width:14px}
.mc-hresize.mc-hresize-edge::after{left:0}
.mc-strip.mc-pickable::after{inset:0 -10px}
.mc-cp-hue{height:20px}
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

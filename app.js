/* 节点式生成工作流 API版 — 全部逻辑（纯原生，无框架无构建）
   多厂商 API：火山方舟 / 可灵 / 阿里百炼万相 / Runway / Luma / Pika / MiniMax 海螺 /
   OpenAI 兼容 / 完全自定义模板，视频、图片、文本各自可切换厂商 */
"use strict";
/* ============ 状态 ============ */
var LS_KEY = "nodeflow-ark-v1";
var DEFAULT_SETTINGS = {
  base: "https://ark.cn-beijing.volces.com/api/v3",
  key: "",
  imgModel: "doubao-seedream-5-5-261028",
  vidModel: "doubao-seedance-2-0-mini-260615", /* 学习默认最便宜档：480p 约0.23元/秒；定版再改 2.6 Flash/主力版 */
  watermark: false,
  timeoutSec: 180,
  textModel: "doubao-seed-2-0-mini",
  pollSec: 5,
  defRatioImg: "16:9", defRatioVid: "16:9", /* 图片/视频分别记忆：节点里改一次比例，后续新建同类节点沿用 */
  defRes: "480p", defDuration: 5, defAudio: true,
  draftMode: false, confirmGate: true, logicExpand: true, costThreshold: 0,
  dots: true, dotGap: 24, zoomSens: 1, nodeExpanded: false, contextMenu: true,
  /* 多厂商：video/image/text 各自选厂商，每厂商独立配置（见 PROVIDERS / normalizeSettings） */
  providerActive: { video: "ark", image: "ark", text: "ark" },
  providerCfg: null, modelPresets: null,
  modelAvailability: null, /* 用 Key 检测到的已开通模型缓存 {kind:providerId:{ids,at}}，不含 Key */
  modelShowAll: false, /* 模型下拉默认只显示已开通；true 显示全部（未开通灰显） */
  customHeaders: "", extraParamsVideo: "", extraParamsImage: "", extraParamsText: "",
  retryCount: 1, concurrency: 2,
  negPrompt: "", promptPrefix: "", promptSuffix: "",
  seedMode: "random", seedValue: 42, autoConfirm: false,
  downloadTemplate: "{title}-{date}",
  agentTemp: 0.3, agentSystem: "", agentPreferLocal: false,
  agentBatchLimit: 6, agentCostConfirm: true,
  theme: "dark", accent: "#8fb0d8", nodeWidth: 300, fontSize: 14,
  dotSize: 1.15, bgColor: "", animations: true, toolbarSide: "left", agentWidth: 380,
  glassMode: "smooth", /* 玻璃效果默认流畅（关折射只留轻毛玻璃）；完整真折射在设置里切 */
  glassSmoothV1: false, /* 玻璃默认流畅迁移标记 */
  panMode: "left", dblClick: "expand", deleteConfirm: false,
  hotkeys: { img: "i", vid: "v", upload: "u", agent: "a", logs: "l", fit: "f", settings: ",", del: "Delete" },
  autosaveMs: 250, logLimit: 500, storageWarnMB: 4, exportWithKey: false,
  customPromptOptions: [], hiddenPromptWords: "",
  defPromptMode: "struct", lastPromptMode: "struct",
  premiumUiV1: false /* 旧橙色强调色迁移标记 */
  /* 提示词双模式：struct 结构化分框 / free 自由写；新建节点用上次模式 */
};
var state = {
  settings: Object.assign({}, DEFAULT_SETTINGS),
  nodes: [],            /* 当前工作流全部节点（含子层，layerId 区分层） */
  view: { x: 0, y: 0, scale: 1 },
  counter: { image: 0, video: 0 },
  workflows: [],        /* [{id,name,nodes,view,counter,agentMsgs}] */
  activeWorkflowId: "",
  layerPath: []         /* 子层路径：组节点 id 数组，空=顶层 */
};
function activeWorkflow(){
  for (var i=0;i<state.workflows.length;i++) if (state.workflows[i].id===state.activeWorkflowId) return state.workflows[i];
  return null; /* 项目可以为 0 个，不兜底到别的项目 */
}
function currentLayerId(){ return state.layerPath.length ? state.layerPath[state.layerPath.length-1] : null; }
function layerNodes(){ var lid=currentLayerId(); return state.nodes.filter(function(n){ return (n.layerId||null)===lid; }); }
function syncWorkflow(){
  var wf=activeWorkflow(); if(!wf) return;
  wf.nodes=state.nodes; wf.view=state.view; wf.counter=state.counter; wf.agentMsgs=agentMsgs;
}
var selected = {};      /* id -> true */
var selectedEdge = null; /* {from,to} */
var undoStack = [];
var runtime = {};       /* id -> {abort:fn, startedAt, timer} 生成中运行时，不持久化 */

function uid(){ return "n" + Date.now().toString(36) + Math.random().toString(36).slice(2,8); }
function nodeById(id){ for (var i=0;i<state.nodes.length;i++) if (state.nodes[i].id===id) return state.nodes[i]; return null; }
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];}); }

/* 内联 SVG 线性图标（统一 24 画布 / 1.7 描边），全站不用 emoji */
var ICON_PATHS = {
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.6" cy="9.4" r="1.7"/><path d="m4.5 18 5-5.2 3.2 3.2 2.6-2.7 4.2 4.7"/>',
  video: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M10.2 9.2v5.6L15 12z"/>',
  upload: '<path d="M12 15.5v-11M7.6 8.6 12 4.2l4.4 4.4"/><path d="M4 16.5v2.2A2.3 2.3 0 0 0 6.3 21h11.4a2.3 2.3 0 0 0 2.3-2.3v-2.2"/>',
  download: '<path d="M12 4v11M7.6 11.4 12 15.8l4.4-4.4"/><path d="M4 16.5v2.2A2.3 2.3 0 0 0 6.3 21h11.4a2.3 2.3 0 0 0 2.3-2.3v-2.2"/>',
  chevD: '<path d="m6 9 6 6 6-6"/>',
  chevU: '<path d="m6 15 6-6 6 6"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  undo: '<path d="M8.5 5.5 4.5 9.5l4 4"/><path d="M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3.5"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5v-2A1.5 1.5 0 0 1 11 3h2a1.5 1.5 0 0 1 1.5 1.5v2M6.5 6.5l.8 12.2A2 2 0 0 0 9.3 20.5h5.4a2 2 0 0 0 2-1.8l.8-12.2M10 10.5v6M14 10.5v6"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  spark: '<path d="M12 3.5 13.8 9l5.5 1.8-5.5 1.8L12 18.1l-1.8-5.5L4.7 10.8 10.2 9z"/><path d="M18.8 15.8l.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8z"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.8h.01"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5"/>',
  paste: '<rect x="5" y="4" width="14" height="17" rx="2.5"/><path d="M9 4.5V3h6v1.5M9 11h6M9 15h4"/>',
  fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
  settings: '<path d="M4 7h9M17.5 7H20M4 12h3.5M12 12h8M4 17h11M19.5 17H20"/><circle cx="15.2" cy="7" r="2.2"/><circle cx="9.7" cy="12" r="2.2"/><circle cx="17.2" cy="17" r="2.2"/>',
  branch: '<circle cx="6" cy="5" r="2.4"/><circle cx="6" cy="19" r="2.4"/><circle cx="18" cy="8" r="2.4"/><path d="M6 7.4v9.2M18 10.4c0 4-5 3.4-8.6 5"/>',
  locate: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 3.5v4h-4"/>',
  edit: '<path d="M14.5 4.5 19.5 9.5 8 21H3v-5z"/><path d="m12.5 6.5 5 5"/>',
  swap: '<path d="M4 7h13M14 3.5 17.5 7 14 10.5M20 17H7M10 13.5 6.5 17 10 20.5"/>'
};
function icon(name){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON_PATHS[name] || "") + '</svg>';
}

/* 已知视频价表（元/秒，2026-12 公开口径折算）；不在表里就不编数字 */
var VID_PRICES = [
  { match: /seedance-2-0-mini/, label: "Seedance 2.0 mini", prices: { "480p": 0.23, "720p": 0.50 } },
  { match: /seedance-2-6-flash/, label: "Seedance 2.6 Flash", prices: { "720p": 0.60 } },
  { match: /seedance-2-6-261215/, label: "Seedance 2.6 主力", prices: { "720p": 1.51, "1080p": 3.74 } }
];
function vidModelInfo(modelId){
  for (var i = 0; i < VID_PRICES.length; i++)
    if (VID_PRICES[i].match.test(modelId || "")) return VID_PRICES[i];
  return null;
}
function vidModelShort(modelId){
  var info = vidModelInfo(modelId);
  if (info) return info.label;
  var s = String(modelId || "未设置模型");
  return s.length > 26 ? s.slice(0, 25) + "…" : s;
}
function effectiveVideoParams(n){
  /* 与 buildVideoBody 同口径：mini/fast 压回 720p / 15 秒 */
  var isMiniFast = /seedance-2-0-(mini|fast)/.test(state.settings.vidModel || "");
  var dur = Math.min(isMiniFast ? 15 : 30, Math.max(4, +n.duration || 5));
  var res = n.resolution || "480p";
  if (isMiniFast && res === "1080p") res = "720p";
  return { duration: dur, resolution: res };
}
function estimateVideoCost(n){
  var p = effectiveVideoParams(n);
  var cfg = (typeof providerCfgFor === "function") ? providerCfgFor("video", n) : null;
  var mm = (cfg && typeof findProviderModel === "function")
    ? findProviderModel("video", cfg._id, cfg.model) : null;
  if (mm && mm.price != null && n && n.modelOverride)
    return { known: true, perSec: mm.price, total: mm.price * p.duration,
             duration: p.duration, resolution: p.resolution };
  if (cfg && +cfg.price > 0)
    return { known: true, perSec: +cfg.price, total: +cfg.price * p.duration,
             duration: p.duration, resolution: p.resolution };
  var info = vidModelInfo(cfg ? cfg.model : state.settings.vidModel);
  var perSec = info ? info.prices[p.resolution] : null;
  if (perSec == null) return { known: false, duration: p.duration, resolution: p.resolution };
  return { known: true, perSec: perSec, total: perSec * p.duration,
           duration: p.duration, resolution: p.resolution };
}
function fmtYuan(v){ return "¥" + v.toFixed(2); }
function updateModelPill(){
  var el = document.getElementById("modelPillText");
  if (!el) return;
  var cfg = (typeof providerCfgFor === "function") ? providerCfgFor("video") : null;
  var label = cfg ? (PROVIDERS.video[cfg._id].label + " · " + vidModelShort(cfg.model)) : vidModelShort(state.settings.vidModel);
  if (cfg && +cfg.price > 0){ el.textContent = label + " · ¥" + (+cfg.price).toFixed(2) + "/秒"; return; }
  var info = vidModelInfo(cfg ? cfg.model : state.settings.vidModel);
  if (!info){ el.textContent = label + " · 以账单为准"; return; }
  var res = info.prices["480p"] != null ? "480p" : "720p";
  el.textContent = label + " · " + res + " ¥" + info.prices[res].toFixed(2) + "/秒";
}

var saveTimer = null, quotaWarned = false;
function save(){
  clearTimeout(saveTimer);
  saveTimer = setTimeout(function(){
    try {
      syncWorkflow();
      var data = { version: 2, settings: state.settings, activeWorkflowId: state.activeWorkflowId,
        workflows: state.workflows.map(function(w){ return { id:w.id, name:w.name,
          nodes:(w.nodes||[]).map(stripRuntime), view:w.view, counter:w.counter, agentMsgs:w.agentMsgs||[] }; }) };
      localStorage.setItem(LS_KEY, JSON.stringify(data));
      var warnMB = +state.settings.storageWarnMB || 0;
      if (warnMB > 0 && JSON.stringify(data).length * 2 > warnMB * 1024 * 1024 && !quotaWarned){
        quotaWarned = true;
        toast("本地存储已超过提醒阈值 " + warnMB + "MB，建议导出 JSON 备份并清理大视频节点。", true);
      } else if (warnMB <= 0 || JSON.stringify(data).length * 2 <= warnMB * 1024 * 1024) quotaWarned = false;
    } catch(e){
      if (!quotaWarned){ quotaWarned = true;
        toast("浏览器本地存储已满，最新改动没存下。媒体太占地方，请在设置里导出项目 JSON 备份，并删掉不用的大视频节点。", true);
      }
    }
  }, Math.max(0, +state.settings.autosaveMs || 0));
}
function stripRuntime(n){
  var c = Object.assign({}, n);
  if (c.status === "generating"){ c.status = c.media ? "done" : "empty"; }
  return c;
}
/* 比例默认值：图片/视频分别记忆。旧数据只有 defRatio 时，两类都以它为起点 */
function normalizeRatioDefaults(raw){
  var s = state.settings, legacy = (raw && raw.defRatio) || s.defRatio;
  /* raw 是存档原样：里面没有新字段时用旧 defRatio 作起点，别被默认值 16:9 盖掉 */
  if (raw && !raw.defRatioImg) s.defRatioImg = /^\d+:\d+$/.test(legacy || "") ? legacy : "16:9";
  if (raw && !raw.defRatioVid) s.defRatioVid = /^(\d+:\d+|adaptive)$/.test(legacy || "") ? legacy : "16:9";
  if (!/^\d+:\d+$/.test(s.defRatioImg || "")) s.defRatioImg = "16:9";
  if (!/^(\d+:\d+|adaptive)$/.test(s.defRatioVid || "")) s.defRatioVid = "16:9";
  s.defRatio = s.defRatioImg; /* 兼容旧版读取 */
}
function rememberRatio(n){
  if (!n || (n.type !== "image" && n.type !== "video")) return;
  if (n.type === "image") state.settings.defRatioImg = n.ratio;
  else state.settings.defRatioVid = n.ratio;
  state.settings.defRatio = state.settings.defRatioImg;
}
function load(){
  try {
    var raw = localStorage.getItem(LS_KEY);
    if (!raw){ ensureWorkflow(); return; }
    var d = JSON.parse(raw);
    state._hadData = true;
    if (d.settings) state.settings = Object.assign({}, DEFAULT_SETTINGS, d.settings);
    normalizeSettings(d.settings);
    normalizeRatioDefaults(d.settings);
    if (state.settings.vidModel === "doubao-seedance-2-6-261215") state.settings.vidModel = DEFAULT_SETTINGS.vidModel;
    if (Array.isArray(d.workflows)){
      state.workflows = d.workflows; /* 空数组 = 用户删光了项目，不自动重建 */
      state.activeWorkflowId = d.activeWorkflowId || (d.workflows[0] && d.workflows[0].id) || "";
    } else if (Array.isArray(d.nodes)){
      /* 旧单画布数据迁移为第一个工作流，不丢节点/Key/设置 */
      state.workflows = [{ id: uid(), name: "工作流 1", nodes: d.nodes,
        view: d.view || {x:0,y:0,scale:1}, counter: d.counter || {image:0,video:0}, agentMsgs: [] }];
      state.activeWorkflowId = state.workflows[0].id;
      logEvent("info","工作流","旧数据已迁移为第一个工作流（"+d.nodes.length+" 个节点）");
    }
    ensureWorkflow();
    var wf = activeWorkflow();
    state.nodes = wf ? (wf.nodes || []) : []; state.view = wf ? (wf.view || {x:0,y:0,scale:1}) : {x:0,y:0,scale:1};
    state.counter = wf ? (wf.counter || {image:0,video:0}) : {image:0,video:0};
    agentMsgs = wf ? (wf.agentMsgs || []) : [];
    state.nodes.forEach(function(n){ if (n.status==="generating") n.status = n.media ? "done" : "empty"; });
  } catch(e){ ensureWorkflow(); }
}
function ensureWorkflow(){
  /* 只在从没存过数据时建第一个; 用户删光到 0 个后不自动重建 */
  if (!state.workflows.length && !state._hadData){
    state.workflows = [{ id: uid(), name: "工作流 1", nodes: state.nodes || [],
      view: state.view, counter: state.counter, agentMsgs: [] }];
    state.activeWorkflowId = state.workflows[0].id;
  }
  if (state.workflows.length && !activeWorkflow())
    state.activeWorkflowId = state.workflows[0].id;
  if (!state.workflows.length) state.activeWorkflowId = "";
}
function snapshot(){
  undoStack.push(JSON.stringify({ nodes: state.nodes.map(stripRuntime), counter: state.counter }));
  if (undoStack.length > 40) undoStack.shift();
}
function undo(){
  var s = undoStack.pop();
  if (!s){ toast("没有可撤销的操作"); return; }
  var d = JSON.parse(s);
  state.nodes = d.nodes; state.counter = d.counter; selected = {}; selectedEdge = null;
  renderAll(); save(); toast("已撤销");
}

/* ============ toast ============ */
function toast(msg, isErr, actionLabel, actionFn){
  var box = document.getElementById("toasts");
  var t = document.createElement("div");
  t.className = "toast" + (isErr ? " err" : "");
  var span = document.createElement("span"); span.textContent = msg; t.appendChild(span);
  if (actionLabel){
    var b = document.createElement("button"); b.textContent = actionLabel;
    b.onclick = function(){ actionFn && actionFn(); t.remove(); };
    t.appendChild(b);
  }
  box.appendChild(t);
  var tr = t.getBoundingClientRect();
  lgFlowIn(t, { x: tr.left + tr.width / 2 - 30, y: innerHeight - 8, w: 60, h: 10 });
  setTimeout(function(){
    var r2 = t.getBoundingClientRect();
    lgFlowOut(t, { x: r2.left + r2.width / 2 - 30, y: innerHeight - 8, w: 60, h: 10 },
      function(){ t.remove(); });
  }, isErr ? 9000 : 4500);
}

/* ============ 画布视图 ============ */
var canvasEl = document.getElementById("canvas");
var worldEl = document.getElementById("world");
var edgesEl = document.getElementById("edges");
var dotsEl = document.getElementById("dots");
var dotsGapCache = -1;
function applyView(){
  var v = state.view;
  worldEl.style.transform = "translate(" + v.x + "px," + v.y + "px) scale(" + v.scale + ")";
  /* 点阵独立层只走 transform 平移（取模一个间距），不重绘整屏背景 */
  var gap = (state.settings.dotGap || 24) * v.scale;
  if (dotsEl){
    dotsEl.style.display = state.settings.dots === false ? "none" : "";
    if (Math.abs(gap - dotsGapCache) > .01){
      dotsGapCache = gap;
      dotsEl.style.backgroundSize = gap + "px " + gap + "px";
    }
    var mx = ((v.x % gap) + gap) % gap, my = ((v.y % gap) + gap) % gap;
    dotsEl.style.transform = "translate3d(" + mx.toFixed(1) + "px," + my.toFixed(1) + "px,0)";
  }
  document.getElementById("zoomPct").textContent = Math.round(v.scale * 100) + "%";
  if (typeof positionEditor === "function") positionEditor();
}
function screenToWorld(sx, sy){
  var v = state.view;
  return { x: (sx - v.x) / v.scale, y: (sy - v.y) / v.scale };
}
function zoomAt(sx, sy, factor){
  var v = state.view;
  var ns = Math.min(2.5, Math.max(0.15, v.scale * factor));
  var w = screenToWorld(sx, sy);
  v.scale = ns;
  v.x = sx - w.x * ns; v.y = sy - w.y * ns;
  if (typeof picker !== "undefined" && picker.open) closePicker(); /* 缩放后选择器位置失效，先关 */
  applyView(); save();
}
function fitView(){
  if (!layerNodes().length){ state.view = { x: 0, y: 0, scale: 1 }; applyView(); save(); return; }
  var minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
  layerNodes().forEach(function(n){
    var el = nodeEls[n.id]; var h = el ? el.offsetHeight : 240;
    minX=Math.min(minX,n.x); minY=Math.min(minY,n.y);
    maxX=Math.max(maxX,n.x+nodeW()); maxY=Math.max(maxY,n.y+h);
  });
  var W = canvasEl.clientWidth, H = canvasEl.clientHeight, pad = 90;
  var s = Math.min(1.2, Math.max(0.15, Math.min((W-pad*2)/(maxX-minX), (H-pad*2)/(maxY-minY))));
  state.view.scale = s;
  state.view.x = (W - (maxX-minX)*s)/2 - minX*s;
  state.view.y = (H - (maxY-minY)*s)/2 - minY*s;
  applyView(); save();
}
function viewCenterWorld(){
  return screenToWorld(canvasEl.clientWidth/2, canvasEl.clientHeight/2);
}
function findFreeSpot(wx, wy){
  var x = wx, y = wy, guard = 0;
  function collides(x,y){
    return state.nodes.some(function(n){ return Math.abs(n.x-x) < 285 && Math.abs(n.y-y) < 300; });
  }
  while (collides(x,y) && guard++ < 60){ x += 295; if (guard % 4 === 0){ x = wx; y += 320; } }
  return { x: x, y: y };
}

/* ============ 节点 ============ */
var IMG_RATIOS = ["16:9","9:16","1:1","4:3","3:4","3:2","2:3","21:9"];
var VID_RATIOS = ["16:9","9:16","1:1","4:3","3:4","21:9","adaptive"];
var IMG_SIZE = { "16:9":"2048x1152","9:16":"1152x2048","1:1":"2048x2048","4:3":"2048x1536","3:4":"1536x2048","3:2":"2048x1360","2:3":"1360x2048","21:9":"2560x1088" };
function nodeW(){ return Math.min(520, Math.max(220, +state.settings.nodeWidth || 300)); }
function mediaHeight(n){
  /* 有媒体时按媒体真实宽高比完整展示：宽固定 284，高度随比例伸缩；
     极端比例限高/限矮并 contain 居中，绝不裁切 */
  if (n.media && n.mediaRatio > 0)
    return Math.max(90, Math.min(520, Math.round((nodeW()-16) / n.mediaRatio)));
  var r = n.ratio === "adaptive" ? "16:9" : n.ratio;
  var p = r.split(":"); var ar = (+p[0]) / (+p[1]);
  return Math.max(120, Math.min(330, Math.round((nodeW()-16) / ar)));
}
function detectMediaRatio(n){
  if (!n.media) return Promise.resolve(null);
  return new Promise(function(resolve){
    var done=false; function res(v){ if(!done){done=true;resolve(v);} }
    setTimeout(function(){ res(n.mediaRatio || null); }, 3000);
    if (n.type === "video"){
      var v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = function(){
        if (v.videoWidth && v.videoHeight) n.mediaRatio = v.videoWidth / v.videoHeight;
        res(n.mediaRatio || null);
      };
      v.onerror = function(){ res(null); };
      v.src = n.media;
    } else {
      var img = new Image();
      img.onload = function(){
        if (img.naturalWidth && img.naturalHeight) n.mediaRatio = img.naturalWidth / img.naturalHeight;
        res(n.mediaRatio || null);
      };
      img.onerror = function(){ res(null); };
      img.src = n.media;
    }
  });
}
/* 新建节点编号取同类最小可用序号：删了图片 2，下一个新建就是图片 2（补号，
   不再一路往后涨）。只有标题正好是「图片 N/视频 N/组 N」的节点占号；
   改过名的、上传文件名的、「图片 2 副本」都不占号，号可被新节点补上。 */
function nextNodeTitle(type){
  var label = type === "image" ? "图片" : type === "video" ? "视频" : "组";
  var used = {};
  var re = new RegExp("^" + label + " (\\d+)$");
  state.nodes.forEach(function(n){
    if (n.type !== type) return;
    var m = re.exec(String(n.title || "").trim());
    if (m) used[+m[1]] = true;
  });
  var i = 1;
  while (used[i]) i++;
  if (state.counter && state.counter[type] != null) state.counter[type] = i;
  return label + " " + i;
}
function createNode(type, wx, wy){
  var n = {
    id: uid(), type: type, x: wx, y: wy,
    title: nextNodeTitle(type),
    prompt: "", ratio: type === "video" ? (state.settings.defRatioVid || "16:9")
                                      : (state.settings.defRatioImg || "16:9"),
    duration: state.settings.defDuration || 5, resolution: state.settings.defRes || "480p",
    genAudio: state.settings.defAudio !== false,
    media: null, confirmed: false, status: "empty", error: "", warn: "",
    expanded: !!state.settings.nodeExpanded, refs: [], taskId: "", logic: "", layerId: currentLayerId(),
    pf: type === "image" ? pfEmpty() : null,
    vf: type === "video" ? vfEmpty() : null,
    free: [],
    promptMode: (state.settings.lastPromptMode || state.settings.defPromptMode) === "free" ? "free" : "struct"
  };
  state.nodes.push(n);
  logEvent("info", "节点", "新建" + (type === "image" ? "图片" : "视频") + "节点「" + n.title + "」");
  return n;
}
function addNodeAtCenter(type){
  if (!state.workflows.length){ toast("先新建一个项目", true); return null; }
  var c = viewCenterWorld();
  var spot = findFreeSpot(c.x - 132, c.y - 130);
  var n = createNode(type, spot.x, spot.y);
  selected = {}; selected[n.id] = true; selectedEdge = null;
  renderAll(); save();
  return n;
}
function deleteNodes(ids){
  if (!ids.length) return;
  snapshot();
  ids.forEach(function(id){ if (runtime[id]) runtime[id].abort(); });
  state.nodes = state.nodes.filter(function(n){ return ids.indexOf(n.id) < 0; });
  state.nodes.forEach(function(n){
    var before = n.refs.length;
    n.refs = n.refs.filter(function(r){ return ids.indexOf(r) < 0; });
    if (n.refs.length !== before) syncPromptTokens(n, true);
  });
  selected = {}; selectedEdge = null;
  renderAll(); save();
  logEvent("warn", "节点", "删除 " + ids.length + " 个节点");
  toast(ids.length > 1 ? "已删除 " + ids.length + " 个节点" : "已删除节点", false, "撤销", undo);
}

/* @ 引用：refs 顺序即 @1 @2 …；提示词里的 @编号 与 refs 一一对应 */
function refRoles(n){
  /* 返回每个 ref 的角色标签（视频节点首尾帧逻辑） */
  var imgRefs = n.refs.filter(function(id){ var u = nodeById(id); return u && u.type === "image"; });
  return n.refs.map(function(id){
    var u = nodeById(id);
    if (!u) return "";
    if (n.type !== "video") return "参考图";
    if (u.type === "video") return "参考视频";
    if (imgRefs.length === 1) return "首帧";
    if (imgRefs.length === 2) return imgRefs[0] === id ? "首帧" : "尾帧";
    return "参考图";
  });
}
/* 首帧/尾帧：视频节点连 1 张图=首帧，2 张图=首帧+尾帧（顺序即角色） */
function frameRefIndexes(n){
  var idx = [];
  if (!n || n.type !== "video") return idx;
  n.refs.forEach(function(id, i){
    var u = nodeById(id);
    if (u && u.type === "image") idx.push(i);
  });
  return idx;
}
function frameSlotsHtml(n){
  var idx = frameRefIndexes(n);
  if (idx.length < 1 || idx.length > 2) return "";
  function slot(refIdx, role){
    if (refIdx == null)
      return '<div class="frameslot empty"><span class="fthumb">' + icon("image") + '</span>' +
        '<span class="fmeta"><b>' + role + '</b><small>未连</small></span></div>';
    var u = nodeById(n.refs[refIdx]);
    var thumb = u && u.media
      ? '<img class="fthumb" src="' + u.media + '" alt="">'
      : '<span class="fthumb">' + icon("image") + '</span>';
    return '<div class="frameslot" title="' + esc(u ? u.title : "") + '">' + thumb +
      '<span class="fmeta"><b>' + role + '</b><small>@' + (refIdx + 1) + ' · ' +
      esc(u ? u.title : "") + '</small></span></div>';
  }
  var canSwap = idx.length === 2;
  return '<div class="frameslots">' + slot(idx[0], "首帧") +
    '<button type="button" class="swapbtn" data-act="swapframes"' +
      (canSwap ? "" : " disabled") +
      ' title="' + (canSwap ? "互换首帧和尾帧" : "需要首帧和尾帧两张图才能互换") +
      '" aria-label="互换首帧和尾帧">' + icon("swap") + '</button>' +
    slot(canSwap ? idx[1] : null, "尾帧") + '</div>' +
    (canSwap
      ? '<div class="framehint">' + icon("info") + '<span>比例自适应 · 点 ⇄ 互换首尾帧</span></div>'
      : '<div class="framehint">' + icon("info") + '<span>再连 1 张图作尾帧后可互换 · 比例自适应</span></div>');
}
function swapFrames(n){
  var idx = frameRefIndexes(n);
  if (idx.length !== 2){ toast("需要首帧和尾帧两张图才能互换", true); return; }
  /* 编辑窗口开着时先落盘，避免未保存的提示词被互换后的刷新覆盖 */
  if (typeof editorNodeId !== "undefined" && editorNodeId === n.id &&
      typeof flushEditor === "function") flushEditor();
  snapshot();
  var a = idx[0], b = idx[1];
  var tmp = n.refs[a]; n.refs[a] = n.refs[b]; n.refs[b] = tmp;
  /* 提示词里的 @编号 跟着对调：原来指哪张图，互换后仍指哪张图，不串 */
  ensurePrompt(n);
  promptSegLists(n).forEach(function(segs){
    segs.forEach(function(seg){
      if (seg.t !== "text") return;
      seg.v = seg.v.replace(/@(\d+)/g, function(s, d){
        var k = +d;
        if (k === a + 1) return "@" + (b + 1);
        if (k === b + 1) return "@" + (a + 1);
        return s;
      });
    });
  });
  syncPrompt(n);
  renderAll(); save();
  logEvent("info", "节点", "互换首帧/尾帧「" + n.title + "」（@" + (a + 1) + " ⇄ @" + (b + 1) + "）");
  toast("首帧和尾帧已互换", false, "撤销", undo);
}
function promptSegLists(n){
  /* 当前模式下所有可编辑段列表：自由写=一个列表；结构化=各框列表 */
  ensurePrompt(n);
  if (n.promptMode === "free") return [n.free];
  var store = promptStore(n);
  return promptFieldsOf(n).map(function(f){ return store[f.key]; });
}
function syncPromptTokens(n, rebuild){
  if (n.type !== "image" && n.type !== "video") return;
  ensurePrompt(n);
  var lists = promptSegLists(n);
  if (rebuild){
    /* 按当前 refs 重写 @编号 顺序（删 ref 后顺延） */
    var idx = 0;
    lists.forEach(function(segs){
      segs.forEach(function(seg){
        if (seg.t !== "text") return;
        seg.v = seg.v.replace(/@(\d+)/g, function(){
          idx++;
          return idx <= n.refs.length ? "@" + idx : "";
        }).replace(/[ \t]{2,}/g, " ");
      });
    });
    syncPrompt(n);
    return;
  }
  /* 按提示词里 @编号 的出现顺序重排/裁剪 refs（用户手删 @ 时同步删线） */
  var seen = [], order = [];
  promptOrderFields(n).forEach(function(key){
    var text = n.promptMode === "free" ? segsText(n.free) : fieldText(n, key);
    text.replace(/@(\d+)/g, function(s2, d){
      var kk = +d;
      if (kk >= 1 && kk <= n.refs.length && seen.indexOf(kk) < 0){
        seen.push(kk); order.push(n.refs[kk-1]);
      }
      return s2;
    });
  });
  var oldRefs = n.refs;
  n.refs = order;
  var map = {};
  seen.forEach(function(k, i){ map[k] = i + 1; });
  lists.forEach(function(segs){
    segs.forEach(function(seg){
      if (seg.t !== "text") return;
      seg.v = seg.v.replace(/@(\d+)/g, function(s2, d){
        return map[+d] ? "@" + map[+d] : s2; /* 假编号原样保留，生成时拦截 */
      });
    });
  });
  syncPrompt(n);
  return oldRefs.length !== n.refs.length;
}
function addRef(down, upId){
  if (down.id === upId) return false;
  if (down.refs.indexOf(upId) >= 0){ toast("已经连过了"); return false; }
  down.refs.push(upId);
  var token = "@" + down.refs.length;
  ensurePrompt(down);
  var segs = down.promptMode === "free" ? down.free : promptStore(down).other;
  var cur = segsText(segs);
  segs.push({ t: "text", v: (cur ? " " : "") + token + " " });
  syncPrompt(down);
  return true;
}
function removeRef(down, upId){
  down.refs = down.refs.filter(function(r){ return r !== upId; });
  syncPromptTokens(down, true);
}
function invalidTokens(n){
  var bad = [], re = /@(\d+)/g, m;
  while ((m = re.exec(n.prompt)) !== null){
    var k = +m[1];
    if (k < 1 || k > n.refs.length) bad.push("@" + k);
  }
  return bad;
}
function promptForApi(n){
  var roles = refRoles(n);
  return n.prompt.replace(/@(\d+)/g, function(s, d){
    var u = nodeById(n.refs[+d - 1]);
    if (!u) return "";
    return "（" + (roles[+d-1] || "参考") + d + "）";
  }).replace(/\s+/g, " ").trim();
}


/* ============ 结构化提示词 + 自由写双模式 ============
   图片五框：主体/场景/风格/时间/其他要求，拼接 时间→主体→场景→风格→其他要求。
   视频五框：主体→动作→切镜头→效果→其他要求，拼接同序：
   先定谁、再定做什么、然后镜头怎么拍/怎么切、最后画面效果，符合生成模型理解顺序。
   双模式：结构化=分框+选项标签；自由写=单个大框自由打字，也能插入选项标签。
   选项词是不可编辑 chip（像抖音话题）。模式按节点记住，新建节点用上次模式。 */
var PF_FIELDS = [
  { key: "subject", label: "主体", ph: "谁/什么：人物、生物或物品" },
  { key: "scene", label: "场景", ph: "在哪：自然、建筑、天气" },
  { key: "style", label: "风格", ph: "画面风格、色调、光源、景别…" },
  { key: "time", label: "时间", ph: "年代、季节、时刻" },
  { key: "other", label: "其他要求", ph: "自由补充，输入 @ 引用图片" }
];
var PF_ORDER = ["time", "subject", "scene", "style", "other"];
var VID_FIELDS = [
  { key: "v_subject", label: "主体", ph: "谁/什么在画面里：人物、生物或物品" },
  { key: "v_action", label: "动作", ph: "主体做什么：动作、速度、表情变化" },
  { key: "v_camera", label: "切镜头", ph: "镜头怎么拍/怎么切：景别、运镜、切镜方式" },
  { key: "v_effect", label: "效果", ph: "画面效果：风格、光影、氛围、特效" },
  { key: "other", label: "其他要求", ph: "台词、声音、负面要求，输入 @ 引用图片/视频" }
];
var VID_ORDER = ["v_subject", "v_action", "v_camera", "v_effect", "other"];
function pfEmpty(){ return { subject: [], scene: [], style: [], time: [], other: [] }; }
function vfEmpty(){ return { v_subject: [], v_action: [], v_camera: [], v_effect: [], other: [] }; }
function promptFieldsOf(n){ return n.type === "video" ? VID_FIELDS : PF_FIELDS; }
function promptOrderFields(n){ return n.type === "video" ? VID_ORDER : PF_ORDER; }
function promptStore(n){ return n.type === "video" ? n.vf : n.pf; }
function segsText(segs){ return (segs || []).map(function(seg){ return seg.v; }).join("").trim(); }
function fieldText(n, key){ var st = promptStore(n); return st ? segsText(st[key]) : ""; }
function pfFieldText(n, key){ return fieldText(n, key); }
function ensurePrompt(n){
  if (n.type !== "image" && n.type !== "video") return;
  if (n.promptMode !== "free" && n.promptMode !== "struct")
    n.promptMode = (state.settings.lastPromptMode || state.settings.defPromptMode) === "free" ? "free" : "struct";
  if (!Array.isArray(n.free)) n.free = [];
  var storeKey = n.type === "video" ? "vf" : "pf";
  if (!n[storeKey] || typeof n[storeKey] !== "object"){
    n[storeKey] = n.type === "video" ? vfEmpty() : pfEmpty();
    /* 旧数据迁移：单提示词进其他要求；自由写旧节点进自由框 */
    if (n.prompt){
      if (n.promptMode === "free" && !n.free.length) n.free = [{ t: "text", v: n.prompt }];
      else n[storeKey].other = [{ t: "text", v: n.prompt }];
    }
  }
  promptFieldsOf(n).forEach(function(f){
    if (!Array.isArray(n[storeKey][f.key])) n[storeKey][f.key] = [];
  });
  if (n.promptMode === "free" && !n.free.length && n.prompt)
    n.free = [{ t: "text", v: n.prompt }];
  syncPrompt(n);
}
function ensurePf(n){ ensurePrompt(n); }
function syncPrompt(n){
  if (n.type !== "image" && n.type !== "video") return n.prompt;
  if (n.promptMode === "free"){ n.prompt = segsText(n.free); return n.prompt; }
  var store = promptStore(n);
  if (!store) return n.prompt;
  n.prompt = promptOrderFields(n).map(function(k){ return segsText(store[k]); })
    .filter(Boolean).join("，");
  return n.prompt;
}
function syncPromptFromPf(n){ return syncPrompt(n); }
function setPromptMode(n, mode){
  /* 切换不丢字：结构化→自由写填拼接结果；自由写→结构化全文进其他要求，可再拆 */
  ensurePrompt(n);
  if (mode === n.promptMode) return;
  if (mode === "free"){
    var joined = syncPrompt(n);
    n.free = joined ? [{ t: "text", v: joined }] : [];
    n.promptMode = "free";
  } else {
    var text = segsText(n.free) || n.prompt || "";
    var store = n.type === "video" ? vfEmpty() : pfEmpty();
    if (text) store.other = [{ t: "text", v: text }];
    if (n.type === "video") n.vf = store; else n.pf = store;
    n.promptMode = "struct";
    toast("已切到结构化：全文放在「其他要求」，可再拆到各框");
  }
  state.settings.lastPromptMode = n.promptMode; /* 新建节点用上次模式 */
  syncPrompt(n);
}
function setNodePrompt(n, text, split){
  text = String(text || "");
  if (n.type !== "image" && n.type !== "video"){ n.prompt = text; return; }
  ensurePrompt(n);
  if (n.promptMode === "free"){
    n.free = text ? [{ t: "text", v: text }] : [];
  } else if (split){
    var store = n.type === "video" ? splitVideoPromptToFields(text) : splitPromptToFields(text);
    if (n.type === "video") n.vf = store; else n.pf = store;
  } else {
    var empty = n.type === "video" ? vfEmpty() : pfEmpty();
    if (text) empty.other = [{ t: "text", v: text }];
    if (n.type === "video") n.vf = empty; else n.pf = empty;
  }
  syncPrompt(n);
  if (typeof editorNodeId !== "undefined" && editorNodeId === n.id && !editorWin.hidden)
    renderEditor();
}
function splitPromptToFields(text){
  /* Agent 产出的整句图片提示词：能拆则拆，拆不了进其他要求 */
  var pf = pfEmpty();
  var parts = String(text || "").split(/[，,；;\n]/).map(function(x){ return x.trim(); }).filter(Boolean);
  var timeRe = /(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|深夜|夜晚|黄昏|春天|夏天|秋天|冬天|春日|夏日|秋日|冬日|古代|现代|近代|民国|唐朝|宋朝|明朝|清朝|年代|世纪)/;
  var styleRe = /(写实|动画|电影感|胶片|色调|冷色|暖色|逆光|侧光|顶光|背光|顺光|柔光|硬光|霓虹|烛光|景别|特写|全景|中景|近景|远景|仰视|俯视|平视|构图|焦段|mm|虚化|景深|氛围|温馨|悬疑|宁静|孤独|赛博朋克|复古|水彩|油画|像素|3D|二维|三维)/;
  var sceneRe = /(山|河|湖|海|森林|草原|沙漠|街道|城市|乡村|教室|房间|室内|室外|建筑|桥|车站|码头|市场|厨房|卧室|办公室|雨天|雪天|晴天|阴天|沙尘暴|天空|地面|田野|巷|村|镇)/;
  parts.forEach(function(p){
    var key = timeRe.test(p) ? "time" : styleRe.test(p) ? "style" :
              sceneRe.test(p) ? "scene" : "other";
    pf[key].push({ t: "text", v: (pf[key].length ? "，" : "") + p });
  });
  if (!parts.length && text) pf.other = [{ t: "text", v: text }];
  return pf;
}
function splitVideoPromptToFields(text){
  /* Agent 产出的整句视频提示词：按切镜头/动作/效果关键词拆，拆不了进其他要求 */
  var vf = vfEmpty();
  var parts = String(text || "").split(/[，,；;\n]/).map(function(x){ return x.trim(); }).filter(Boolean);
  var camRe = /(镜头|运镜|景别|特写|全景|中景|近景|远景|推镜|拉镜|摇镜|跟拍|环绕|升降|手持|一镜到底|硬切|淡入|淡出|叠化|跳切|蒙太奇|长镜头|第一人称|过肩|俯拍|仰拍|平视|焦点转移|虚实)/;
  var actRe = /(走|跑|跳|转身|挥手|说话|打斗|舞蹈|坐下|站起|回头|低头|抬头|伸手|拥抱|哭|笑|吃|喝|开车|骑|飞|游|爬|缓慢|快速|匀速|加速)/;
  var effRe = /(写实|动画|电影感|胶片|色调|冷色|暖色|逆光|侧光|顶光|背光|顺光|柔光|硬光|霓虹|氛围|温馨|悬疑|宁静|孤独|慢动作|延时|粒子|烟雾|下雨|下雪|雨雪|特效|画质|高清|4K)/;
  parts.forEach(function(p){
    var key = camRe.test(p) ? "v_camera" : actRe.test(p) ? "v_action" :
              effRe.test(p) ? "v_effect" : "other";
    vf[key].push({ t: "text", v: (vf[key].length ? "，" : "") + p });
  });
  if (!parts.length && text) vf.other = [{ t: "text", v: text }];
  return vf;
}
function pfSegsHtml(segs){
  return (segs || []).map(function(seg){
    if (seg.t === "chip")
      return '<span class="pchip" contenteditable="false" data-chip="' + esc(seg.v) + '">' +
        esc(seg.v) + '<button type="button" class="pchipx" data-chipx aria-label="删除' +
        esc(seg.v) + '">×</button></span>';
    return esc(seg.v);
  }).join("");
}
function serializePField(el){
  var segs = [];
  el.childNodes.forEach(function(node){
    if (node.nodeType === 3){
      if (node.textContent) segs.push({ t: "text", v: node.textContent });
    } else if (node.classList && node.classList.contains("pchip")){
      segs.push({ t: "chip", v: node.dataset.chip });
    } else if (node.tagName === "BR"){
      segs.push({ t: "text", v: "\n" });
    } else if (node.textContent){
      segs.push({ t: "text", v: node.textContent });
    }
  });
  /* 合并相邻文本 */
  var merged = [];
  segs.forEach(function(s){
    var last = merged[merged.length - 1];
    if (s.t === "text" && last && last.t === "text") last.v += s.v;
    else merged.push(s);
  });
  return merged.filter(function(s){ return s.v !== ""; });
}
var PROMPT_OPTIONS = {
  time: [
    { name: "年代", subs: [{ name: "年代", words: ["现代","近代","古代","唐朝","宋朝","明朝","清朝","民国","80年代","90年代","未来"] }] },
    { name: "季节", subs: [{ name: "季节", words: ["春天","夏天","秋天","冬天"] }] },
    { name: "时刻", subs: [{ name: "时刻", words: ["凌晨","清晨","早上","上午","中午","下午","傍晚","晚上","深夜"] }] }
  ],
  subject: [
    { name: "人物", subs: [
      { name: "性别", words: ["男性","女性"] },
      { name: "年龄", words: ["儿童","少年","青年","中年","老年","20岁左右","30岁左右"] },
      { name: "种族/人种", words: ["东亚人","东南亚人","南亚人","白人","黑人","拉丁裔"] },
      { name: "国籍", words: ["中国人","日本人","韩国人","美国人","英国人","法国人"] },
      { name: "职业", words: ["学生","老师","医生","警察","农民","渔民","厨师","程序员","快递员","军人"] },
      { name: "发型", words: ["长发","短发","齐肩发","马尾","丸子头","寸头","卷发","直发","黑发","棕发","金发","白发","红发"] },
      { name: "脸部", words: ["戴眼镜","墨镜","胡子","络腮胡","雀斑","青春痘","皱纹","白皙皮肤","小麦色皮肤","圆脸","瓜子脸","方脸","大眼睛","高鼻梁"] },
      { name: "身体", words: ["高个子","矮个子","健壮","苗条","微胖","机械义肢","烧伤疤痕"] },
      { name: "服装", words: ["西装","校服","汉服","旗袍","工装","运动服","连衣裙","黑色外套","白色衬衫","牛仔裤","棉麻材质","丝绸材质","刺绣纹饰","项链","耳环","手表"] },
      { name: "表情", words: ["微笑","大笑","严肃","忧伤","惊讶","愤怒","平静","疲惫","委屈"] },
      { name: "气质", words: ["温柔","干练","忧郁","阳光","冷峻","憨厚"] },
      { name: "姿势/动作", words: ["站立","坐着","奔跑","行走","回头","低头","抬头望天","双手插兜","抱臂"] }
    ]},
    { name: "生物", subs: [
      { name: "物种", words: ["猫","狗","兔子","熊","企鹅","小鸡","小鹿","水獭","鸟","鱼","马","羊"] },
      { name: "品种", words: ["橘猫","英短","柴犬","金毛","柯基"] },
      { name: "大小/年龄", words: ["幼崽","成年","老年","小小一只","体型庞大"] },
      { name: "体型/结构", words: ["圆滚滚","修长","翅膀","犄角","长耳朵","短腿","大尾巴"] },
      { name: "毛发", words: ["长毛","短毛","蓬松毛发","橘白毛色","灰色毛发","植绒质感","毛绒质感"] },
      { name: "姿势/动作", words: ["坐着","趴着","站立","奔跑","睡觉","吃东西","回头看"] }
    ]},
    { name: "物品", subs: [
      { name: "类型", words: ["手机","汽车","电脑","自行车","相机","椅子","灯","书包"] },
      { name: "形状/大小", words: ["圆形","方形","流线型","小巧","巨大"] },
      { name: "颜色", words: ["红色","蓝色","黑色","白色","金色","银色","透明"] },
      { name: "材质", words: ["金属","木质","玻璃","塑料","皮革","陶瓷"] },
      { name: "表面细节", words: ["磨损","水渍","灰尘","划痕","崭新","做旧"] },
      { name: "风格", words: ["赛博朋克","工业风","科幻感","复古","极简"] }
    ]}
  ],
  scene: [
    { name: "自然", subs: [
      { name: "环境", words: ["山地","河流","湖泊","海边","森林","草原","沙漠","田野","天空","雪地"] },
      { name: "植被", words: ["松树","竹林","樱花","稻田","野花","枯树"] }
    ]},
    { name: "建筑", subs: [
      { name: "朝代/风格", words: ["中式建筑","欧式建筑","现代建筑","未来建筑","古镇老街","四合院"] },
      { name: "状态", words: ["新建","老旧","废弃","破败","翻新"] },
      { name: "外部结构", words: ["青瓦屋顶","玻璃幕墙","拱门","阳台","烟囱"] },
      { name: "内部", words: ["教室","厨房","卧室","客厅","办公室","图书馆","木质家具","陈设整齐","陈设杂乱"] }
    ]},
    { name: "天气", subs: [{ name: "天气", words: ["晴天","阴天","雨天","雪天","沙尘暴","雾天","暴雨"] }] }
  ],
  style: [
    { name: "画面风格", subs: [
      { name: "写实", words: ["写实","文艺片","悬疑片","科幻片","恐怖片","武侠片","纪录片","电影感","胶片质感"] },
      { name: "动画", words: ["三维动画","二维动画","黏土动画","定格动画","毛毡动画","手绘动画"] }
    ]},
    { name: "氛围", subs: [{ name: "氛围", words: ["温馨","悬疑","宁静","孤独","热闹","压抑","治愈"] }] },
    { name: "参考", subs: [{ name: "参考电影", words: ["参考王家卫电影","参考宫崎骏动画","参考新海诚动画"] }] },
    { name: "色调", subs: [{ name: "色调", words: ["冷色调","暖色调","青橙色调","黑白","高饱和","低饱和","莫兰迪色"] }] },
    { name: "光源", subs: [
      { name: "光源类型", words: ["自然光","人工光","霓虹灯光","烛光","屏幕光","月光","夕阳光"] },
      { name: "光源位置", words: ["侧光","顶光","背光","顺光","平光","逆光","底光"] },
      { name: "光质", words: ["柔光","硬光","漫射光"] }
    ]},
    { name: "景别", subs: [{ name: "景别", words: ["大远景","远景","全景","中景","近景","特写","大特写"] }] },
    { name: "拍摄角度", subs: [{ name: "角度", words: ["仰视","俯视","平视","过肩镜头","第一人称视角"] }] },
    { name: "构图", subs: [
      { name: "位置", words: ["主体居中","主体靠左","主体靠右","主体靠后","三分法构图","对称构图"] },
      { name: "主体朝向", words: ["正面","侧面","背面","面朝左","面朝右"] }
    ]},
    { name: "摄影机", subs: [
      { name: "品牌", words: ["拍立得","DV","ARRI ALEXA 35","手机拍摄"] },
      { name: "焦段", words: ["超广角","广角","标准焦段","中长焦","长焦","14mm","24mm","35mm","50mm","85mm","135mm","200mm"] },
      { name: "焦点/透视", words: ["浅景深","深景深","背景虚化","对焦主体","透视压缩","透视夸张"] }
    ]}
  ]
};
/* 视频选项库：主体复用图片主体库再加数量/关系；切镜头做细 */
var VID_OPTIONS = {
  v_subject: null, /* 运行时拼：PROMPT_OPTIONS.subject + 数量/关系 */
  v_action: [
    { name: "动作类型", subs: [
      { name: "移动", words: ["行走","奔跑","跳跃","转身","后退","靠近镜头","远离镜头","爬行","游泳","飞翔","骑行","开车"] },
      { name: "肢体", words: ["挥手","伸手","拥抱","拍手","点头","摇头","低头","抬头","坐下","站起","鞠躬"] },
      { name: "活动", words: ["说话","唱歌","打斗","舞蹈","吃饭","喝水","工作","学习","玩耍","睡觉"] }
    ]},
    { name: "动作速度", subs: [{ name: "速度", words: ["缓慢","快速","匀速","逐渐加速","逐渐减速","静止不动","动作连贯流畅"] }] },
    { name: "动作幅度", subs: [{ name: "幅度", words: ["大幅度动作","小幅度动作","夸张动作","克制收敛","笨手笨脚"] }] },
    { name: "表情变化", subs: [{ name: "表情", words: ["由笑转哭","由惊讶转平静","表情逐渐委屈","强忍眼泪","嘴硬逞强","眼神躲闪","直视镜头"] }] },
    { name: "互动对象", subs: [{ name: "互动", words: ["与对方对话","看着对方","追逐对方","躲避对方","向镜头挥手","与宠物互动","操作物品"] }] }
  ],
  v_camera: [
    { name: "景别", subs: [{ name: "景别", words: ["大远景","远景","全景","中景","近景","特写","大特写","由远景推至特写","由特写拉至全景"] }] },
    { name: "运镜", subs: [
      { name: "基础运镜", words: ["固定镜头","推镜头","拉镜头","摇镜头","移镜头","跟镜头","升降镜头","环绕镜头","手持镜头"] },
      { name: "特殊运镜", words: ["一镜到底","缓慢推进","快速推进","跟随主体移动","环绕主体一周","从高空俯冲","贴地低机位跟随","主观镜头晃动"] }
    ]},
    { name: "切镜方式", subs: [{ name: "切镜", words: ["硬切","淡入","淡出","淡入淡出","叠化","匹配剪辑","跳切","不切镜一镜到底","切到特写","切到全景","切到对方反应"] }] },
    { name: "镜头节奏", subs: [{ name: "节奏", words: ["慢节奏长镜头","快切蒙太奇","节奏逐渐加快","节奏逐渐放缓","停顿留白"] }] },
    { name: "视角", subs: [{ name: "视角", words: ["第一人称视角","过肩镜头","俯拍","仰拍","平视","侧面跟拍","背面跟拍","正面迎拍"] }] },
    { name: "焦点变化", subs: [{ name: "焦点", words: ["焦点转移","虚实变化","前景虚化","背景虚化","全程清晰对焦","失焦再合焦"] }] }
  ],
  v_effect: [
    { name: "画面风格", subs: [
      { name: "写实", words: ["写实","文艺片","悬疑片","科幻片","武侠片","纪录片"] },
      { name: "动画", words: ["三维动画","二维动画","黏土动画","定格动画","毛毡动画","手绘动画"] }
    ]},
    { name: "光影", subs: [{ name: "光影", words: ["逆光","侧光","顶光","柔光","硬光","霓虹光","烛光","月光","夕阳光","光影流动"] }] },
    { name: "氛围", subs: [{ name: "氛围", words: ["温馨","悬疑","宁静","孤独","热闹","压抑","治愈","紧张"] }] },
    { name: "色调", subs: [{ name: "色调", words: ["冷色调","暖色调","青橙色调","黑白","高饱和","低饱和"] }] },
    { name: "特效", subs: [{ name: "特效", words: ["慢动作","延时摄影","粒子效果","烟雾","下雨","下雪","雨雪纷飞","火花","光晕","水花飞溅"] }] },
    { name: "画质", subs: [{ name: "画质", words: ["电影感","胶片质感","高清细腻","DV质感","手机拍摄感"] }] }
  ]
};
function promptOptionsFor(field){
  var src = PROMPT_OPTIONS[field] || VID_OPTIONS[field] || [];
  if (field === "v_subject"){
    src = JSON.parse(JSON.stringify(PROMPT_OPTIONS.subject)).concat([
      { name: "数量", subs: [{ name: "数量", words: ["一个人","两个人","一群人","一只","两只","一群"] }] },
      { name: "关系", subs: [{ name: "关系", words: ["情侣","朋友","母子","父子","师生","同事","陌生人","主人与宠物"] }] }
    ]);
  }
  var groups = JSON.parse(JSON.stringify(src));
  var hidden = String(state.settings.hiddenPromptWords || "")
    .split(/[,，\n]/).map(function(x){ return x.trim(); }).filter(Boolean);
  groups.forEach(function(g){
    g.subs.forEach(function(s){
      s.words = s.words.filter(function(w){ return hidden.indexOf(w) < 0; });
    });
  });
  (state.settings.customPromptOptions || []).forEach(function(c){
    if (c.field !== field || !c.word) return;
    var g = groups.filter(function(x){ return x.name === c.group; })[0];
    if (!g){ g = { name: c.group || "自定义", subs: [{ name: "自定义", words: [] }] }; groups.push(g); }
    g.subs[0].words.push(c.word);
  });
  return groups;
}
function promptFieldsHtml(n){
  ensurePrompt(n);
  var store = promptStore(n);
  var html = promptFieldsOf(n).map(function(f){
    var hasOpts = f.key !== "other";
    return '<div class="pfield-row" data-pfrow="' + f.key + '">' +
      '<div class="pfield-label"><span>' + f.label + '</span>' +
      (hasOpts ? '<button type="button" class="pfarrow" data-pfarrow="' + f.key +
        '" aria-label="展开' + f.label + '选项" title="展开选项">▾</button>' : "") +
      '</div>' +
      '<div class="pfield" data-pfield="' + f.key + '" contenteditable="true" ' +
      'data-placeholder="' + esc(f.ph) + '" spellcheck="false">' +
      pfSegsHtml(store[f.key]) + '</div>' +
      (hasOpts ? '<div class="pfoptions" data-pfoptions="' + f.key + '" hidden></div>' : "") +
      '</div>';
  }).join("");
  html += '<div class="pfpreview"><button type="button" class="pfprevbtn" data-pfpreview>' +
    '拼接预览 ▾</button><div class="pfprevtext" data-pfprevtext hidden>' +
    esc(n.prompt || "（空）") + '</div></div>';
  return '<div class="pfields">' + html + '</div>';
}
function freePromptHtml(n){
  ensurePrompt(n);
  var fields = promptFieldsOf(n).filter(function(f){ return f.key !== "other"; });
  return '<div class="pfields">' +
    '<div class="pfield freepfield" data-free contenteditable="true" ' +
    'data-placeholder="自由写提示词，输入 @ 引用画布上的图片/视频" spellcheck="false">' +
    pfSegsHtml(n.free) + '</div>' +
    '<div class="freeoptrow"><button type="button" class="smallbtn" data-freeoptbtn>' +
    '插入选项 ▾</button><span class="hint">不会写就点选项，词以标签插入光标处</span></div>' +
    '<div class="pfoptions" data-freeoptions hidden>' +
      '<div class="pfrow-chips fxbar" data-fxkey="freefield">' + fields.map(function(f, i){
        return '<button type="button" class="pfopt' + (i === 0 ? " on" : "") +
          '" data-freefield="' + f.key + '">' + f.label + '</button>';
      }).join("") + '</div>' +
      '<div data-freeoptbody></div>' +
    '</div></div>';
}
function promptModeHtml(n){
  ensurePrompt(n);
  return '<div class="pmode fxbar" data-fxkey="pmode" role="group" aria-label="提示词模式">' +
    '<button type="button" data-pmode="struct" class="' + (n.promptMode === "struct" ? "on" : "") +
    '" title="分框填写，点选项插入标签">结构化</button>' +
    '<button type="button" data-pmode="free" class="' + (n.promptMode === "free" ? "on" : "") +
    '" title="单个输入框自由写">自由写</button></div>';
}
function renderPfOptions(panel, field, selGroup, selSub){
  fxCapture(panel);
  var groups = promptOptionsFor(field);
  if (!groups.length){ panel.innerHTML = ""; return; }
  selGroup = Math.min(selGroup || 0, groups.length - 1);
  var g = groups[selGroup];
  selSub = Math.min(selSub || 0, g.subs.length - 1);
  panel.dataset.group = selGroup; panel.dataset.sub = selSub;
  panel.innerHTML =
    '<div class="pfrow-chips fxbar" data-fxkey="pfgroups-' + field + '" data-pfgroups="' + field + '">' + groups.map(function(x, i){
      return '<button type="button" class="pfopt' + (i === selGroup ? " on" : "") +
        '" data-pfgroup="' + i + '">' + esc(x.name) + '</button>';
    }).join("") + '</div>' +
    (g.subs.length > 1 ? '<div class="pfrow-chips sub fxbar" data-fxkey="pfsubs-' + field + '" data-pfsubs="' + field + '">' + g.subs.map(function(x, i){
      return '<button type="button" class="pfopt' + (i === selSub ? " on" : "") +
        '" data-pfsub="' + i + '">' + esc(x.name) + '</button>';
    }).join("") + '</div>' : "") +
    '<div class="pfrow-chips words fxbar" data-fxkey="pfwords-' + field + '" data-fxwords="1">' + g.subs[selSub].words.map(function(w){
      return '<button type="button" class="pfword" data-pfword="' + esc(w) + '">' + esc(w) + '</button>';
    }).join("") + '</div>';
  fxPlay(panel);
}
function insertChip(n, field, word){
  ensurePrompt(n);
  var segs = field === "free" ? n.free : promptStore(n)[field];
  var lastText = segs.length && segs[segs.length - 1].t === "text" ? segs[segs.length - 1] : null;
  if (segs.length && !(lastText && /[\s，,、]$/.test(lastText.v)))
    segs.push({ t: "text", v: " " });
  segs.push({ t: "chip", v: word });
  segs.push({ t: "text", v: " " });
  syncPrompt(n);
  /* 编辑窗口开着时同步 DOM，免得切换模式 flush 时被旧 DOM 覆盖丢字 */
  if (typeof editorNodeId !== "undefined" && editorNodeId === n.id && !editorWin.hidden){
    if (field === "free"){
      var fe = editorBody.querySelector("[data-free]");
      if (fe) fe.innerHTML = pfSegsHtml(n.free);
    } else refreshPField(editorBody, n, field);
  }
}
function insertChipAtCaret(n, word){
  /* 自由写：把标签插到光标处；光标不在自由框里就追加到末尾 */
  ensurePrompt(n);
  var el = editorBody.querySelector("[data-free]");
  var sel = window.getSelection();
  if (!el || !sel || !sel.rangeCount || !el.contains(sel.anchorNode)){
    insertChip(n, "free", word);
    if (el) el.innerHTML = pfSegsHtml(n.free);
    return;
  }
  var range = sel.getRangeAt(0);
  range.deleteContents();
  var tmp = document.createElement("div");
  tmp.innerHTML = pfSegsHtml([{ t: "chip", v: word }]);
  var chipEl = tmp.firstChild;
  var space = document.createTextNode(" ");
  range.insertNode(space);
  range.insertNode(chipEl);
  range.setStartAfter(space);
  range.collapse(true);
  sel.removeAllRanges(); sel.addRange(range);
  n.free = serializePField(el);
  syncPrompt(n);
}
function updatePfPreview(el, n){
  var t = el.querySelector("[data-pfprevtext]");
  if (t) t.textContent = n.prompt || "（空）";
}
function refreshPField(el, n, field){
  var f = el.querySelector('[data-pfield="' + field + '"]');
  if (f) f.innerHTML = pfSegsHtml(promptStore(n)[field]);
  updatePfPreview(el, n);
}

/* ============ 渲染 ============ */
var nodeEls = {};
function statusChip(n){
  if (n.type === "group") return '<span class="chip">组</span>';
  if (n.status === "generating") return '<span class="chip gen">生成中</span>';
  if (n.status === "error") return '<span class="chip bad">失败</span>';
  if (n.media && n.confirmed) return '<span class="chip ok">已定版</span>';
  if (n.media) return '<span class="chip warn">未定版</span>';
  return '<span class="chip">空</span>';
}
function editorHtml(n){
  var ratios = (n.type === "image" ? IMG_RATIOS : VID_RATIOS).slice();
  if (n.ratio && ratios.indexOf(n.ratio) < 0) ratios.push(n.ratio);
  function segHtml(param, values, current, cls){
    return '<div class="seg fxbar' + (cls ? " " + cls : "") + '" data-fxkey="seg-' + param + '" role="group">' + values.map(function(v){
      return '<button data-seg="' + param + '" data-value="' + v + '" class="' +
        (current === v ? "on" : "") + '" aria-pressed="' + (current === v) + '">' +
        (v === "adaptive" ? "自适应" : v) + '</button>';
    }).join("") + '</div>';
  }
  var roles = refRoles(n);
  var refHtml = n.refs.map(function(id, i){
    var u = nodeById(id);
    if (!u) return "";
    var thumb = u.media && u.type === "image"
      ? '<img src="' + u.media + '" alt="">'
      : '<span class="rv">' + icon(u.type) + '</span>';
    return '<span class="refchip">' + thumb + '<b>@' + (i+1) + '</b>' +
      '<span class="rtitle">' + esc(u.title) + '</span>' +
      '<span class="role">' + esc(roles[i]) + '</span>' +
      '<button data-act="unref" data-ref="' + id + '" title="断开引用" aria-label="断开引用">' + icon("x") + '</button></span>';
  }).join("");
  var frameHint = "";
  if (n.type === "video"){
    var imgCount = frameRefIndexes(n).length;
    if (imgCount === 1 || imgCount === 2) frameHint = frameSlotsHtml(n);
    else if (imgCount > 2) frameHint = '<div class="framehint">' + icon("info") + '<span>' + imgCount + ' 张图 · 全部作为参考图</span></div>';
  }
  var videoParams = "";
  if (n.type === "video"){
    videoParams =
      '<div class="paramrow"><span class="plabel">清晰度</span>' + segHtml("resolution", ["480p","720p","1080p"], n.resolution, "seg-res") + '</div>' +
      '<div class="paramrow"><span class="plabel">时长</span><div class="stepper">' +
          '<button data-step="-1" aria-label="时长减 1 秒" title="减 1 秒">' + icon("minus") + '</button>' +
          '<span class="val">' + n.duration + '<small>秒</small></span>' +
          '<button data-step="1" aria-label="时长加 1 秒" title="加 1 秒">' + icon("plus") + '</button>' +
        '</div>' +
        '<span class="plabel plabel-r">声音</span>' +
        '<label class="switch" title="生成声音"><input type="checkbox" data-param="genAudio" aria-label="生成声音"' + (n.genAudio ? " checked" : "") + '><i></i></label>' +
      '</div>';
  }
  var costHtml;
  if (n.type === "video"){
    var est = estimateVideoCost(n);
    costHtml = est.known
      ? '预估 <b>' + fmtYuan(est.total) + '</b><span class="costmeta">' + est.resolution + ' · ' + est.duration + ' 秒</span>'
      : '费用以厂商账单为准';
  } else {
    costHtml = '费用以厂商账单为准';
  }

  ensurePrompt(n);
  return (refHtml ? '<div class="refrow">' + refHtml + '</div>' : "") + frameHint +
    promptModeHtml(n) +
    (n.promptMode === "free" ? freePromptHtml(n) : promptFieldsHtml(n)) +
    '<div class="paramrow"><span class="plabel">比例</span>' + segHtml("ratio", ratios, n.ratio, "seg-ratio") + '</div>' +
    providerRowHtml(n) +
    videoParams +
    '<div class="sendrow"><div class="costline">' + costHtml + '</div>' +
    '<button class="sendbtn" data-act="generate" title="生成（Enter，Shift+Enter 换行）"' +
      (n.status === "generating" ? " disabled" : "") + '>' + icon("spark") + '生成<kbd>Enter</kbd></button></div>';
}
function renderNode(n, force){
  var el = nodeEls[n.id];
  if (!el){
    el = document.createElement("div");
    el.className = "node";
    el.dataset.id = n.id;
    worldEl.appendChild(el);
    nodeEls[n.id] = el;
    bindNodeEvents(el, n);
  }
  el.style.left = n.x + "px";
  el.style.top = n.y + "px";
  el.classList.toggle("selected", !!selected[n.id]);
  el.classList.toggle("expanded", !!n.expanded);
  el.classList.toggle("editing", editorNodeId === n.id);

  /* 编辑中不重建内部 DOM，免得输入框丢焦点/丢字 */
  var active = document.activeElement;
  if (!force && el.contains(active) && (active.tagName === "TEXTAREA" || active.tagName === "INPUT" || active.tagName === "SELECT")){
    drawEdges();
    return;
  }

  var h = mediaHeight(n);
  var mediaHtml;
  if (n.type === "group"){
    var kids = state.nodes.filter(function(k){ return k.layerId === n.id; });
    var firstMedia = null;
    kids.forEach(function(k){ if (!firstMedia && k.media && k.type === "image") firstMedia = k; });
    mediaHtml = (firstMedia ? '<img src="' + firstMedia.media + '" alt="">' : '') +
      '<div class="groupover"><div class="groupcount">' + kids.length + ' 个节点</div>' +
      '<div class="grouphint">双击进入子层</div></div>';
  } else if (n.media){
    mediaHtml = n.type === "image"
      ? '<img loading="lazy" decoding="async" src="' + n.media + '" alt="' + esc(n.title) + '" draggable="false">'
      : '<video src="' + n.media + '" controls playsinline preload="metadata"></video>';
  } else {
    mediaHtml = '<div class="empty"><div class="big">' + icon(n.type) + '</div>' +
      '<div class="emptytitle">尚未生成</div><div class="emptyhint">点摘要编辑提示词，或直接上传</div>' +
      '<div class="upbtns"><button data-act="upload">' + icon("upload") + '上传' + (n.type === "image" ? "图片" : "视频") + '</button></div></div>';
  }
  var genHtml = "";
  if (n.status === "generating"){
    var rt = runtime[n.id];
    var secs = rt ? Math.floor((Date.now() - rt.startedAt) / 1000) : 0;
    genHtml = '<div class="genover"><div class="spinner"></div><div class="genbar"><i></i></div>' +
      '<div>' + esc(rt && rt.phase ? rt.phase : "生成中") + ' · <span data-elapsed>' + secs + '</span> 秒</div>' +
      '<button data-act="cancel">取消</button></div>';
  }
  var sumText = n.status === "generating" ? "生成中…"
    : n.status === "error" && n.error ? n.error
    : n.prompt ? n.prompt : "写提示词…";
  var sumCls = "promptsum" + (!n.prompt && n.status !== "generating" && n.status !== "error" ? " placeholder" : "")
    + (n.status === "generating" ? " isgen" : "") + (n.status === "error" ? " iserr" : "");
  el.innerHTML =
    '<div class="handle left" data-handle="in" title="拖到上游节点连线"><span>' + icon("plus") + '</span></div>' +
    '<div class="handle right" data-handle="out" title="拖线连接下游，松手空白处建新节点"><span>' + icon("plus") + '</span></div>' +
    '<div class="head"><span class="tic">' + icon(n.type) + '</span>' +
      '<span class="title" data-title title="双击重命名">' + esc(n.title) + '</span>' + statusChip(n) + '</div>' +
    '<div class="media" style="height:' + h + 'px">' + mediaHtml + genHtml + '</div>' +
    (n.type === "video" ? '<div class="nodeframes">' + frameSlotsHtml(n) + '</div>' : "") +
    (n.error ? '<div class="errbox">' + esc(n.error) + '</div>' : "") +
    (n.warn ? '<div class="warnbox">' + esc(n.warn) + '</div>' : "") +
    (n.type === "group" ? "" : '<button class="' + sumCls + '" data-act="toggle" title="打开编辑窗口">' + esc(sumText) + '</button>') +
    '<div class="foot">' +
      (n.type === "group" ? '<button class="confirmbtn" data-act="entergroup">' + icon("branch") + '进入子层</button>' +
        '<button class="confirmbtn done" data-act="ungroup">解组</button>' : "") +
      (n.type === "group" ? "" : '<button class="iconbtn" data-act="toggle" title="' + (editorNodeId === n.id ? "关闭编辑窗口" : "打开编辑窗口") +
        '" aria-label="编辑节点">' + icon("edit") + '</button>') +
      (n.media ? '<button class="confirmbtn' + (n.confirmed ? " done" : "") + '" data-act="confirm" title="' +
        (n.confirmed ? "撤回定版，下游将不能引用" : "确认定版，下游才能引用") + '">' +
        icon(n.confirmed ? "undo" : "check") + (n.confirmed ? "撤回定版" : "确认定版") + '</button>' : "") +
      '<span class="sp"></span>' +
      '<button class="iconbtn" data-act="more" title="更多操作" aria-label="更多操作">' + icon("more") + '</button>' +
    '</div>';
  var mediaEl = el.querySelector(".media img, .media video");
  if (mediaEl && n.media && n.type !== "group"){
    var fixRatio = function(){
      var w = mediaEl.naturalWidth || mediaEl.videoWidth;
      var hgt = mediaEl.naturalHeight || mediaEl.videoHeight;
      if (w && hgt){
        var r = w / hgt;
        if (!n.mediaRatio || Math.abs(n.mediaRatio - r) > 0.01){
          n.mediaRatio = r;
          var box = el.querySelector(".media");
          if (box) box.style.height = mediaHeight(n) + "px";
          drawEdges(); save();
        }
      }
    };
    if (mediaEl.tagName === "IMG"){
      if (mediaEl.complete) fixRatio(); else mediaEl.addEventListener("load", fixRatio);
    } else {
      if (mediaEl.readyState >= 1) fixRatio();
      else mediaEl.addEventListener("loadedmetadata", fixRatio);
    }
    mediaEl.addEventListener("dblclick", function(e){
      e.stopPropagation();
      if (mediaEl.requestFullscreen) mediaEl.requestFullscreen();
    });
    mediaEl.title = "双击全屏看原图";
  }
  drawEdges();
}

/* ============ 独立编辑窗口（标签/参数只在这里，节点卡保持紧凑） ============ */
var editorNodeId = null, editorMoved = false, editorSig = "", syncingEditor = false;
var editorRenderedId = null; /* 当前 DOM 属于哪个节点，防切换时旧 DOM blur 串写 */
var editorWin = document.getElementById("editorWin");
var editorBody = document.getElementById("editorBody");
function editorNode(){ return editorNodeId ? nodeById(editorNodeId) : null; }
function editorSignature(n){
  return [n.status, n.refs.join(","), n.ratio, n.resolution, n.duration, n.genAudio,
    n.provider || "", n.modelOverride || "", n.title, n.confirmed, n.promptMode].join("|");
}
function updateSummary(n){
  var el = nodeEls[n.id]; if (!el) return;
  var b = el.querySelector(".promptsum"); if (!b) return;
  b.textContent = n.status === "generating" ? "生成中…"
    : n.status === "error" && n.error ? n.error
    : n.prompt ? n.prompt : "写提示词…";
  b.className = "promptsum" + (!n.prompt && n.status !== "generating" && n.status !== "error" ? " placeholder" : "")
    + (n.status === "generating" ? " isgen" : "") + (n.status === "error" ? " iserr" : "");
}
function renderEditor(){
  var n = editorNode(); if (!n) return;
  /* 保留打开着的选项面板与滚动位置，刷新参数/状态时不打断 */
  var openPanel = editorBody.querySelector(".pfoptions[data-pfoptions]:not([hidden])");
  var keep = openPanel ? { field: openPanel.dataset.pfoptions,
    group: +openPanel.dataset.group || 0, sub: +openPanel.dataset.sub || 0 } : null;
  var freePanel = editorBody.querySelector("[data-freeoptions]:not([hidden])");
  var keepFree = freePanel ? { field: freePanel.dataset.freeSel,
    group: +freePanel.dataset.group || 0, sub: +freePanel.dataset.sub || 0 } : null;
  var st = editorBody.scrollTop;
  fxCapture(editorBody);
  document.getElementById("editorTitle").textContent =
    (n.type === "image" ? "图片" : "视频") + " · " + n.title;
  editorBody.innerHTML = editorHtml(n);
  if (keep){
    var panel = editorBody.querySelector('[data-pfoptions="' + keep.field + '"]');
    var arrow = editorBody.querySelector('[data-pfarrow="' + keep.field + '"]');
    if (panel){ panel.hidden = false; renderPfOptions(panel, keep.field, keep.group, keep.sub); }
    if (arrow) arrow.textContent = "▴";
  }
  if (keepFree) openFreeOptions(keepFree.field, keepFree.group, keepFree.sub);
  editorBody.scrollTop = st;
  if (typeof gselEnhanceAll === "function") gselEnhanceAll(editorBody);
  fxPlay(editorBody);
  editorSig = editorSignature(n);
  editorRenderedId = n.id;
}
/* 编辑窗口随画布 zoom 同比例缩放；钳制 0.5–1.6：画布缩到 50% 以下窗口不再变小
   （再小文字/按钮点不了），放大到 160% 以上窗口不再变大（避免溢出屏幕）。
   手机底部抽屉不缩放。 */
function editorScale(){
  if (innerWidth <= 700) return 1;
  return Math.min(1.6, Math.max(0.5, state.view.scale));
}
function positionEditor(){
  if (!editorNodeId || editorWin.hidden) return;
  if (innerWidth <= 700){ editorWin.style.transform = ""; return; } /* 手机底部抽屉，CSS 定位 */
  var s = editorScale();
  editorWin.style.transform = "scale(" + s + ")";
  /* 高度上限按缩放反算，视觉高度始终不超视口，生成按钮永远够得着 */
  editorWin.style.maxHeight = Math.max(240, (innerHeight - 96) / s) + "px";
  var w = editorWin.offsetWidth * s, h = editorWin.offsetHeight * s; /* 视觉尺寸 */
  if (editorMoved){
    /* 拖过之后左上角位置不变，只随 zoom 缩放并钳回视口内 */
    editorWin.style.left = Math.max(8, Math.min(parseFloat(editorWin.style.left) || 8, innerWidth - w - 8)) + "px";
    editorWin.style.top = Math.max(8, Math.min(parseFloat(editorWin.style.top) || 8, innerHeight - 60)) + "px";
    return;
  }
  var n = editorNode(); if (!n) return;
  /* 未手动拖过：锚在节点旁，画布平移/缩放/拖节点时跟随 */
  var nx = state.view.x + n.x * state.view.scale;
  var ny = state.view.y + n.y * state.view.scale;
  var nw = nodeW() * state.view.scale;
  var left = nx + nw + 14;
  if (left + w > innerWidth - 10) left = nx - w - 14; /* 右边不够翻左侧 */
  left = Math.max(8, Math.min(left, innerWidth - w - 8));
  var top = Math.max(64, Math.min(ny, innerHeight - h - 10));
  editorWin.style.left = left + "px";
  editorWin.style.top = top + "px";
}
function focusEditorField(){
  var ta = editorBody.querySelector("[data-pfield]") ||
           editorBody.querySelector("[data-free]") ||
           editorBody.querySelector("[data-prompt]");
  if (ta) ta.focus();
}
function flushEditor(){
  var old = editorNode(); if (!old) return;
  if (editorRenderedId !== old.id) return; /* DOM 还是上个节点的，绝不串写 */
  ensurePrompt(old);
  if (old.promptMode === "free"){
    var fe = editorBody.querySelector("[data-free]");
    if (fe) old.free = serializePField(fe);
  } else {
    var store = promptStore(old);
    editorBody.querySelectorAll("[data-pfield]").forEach(function(f){
      store[f.dataset.pfield] = serializePField(f);
    });
  }
  syncPrompt(old);
  updateSummary(old);
}
function openEditor(n, focus){
  if (!n || n.type === "group") return;
  if (editorNodeId && editorNodeId !== n.id) flushEditor();
  var wasHidden = editorWin.hidden;
  editorNodeId = n.id; editorMoved = false;
  state.nodes.forEach(function(m){ m.expanded = m.id === n.id; });
  selected = {}; selected[n.id] = true; selectedEdge = null;
  editorWin.hidden = false;
  renderEditor();
  renderAll();
  positionEditor();
  if (wasHidden){
    var ne = nodeEls[n.id], nr = ne ? ne.getBoundingClientRect() : null;
    lgFlowIn(editorWin, nr ? { x: nr.left, y: nr.top, w: nr.width, h: nr.height } : null);
  }
  if (focus) focusEditorField();
  save();
}
function closeEditor(){
  flushEditor();
  var n = editorNode();
  if (n) n.expanded = false;
  var ne2 = n && nodeEls[n.id], nr2 = ne2 ? ne2.getBoundingClientRect() : null;
  editorNodeId = null; editorSig = "";
  closePicker();
  renderAll(); save();
  lgFlowOut(editorWin, nr2 ? { x: nr2.left, y: nr2.top, w: nr2.width, h: nr2.height } : null,
    function(){ if (!editorNodeId) editorWin.hidden = true; });
}
function toggleEditor(n){
  if (editorNodeId === n.id) closeEditor(); else openEditor(n, true);
}
function syncEditor(){
  if (syncingEditor) return;
  syncingEditor = true;
  try {
    var exp = layerNodes().filter(function(n){ return n.expanded && n.type !== "group"; })[0];
    if (exp && exp.id !== editorNodeId){ openEditor(exp, false); return; }
    if (!editorNodeId) return;
    var n = editorNode();
    if (!n || (n.layerId || null) !== currentLayerId()){
      editorNodeId = null; editorSig = ""; editorWin.hidden = true; return;
    }
    if (editorSignature(n) !== editorSig) renderEditor();
    positionEditor();
  } finally { syncingEditor = false; }
}
document.getElementById("editorClose").addEventListener("click", closeEditor);
document.getElementById("editorHead").addEventListener("pointerdown", function(e){
  if (e.target.closest("button") || innerWidth <= 700) return;
  e.preventDefault();
  var sx = e.clientX, sy = e.clientY;
  var ox = parseFloat(editorWin.style.left) || 0, oy = parseFloat(editorWin.style.top) || 0;
  editorMoved = true; /* 拖过之后固定屏幕位置，不再跟随节点 */
  function mv(ev){
    editorWin.style.left = Math.max(8, Math.min(ox + ev.clientX - sx, innerWidth - editorWin.offsetWidth * editorScale() - 8)) + "px";
    editorWin.style.top = Math.max(8, Math.min(oy + ev.clientY - sy, innerHeight - 60)) + "px";
  }
  function up(){
    document.removeEventListener("pointermove", mv);
    document.removeEventListener("pointerup", up);
  }
  document.addEventListener("pointermove", mv);
  document.addEventListener("pointerup", up);
});
addEventListener("resize", positionEditor);

function renderAll(forceId){
  var alive = {};
  layerNodes().forEach(function(n){ alive[n.id] = true; renderNode(n, n.id === forceId); });
  Object.keys(nodeEls).forEach(function(id){
    if (!alive[id]){ nodeEls[id].remove(); delete nodeEls[id]; }
  });
  drawEdges();
  syncEditor();
}
function nodeAnchor(n, side){
  var el = nodeEls[n.id];
  var hgt = el ? el.offsetHeight : 240;
  return { x: n.x + (side === "out" ? nodeW() : 0), y: n.y + hgt / 2 };
}
function edgePath(a, b){
  var dx = Math.max(40, Math.abs(b.x - a.x) / 2);
  return "M" + a.x + "," + a.y + " C" + (a.x+dx) + "," + a.y + " " + (b.x-dx) + "," + b.y + " " + b.x + "," + b.y;
}
var tempEdge = null; /* {from:{x,y}, to:{x,y}} */
function drawEdges(){
  var html = "";
  layerNodes().forEach(function(n){
    n.refs.forEach(function(upId){
      var u = nodeById(upId);
      if (!u) return;
      var sel = selectedEdge && selectedEdge.from === upId && selectedEdge.to === n.id;
      html += '<path data-edge-from="' + upId + '" data-edge-to="' + n.id + '" class="' + (sel ? "sel" : "") +
        '" d="' + edgePath(nodeAnchor(u, "out"), nodeAnchor(n, "in")) + '"/>';
    });
  });
  if (tempEdge) html += '<path class="temp" d="' + edgePath(tempEdge.from, tempEdge.to) + '"/>';
  edgesEl.innerHTML = html;
}
edgesEl.addEventListener("pointerdown", function(e){
  var p = e.target.closest ? e.target.closest("path[data-edge-from]") : null;
  if (!p) return;
  e.stopPropagation();
  selectedEdge = { from: p.dataset.edgeFrom, to: p.dataset.edgeTo };
  selected = {};
  renderAll();
  toast("已选中连线，按 Delete 断开");
});

/* 生成中秒数刷新 */
setInterval(function(){
  Object.keys(runtime).forEach(function(id){
    var el = nodeEls[id];
    if (!el) return;
    var s = el.querySelector("[data-elapsed]");
    if (s) s.textContent = Math.floor((Date.now() - runtime[id].startedAt) / 1000);
  });
}, 1000);

/* ============ 节点内交互 ============ */
var uploadTargetNode = null; /* 上传到指定空节点 */
function bindNodeEvents(el, n){
  el.addEventListener("pointerdown", function(e){
    if (e.target.closest("[data-handle]")) return; /* 手柄单独处理 */
    if (e.target.closest("textarea,input,select,video")) { selectOnly(n, e); return; }
    selectOnly(n, e);
    if (e.target.closest("button")) return;
    startNodeDrag(e, n);
  });
  el.addEventListener("click", function(e){
    var btn = e.target.closest("[data-act]");
    if (!btn) return;
    var act = btn.dataset.act;
    if (act === "more"){
      var r = btn.getBoundingClientRect();
      var items = [];
      if (n.media) items.push({ label: "下载" + (n.type === "image" ? "图片" : "视频"), icon: "download",
        fn: function(){ downloadMedia(n); } });
      items.push({ label: "删除节点", icon: "trash", danger: true,
        fn: function(){ deleteNodes([n.id]); } });
      showPopMenu(r.right - 190, r.bottom + 6, items);
      return;
    }
    if (act === "toggle"){ toggleEditor(n); }
    else if (act === "collapse"){ closeEditor(); }
    else if (act === "generate"){ generate(n); }
    else if (act === "cancel"){ if (runtime[n.id]) runtime[n.id].abort(); }
    else if (act === "confirm"){
      n.confirmed = !n.confirmed; renderNode(n); save();
      toast(n.confirmed ? "已定版，下游节点可以引用它了" : "已撤回定版，下游生成将被拦截");
    }
    else if (act === "delete"){ deleteNodes([n.id]); }
    else if (act === "download"){ downloadMedia(n); }
    else if (act === "upload"){ uploadTargetNode = n; document.getElementById("fileInput").click(); }
    else if (act === "unref"){ snapshot(); removeRef(n, btn.dataset.ref); renderAll(); save(); }
    else if (act === "swapframes"){ swapFrames(n); }
    else if (act === "entergroup"){ enterGroup(n); }
    else if (act === "ungroup"){ ungroupNode(n); }
  });
  el.addEventListener("dblclick", function(e){
    if (n.type === "group" && !e.target.closest("[data-title]")){ enterGroup(n); return; }
    if (!e.target.closest("[data-title]")) return;
    var t = el.querySelector("[data-title]");
    t.innerHTML = '<input value="' + esc(n.title) + '">';
    var inp = t.querySelector("input");
    inp.focus(); inp.select();
    var done = false;
    function commit(saveIt){
      if (done) return; done = true;
      if (saveIt && inp.value.trim()) n.title = inp.value.trim();
      renderNode(n); save();
    }
    inp.addEventListener("keydown", function(ev){
      if (ev.key === "Enter" && !ev.isComposing) commit(true);
      if (ev.key === "Escape") commit(false);
      ev.stopPropagation();
    });
    inp.addEventListener("blur", function(){ commit(true); });
  });
  /* 手柄拖线 */
  el.addEventListener("pointerdown", function(e){
    var hd = e.target.closest("[data-handle]");
    if (!hd) return;
    e.stopPropagation(); e.preventDefault();
    startHandleDrag(e, n, hd.dataset.handle);
  });
}

function openFreeOptions(field, group, sub){
  var panel = editorBody.querySelector("[data-freeoptions]");
  if (!panel) return;
  var n = editorNode(); if (!n) return;
  var fields = promptFieldsOf(n).filter(function(f){ return f.key !== "other"; });
  if (!field || !fields.some(function(f){ return f.key === field; })) field = fields[0].key;
  panel.hidden = false;
  panel.dataset.freeSel = field;
  panel.querySelectorAll("[data-freefield]").forEach(function(b){
    b.classList.toggle("on", b.dataset.freefield === field);
  });
  var body = panel.querySelector("[data-freeoptbody]");
  renderPfOptions(body, field, group || 0, sub || 0);
  panel.dataset.group = body.dataset.group; panel.dataset.sub = body.dataset.sub;
  var btn = editorBody.querySelector("[data-freeoptbtn]");
  if (btn) btn.textContent = "插入选项 ▴";
}

/* 编辑窗口内交互（结构化标签/自由写/@/参数/生成） */
function bindEditorEvents(){
  var root = editorBody;
  root.addEventListener("click", function(e){ var n = editorNode(); if (!n) return;
    var seg = e.target.closest("[data-seg]");
    if (seg){
      n[seg.dataset.seg] = seg.dataset.value;
      if (seg.dataset.seg === "ratio") rememberRatio(n);
      renderEditor(); renderNode(n); save();
      return;
    }
    var step = e.target.closest("[data-step]");
    if (step){
      n.duration = Math.min(30, Math.max(4, (+n.duration || 5) + (+step.dataset.step)));
      renderEditor(); save();
      return;
    }
    var btn = e.target.closest("[data-act]");
    if (!btn) return;
    if (btn.dataset.act === "generate") generate(n);
    else if (btn.dataset.act === "unref"){ snapshot(); removeRef(n, btn.dataset.ref); renderAll(); save(); }
    else if (btn.dataset.act === "swapframes") swapFrames(n);
  });
  root.addEventListener("input", function(e){ var n = editorNode(); if (!n) return;
    var pf = e.target.closest && e.target.closest("[data-pfield]");
    if (pf){
      ensurePrompt(n);
      promptStore(n)[pf.dataset.pfield] = serializePField(pf);
      syncPrompt(n);
      updatePfPreview(root, n); updateSummary(n);
      save();
      maybeOpenPickerField(n, pf);
      return;
    }
    var fe = e.target.closest && e.target.closest("[data-free]");
    if (fe){
      ensurePrompt(n);
      n.free = serializePField(fe);
      syncPrompt(n);
      updateSummary(n); save();
      maybeOpenPickerField(n, fe);
    }
  });
  root.addEventListener("change", function(e){ var n = editorNode(); if (!n) return;
    if (e.target.matches("[data-provider]")){
      n.provider = e.target.value;
      state.settings.providerActive[n.type] = e.target.value; /* 记住上次选择 */
      settingsUiDirty = true;
      renderEditor(); save(); updateModelPill();
      return;
    }
    if (e.target.matches("[data-model-select]")){
      var mv = e.target.value;
      if (mv === "__custom__"){
        if (!n.modelOverride)
          n.modelOverride = state.settings.providerCfg[n.type][providerIdFor(n.type, n)].model || "";
        renderEditor(); save();
        var inp = root.querySelector("[data-model-override]");
        if (inp){ inp.focus(); inp.select(); }
        return;
      }
      n.modelOverride = mv;
      var mm = findProviderModel(n.type, providerIdFor(n.type, n), mv);
      if (mm && mm.res && n.type === "video") n.resolution = mm.res;
      if (mm && mm.warn) toast("「" + mm.label + "」" + mm.warn + "，没开通生成会报错");
      renderEditor(); renderNode(n); save(); updateModelPill();
      return;
    }
    if (e.target.matches("[data-model-override]")){
      n.modelOverride = e.target.value.trim();
      save(); updateModelPill();
      return;
    }
    var p = e.target.dataset && e.target.dataset.param;
    if (!p) return;
    if (p === "duration") n.duration = Math.min(30, Math.max(4, +e.target.value || 5));
    else if (p === "genAudio") n.genAudio = e.target.checked;
    else n[p] = e.target.value;
    if (p === "ratio") rememberRatio(n);
    renderEditor(); renderNode(n); save();
  });
  root.addEventListener("click", function(e){ var n = editorNode(); if (!n) return;
    var modeBtn = e.target.closest("[data-pmode]");
    if (modeBtn){
      flushEditor();
      setPromptMode(n, modeBtn.dataset.pmode);
      renderEditor(); updateSummary(n); save(); positionEditor();
      focusEditorField();
      return;
    }
    var freeBtn = e.target.closest("[data-freeoptbtn]");
    if (freeBtn){
      var fp = root.querySelector("[data-freeoptions]");
      if (fp.hidden){ openFreeOptions(fp.dataset.freeSel, 0, 0);
        lgExpandPanel(fp); }
      else { lgCollapsePanel(fp); freeBtn.textContent = "插入选项 ▾"; }
      positionEditor();
      return;
    }
    var freeField = e.target.closest("button[data-freefield]");
    if (freeField){ openFreeOptions(freeField.dataset.freefield, 0, 0); return; }
    var arrow = e.target.closest("[data-pfarrow]");
    if (arrow){
      var field = arrow.dataset.pfarrow;
      var panel = root.querySelector('[data-pfoptions="' + field + '"]');
      var open = panel.hidden;
      root.querySelectorAll(".pfoptions[data-pfoptions]").forEach(function(x){
        if (x !== panel) x.hidden = true; });
      root.querySelectorAll("[data-pfarrow]").forEach(function(x){ x.textContent = "▾"; });
      if (open){
        panel.hidden = false;
        arrow.textContent = "▴";
        renderPfOptions(panel, field, 0, 0);
        lgExpandPanel(panel);
      } else {
        lgCollapsePanel(panel);
      }
      positionEditor(); /* 窗口高度变了，重新锚定不溢出 */
      return;
    }
    var grp = e.target.closest("[data-pfgroup]");
    if (grp){
      var panel2 = grp.closest("[data-freeoptbody]") || grp.closest(".pfoptions");
      var field2 = panel2.dataset.pfoptions ||
        root.querySelector("[data-freeoptions]").dataset.freeSel;
      renderPfOptions(panel2, field2, +grp.dataset.pfgroup, 0);
      var fp2 = root.querySelector("[data-freeoptions]");
      if (fp2 && !fp2.hidden){ fp2.dataset.group = panel2.dataset.group; fp2.dataset.sub = 0; }
      return;
    }
    var sub = e.target.closest("[data-pfsub]");
    if (sub){
      var panel3 = sub.closest("[data-freeoptbody]") || sub.closest(".pfoptions");
      var field3 = panel3.dataset.pfoptions ||
        root.querySelector("[data-freeoptions]").dataset.freeSel;
      renderPfOptions(panel3, field3, +panel3.dataset.group, +sub.dataset.pfsub);
      var fp3 = root.querySelector("[data-freeoptions]");
      if (fp3 && !fp3.hidden){ fp3.dataset.group = panel3.dataset.group; fp3.dataset.sub = panel3.dataset.sub; }
      return;
    }
    var word = e.target.closest("[data-pfword]");
    if (word){
      if (word.closest("[data-freeoptions]")){
        insertChipAtCaret(n, word.dataset.pfword);
        updateSummary(n); save();
        var fe2 = root.querySelector("[data-free]");
        if (fe2) fe2.focus();
        return;
      }
      var panel4 = word.closest(".pfoptions");
      var field4 = panel4.dataset.pfoptions;
      insertChip(n, field4, word.dataset.pfword);
      refreshPField(root, n, field4); updateSummary(n);
      save();
      var f4 = root.querySelector('[data-pfield="' + field4 + '"]');
      if (f4) f4.focus();
      return;
    }
    var chipx = e.target.closest("[data-chipx]");
    if (chipx){
      var chip = chipx.closest(".pchip");
      var fieldEl = chipx.closest("[data-pfield],[data-free]");
      if (chip && fieldEl){
        chip.remove();
        ensurePrompt(n);
        if (fieldEl.hasAttribute("data-free")) n.free = serializePField(fieldEl);
        else promptStore(n)[fieldEl.dataset.pfield] = serializePField(fieldEl);
        syncPrompt(n);
        updatePfPreview(root, n); updateSummary(n);
        save();
      }
      return;
    }
    var prev = e.target.closest("[data-pfpreview]");
    if (prev){
      var t = root.querySelector("[data-pfprevtext]");
      if (t){ t.hidden = !t.hidden; prev.textContent = "拼接预览 " + (t.hidden ? "▾" : "▴"); }
      return;
    }
  });
  root.addEventListener("keydown", function(e){ var n = editorNode(); if (!n) return;
    var pfEl = e.target.closest && e.target.closest("[data-pfield],[data-free]");
    if (!pfEl) return;
    if (picker.open && picker.nodeId === n.id){
      if (e.key === "ArrowDown"){ e.preventDefault(); pickerMove(1); return; }
      if (e.key === "ArrowUp"){ e.preventDefault(); pickerMove(-1); return; }
      if (e.key === "Enter" && !e.isComposing){ e.preventDefault(); pickerChoose(); return; }
      if (e.key === "Escape"){ e.preventDefault(); closePicker(); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing){
      e.preventDefault();
      flushEditor();
      generate(n);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete"){
      /* chip 整块删除: 光标紧贴 chip 时一次删整块 */
      var sel = window.getSelection();
      if (sel && sel.isCollapsed && sel.anchorNode){
        var node = sel.anchorNode, off = sel.anchorOffset;
        var sib = null;
        if (node.nodeType === 3 && off === 0 && e.key === "Backspace") sib = node.previousSibling;
        else if (node === pfEl && e.key === "Backspace") sib = pfEl.childNodes[off - 1];
        else if (node.nodeType === 3 && off === node.textContent.length && e.key === "Delete") sib = node.nextSibling;
        else if (node === pfEl && e.key === "Delete") sib = pfEl.childNodes[off];
        if (sib && sib.classList && sib.classList.contains("pchip")){
          e.preventDefault();
          sib.remove();
          flushEditor();
          updatePfPreview(root, n);
          save();
          return;
        }
      }
    }
    if (e.key === "Escape"){ closeEditor(); }
  });
  root.addEventListener("blur", function(e){ var n = editorNode(); if (!n) return;
    var pfB = e.target.closest && e.target.closest("[data-pfield],[data-free]");
    if (pfB && root.contains(pfB) && editorRenderedId === n.id){
      flushEditor();
      if (syncPromptTokens(n, false)){ renderAll(); }
      save();
      setTimeout(closePicker, 180);
    }
  }, true);
}
bindEditorEvents();
function focusPrompt(n){
  if (!n || n.type === "group") return;
  if (editorNodeId === n.id && !editorWin.hidden) focusEditorField();
  else openEditor(n, true);
}
function selectOnly(n, e){
  if (e && (e.shiftKey || e.metaKey || e.ctrlKey)){
    if (selected[n.id]) delete selected[n.id]; else selected[n.id] = true;
  } else if (!selected[n.id]){
    selected = {}; selected[n.id] = true;
  }
  selectedEdge = null;
  state.nodes.forEach(function(m){
    var el = nodeEls[m.id];
    if (el) el.classList.toggle("selected", !!selected[m.id]);
  });
  drawEdges();
  var ids = Object.keys(selected);
  if (editorNodeId && ids.length === 1 && ids[0] !== editorNodeId){
    var nn = nodeById(ids[0]);
    if (nn && nn.type !== "group") openEditor(nn, false);
  }
}
function startNodeDrag(e, n){
  var start = screenToWorld(e.clientX, e.clientY);
  var moving = state.nodes.filter(function(m){ return selected[m.id]; });
  if (!moving.length) moving = [n];
  var orig = moving.map(function(m){ return { n: m, x: m.x, y: m.y }; });
  var moved = false;
  function mv(ev){
    var w = screenToWorld(ev.clientX, ev.clientY);
    var dx = w.x - start.x, dy = w.y - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
    orig.forEach(function(o){
      o.n.x = o.x + dx; o.n.y = o.y + dy;
      var el = nodeEls[o.n.id];
      if (el){ el.style.left = o.n.x + "px"; el.style.top = o.n.y + "px"; }
    });
    drawEdges(); positionEditor();
  }
  function up(){
    document.removeEventListener("pointermove", mv);
    document.removeEventListener("pointerup", up);
    if (moved) save();
  }
  document.addEventListener("pointermove", mv);
  document.addEventListener("pointerup", up);
}
function startHandleDrag(e, n, side){
  var anchor = nodeAnchor(n, side === "out" ? "out" : "in");
  function mv(ev){
    var w = screenToWorld(ev.clientX, ev.clientY);
    tempEdge = side === "out" ? { from: anchor, to: w } : { from: w, to: anchor };
    drawEdges();
  }
  function up(ev){
    document.removeEventListener("pointermove", mv);
    document.removeEventListener("pointerup", up);
    tempEdge = null;
    var w = screenToWorld(ev.clientX, ev.clientY);
    var targetEl = document.elementFromPoint(ev.clientX, ev.clientY);
    var nodeEl = targetEl && targetEl.closest ? targetEl.closest(".node") : null;
    var target = nodeEl ? nodeById(nodeEl.dataset.id) : null;
    if (target && target.id !== n.id){
      snapshot();
      var ok = side === "out" ? addRef(target, n.id) : addRef(n, target.id);
      if (ok){ (side === "out" ? target : n).expanded = true; }
      renderAll(); save();
      return;
    }
    if (!target){
      showPopMenu(ev.clientX, ev.clientY, [
        { label: "新建图片节点并连接", icon: "image", fn: function(){ createLinked("image"); } },
        { label: "新建视频节点并连接", icon: "video", fn: function(){ createLinked("video"); } }
      ]);
      function createLinked(type){
        snapshot();
        var nn = createNode(type, side === "out" ? w.x : w.x - nodeW(), w.y - 110);
        if (side === "out") addRef(nn, n.id); else addRef(n, nn.id);
        nn.expanded = true;
        selected = {}; selected[nn.id] = true;
        renderAll(); save(); focusPrompt(nn);
      }
    }
    drawEdges();
  }
  document.addEventListener("pointermove", mv);
  document.addEventListener("pointerup", up);
}

/* 弹出小菜单 */
var popMenuState = { items: [], hl: 0 };
function showPopMenu(x, y, items){
  var m = document.getElementById("popmenu");
  m.innerHTML = "";
  popMenuState.items = items; popMenuState.hl = items.findIndex(function(it){ return !it.sep && !it.disabled; });
  items.forEach(function(it, i){
    if (it.sep){ var d = document.createElement("div"); d.className = "menusep"; m.appendChild(d); return; }
    var b = document.createElement("button");
    if (it.danger) b.className = "danger";
    if (i === popMenuState.hl) b.classList.add("hl");
    b.disabled = !!it.disabled;
    b.innerHTML = (it.icon ? icon(it.icon) : "") + "<span>" + esc(it.label) + "</span>" +
      (it.hint ? '<kbd>' + esc(it.hint) + "</kbd>" : "");
    b.onmouseenter = function(){ popMenuState.hl = i; paintPopMenu(); };
    b.onclick = function(){ closePopMenu(); it.fn && it.fn(); };
    m.appendChild(b);
  });
  m.style.display = "block";
  m.style.left = Math.max(8, Math.min(x, innerWidth - 252)) + "px";
  m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 10)) + "px";
  popMenuState.origin = { x: x - 6, y: y - 6, w: 12, h: 12 };
  lgFlowIn(m, popMenuState.origin);
}
function paintPopMenu(){
  var btns = document.getElementById("popmenu").querySelectorAll("button");
  var k = 0;
  popMenuState.items.forEach(function(it, i){
    if (it.sep) return;
    if (btns[k]) btns[k].classList.toggle("hl", i === popMenuState.hl);
    k++;
  });
}
function closePopMenu(){
  var m = document.getElementById("popmenu");
  if (m.style.display !== "block") return;
  lgFlowOut(m, popMenuState.origin, function(){ m.style.display = "none"; });
}
document.addEventListener("keydown", function(e){
  var m = document.getElementById("popmenu");
  if (m.style.display !== "block") return;
  var items = popMenuState.items;
  function move(d){
    var i = popMenuState.hl;
    for (var g = 0; g < items.length; g++){
      i = (i + d + items.length) % items.length;
      if (!items[i].sep && !items[i].disabled) break;
    }
    popMenuState.hl = i; paintPopMenu();
  }
  if (e.key === "ArrowDown"){ e.preventDefault(); move(1); }
  else if (e.key === "ArrowUp"){ e.preventDefault(); move(-1); }
  else if (e.key === "Enter" && !e.isComposing){
    e.preventDefault(); var it = items[popMenuState.hl];
    closePopMenu(); if (it && it.fn) it.fn();
  }
  else if (e.key === "Escape"){ e.preventDefault(); closePopMenu(); }
}, true);
document.addEventListener("pointerdown", function(e){
  var m = document.getElementById("popmenu");
  if (m.style.display === "block" && !m.contains(e.target)) closePopMenu();
});

/* ============ @ 选择器 ============ */
var picker = { open: false, nodeId: null, items: [], hl: 0, atPos: -1, fieldEl: null };
function maybeOpenPickerField(n, fieldEl){
  var sel = window.getSelection();
  if (!sel || !sel.anchorNode || sel.anchorNode.nodeType !== 3){ closePicker(); return; }
  var before = sel.anchorNode.textContent.slice(0, sel.anchorOffset);
  var m = before.match(/@([^\s@]*)$/);
  if (!m){ closePicker(); return; }
  picker.nodeId = n.id;
  picker.fieldEl = fieldEl;
  picker.atNode = sel.anchorNode;
  picker.atOffset = sel.anchorOffset - m[0].length;
  picker.atEnd = sel.anchorOffset;
  openPickerItems(n, fieldEl, m[1]);
}
function maybeOpenPicker(n, ta){
  var pos = ta.selectionStart;
  var before = ta.value.slice(0, pos);
  var m = before.match(/@([^\s@]*)$/);
  if (!m){ closePicker(); return; }
  picker.atPos = pos - m[0].length;
  picker.nodeId = n.id;
  picker.fieldEl = null;
  openPickerItems(n, ta, m[1]);
}
function openPickerItems(n, ta, kw){
  var wasOpen = picker.open;
  picker.items = layerNodes().filter(function(u){
    return u.id !== n.id && u.type !== "group" && n.refs.indexOf(u.id) < 0 && (!kw || u.title.indexOf(kw) >= 0);
  });
  picker.hl = 0;
  var box = document.getElementById("atpicker");
  var rect = ta.getBoundingClientRect();
  /* 在编辑窗口里打开时与窗口同比例缩放；Agent 等其它入口不缩放 */
  var ps = ta.closest && ta.closest("#editorWin") ? editorScale() : 1;
  box.style.transform = ps === 1 ? "" : "scale(" + ps + ")";
  var html = picker.items.map(function(u, i){
    var thumb = u.media && u.type === "image"
      ? '<img src="' + u.media + '" alt="">'
      : '<span class="rv">' + icon(u.type) + '</span>';
    return '<button data-pick="' + u.id + '" class="' + (i === picker.hl ? "hl" : "") + '">' + thumb +
      '<span class="ptitle">' + esc(u.title) + '</span><span class="pmeta">' +
      (u.media ? (u.confirmed ? "已定版" : "未定版") : "空节点") + '</span></button>';
  }).join("");
  if (!picker.items.length) html = '<div class="none">画布上没有可引用的节点，先新建或上传一个。</div>';
  html += '<button data-pick="__upload" class="up">' + icon("upload") + '<span>上传图片/视频并引用</span></button>';
  box.innerHTML = html;
  box.style.display = "block";
  /* 按缩放后的视觉尺寸钳制位置，贴着输入框下方 */
  var bw = box.offsetWidth * ps, bh = box.offsetHeight * ps;
  box.style.left = Math.max(8, Math.min(rect.left, innerWidth - bw - 8)) + "px";
  box.style.top = Math.max(8, Math.min(rect.bottom + 6, innerHeight - bh - 8)) + "px";
  picker.open = true;
  picker.origin = { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
  if (!wasOpen) lgFlowIn(box, picker.origin); else lgScheduleRefresh();
  box.querySelectorAll("[data-pick]").forEach(function(b){
    b.addEventListener("mousedown", function(ev){
      ev.preventDefault();
      if (b.dataset.pick === "__upload"){
        uploadTargetNode = null;
        pickerUploadFor = n;
        document.getElementById("fileInput").click();
        closePicker();
      } else {
        insertRef(n, ta, b.dataset.pick);
      }
    });
  });
}
var pickerUploadFor = null;
function insertRef(n, ta, upId){
  snapshot();
  if (picker.fieldEl){
    /* 结构化框或自由框：删掉手打的 @片段，编号留在所属框 */
    var fieldEl = picker.fieldEl;
    ensurePrompt(n);
    var segs = serializePField(fieldEl);
    for (var si = segs.length - 1; si >= 0; si--){
      if (segs[si].t !== "text") break;
      var mm = segs[si].v.match(/@[^\s@]*$/);
      if (mm) segs[si].v = segs[si].v.slice(0, segs[si].v.length - mm[0].length).replace(/\s+$/, "");
      break;
    }
    segs = segs.filter(function(x){ return x.v !== ""; });
    n.refs.push(upId);
    var token = "@" + n.refs.length;
    segs.push({ t: "text", v: (segsText(segs) ? " " : "") + token + " " });
    if (fieldEl.hasAttribute("data-free")) n.free = segs;
    else promptStore(n)[fieldEl.dataset.pfield] = segs;
    syncPrompt(n);
    closePicker();
    renderAll(n.id); save(); focusPrompt(n);
    return;
  }
  if (addRef(n, upId)) renderAll(n.id);
  closePicker();
  save(); focusPrompt(n);
}
function pickerMove(d){
  if (!picker.items.length) return;
  picker.hl = (picker.hl + d + picker.items.length) % picker.items.length;
  var box = document.getElementById("atpicker");
  box.querySelectorAll("[data-pick]").forEach(function(b, i){
    b.classList.toggle("hl", i === picker.hl);
  });
}
function pickerChoose(){
  var n = nodeById(picker.nodeId);
  var el = n && nodeEls[n.id];
  var ta = picker.fieldEl || editorBody.querySelector("[data-free],[data-pfield]");
  if (n && ta && picker.items[picker.hl]) insertRef(n, ta, picker.items[picker.hl].id);
  else closePicker();
}
function closePicker(){
  var was = picker.open;
  picker.open = false;
  var box = document.getElementById("atpicker");
  if (was && box.style.display === "block")
    lgFlowOut(box, picker.origin, function(){ box.style.display = "none"; });
  else box.style.display = "none";
}

/* ============ 画布操作：平移 / 缩放 / 框选 / 双指 ============ */
var pointers = {};
var spaceDown = false;
document.addEventListener("keydown", function(e){
  if (e.code === "Space" && !/TEXTAREA|INPUT|SELECT/.test(document.activeElement.tagName)) spaceDown = true;
});
document.addEventListener("keyup", function(e){ if (e.code === "Space") spaceDown = false; });
var rightDragMoved = false;
canvasEl.addEventListener("pointerdown", function(e){
  if (e.target !== canvasEl && e.target !== worldEl && e.target !== edgesEl) return;
  pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
  closePicker();
  if (Object.keys(pointers).length === 2) return; /* 双指交给 pointermove */
  if (e.shiftKey){ startBoxSelect(e); return; }
  var pm = state.settings.panMode || "left";
  var canPan = pm === "left" ? (e.button === 0 || e.pointerType === "touch")
    : pm === "space" ? (spaceDown || e.pointerType === "touch")
    : pm === "middle" ? (e.button === 1 || e.pointerType === "touch")
    : (e.button === 2 || e.pointerType === "touch"); /* right: 拖动平移, 点击出菜单(阈值区分) */
  if (!canPan) return;
  if (e.button === 2) rightDragMoved = false;
  var sx = e.clientX, sy = e.clientY, vx = state.view.x, vy = state.view.y, moved = false;
  function mv(ev){
    if (Object.keys(pointers).length >= 2) return;
    var dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 3){ moved = true; if (e.button === 2) rightDragMoved = true; }
    state.view.x = vx + dx; state.view.y = vy + dy;
    applyView();
  }
  function up(){
    document.removeEventListener("pointermove", mv);
    document.removeEventListener("pointerup", up);
    if (!moved){ selected = {}; selectedEdge = null; renderAll(); }
    else save();
  }
  document.addEventListener("pointermove", mv);
  document.addEventListener("pointerup", up);
});
canvasEl.addEventListener("pointermove", function(e){
  if (!pointers[e.pointerId]) return;
  var ids = Object.keys(pointers);
  if (ids.length === 2){
    var other = pointers[ids[0] === String(e.pointerId) ? ids[1] : ids[0]];
    var prevDist = Math.hypot(pointers[e.pointerId].x - other.x, pointers[e.pointerId].y - other.y);
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var dist = Math.hypot(e.clientX - other.x, e.clientY - other.y);
    if (prevDist > 0) zoomAt((e.clientX + other.x)/2, (e.clientY + other.y)/2, dist / prevDist);
    return;
  }
  pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
});
["pointerup","pointercancel"].forEach(function(ev){
  canvasEl.addEventListener(ev, function(e){ delete pointers[e.pointerId]; });
});
canvasEl.addEventListener("dblclick", function(e){
  if (e.target !== canvasEl && e.target !== worldEl && e.target !== edgesEl) return;
  var act = state.settings.dblClick || "expand";
  if (act === "none") return;
  var w = screenToWorld(e.clientX, e.clientY);
  if (act === "image" || act === "video"){
    var n = createNode(act, w.x - nodeW()/2, w.y - 110);
    selected = {}; selected[n.id] = true; renderAll(); save(); focusPrompt(n);
  } else if (act === "fit") fitView();
});
canvasEl.addEventListener("wheel", function(e){
  e.preventDefault();
  var f = Math.pow(1.1, state.settings.zoomSens || 1); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? f : 1/f);
}, { passive: false });
function startBoxSelect(e){
  var box = document.getElementById("boxsel");
  var sx = e.clientX, sy = e.clientY;
  box.style.display = "block";
  function mv(ev){
    var x = Math.min(sx, ev.clientX), y = Math.min(sy, ev.clientY);
    box.style.left = x + "px"; box.style.top = y + "px";
    box.style.width = Math.abs(ev.clientX - sx) + "px";
    box.style.height = Math.abs(ev.clientY - sy) + "px";
  }
  function up(ev){
    document.removeEventListener("pointermove", mv);
    document.removeEventListener("pointerup", up);
    box.style.display = "none";
    var a = screenToWorld(Math.min(sx, ev.clientX), Math.min(sy, ev.clientY));
    var b = screenToWorld(Math.max(sx, ev.clientX), Math.max(sy, ev.clientY));
    selected = {};
    layerNodes().forEach(function(n){
      if (n.x + nodeW() > a.x && n.x < b.x && n.y + 200 > a.y && n.y < b.y) selected[n.id] = true;
    });
    renderAll();
  }
  document.addEventListener("pointermove", mv);
  document.addEventListener("pointerup", up);
}
document.addEventListener("keydown", function(e){
  var t = e.target;
  var typing = t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT" || t.isContentEditable);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing){
    e.preventDefault(); undo(); return;
  }
  if (typing) return;
  if (e.key === (state.settings.hotkeys && state.settings.hotkeys.del || "Delete") || e.key === "Backspace"){
    if (state.settings.deleteConfirm && Object.keys(selected).length && !selectedEdge){
      var dids = Object.keys(selected);
      showConfirm("删除选中的 " + dids.length + " 个节点？", "删除", function(){ deleteNodes(dids); });
      return;
    }
    if (selectedEdge){
      snapshot();
      var down = nodeById(selectedEdge.to);
      if (down) removeRef(down, selectedEdge.from);
      selectedEdge = null; renderAll(); save();
      toast("已断开连线");
    } else {
      var ids = Object.keys(selected);
      if (ids.length) deleteNodes(ids);
    }
  }
  if (e.key === "Enter"){
    var ids2 = Object.keys(selected);
    if (ids2.length === 1){
      var n = nodeById(ids2[0]);
      if (n && n.type !== "group") toggleEditor(n);
    }
  }
  if (e.key === "Escape"){
    closeEditor();
    closePicker();
    closePopMenu();
    closeSettings();
    togglePanel("agentPanel", false);
    togglePanel("logPanel", false);
  }
  if (e.key === "F2"){
    var wf = activeWorkflow();
    var tabs = document.querySelectorAll(".wftab");
    var idx = state.workflows.indexOf(wf);
    if (wf && tabs[idx]){ e.preventDefault(); renameWorkflow(wf, tabs[idx]); }
  }
});

/* ============ 上传 ============ */
function fileToDataUrl(file){
  return new Promise(function(res, rej){
    var r = new FileReader();
    r.onload = function(){ res(r.result); };
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}
function shrinkImage(dataUrl){
  /* 大图压到最长边 2048，省本地存储；小图原样保留 */
  return new Promise(function(res){
    var img = new Image();
    img.onload = function(){
      var max = Math.max(img.width, img.height);
      if (max <= 2048 && dataUrl.length < 2500000){ res(dataUrl); return; }
      var s = Math.min(1, 2048 / max);
      var c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      res(c.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = function(){ res(dataUrl); };
    img.src = dataUrl;
  });
}
function handleFiles(files, atWorld){
  var list = Array.prototype.slice.call(files || []);
  if (!list.length) return;
  var target = uploadTargetNode; uploadTargetNode = null;
  var refFor = pickerUploadFor; pickerUploadFor = null;
  var base = atWorld || viewCenterWorld();
  var chain = Promise.resolve();
  var created = [];
  list.forEach(function(file, i){
    chain = chain.then(function(){
      var isImg = file.type.indexOf("image/") === 0;
      var isVid = file.type.indexOf("video/") === 0;
      if (!isImg && !isVid){ toast("不支持的文件：" + file.name + "（只收图片和视频）", true); return; }
      if (isVid && file.size > 40 * 1024 * 1024){
        toast("视频「" + file.name + "」超过 40MB，浏览器本地存不下这么大，已跳过。", true); return;
      }
      return fileToDataUrl(file).then(function(url){
        return isImg ? shrinkImage(url) : url;
      }).then(function(url){
        var n;
        if (target && i === 0 && target.type === (isImg ? "image" : "video")){
          n = target;
        } else {
          var spot = findFreeSpot(base.x - 132 + i * 30, base.y - 130 + i * 30);
          n = createNode(isImg ? "image" : "video", spot.x, spot.y);
        }
        n.media = url; n.confirmed = true; n.status = "done"; n.error = ""; n.warn = "";
        if (file.name) n.title = file.name.replace(/\.[^.]+$/, "").slice(0, 24) || n.title;
        created.push(n);
        if (refFor && refFor.id !== n.id) addRef(refFor, n.id);
        if (agentUploadPending) agentRefsAdd(n);
        logEvent("info", "上传", "上传" + (isImg ? "图片" : "视频") + "「" + n.title + "」");
        return detectMediaRatio(n).then(function(){ renderAll(); save(); });
      }).catch(function(){
        toast("读取文件失败：" + file.name, true);
      });
    });
  });
  chain.then(function(){
    agentUploadPending = false;
    if (created.length){
      selected = {}; selected[created[created.length-1].id] = true;
      renderAll(); save();
      toast("已上传 " + created.length + " 个文件并自动定版");
    }
  });
}
document.getElementById("fileInput").addEventListener("change", function(e){
  handleFiles(e.target.files, pendingUploadAt || undefined);
  pendingUploadAt = null;
  e.target.value = "";
});
canvasEl.addEventListener("dragover", function(e){ e.preventDefault(); });
canvasEl.addEventListener("drop", function(e){
  e.preventDefault();
  if (e.dataTransfer && e.dataTransfer.files.length){
    handleFiles(e.dataTransfer.files, screenToWorld(e.clientX, e.clientY));
  }
});
document.addEventListener("paste", function(e){
  var t = e.target;
  if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT")) return;
  var files = e.clipboardData && e.clipboardData.files;
  if (files && files.length) handleFiles(files);
});
/* ============ 本地保存目录（File System Access API）============
   设置→数据可选一个本地目录：生成结果落盘、节点下载、导出项目/日志
   优先写入该目录（重名自动加序号不覆盖）；句柄存 IndexedDB 刷新保留，
   权限失效时提示重新授权。不支持的浏览器回退浏览器默认下载。 */
var saveDirHandle = null, saveDirName = "";
function saveDirSupported(){ return typeof window.showDirectoryPicker === "function"; }
function idbOpen(){
  return new Promise(function(res, rej){
    var rq = indexedDB.open("nodeflow-save-dir", 1);
    rq.onupgradeneeded = function(){ rq.result.createObjectStore("kv"); };
    rq.onsuccess = function(){ res(rq.result); };
    rq.onerror = function(){ rej(rq.error); };
  });
}
function idbSet(key, val){
  return idbOpen().then(function(db){
    return new Promise(function(res, rej){
      var tx = db.transaction("kv", "readwrite");
      if (val == null) tx.objectStore("kv").delete(key);
      else tx.objectStore("kv").put(val, key);
      tx.oncomplete = function(){ db.close(); res(); };
      tx.onerror = function(){ db.close(); rej(tx.error); };
    });
  });
}
function idbGet(key){
  return idbOpen().then(function(db){
    return new Promise(function(res, rej){
      var rq = db.transaction("kv", "readonly").objectStore("kv").get(key);
      rq.onsuccess = function(){ db.close(); res(rq.result || null); };
      rq.onerror = function(){ db.close(); rej(rq.error); };
    });
  });
}
function updateSaveDirUI(perm){
  var info = document.getElementById("saveDirInfo");
  var pick = document.getElementById("btnPickSaveDir");
  var clear = document.getElementById("btnClearSaveDir");
  if (!info) return;
  if (!saveDirSupported()){
    info.textContent = "当前浏览器不支持选目录（需 Chrome/Edge），保存走浏览器默认下载";
    if (pick) pick.disabled = true;
    if (clear) clear.hidden = true;
    return;
  }
  if (pick) pick.disabled = false;
  if (saveDirHandle){
    info.textContent = "当前目录：" + saveDirName +
      (perm && perm !== "granted" ? "（权限已失效，点「重新授权」）" : "，生成结果/下载/导出优先存这里");
    if (pick) pick.textContent = perm && perm !== "granted" ? "重新授权" : "更换目录";
    if (clear) clear.hidden = false;
  } else {
    info.textContent = "未选择，生成结果和下载走浏览器默认下载";
    if (pick) pick.textContent = "选择目录";
    if (clear) clear.hidden = true;
  }
}
function restoreSaveDir(){
  if (!saveDirSupported() || typeof indexedDB === "undefined"){ updateSaveDirUI(); return; }
  idbGet("dir").then(function(h){
    if (h){ saveDirHandle = h; saveDirName = h.name || ""; }
    if (h && h.queryPermission)
      return h.queryPermission({ mode: "readwrite" }).then(function(p){ updateSaveDirUI(p); });
    updateSaveDirUI();
  }).catch(function(){ updateSaveDirUI(); });
}
function pickSaveDir(){
  if (!saveDirSupported()){
    toast("当前浏览器不支持选目录，请用 Chrome/Edge 打开；保存先走浏览器默认下载", true);
    return;
  }
  /* 权限失效时先对原目录重新授权，授权成功不用重选 */
  if (saveDirHandle && saveDirHandle.requestPermission){
    saveDirHandle.requestPermission({ mode: "readwrite" }).then(function(p){
      if (p === "granted"){
        updateSaveDirUI(p);
        toast("已重新授权保存目录「" + saveDirName + "」");
      } else chooseSaveDir();
    }).catch(function(){ chooseSaveDir(); });
    return;
  }
  chooseSaveDir();
}
function chooseSaveDir(){
  window.showDirectoryPicker({ mode: "readwrite" }).then(function(h){
    saveDirHandle = h; saveDirName = h.name || "";
    return idbSet("dir", h).catch(function(){});
  }).then(function(){
    updateSaveDirUI("granted");
    logEvent("info", "数据", "本地保存目录已设为「" + saveDirName + "」");
    toast("保存目录已设为「" + saveDirName + "」，生成结果/下载/导出优先存这里");
  }).catch(function(e){
    if (e && e.name === "AbortError") return;
    toast("选择目录失败：" + (e && e.message ? e.message : e), true);
  });
}
function clearSaveDir(){
  saveDirHandle = null; saveDirName = "";
  idbSet("dir", null).catch(function(){});
  updateSaveDirUI();
  logEvent("info", "数据", "本地保存目录已清除，恢复浏览器默认下载");
  toast("已清除保存目录，恢复浏览器默认下载");
}
/* 确保目录可写。fromGesture=false（生成完成自动落盘）时不弹授权框，
   权限不在就返回 false 交给调用方提示，避免无手势请求被浏览器拒绝。 */
function ensureSaveDirWritable(fromGesture){
  if (!saveDirHandle) return Promise.resolve(false);
  if (!saveDirHandle.queryPermission) return Promise.resolve(true);
  return saveDirHandle.queryPermission({ mode: "readwrite" }).then(function(p){
    if (p === "granted") return true;
    if (!fromGesture || !saveDirHandle.requestPermission) return false;
    return saveDirHandle.requestPermission({ mode: "readwrite" })
      .then(function(p2){ return p2 === "granted"; });
  }).catch(function(){ return false; });
}
function uniqueFileInDir(dir, name){
  var dot = name.lastIndexOf(".");
  var stem = dot > 0 ? name.slice(0, dot) : name;
  var ext = dot > 0 ? name.slice(dot) : "";
  function tryName(candidate, i){
    return dir.getFileHandle(candidate, { create: false }).then(function(){
      return tryName(stem + " (" + (i + 1) + ")" + ext, i + 1);
    }, function(){ return candidate; });
  }
  return tryName(name, 0);
}
function writeBlobToSaveDir(blob, name){
  return uniqueFileInDir(saveDirHandle, name).then(function(finalName){
    return saveDirHandle.getFileHandle(finalName, { create: true }).then(function(fh){
      return fh.createWritable().then(function(w){
        return w.write(blob).then(function(){ return w.close(); });
      });
    }).then(function(){ return finalName; });
  });
}
/* 统一保存入口：有目录且可写就写目录，否则回退浏览器下载。
   返回 Promise<{where:"dir"|"download", name}> */
function saveBlob(blob, name, fromGesture){
  if (!saveDirHandle){
    downloadBlob(blob, name);
    return Promise.resolve({ where: "download", name: name });
  }
  return ensureSaveDirWritable(fromGesture !== false).then(function(ok){
    if (!ok){
      updateSaveDirUI("prompt");
      toast("保存目录权限已失效，这次先走浏览器下载；去设置→数据点「重新授权」", true);
      downloadBlob(blob, name);
      return { where: "download", name: name };
    }
    return writeBlobToSaveDir(blob, name).then(function(finalName){
      logEvent("info", "数据", "已保存到本地目录「" + saveDirName + "」：" + finalName);
      return { where: "dir", name: finalName };
    }).catch(function(e){
      toast("写入保存目录失败（" + (e && e.message ? e.message : e) + "），改走浏览器下载", true);
      downloadBlob(blob, name);
      return { where: "download", name: name };
    });
  });
}
function mediaFileName(n){
  var tpl = state.settings.downloadTemplate || "{title}-{date}";
  var d = new Date(), p2 = function(x){ return (x<10?"0":"")+x; };
  var name = tpl.replace(/\{title\}/g, n.title).replace(/\{type\}/g, n.type)
    .replace(/\{date\}/g, d.getFullYear()+p2(d.getMonth()+1)+p2(d.getDate())+"-"+p2(d.getHours())+p2(d.getMinutes()))
    .replace(/\{id\}/g, n.id).replace(/[\\/:*?"<>|]/g, "_");
  return name + (n.type === "image" ? ".png" : ".mp4");
}
function dataUrlToBlob(u){
  var parts = String(u).split(",");
  var mime = (parts[0].match(/data:([^;]+)/) || [])[1] || "application/octet-stream";
  var bin = atob(parts[1] || "");
  var arr = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
/* 生成结果自动落盘到保存目录（没设目录则什么都不做，媒体仍在节点里） */
function autoSaveGenerated(n){
  if (!saveDirHandle || !n.media) return Promise.resolve();
  var blob;
  try {
    blob = String(n.media).indexOf("data:") === 0 ? dataUrlToBlob(n.media) : null;
  } catch(e){ blob = null; }
  var getBlob = blob ? Promise.resolve(blob)
    : fetch(mediaProxyUrl(n.media) || n.media).then(function(r){
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.blob();
      });
  return ensureSaveDirWritable(false).then(function(ok){
    if (!ok){
      updateSaveDirUI("prompt");
      toast("「" + n.title + "」生成好了，但保存目录权限已失效没自动落盘；去设置→数据重新授权后点节点下载", true);
      return;
    }
    return getBlob.then(function(b){
      return writeBlobToSaveDir(b, mediaFileName(n));
    }).then(function(finalName){
      logEvent("info", "数据", "生成结果已保存到本地目录「" + saveDirName + "」：" + finalName);
      toast("「" + n.title + "」已保存到「" + saveDirName + "/" + finalName + "」");
    });
  }).catch(function(e){
    toast("生成结果写入保存目录失败：" + (e && e.message ? e.message : e) + "，媒体仍在节点里，可点下载", true);
  });
}
function downloadMedia(n){
  if (!n.media) return;
  var name = mediaFileName(n);
  if (String(n.media).indexOf("data:") === 0){
    saveBlob(dataUrlToBlob(n.media), name).then(function(r){
      if (r.where === "dir") toast("已保存到「" + saveDirName + "/" + r.name + "」");
    });
    return;
  }
  var via = mediaProxyUrl(n.media);
  fetch(via || n.media).then(function(r){
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.blob();
  }).then(function(blob){
    return saveBlob(blob, name);
  }).then(function(r){
    if (r.where === "dir") toast("已保存到「" + saveDirName + "/" + r.name + "」");
  }).catch(function(){
    if (saveDirHandle) toast("下载媒体失败，临时链接可能已过期", true);
    else window.open(n.media, "_blank");
  });
}
function downloadBlob(blob, name){
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
}

/* ============ 多厂商 API 适配层 ============
   火山只是预设之一。统一内部接口：
   submitVideo/submitImage(prompt, refs, ratio, duration, resolution, audio) -> {taskId} 或同步结果
   poll(taskId) -> {status: running|succeeded|failed, url, error}
   厂商差异（鉴权、字段、轮询路径、结果字段、首尾帧支持）在适配器里吸收。 */
var PROVIDERS = {
  video: {
    ark:     { label: "火山方舟 Seedance", base: "https://ark.cn-beijing.volces.com/api/v3",
               model: "doubao-seedance-2-0-mini-260615", caps: { first:1, last:1, refImg:1, refVid:1, audio:1 },
               models: [
                 { id:"doubao-seedance-2-0-mini-260615", label:"Seedance 2.0 mini（便宜试片）", price:0.23, res:"480p", warn:"需预留金开通" },
                 { id:"doubao-seedance-2-0-fast-260128", label:"Seedance 2.0 fast", res:"480p", warn:"需预留金开通" },
                 { id:"doubao-seedance-2-0-260128", label:"Seedance 2.0", res:"720p", warn:"需预留金开通" },
                 { id:"doubao-seedance-1-0-pro-fast-251015", label:"Seedance 1.0 pro fast", res:"720p", warn:"即将下线，已开通可先用" },
                 { id:"doubao-seedance-1-0-pro-250528", label:"Seedance 1.0 pro", res:"720p", warn:"即将下线" },
                 { id:"doubao-seedance-1-5-pro-251215", label:"Seedance 1.5 pro", res:"720p", warn:"需在方舟开通" },
                 { id:"doubao-seedance-2-6-flash-261215", label:"Seedance 2.6 Flash", price:0.60, res:"720p", warn:"需预留金开通" },
                 { id:"doubao-seedance-2-6-261215", label:"Seedance 2.6 主力", price:1.51, res:"720p", warn:"需预留金开通" }
               ],
               note: "方舟控制台开通模型后填 API Key。首尾帧/参考图/参考视频都支持。" },
    kling:   { label: "可灵 Kling", base: "https://api.klingai.com", model: "kling-v2-1",
               models: [
                 { id:"kling-v1", label:"Kling v1", res:"720p" },
                 { id:"kling-v1-6", label:"Kling v1.6", res:"1080p" },
                 { id:"kling-v2-master", label:"Kling v2 Master", res:"1080p" },
                 { id:"kling-v2-1", label:"Kling v2.1", res:"1080p" },
                 { id:"kling-v2-1-master", label:"Kling v2.1 Master", res:"1080p" },
                 { id:"kling-v2-5-turbo", label:"Kling v2.5 Turbo", res:"1080p" },
                 { id:"kling-v2-6", label:"Kling v2.6", res:"1080p" }
               ],
               caps: { first:1, last:1, refImg:0, refVid:0, audio:0 }, auth: "jwt",
               note: "可灵开放平台填 AccessKey + SecretKey，本工具在本地签 JWT。时长只支持 5/10 秒；不支持参考视频。" },
    wan:     { label: "阿里百炼万相 Wan", base: "https://dashscope.aliyuncs.com/api/v1",
               model: "wan2.7-t2v", caps: { first:1, last:0, refImg:1, refVid:0, audio:0 },
               models: [
                 { id:"wan2.7-t2v", label:"万相 2.7 文生视频", res:"720p", warn:"需在百炼开通" },
                 { id:"wan2.6-t2v", label:"万相 2.6 文生视频", res:"720p" },
                 { id:"wan2.5-t2v-preview", label:"万相 2.5 文生视频", res:"720p" },
                 { id:"wan2.2-t2v-plus", label:"万相 2.2 文生视频 Plus", res:"720p" },
                 { id:"wan2.6-i2v", label:"万相 2.6 图生视频", res:"720p" },
                 { id:"wan2.5-i2v-preview", label:"万相 2.5 图生视频", res:"720p" }
               ],
               note: "百炼 API Key；北京地域可用业务空间专属域名替换 Base。图生视频请把模型改成对应的 i2v 模型。参考图需公网 URL，本地图可能被拒。" },
    runway:  { label: "Runway", base: "https://api.dev.runwayml.com/v1", model: "gen4_turbo",
               models: [
                 { id:"gen4_turbo", label:"Gen-4 Turbo", res:"720p" },
                 { id:"gen4_aleph", label:"Gen-4 Aleph", res:"720p" },
                 { id:"gen3a_turbo", label:"Gen-3 Alpha Turbo", res:"720p" }
               ],
               caps: { first:1, last:0, refImg:0, refVid:0, audio:0 },
               note: "Runway Dev API Key。只支持文生/单图首帧，不支持尾帧与参考视频；时长 2-10 秒。" },
    luma:    { label: "Luma Dream Machine", base: "https://api.lumalabs.ai/dream-machine/v1",
               model: "ray-2", caps: { first:1, last:1, refImg:0, refVid:0, audio:0 },
               models: [
                 { id:"ray-2", label:"Ray 2", res:"720p" },
                 { id:"ray-flash-2", label:"Ray Flash 2", res:"720p" },
                 { id:"ray-1-6", label:"Ray 1.6", res:"720p" }
               ],
               note: "Luma API Key。首尾帧用 keyframes；参考图需公网 URL。" },
    pika:    { label: "Pika", base: "https://api.dev.pika.art/v1", model: "pika-2.5",
               models: [
                 { id:"pika-2.5", label:"Pika 2.5", res:"720p" },
                 { id:"pika-2.2", label:"Pika 2.2", res:"720p" },
                 { id:"pika-2.1", label:"Pika 2.1", res:"720p" }
               ],
               caps: { first:1, last:0, refImg:0, refVid:0, audio:0 }, auth: "x-api-key",
               note: "Pika API Key（X-API-Key 头）。图生视频端点按官方文生端点同构推定，待实测；参考图需公网 URL。" },
    minimax: { label: "MiniMax 海螺", base: "https://api.minimaxi.com", model: "MiniMax-Hailuo-2.3",
               models: [
                 { id:"MiniMax-Hailuo-2.3", label:"Hailuo 2.3", res:"720p" },
                 { id:"MiniMax-Hailuo-02", label:"Hailuo 02（首尾帧）", res:"720p" },
                 { id:"T2V-01-Director", label:"T2V-01 Director", res:"720p" },
                 { id:"I2V-01-Director", label:"I2V-01 Director", res:"720p" }
               ],
               caps: { first:1, last:1, refImg:0, refVid:0, audio:0 },
               note: "MiniMax 开放平台 API Key。首尾帧需换 Hailuo-02 模型；时长 6/10 秒。" },
    openai:  { label: "OpenAI 兼容视频", base: "https://api.openai.com/v1", model: "sora-2",
               models: [
                 { id:"sora-2", label:"Sora 2", res:"720p", warn:"以服务商开通为准" },
                 { id:"sora-2-pro", label:"Sora 2 Pro", res:"1080p", warn:"以服务商开通为准" }
               ],
               caps: { first:1, last:0, refImg:0, refVid:0, audio:0 },
               note: "OpenAI 兼容的 /videos 接口（各家实现不一，以服务商文档为准，可用额外参数 JSON 补字段）。" },
    custom:  { label: "完全自定义模板", base: "", model: "",
               caps: { first:1, last:1, refImg:1, refVid:1, audio:1 }, auth: "custom",
               note: "填提交/轮询 URL 与请求体模板，占位符 {{prompt}} {{model}} {{ratio}} {{duration}} {{resolution}} {{firstFrame}} {{lastFrame}} {{negative}} {{seed}}。" }
  },
  image: {
    ark:    { label: "火山方舟 Seedream", base: "https://ark.cn-beijing.volces.com/api/v3",
              model: "doubao-seedream-5-5-261028", caps: { refImg:1 },
              models: [
                { id:"doubao-seedream-5-5-261028", label:"Seedream 5.5", warn:"需在方舟开通" },
                { id:"doubao-seedream-5-0-pro-260628", label:"Seedream 5.0 Pro", warn:"需在方舟开通" },
                { id:"doubao-seedream-5-0-flash-260915", label:"Seedream 5.0 Flash（便宜）", warn:"需在方舟开通" },
                { id:"doubao-seedream-4-0-20260415", label:"Seedream 4.0", warn:"需在方舟开通" }
              ],
              note: "方舟控制台开通后填 API Key，支持多参考图。" },
    wan:    { label: "阿里百炼万相图片", base: "https://dashscope.aliyuncs.com/api/v1",
              model: "wanx-v1", caps: { refImg:1 },
              models: [
                { id:"wan2.5-t2i-preview", label:"万相 2.5 文生图" },
                { id:"wanx2.1-t2i-turbo", label:"万相 2.1 文生图 Turbo" },
                { id:"wanx2.1-t2i-plus", label:"万相 2.1 文生图 Plus" },
                { id:"wanx-v1", label:"万相 v1" },
                { id:"wan2.5-i2i-preview", label:"万相 2.5 图像编辑" }
              ],
              note: "百炼 API Key。参考图需公网 URL；编辑模型请改模型 ID（如 wan2.5-i2i-preview）。" },
    openai: { label: "OpenAI 兼容图片", base: "https://api.openai.com/v1", model: "gpt-image-1",
              models: [
                { id:"gpt-image-1", label:"GPT Image 1" },
                { id:"gpt-image-1-mini", label:"GPT Image 1 mini" },
                { id:"dall-e-3", label:"DALL·E 3" }
              ],
              caps: { refImg:0 }, note: "OpenAI 兼容 /images/generations。参考图走 image 字段，各家支持不一。" },
    custom: { label: "完全自定义模板", base: "", model: "", caps: { refImg:1 }, auth: "custom",
              note: "填提交 URL 与请求体模板；同步返回填结果路径，异步再填轮询 URL。" }
  },
  text: {
    ark:    { label: "火山方舟", base: "https://ark.cn-beijing.volces.com/api/v3",
              model: "doubao-seed-2-0-mini", caps: {}, note: "Agent 理解指令用。",
              models: [
                { id:"doubao-seed-2-0-mini", label:"Doubao Seed 2.0 mini", warn:"需在方舟开通" },
                { id:"doubao-seed-1-8-251228", label:"Doubao Seed 1.8", warn:"需在方舟开通" }
              ] },
    deepseek: { label: "DeepSeek", base: "https://api.deepseek.com", model: "deepseek-chat",
              models: [
                { id:"deepseek-chat", label:"DeepSeek Chat（快，日常指令）" },
                { id:"deepseek-reasoner", label:"DeepSeek Reasoner（推理，慢一些）" }
              ],
              caps: {}, note: "Agent 理解指令用，OpenAI 兼容 /chat/completions。填 DeepSeek 开放平台的 API Key（与图片/视频厂商的 Key 分开存）；经本地代理打开时自动走 /deepseek 代理补跨域头。" },
    openai: { label: "OpenAI 兼容", base: "https://api.openai.com/v1", model: "gpt-4o-mini",
              models: [
                { id:"gpt-4o-mini", label:"GPT-4o mini" },
                { id:"gpt-4o", label:"GPT-4o" },
                { id:"gpt-4.1-mini", label:"GPT-4.1 mini" }
              ],
              caps: {}, note: "任意 OpenAI 兼容 /chat/completions 服务。" },
    custom: { label: "完全自定义模板", base: "", model: "", caps: {}, auth: "custom",
              note: "填提交 URL 与请求体模板，占位符 {{model}} {{system}} {{user}} {{temperature}}。" }
  }
};
function defaultProviderCfg(kind, id){
  var p = PROVIDERS[kind][id];
  return { base: p.base, key: "", ak: "", sk: "", model: p.model, price: 0,
    extra: "", headers: "", submitUrl: "", pollUrl: "", bodyTemplate: "",
    taskIdPath: "id", statusPath: "status", resultPath: "url",
    successValues: "succeeded,completed,success,SUCCEEDED,Success" };
}
function normalizeSettings(raw){
  var s = state.settings;
  s.providerActive = Object.assign({ video:"ark", image:"ark", text:"ark" }, s.providerActive || {});
  s.providerCfg = s.providerCfg || {};
  ["video","image","text"].forEach(function(kind){
    s.providerCfg[kind] = s.providerCfg[kind] || {};
    Object.keys(PROVIDERS[kind]).forEach(function(id){
      s.providerCfg[kind][id] = Object.assign(defaultProviderCfg(kind, id), s.providerCfg[kind][id] || {});
    });
    if (!PROVIDERS[kind][s.providerActive[kind]]) s.providerActive[kind] = "ark";
  });
  /* 旧版单厂商字段迁移进火山预设；之后以 providerCfg 为准并回写旧字段兼容 */
  var legacy = raw || {};
  if (!legacy.providerCfg){
    ["video","image","text"].forEach(function(kind){
      var c = s.providerCfg[kind].ark;
      if (legacy.base) c.base = legacy.base;
      if (legacy.key) c.key = legacy.key;
    });
    if (legacy.vidModel) s.providerCfg.video.ark.model = legacy.vidModel;
    if (legacy.imgModel) s.providerCfg.image.ark.model = legacy.imgModel;
    if (legacy.textModel) s.providerCfg.text.ark.model = legacy.textModel;
  }
  s.hotkeys = Object.assign({}, DEFAULT_SETTINGS.hotkeys, s.hotkeys || {});
  ["video","image","text"].forEach(function(kind){
    var c = s.providerCfg[kind].ark;
    if (c) c.base = normalizeBaseUrl("ark", c.base);
  });
  if (s.providerCfg.text.deepseek)
    s.providerCfg.text.deepseek.base =
      normalizeBaseUrl("deepseek", s.providerCfg.text.deepseek.base);
  /* 旧底部导航动效（01/04/10）已撤：统一 iPhone 液态玻璃透镜 + 长按拖动 */
  delete s.navFx; delete s.segFx;
  if (!s.premiumUiV1){
    if (!s.accent || s.accent.toLowerCase() === "#e8933a") s.accent = "#8fb0d8";
    s.premiumUiV1 = true;
  }
  /* 性能：玻璃默认改流畅（一次性迁移，之后用户在设置里切完整不再被改回） */
  if (!s.glassSmoothV1){ s.glassMode = "smooth"; s.glassSmoothV1 = true; }
  if (!s.modelAvailability || typeof s.modelAvailability !== "object") s.modelAvailability = {};
  if (!Array.isArray(s.modelPresets)) s.modelPresets = [
    { name: "学习 Seedance 2.0 mini", kind: "video", model: "doubao-seedance-2-0-mini-260615", price: 0.23 },
    { name: "定版 Seedance 2.6 Flash", kind: "video", model: "doubao-seedance-2-6-flash-261215", price: 0.60 },
    { name: "可灵 v2.1", kind: "video", model: "kling-v2-1", price: 0 },
    { name: "万相 wan2.7-t2v", kind: "video", model: "wan2.7-t2v", price: 0 }
  ];
  syncLegacyFromProviders();
}
function syncLegacyFromProviders(){
  var s = state.settings;
  if (!s.providerCfg) return;
  var v = s.providerCfg.video.ark, i = s.providerCfg.image.ark, t = s.providerCfg.text.ark;
  s.base = v.base; s.key = v.key; s.vidModel = v.model; s.imgModel = i.model; s.textModel = t.model;
}
function providerIdFor(kind, n){
  var id = (n && n.provider) || state.settings.providerActive[kind] || "ark";
  return PROVIDERS[kind][id] ? id : "ark";
}
function providerCfgFor(kind, n){
  var id = providerIdFor(kind, n);
  var cfg = Object.assign({}, state.settings.providerCfg[kind][id]);
  cfg._id = id; cfg._kind = kind;
  if (n && n.modelOverride) cfg.model = n.modelOverride;
  return cfg;
}
function providerLabel(kind, n){
  var cfg = providerCfgFor(kind, n);
  return PROVIDERS[kind][cfg._id].label + " · " + cfg.model;
}
function providerModels(kind, id){
  var p = PROVIDERS[kind] && PROVIDERS[kind][id];
  return (p && p.models) || [];
}
function modelOptionLabel(m){
  return m.label + (m.price ? " · ¥" + m.price + "/秒" : "") +
    (m.warn ? "（" + m.warn + "）" : "");
}
function findProviderModel(kind, id, modelId){
  var list = providerModels(kind, id);
  for (var i = 0; i < list.length; i++) if (list[i].id === modelId) return list[i];
  return null;
}
/* ===== 能用模型检测：用 Key 请求厂商模型列表，只把能真正调用的放进选项 =====
   方舟 GET /api/v3/models 返回「全部可见模型」，列出≠已开通（官方文档口径）。
   判定依据（按优先级）：
   1) 响应行 api_supported 里对应 API 的启用状态：启用=能用，未启用=不能用；
   2) status 生命周期：Published/Retiring 可调用，其他状态不能用；
   3) api_supported 结构识别不了时，用无费用探针兜底：故意无效参数请求，
      报 ModelNotOpen/未开通=不能用，报其他参数错误=已开通（参数在开通校验之后被拒），
      探针参数故意不合法，绝不真生成、绝不扣费；
   4) 非方舟厂商（OpenAI 兼容/万相）列表接口通常只回可用模型，无 api_supported 时按列出=能用。
   缓存 v2：{v:2, ids:[能用 id], allIds:[全部可见 id], labels:{id:名称}, at, method}，不含 Key。
   旧版缓存（只按列出标记）口径是错的，直接作废、要求重新检测。
   file:// 直连会被 CORS 拦，经本地代理（localhost）打开时 cfgBase 自动走 /ark 代理可读响应。 */
function availKey(kind, id){ return kind + ":" + id; }
function getAvailability(kind, id){
  var a = state.settings.modelAvailability || {};
  var e = a[availKey(kind, id)] || null;
  return (e && e.v === 2 && Array.isArray(e.ids)) ? e : null;
}
function normalizeModelId(id){
  var v = String(id || "").trim().toLowerCase().replace(/[._\s]+/g, "-");
  v = v.replace(/-(20\d{6}|\d{6})$/, ""); /* 去日期后缀：seedream-4-0-20260415 → seedream-4-0 */
  return v;
}
function modelOpened(kind, id, modelId){
  var entry = getAvailability(kind, id);
  if (!entry) return null; /* 未检测（或旧缓存作废） */
  var want = normalizeModelId(modelId);
  if (entry.ids.some(function(x){ return normalizeModelId(x) === want; })) return true;
  return false; /* 检测过且不在能用名单里 = 不能用（包括根本没列出的） */
}
function detectedExtraModels(kind, id){
  var entry = getAvailability(kind, id);
  if (!entry) return [];
  var catalog = providerModels(kind, id).map(function(m){ return normalizeModelId(m.id); });
  return entry.ids.filter(function(x){
    var n = normalizeModelId(x);
    if (catalog.indexOf(n) >= 0) return false;
    if (id === "ark" && kind === "video") return n.indexOf("seedance") >= 0;
    if (id === "ark" && kind === "image") return n.indexOf("seedream") >= 0;
    if (id === "ark" && kind === "text")
      return n.indexOf("seedance") < 0 && n.indexOf("seedream") < 0 &&
             n.indexOf("embedding") < 0;
    return true;
  }).map(function(x){
    return { id: x, label: (entry.labels && entry.labels[x]) || x, detected: true };
  });
}
function usableModelList(kind, id){
  return providerModels(kind, id).concat(detectedExtraModels(kind, id))
    .filter(function(m){ return modelOpened(kind, id, m.id) === true; });
}
function modelOptLabel2(kind, id, m){
  var opened = modelOpened(kind, id, m.id);
  var label = m.label + (m.price ? " · ¥" + m.price + "/秒" : "");
  if (opened === true) label += " ✓ 能用";
  else if (opened === false) label += "（未开通，不能用）";
  else if (m.warn) label += "（" + m.warn + "）";
  return label;
}
/* 模型下拉选项：检测过且未开「显示全部」时只放能用的（+调用方追加的自定义），
   未开通的不出现、也不保留灰显行；开「显示全部」才灰显列出。未检测时全部列出。 */
function modelSelectOptions(kind, id, currentId){
  var entry = getAvailability(kind, id);
  var showAll = !entry || state.settings.modelShowAll;
  var items = providerModels(kind, id).concat(detectedExtraModels(kind, id));
  return items.filter(function(m){
    if (showAll) return true;
    return modelOpened(kind, id, m.id) === true;
  }).map(function(m){
    var opened = modelOpened(kind, id, m.id);
    return '<option value="' + esc(m.id) + '"' + (m.id === currentId ? " selected" : "") +
      (opened === false ? " disabled" : "") + '>' +
      esc(modelOptLabel2(kind, id, m)) + '</option>';
  }).join("");
}
function recommendedOpenedModel(kind, id, currentId){
  if (modelOpened(kind, id, currentId) !== false) return null;
  var usable = usableModelList(kind, id);
  return usable.length ? usable[0] : null;
}
/* —— api_supported 解析：结构不确定，兼容多种形状，识别不了返回 null 交探针 —— */
function apiEnabledValue(v){
  if (v === true) return true;
  if (v === false) return false;
  if (typeof v === "string"){
    var s = v.toLowerCase();
    if (/(^|[^a-z])(enabled|available|active|on|true|opened|activated)([^a-z]|$)/.test(s)) return true;
    if (/(disabled|unavailable|inactive|off|false|not.?open|unactivated)/.test(s)) return false;
    return null;
  }
  if (v && typeof v === "object"){
    var keys = ["enabled", "enable", "available", "active", "activated", "opened",
                "status", "state", "is_enabled", "isEnabled"];
    for (var i = 0; i < keys.length; i++)
      if (keys[i] in v){
        var r = apiEnabledValue(v[keys[i]]);
        if (r !== null) return r;
      }
  }
  return null;
}
function relevantApiKey(kind, key){
  var k = String(key).toLowerCase().replace(/[^a-z]/g, "");
  if (kind === "video") return k.indexOf("content") >= 0 || k.indexOf("video") >= 0;
  if (kind === "image") return k.indexOf("image") >= 0;
  return k.indexOf("chat") >= 0 || k.indexOf("response") >= 0 || k.indexOf("completion") >= 0;
}
/* 返回 true=对应 API 已启用 / false=未启用 / null=结构识别不了 */
function parseApiSupported(kind, row){
  if (!row || typeof row !== "object") return null;
  /* 行级开通字段优先 */
  var rowKeys = ["activated", "is_activated", "opened", "is_opened", "enabled"];
  for (var i = 0; i < rowKeys.length; i++)
    if (rowKeys[i] in row){
      var rv = apiEnabledValue(row[rowKeys[i]]);
      if (rv !== null) return rv;
    }
  var sup = row.api_supported;
  if (sup == null) return null;
  if (Array.isArray(sup)){
    /* 数组形状：元素是 API 名或 {api/name, enabled/status} */
    var sawRelevant = false;
    for (var a = 0; a < sup.length; a++){
      var item = sup[a];
      var name = typeof item === "string" ? item
        : (item && (item.api || item.name || item.id || item.type));
      if (!name || !relevantApiKey(kind, name)) continue;
      sawRelevant = true;
      if (typeof item === "string") return true; /* 列在支持数组里视为启用 */
      var av = apiEnabledValue(item);
      if (av !== null) return av;
    }
    return sawRelevant ? null : false; /* 有支持列表但没有对应 API = 这个 API 不能用 */
  }
  if (typeof sup === "object"){
    var found = null, anyKey = false;
    Object.keys(sup).forEach(function(key){
      anyKey = true;
      if (!relevantApiKey(kind, key)) return;
      var v = apiEnabledValue(sup[key]);
      if (v === true) found = true;
      else if (v === false && found !== true) found = false;
    });
    if (found !== null) return found;
    /* 有 api_supported 但没有对应 API 的键：可能是结构不符，交探针，不误判 */
    return anyKey ? null : null;
  }
  return null;
}
function parseModelRowUsable(kind, providerId, row){
  /* status 生命周期：Published/Retiring 可调用；明确其他状态不能用 */
  var st = row && typeof row.status === "string" ? row.status.toLowerCase() : "";
  if (st && st !== "published" && st !== "retiring") return false;
  var r = parseApiSupported(kind, row);
  if (r !== null) return r;
  if (providerId !== "ark") return true; /* 非方舟列表通常只回可用模型 */
  return null; /* 方舟识别不了 → 探针 */
}
/* —— 无费用探针：故意无效参数，绝不真生成 —— */
function probeRequestFor(kind, cfg, modelId){
  var base = cfgBase(cfg);
  if (kind === "video")
    return { url: base + "/contents/generations/tasks",
      body: { model: modelId, content: [{ type: "text", text: "" }],
              ratio: "__probe_invalid__", duration: -1, resolution: "__probe_invalid__" } };
  if (kind === "image")
    return { url: base + "/images/generations",
      body: { model: modelId, prompt: "", size: "__probe_invalid__" } };
  return { url: base + "/chat/completions",
    body: { model: modelId, messages: [], max_tokens: -1 } };
}
function classifyProbeResult(status, text){
  var t = String(text || "");
  if (/ModelNotOpen|has not activated|not activated|未开通|未激活|not opened/i.test(t))
    return false;
  if (status === 401 || status === 403) return "auth";
  if (/ModelNotFound|model not found|模型不存在/i.test(t)) return false;
  if (status >= 200 && status < 300) return true;
  if (status === 400 || status === 404 || status === 422)
    return true; /* 过了开通校验、死在参数上 = 已开通 */
  return null; /* 限流/服务端错误等判断不了 */
}
function probeModelUsable(kind, cfg, headers, modelId){
  var req = probeRequestFor(kind, cfg, modelId);
  return fetchTimeout(req.url, { method: "POST", headers: headers,
    body: JSON.stringify(req.body) })
  .then(function(r){ return r.text().then(function(text){
    return classifyProbeResult(r.status, text);
  }); })
  .catch(function(){ return null; });
}
function detectModels(kind){
  var cfg = providerCfgFor(kind);
  function show(ok, msg){ document.querySelectorAll('[data-modeldetectresult="' + kind + '"]')
    .forEach(function(box){ box.className = "testline " + (ok ? "ok" : "bad"); box.textContent = msg; }); }
  if (providerKeyMissing(cfg)){ show(false, "先填 Key 再检测能用的模型。"); return Promise.resolve(false); }
  var url = null;
  if (cfg._id === "ark" || cfg._id === "openai" || cfg._id === "deepseek") url = cfgBase(cfg) + "/models";
  else if (cfg._id === "wan") url = "https://dashscope.aliyuncs.com/compatible-mode/v1/models";
  if (!url){
    show(false, PROVIDERS[kind][cfg._id].label + " 没有可用的模型列表接口，保留全部目录显示；" +
      "是否开通以该厂商控制台为准。");
    logEvent("warn", "API", "检测能用模型：该厂商无列表接口 " + providerLabel(kind));
    return Promise.resolve(false);
  }
  show(true, "正在用 Key 检测能用的模型…");
  var headersRef = null;
  return providerHeaders(cfg).then(function(headers){
    headersRef = headers;
    return fetchTimeout(url, { method: "GET", headers: headers });
  }).then(function(r){
    return r.text().then(function(text){ return { status: r.status, text: text }; });
  }).then(function(res){
    if (res.status === 401 || res.status === 403){
      show(false, "检测失败：Key 无效（HTTP " + res.status + "），查 Key 是否填对/已重置。");
      logEvent("error", "API", "检测能用模型 Key 无效 " + providerLabel(kind));
      return false;
    }
    if (res.status === 404 || res.status === 405){
      show(false, "检测失败：该厂商模型列表接口不支持（HTTP " + res.status + "），保留全部目录显示。");
      logEvent("warn", "API", "检测能用模型接口不支持 " + providerLabel(kind));
      return false;
    }
    if (res.status < 200 || res.status >= 300){
      show(false, "检测失败：" + describeHttpError(res.status, res.text));
      logEvent("error", "API", "检测能用模型失败 " + providerLabel(kind) + " HTTP " + res.status);
      return false;
    }
    var j = null;
    try { j = JSON.parse(res.text); } catch(e){}
    var rows = (j && (j.data || j.models || j.items)) || [];
    rows = rows.filter(function(m){ return m && (typeof m === "string" || m.id || m.name || m.model); });
    if (!rows.length){
      show(false, "检测接口返回为空，没法判断哪些能用，保留全部目录显示（不覆盖上次结果）。");
      return false;
    }
    var allIds = [], labels = {}, usableIds = [], unknownRows = [];
    rows.forEach(function(m){
      var id = typeof m === "string" ? m : (m.id || m.name || m.model);
      allIds.push(id);
      if (m && typeof m === "object" && m.name && m.name !== id) labels[id] = m.name;
      var usable = typeof m === "string"
        ? (cfg._id === "ark" ? null : true)
        : parseModelRowUsable(kind, cfg._id, m);
      if (usable === true) usableIds.push(id);
      else if (usable === null) unknownRows.push(id);
    });
    /* 探针兜底：只探目录内模型 + 当前模型（选项真正会用到的），不探全部可见模型 */
    var catalog = providerModels(kind, cfg._id);
    var probeTargets = [];
    if (cfg._id === "ark" && unknownRows.length){
      var unknownNorm = unknownRows.map(normalizeModelId);
      catalog.forEach(function(m){
        if (unknownNorm.indexOf(normalizeModelId(m.id)) >= 0) probeTargets.push(m.id);
      });
      if (cfg.model && unknownNorm.indexOf(normalizeModelId(cfg.model)) >= 0 &&
          probeTargets.indexOf(cfg.model) < 0) probeTargets.push(cfg.model);
    }
    var probed = 0;
    function finish(){
      if (!state.settings.modelAvailability) state.settings.modelAvailability = {};
      state.settings.modelAvailability[availKey(kind, cfg._id)] = {
        v: 2, ids: usableIds, allIds: allIds, labels: labels, at: Date.now(),
        method: probed ? "api_supported+探针" : "api_supported"
      };
      var usable = usableModelList(kind, cfg._id);
      var usableNames = usable.map(function(m){ return m.label; });
      /* 当前模型不能用 → 自动切到能用的同类 */
      var switched = null;
      var liveCfg = state.settings.providerCfg[kind][cfg._id];
      if (modelOpened(kind, cfg._id, liveCfg.model) === false && usable.length){
        switched = { from: liveCfg.model, to: usable[0] };
        liveCfg.model = usable[0].id;
        if (usable[0].price) liveCfg.price = usable[0].price;
        syncLegacyFromProviders();
      }
      save();
      logEvent("info", "API", "检测能用模型 " + providerLabel(kind) +
        "：可见 " + allIds.length + " 个，能用 " + usable.length + " 个" +
        (probed ? "（探针 " + probed + " 个）" : "") +
        (switched ? "，当前模型自动切到「" + switched.to.label + "」" : ""));
      buildSettingsUI(); switchSettingsTab(currentSettingsTab);
      if (typeof renderEditor === "function") renderEditor();
      var box2 = null;
      var msg = "检测完成：可见 " + allIds.length + " 个模型，能真正使用的 " +
        usable.length + " 个，选项里只放能用的（+自定义）。\n能用的：" +
        (usableNames.length ? usableNames.join("、") : "（无，目录内模型都未开通，去控制台开通后再检测）") +
        (switched ? "\n当前模型「" + switched.from + "」不能用，已自动切到「" +
          switched.to.label + "」。" : "");
      document.querySelectorAll('[data-modeldetectresult="' + kind + '"]')
        .forEach(function(b){ b.className = "testline ok"; b.textContent = msg; });
      toast(switched ? "当前模型不能用，已切到「" + switched.to.label + "」"
                     : "能用模型检测完成：" + usable.length + " 个");
      return true;
    }
    if (!probeTargets.length) return finish();
    show(true, "模型列表没写清开通状态，正在用无费用探针逐个确认 " +
      probeTargets.length + " 个目录模型（故意无效参数，不生成不扣费）…");
    var chain = Promise.resolve();
    probeTargets.forEach(function(mid){
      chain = chain.then(function(){
        return probeModelUsable(kind, cfg, headersRef, mid).then(function(r){
          probed++;
          if (r === true && usableIds.indexOf(mid) < 0) usableIds.push(mid);
        });
      });
    });
    return chain.then(finish);
  }).catch(function(err){
    var hint = location.protocol === "file:"
      ? "你现在是双击 index.html（file://）打开，浏览器跨域读不到模型列表。" +
        "请双击同文件夹「start-proxy.bat」，在 http://localhost:8765/ 页面里再检测。"
      : "确认本地代理窗口还开着、网络正常，或稍后再试。";
    show(false, "检测失败：" + (err && err.message ? err.message : err) + "\n" + hint);
    logEvent("error", "API", "检测能用模型失败 " + providerLabel(kind) + "：" +
      String(err && err.message || err).slice(0, 160));
    return false;
  });
}
function providerRowHtml(n){
  if (n.type === "group") return "";
  var kind = n.type;
  var cur = providerIdFor(kind, n);
  var opts = Object.keys(PROVIDERS[kind]).map(function(id){
    return '<option value="' + id + '"' + (id === cur ? " selected" : "") + '>' +
      esc(PROVIDERS[kind][id].label) + '</option>';
  }).join("");
  var models = providerModels(kind, cur);
  var curModel = n.modelOverride || "";
  var inList = models.concat(detectedExtraModels(kind, cur)).some(function(m){
    return m.id === curModel && modelOpened(kind, cur, m.id) !== false; });
  var selVal = !curModel ? "" : (inList ? curModel : "__custom__");
  var settingsModel = state.settings.providerCfg[kind][cur].model || "未设置";
  var mopts = '<option value=""' + (selVal === "" ? " selected" : "") + '>用设置模型（' +
      esc(vidModelShort(settingsModel)) + '）</option>' +
    modelSelectOptions(kind, cur, selVal) +
    '<option value="__custom__"' + (selVal === "__custom__" ? " selected" : "") +
      '>自定义模型 ID…</option>';
  return '<div class="paramrow providerrow"><span class="plabel">厂商</span>' +
    '<select data-provider aria-label="生成厂商">' + opts + '</select></div>' +
    '<div class="paramrow providerrow modelrow"><span class="plabel">模型</span>' +
    '<select data-model-select aria-label="选择模型">' + mopts + '</select>' +
    (selVal === "__custom__"
      ? '<input data-model-override type="text" placeholder="自定义模型 ID" value="' +
        esc(curModel) + '" aria-label="自定义模型 ID" spellcheck="false">'
      : "") +
    '</div>';
}
function parseJsonLoose(text, what){
  if (!text || !String(text).trim()) return {};
  try {
    var v = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("不是 JSON 对象");
    return v;
  } catch(e){ throw new Error(what + " JSON 不合法：" + e.message); }
}
function mergeExtra(body, cfg, kind){
  var globalExtra = parseJsonLoose(
    kind === "video" ? state.settings.extraParamsVideo :
    kind === "image" ? state.settings.extraParamsImage : state.settings.extraParamsText,
    "额外请求参数");
  var cfgExtra = parseJsonLoose(cfg.extra, "厂商额外参数");
  return Object.assign(body, globalExtra, cfgExtra);
}
function b64url(str){
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function klingJwt(ak, sk){
  var now = Math.floor(Date.now()/1000);
  var head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  var pay = b64url(JSON.stringify({ iss: ak, exp: now + 1800, nbf: now - 5 }));
  var data = head + "." + pay;
  return crypto.subtle.importKey("raw", new TextEncoder().encode(sk),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]).then(function(k){
    return crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data));
  }).then(function(sig){
    var bin = ""; new Uint8Array(sig).forEach(function(b){ bin += String.fromCharCode(b); });
    return data + "." + btoa(bin).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
  });
}
function providerHeaders(cfg){
  var extra = {};
  try { extra = Object.assign({}, parseJsonLoose(state.settings.customHeaders, "自定义请求头"),
    parseJsonLoose(cfg.headers, "厂商请求头")); }
  catch(e){ return Promise.reject(e); }
  var auth = PROVIDERS[cfg._kind][cfg._id].auth;
  if (auth === "jwt"){
    if (!cfg.ak || !cfg.sk) return Promise.reject(new Error("可灵需要填 AccessKey 和 SecretKey（设置 → API → 视频厂商选可灵）"));
    return klingJwt(cfg.ak, cfg.sk).then(function(tok){
      return Object.assign({ "Content-Type": "application/json", "Authorization": "Bearer " + tok }, extra);
    });
  }
  var h = { "Content-Type": "application/json" };
  if (auth === "x-api-key") h["X-API-Key"] = cfg.key;
  else if (cfg.key) h["Authorization"] = "Bearer " + cfg.key;
  if (cfg._id === "runway") h["X-Runway-Version"] = "2024-11-06";
  if (cfg._id === "wan") h["X-DashScope-Async"] = "enable";
  return Promise.resolve(Object.assign(h, extra));
}
/* Base URL 规范化：火山方舟只填根域名（缺 /api/v3）是连接失败常见因，自动补；
   尾斜杠去掉；误填完整端点（/models 等）剥回 Base。自定义代理域名不乱改路径。 */
function normalizeBaseUrl(id, base){
  var b = String(base || "").trim().replace(/\/+$/, "");
  if (!b) return id === "ark" ? "https://ark.cn-beijing.volces.com/api/v3"
    : id === "deepseek" ? "https://api.deepseek.com" : "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(b) && b.indexOf(".") > 0) b = "https://" + b;
  try {
    var u = new URL(b);
    var path = u.pathname.replace(/\/+$/, "");
    if (id === "ark" && /(^|\.)volces\.com$/i.test(u.hostname) &&
        /^https?:$/.test(location.protocol) &&
        /^(localhost|127\.0\.0\.1)$/.test(location.hostname)){
      /* 经本地代理打开时自动走代理：方舟错误响应无 CORS 头，直连读不到 */
      return location.origin + "/ark/api/v3";
    }
    if (id === "ark" && /(^|\.)volces\.com$/i.test(u.hostname)){
      path = path.replace(/\/(models|chat\/completions|images\/generations|contents\/generations\/tasks(\/.*)?)$/, "");
      if (path === "" || path === "/") path = "/api/v3";
      else if (path === "/api") path = "/api/v3";
    }
    if (id === "deepseek" && /(^|\.)deepseek\.com$/i.test(u.hostname)){
      if (/^https?:$/.test(location.protocol) &&
          /^(localhost|127\.0\.0\.1)$/.test(location.hostname))
        return location.origin + "/deepseek"; /* 本地代理转发补 CORS */
      path = path.replace(/\/(models|chat\/completions)$/, "");
      if (path === "/v1") path = ""; /* 官方 Base 不带 /v1 也可，统一根域名 */
    }
    return u.origin + path;
  } catch(e){ return b; }
}
function cfgBase(cfg){ return normalizeBaseUrl(cfg._id, cfg.base); }
function fetchTimeout(url, opts, signal){
  var ctrl = new AbortController();
  var timer = setTimeout(function(){ ctrl.abort(); }, (state.settings.timeoutSec || 180) * 1000);
  if (signal) signal.addEventListener("abort", function(){ ctrl.abort(); });
  opts = opts || {};
  opts.signal = ctrl.signal;
  return fetch(url, opts).finally(function(){ clearTimeout(timer); });
}
function describeHttpError(status, bodyText){
  var msg = bodyText || "";
  try {
    var j = JSON.parse(bodyText);
    msg = (j.error && (j.error.message || j.error.code)) || j.message || j.code || bodyText;
    if (j.error && j.error.code && j.error.message) msg = j.error.code + "：" + j.error.message;
  } catch(e){}
  var hint = "";
  if (status === 401 || status === 403)
    hint = "（鉴权失败：Key 不对、已重置，或该模型未在控制台开通）";
  else if (status === 404)
    hint = "（路径或模型不存在：查 Base URL 是否带 /api/v3、模型 ID 是否开通）";
  else if (status === 429)
    hint = "（限流或额度不足：稍后再试，或查账户余额/免费额度）";
  else if (status >= 500)
    hint = "（厂商服务端错误：稍后重试）";
  return "HTTP " + status + hint + "：" + String(msg).slice(0, 500);
}
function networkErrorText(err, url){
  if (err && err.name === "AbortError") return "请求超时或已取消。可以到设置里调大超时秒数再试。";
  /* Failed to fetch 时浏览器不给原因：CORS/断网/DNS/地址不可达无法区分，不一律猜 CORS */
  return "网络请求失败：" + (err && err.message ? err.message : err) +
    (url ? "\n请求地址：" + url : "") +
    "\n浏览器没拿到任何响应，原因可能是跨域（CORS）拦截、断网，或地址不可达——浏览器不区分这几种。" +
    "\n先查：Base URL 是否完整（火山方舟需带 /api/v3，已自动规范化）。" +
    (location.protocol === "file:"
      ? "\n你现在是双击 index.html（file://）打开：方舟错误响应不带跨域头，浏览器读不到、只报 Failed to fetch。" +
        "请改用本地代理：双击同文件夹里的「start-proxy.bat」，在打开的 http://localhost:8765/ 页面里使用（Base URL 会自动走代理）。"
      : "\n若仍失败，确认本地代理窗口还开着，或把 Base URL 换成自己的代理地址。");
}
function apiJson(url, opts, signal){
  return fetchTimeout(url, opts, signal).then(function(r){
    return r.text().then(function(text){
      if (!r.ok) throw new Error(describeHttpError(r.status, text));
      try { return JSON.parse(text); }
      catch(e){ throw new Error("服务端返回的不是 JSON：" + text.slice(0, 300)); }
    });
  }, function(err){
    if (err && err.message && err.message.indexOf("HTTP ") === 0) throw err;
    throw new Error(networkErrorText(err, url));
  });
}
function apiJsonRetry(url, opts, signal){
  var tries = Math.max(0, Math.min(5, +state.settings.retryCount || 0));
  function attempt(left){
    return apiJson(url, opts, signal).catch(function(err){
      var m = String(err.message || err);
      var retryable = m.indexOf("网络请求失败") === 0 || /HTTP 5\d\d/.test(m) || /HTTP 429/.test(m);
      if (!retryable || left <= 0 || (signal && signal.aborted)) throw err;
      logEvent("warn", "API", "请求失败自动重试（剩 " + left + " 次）：" + m.slice(0, 120));
      return new Promise(function(res){ setTimeout(res, 1500); }).then(function(){ return attempt(left - 1); });
    });
  }
  return attempt(tries);
}
function mediaProxyUrl(url){
  /* 经本地代理打开时，生成结果的临时链接多半无 CORS 头直连下载失败，
     改走代理 /media 转发（代理补 CORS 头），存到本地不再 24 小时过期。 */
  if (/^https?:$/.test(location.protocol) &&
      /^(localhost|127\.0\.0\.1)$/.test(location.hostname) &&
      /^https:\/\//i.test(url))
    return location.origin + "/media?url=" + encodeURIComponent(url);
  return null;
}
function urlToDataUrl(url, signal){
  var via = mediaProxyUrl(url);
  var attempt = function(u){
    return fetchTimeout(u, {}, signal).then(function(r){
    if (!r.ok) throw new Error("下载结果失败 HTTP " + r.status);
    return r.blob();
  }).then(function(blob){
    return new Promise(function(res, rej){
      var fr = new FileReader();
      fr.onload = function(){ res(fr.result); };
      fr.onerror = rej;
      fr.readAsDataURL(blob);
    });
  });
  };
  return via ? attempt(via).catch(function(){ return attempt(url); })
             : attempt(url);
}
function getPath(obj, path){
  if (!path) return undefined;
  return String(path).split(".").reduce(function(o, k){
    if (o == null) return undefined;
    var m = k.match(/^(.+)\[(\d+)\]$/);
    if (m) return o[m[1]] && o[m[1]][+m[2]];
    return o[k];
  }, obj);
}
function fillTemplate(tpl, vars){
  return String(tpl || "").replace(/\{\{(\w+)\}\}/g, function(s, k){
    return vars[k] == null ? "" : String(vars[k]).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
      .replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
  });
}
function refMedia(n){
  var roles = refRoles(n), first = null, last = null, refImgs = [], refVids = [];
  n.refs.forEach(function(id, i){
    var u = nodeById(id);
    if (!u || !u.media) return;
    if (u.type === "image"){
      if (roles[i] === "首帧") first = u.media;
      else if (roles[i] === "尾帧") last = u.media;
      else refImgs.push(u.media);
    } else refVids.push(u.media);
  });
  return { first: first, last: last, refImgs: refImgs, refVids: refVids };
}
function checkCaps(kind, cfg, n, refs){
  var caps = PROVIDERS[kind][cfg._id].caps || {};
  var label = PROVIDERS[kind][cfg._id].label;
  if (kind === "video"){
    if (refs.last && !caps.last) throw new Error(label + " 不支持尾帧：请断开尾帧引用，或换支持首尾帧的厂商（如火山/可灵/Luma/海螺）。");
    if (refs.refVids.length && !caps.refVid) throw new Error(label + " 不支持参考视频：请断开视频引用，或换火山/自定义模板。");
    if (refs.refImgs.length && !caps.refImg && !refs.first)
      throw new Error(label + " 不支持多参考图：只连 1 张作首帧，或换支持参考图的厂商。");
    if (refs.refImgs.length && !caps.refImg && refs.first)
      throw new Error(label + " 只支持首帧" + (caps.last ? "/尾帧" : "") + "，多余的参考图请断开。");
  }
}
function ratioPixels(ratio, res){
  var map = { "16:9":"1280:720", "9:16":"720:1280", "1:1":"960:960", "4:3":"1104:832",
              "3:4":"832:1104", "21:9":"1584:672", "3:2":"1280:832", "2:3":"832:1280" };
  return map[ratio] || "1280:720";
}
function imgSizeFor(ratio){
  if (IMG_SIZE[ratio]) return IMG_SIZE[ratio];
  var p = String(ratio).split(":"); var ar = (+p[0])/(+p[1]);
  if (!ar || !isFinite(ar)) return "2048x1152";
  var w = ar >= 1 ? 2048 : Math.round(2048 * ar);
  var h = ar >= 1 ? Math.round(2048 / ar) : 2048;
  return w + "x" + h;
}
/* ---- 视频适配器: build -> {url, body, pollUrl(id), parseSubmit, parsePoll} ---- */
function buildVideoRequest(n){
  var cfg = providerCfgFor("video", n);
  var refs = refMedia(n);
  checkCaps("video", cfg, n, refs);
  var prompt = finalPrompt(n);
  var eff = effectiveVideoParams(n);
  var dur = eff.duration, res = state.settings.draftMode ? "480p" : eff.resolution;
  var ratio = (refs.first || refs.last) ? "adaptive" : (n.ratio || "16:9");
  var neg = state.settings.negPrompt || "";
  var seed = seedValue();
  var id = cfg._id, base = cfgBase(cfg), body, url, pollUrl, parseSubmit, parsePoll;
  function stdPoll(getUrl, getStatus, getResult, getError){
    return function(j){
      var st = String(getStatus(j) || "");
      if (/^(succeeded|completed|success|SUCCEEDED|Success|succeed)$/.test(st))
        return { status: "succeeded", url: getResult(j) };
      if (/^(failed|cancelled|canceled|expired|FAILED|Fail|fail)$/.test(st))
        return { status: "failed", error: getError(j) || st };
      return { status: "running", label: st };
    };
  }
  if (id === "ark"){
    var content = [{ type: "text", text: prompt }];
    n.refs.forEach(function(rid, i){
      var u = nodeById(rid); if (!u || !u.media) return;
      var roles = refRoles(n);
      if (u.type === "image"){
        var role = roles[i] === "首帧" ? "first_frame" : roles[i] === "尾帧" ? "last_frame" : "reference_image";
        content.push({ type: "image_url", role: role, image_url: { url: u.media } });
      } else content.push({ type: "video_url", role: "reference_video", video_url: { url: u.media } });
    });
    body = { model: cfg.model, content: content, ratio: ratio, duration: dur,
      resolution: res, generate_audio: !!n.genAudio, watermark: !!state.settings.watermark, seed: seed };
    url = base + "/contents/generations/tasks";
    pollUrl = function(t){ return base + "/contents/generations/tasks/" + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.id || (j.data && j.data.id); };
    parsePoll = stdPoll(null, function(j){ return j.status || (j.data && j.data.status); },
      function(j){ var c = j.content || (j.data && j.data.content) || {}; return c.video_url; },
      function(j){ var e = j.error || {}; return (e.code ? e.code + " " : "") + (e.message || ""); });
  } else if (id === "kling"){
    var kd = dur <= 5 ? "5" : "10";
    if (refs.first){
      url = base + "/v1/videos/image2video";
      body = { model_name: cfg.model, image: stripDataPrefix(refs.first), prompt: prompt,
        duration: kd, aspect_ratio: ratio === "adaptive" ? "16:9" : ratio, mode: "standard" };
      if (refs.last) body.image_tail = stripDataPrefix(refs.last);
    } else {
      url = base + "/v1/videos/text2video";
      body = { model_name: cfg.model, prompt: prompt, duration: kd,
        aspect_ratio: ratio === "adaptive" ? "16:9" : ratio, mode: "standard" };
    }
    if (neg) body.negative_prompt = neg;
    var kpath = refs.first ? "/v1/videos/image2video/" : "/v1/videos/text2video/";
    pollUrl = function(t){ return base + kpath + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.data && j.data.task_id; };
    parsePoll = stdPoll(null, function(j){ return j.data && j.data.task_status; },
      function(j){ var v = j.data && j.data.task_result && j.data.task_result.videos;
        return v && v[0] && v[0].url; },
      function(j){ return j.data && j.data.task_status_msg; });
  } else if (id === "wan"){
    body = { model: cfg.model,
      input: { prompt: prompt },
      parameters: { duration: dur, watermark: !!state.settings.watermark, seed: seed } };
    if (ratio !== "adaptive") body.parameters.ratio = ratio;
    body.parameters.resolution = res.toUpperCase();
    if (neg) body.input.negative_prompt = neg;
    if (refs.first) body.input.img_url = refs.first;
    if (refs.refImgs.length) body.input.ref_images_url = refs.refImgs;
    url = base + "/services/aigc/video-generation/video-synthesis";
    pollUrl = function(t){ return base + "/tasks/" + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.output && j.output.task_id; };
    parsePoll = stdPoll(null, function(j){ return j.output && j.output.task_status; },
      function(j){ return j.output && j.output.video_url; },
      function(j){ return j.output && (j.output.message || j.output.code); });
  } else if (id === "runway"){
    var rd = Math.min(10, Math.max(2, dur));
    if (refs.first){
      url = base + "/image_to_video";
      body = { model: cfg.model, promptImage: refs.first, promptText: prompt,
        ratio: ratioPixels(n.ratio), duration: rd, seed: seed };
    } else {
      url = base + "/text_to_video";
      body = { model: cfg.model, promptText: prompt, ratio: ratioPixels(n.ratio),
        duration: rd, seed: seed };
    }
    pollUrl = function(t){ return base + "/tasks/" + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.id; };
    parsePoll = stdPoll(null, function(j){ return j.status; },
      function(j){ return j.output && j.output[0]; },
      function(j){ return j.failure || j.failureCode; });
  } else if (id === "luma"){
    body = { prompt: prompt, model: cfg.model,
      aspect_ratio: ratio === "adaptive" ? "16:9" : ratio,
      resolution: res, duration: dur + "s" };
    if (refs.first || refs.last){
      body.keyframes = {};
      if (refs.first) body.keyframes.frame0 = { type: "image", url: refs.first };
      if (refs.last) body.keyframes.frame1 = { type: "image", url: refs.last };
    }
    url = base + "/generations";
    pollUrl = function(t){ return base + "/generations/" + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.id; };
    parsePoll = stdPoll(null, function(j){ return j.state; },
      function(j){ return j.assets && j.assets.video; },
      function(j){ return j.failure_reason; });
  } else if (id === "pika"){
    var pmodel = cfg.model || "pika-2.5";
    url = base + "/media/pika/" + encodeURIComponent(pmodel) + "/" +
      (refs.first ? "image-to-video" : "text-to-video");
    body = { prompt: prompt, aspect_ratio: ratio === "adaptive" ? "16:9" : ratio,
      duration_s: dur, resolution: res, seed: seed };
    if (neg) body.negative_prompt = neg;
    if (refs.first) body.image_url = refs.first;
    pollUrl = function(t){ return base + "/media/jobs/" + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.id || j.request_id || (j.data && j.data.id); };
    parsePoll = stdPoll(null, function(j){ return j.status || (j.data && j.data.status); },
      function(j){ var o = j.output || j.result || j.data || {};
        return o.url || o.video_url || (o.output && o.output.url) || j.url; },
      function(j){ return j.error && (j.error.message || j.error); });
  } else if (id === "minimax"){
    body = { model: cfg.model, prompt: prompt,
      duration: dur <= 6 ? 6 : 10,
      resolution: res === "480p" ? "720P" : res.toUpperCase(),
      prompt_optimizer: true };
    if (refs.first) body.first_frame_image = refs.first;
    if (refs.last) body.last_frame_image = refs.last;
    url = base + "/v1/video_generation";
    pollUrl = function(t){ return base + "/v1/query/video_generation?task_id=" + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.task_id; };
    parsePoll = function(j){
      var st = String(j.status || "");
      if (st === "Success") return { status: "succeeded", fileId: j.file_id,
        url: j.video_url || (j.content && j.content.url) };
      if (st === "Fail") return { status: "failed", error: (j.base_resp && j.base_resp.status_msg) || st };
      return { status: "running", label: st };
    };
  } else if (id === "openai"){
    body = { model: cfg.model, prompt: prompt, seconds: String(dur),
      size: ratioPixels(n.ratio).replace(":", "x") };
    if (refs.first) body.input_reference = refs.first;
    url = base + "/videos";
    pollUrl = function(t){ return base + "/videos/" + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.id; };
    parsePoll = stdPoll(null, function(j){ return j.status; },
      function(j){ return j.url || (j.output && j.output.url) || (j.data && j.data[0] && j.data[0].url); },
      function(j){ return j.error && (j.error.message || j.error); });
  } else { /* custom */
    var vars = { prompt: prompt, model: cfg.model, ratio: ratio, duration: dur,
      resolution: res, firstFrame: refs.first || "", lastFrame: refs.last || "",
      negative: neg, seed: seed, audio: !!n.genAudio };
    url = fillTemplate(cfg.submitUrl, vars);
    if (!url) throw new Error("自定义模板还没填提交 URL（设置 → API → 视频厂商选自定义模板）");
    var tpl = cfg.bodyTemplate || '{"model":"{{model}}","prompt":"{{prompt}}","ratio":"{{ratio}}","duration":{{duration}}}';
    try { body = JSON.parse(fillTemplate(tpl, vars)); }
    catch(e){ throw new Error("自定义请求体模板填完占位符后不是合法 JSON：" + e.message); }
    pollUrl = function(t){ return fillTemplate(cfg.pollUrl, Object.assign({}, vars, { taskId: t })); };
    parseSubmit = function(j){ return getPath(j, cfg.taskIdPath || "id"); };
    parsePoll = function(j){
      var st = String(getPath(j, cfg.statusPath || "status") || "");
      var okVals = String(cfg.successValues || "").split(",").map(function(x){ return x.trim(); });
      if (okVals.indexOf(st) >= 0) return { status: "succeeded", url: getPath(j, cfg.resultPath || "url") };
      if (/fail|cancel|error|expired/i.test(st)) return { status: "failed", error: st };
      return { status: "running", label: st };
    };
  }
  body = mergeExtra(body, cfg, "video");
  return { cfg: cfg, url: url, body: body, pollUrl: pollUrl,
           parseSubmit: parseSubmit, parsePoll: parsePoll };
}
function stripDataPrefix(u){
  /* 可灵 image 字段接受 URL 或不带前缀的 Base64 */
  return String(u || "").replace(/^data:image\/[a-z]+;base64,/i, "");
}
/* ---- 图片适配器 ---- */
function buildImageRequest(n){
  var cfg = providerCfgFor("image", n);
  var refs = refMedia(n);
  var prompt = finalPrompt(n);
  var neg = state.settings.negPrompt || "";
  var seed = seedValue();
  var id = cfg._id, base = cfgBase(cfg), body, url, pollUrl = null, parseSubmit, parsePoll, parseSync;
  var refList = (refs.first ? [refs.first] : []).concat(refs.refImgs);
  if (id === "ark"){
    body = { model: cfg.model, prompt: prompt,
      size: state.settings.draftMode ? "1024x576" : imgSizeFor(n.ratio),
      response_format: "url", watermark: !!state.settings.watermark, seed: seed };
    if (neg) body.negative_prompt = neg;
    if (refList.length) body.image = refList;
    url = base + "/images/generations";
    parseSync = function(j){
      var d = j && j.data && j.data[0];
      if (!d) throw new Error("响应里没有图片数据：" + JSON.stringify(j).slice(0, 300));
      return d.b64_json ? "data:image/png;base64," + d.b64_json : d.url;
    };
  } else if (id === "wan"){
    var editing = refList.length > 0;
    body = { model: cfg.model,
      input: { prompt: prompt },
      parameters: { size: imgSizeFor(n.ratio).replace("x", "*"), n: 1,
        seed: seed, watermark: !!state.settings.watermark } };
    if (neg) body.input.negative_prompt = neg;
    if (editing) body.input.images = refList;
    url = base + (editing ? "/services/aigc/image2image/image-synthesis"
                          : "/services/aigc/text2image/image-synthesis");
    pollUrl = function(t){ return base + "/tasks/" + encodeURIComponent(t); };
    parseSubmit = function(j){ return j.output && j.output.task_id; };
    parsePoll = function(j){
      var st = String((j.output && j.output.task_status) || "");
      if (st === "SUCCEEDED"){
        var r = j.output.results && j.output.results[0];
        return { status: "succeeded", url: r && r.url };
      }
      if (st === "FAILED" || st === "CANCELED")
        return { status: "failed", error: j.output && (j.output.message || j.output.code) };
      return { status: "running", label: st };
    };
  } else if (id === "openai"){
    body = { model: cfg.model, prompt: prompt, size: imgSizeFor(n.ratio), n: 1 };
    if (refList.length) body.image = refList;
    url = base + "/images/generations";
    parseSync = function(j){
      var d = j && j.data && j.data[0];
      if (!d) throw new Error("响应里没有图片数据：" + JSON.stringify(j).slice(0, 300));
      return d.b64_json ? "data:image/png;base64," + d.b64_json : d.url;
    };
  } else {
    var vars = { prompt: prompt, model: cfg.model, ratio: n.ratio,
      size: imgSizeFor(n.ratio), firstFrame: refList[0] || "",
      negative: neg, seed: seed };
    url = fillTemplate(cfg.submitUrl, vars);
    if (!url) throw new Error("自定义模板还没填提交 URL（设置 → API → 图片厂商选自定义模板）");
    var tpl = cfg.bodyTemplate || '{"model":"{{model}}","prompt":"{{prompt}}"}';
    try { body = JSON.parse(fillTemplate(tpl, vars)); }
    catch(e){ throw new Error("自定义请求体模板填完占位符后不是合法 JSON：" + e.message); }
    if (cfg.pollUrl){
      pollUrl = function(t){ return fillTemplate(cfg.pollUrl, Object.assign({}, vars, { taskId: t })); };
      parseSubmit = function(j){ return getPath(j, cfg.taskIdPath || "id"); };
      parsePoll = function(j){
        var st = String(getPath(j, cfg.statusPath || "status") || "");
        var okVals = String(cfg.successValues || "").split(",").map(function(x){ return x.trim(); });
        if (okVals.indexOf(st) >= 0) return { status: "succeeded", url: getPath(j, cfg.resultPath || "url") };
        if (/fail|cancel|error/i.test(st)) return { status: "failed", error: st };
        return { status: "running", label: st };
      };
    } else {
      parseSync = function(j){ return getPath(j, cfg.resultPath || "data[0].url"); };
    }
  }
  body = mergeExtra(body, cfg, "image");
  return { cfg: cfg, url: url, body: body, pollUrl: pollUrl,
           parseSubmit: parseSubmit, parsePoll: parsePoll, parseSync: parseSync };
}
function buildImageBody(n){ return buildImageRequest(n).body; }
function buildVideoBody(n){ return buildVideoRequest(n).body; }
function providerKeyMissing(cfg){
  var auth = PROVIDERS[cfg._kind][cfg._id].auth;
  if (auth === "jwt") return !(cfg.ak && cfg.sk);
  if (auth === "custom") return false;
  return !cfg.key;
}
function validateGenerate(n){
  if (n.type === "group"){ toast("组节点不能直接生成，双击进入子层操作里面的节点", true); return false; }
  var cfg = providerCfgFor(n.type, n);
  if (providerKeyMissing(cfg)){
    openSettings();
    toast("先给「" + PROVIDERS[n.type][cfg._id].label + "」填 API Key 才能生成。Key 只存在你这台设备的浏览器本地。", true);
    return false;
  }
  if (!n.prompt.trim() && !n.refs.length){
    toast("先写一句提示词再生成", true);
    n.expanded = true; renderNode(n); focusPrompt(n);
    return false;
  }
  var bad = invalidTokens(n);
  if (bad.length){
    toast("提示词里有不存在的引用 " + bad.join("、") + "，删掉它或用 @ 重新选一个节点", true);
    return false;
  }
  for (var i = 0; i < n.refs.length; i++){
    var u = nodeById(n.refs[i]);
    if (!u) continue;
    if (!u.media){
      toast("上游节点「" + u.title + "」还是空的，先给它生成或上传内容", true);
      return false;
    }
    if (!u.confirmed && state.settings.confirmGate !== false){
      toast("上游节点「" + u.title + "」还没定版。先点它的「确认定版」，下游才能引用。", true);
      selected = {}; selected[u.id] = true; renderAll();
      return false;
    }
    if (n.type === "image" && u.type === "video"){
      toast("图片节点不能引用视频节点「" + u.title + "」，请断开这条引用", true);
      return false;
    }
  }
  try { n.type === "image" ? buildImageRequest(n) : buildVideoRequest(n); }
  catch(e){ toast(e.message, true); return false; }
  return true;
}
var genQueue = [];
function generate(n, opts){
  syncPromptTokens(n, false);
  if (n.status === "generating") return;
  if (!validateGenerate(n)) { renderAll(); return; }
  if (n.type === "video" && !(opts && opts.skipCostConfirm) && +state.settings.costThreshold > 0){
    var est = estimateVideoCost(n);
    if (est.known && est.total > +state.settings.costThreshold){
      showConfirm("预估费用 " + fmtYuan(est.total) + "，超过阈值 " + fmtYuan(+state.settings.costThreshold) + "。继续生成「" + n.title + "」？",
        "继续生成", function(){ generate(n, { skipCostConfirm: true }); });
      return;
    }
  }
  var limit = Math.max(1, +state.settings.concurrency || 1);
  if (Object.keys(runtime).length >= limit){
    if (!genQueue.some(function(q){ return q.n === n; })){
      genQueue.push({ n: n, opts: opts });
      n.status = "generating"; n.warn = "排队中（并发上限 " + limit + "），前面完成自动开始。";
      renderNode(n, true);
      toast("并发已满，「" + n.title + "」已排队");
    }
    return;
  }
  startGenerate(n, opts);
}
function drainGenQueue(){
  var limit = Math.max(1, +state.settings.concurrency || 1);
  while (genQueue.length && Object.keys(runtime).length < limit){
    var q = genQueue.shift();
    q.n.status = "empty"; q.n.warn = "";
    startGenerate(q.n, q.opts);
  }
}
function startGenerate(n, opts){
  logEvent("info", "生成", "提交" + (n.type === "image" ? "图片" : "视频") + "「" + n.title +
    "」厂商 " + providerLabel(n.type, n) + "，提示词：" + n.prompt.slice(0, 60));
  n.status = "generating"; n.error = ""; n.warn = "";
  var ctrl = new AbortController();
  var rt = { startedAt: Date.now(), phase: n.type === "image" ? "图片生成中" : "提交视频任务", cancelled: false,
    abort: function(){ rt.cancelled = true; ctrl.abort(); } };
  runtime[n.id] = rt;
  renderNode(n, true); save();
  var job = n.type === "image" ? genImage(n, ctrl.signal, rt) : genVideo(n, ctrl.signal, rt);
  job.then(function(){
    logEvent("info", "生成", "成功「" + n.title + "」" + providerLabel(n.type, n) + " 耗时 " +
      Math.round((Date.now() - rt.startedAt) / 1000) + " 秒" + (n.taskId ? "，任务 " + n.taskId : ""));
    delete runtime[n.id];
    n.status = "done";
    n.confirmed = !!state.settings.autoConfirm;
    renderNode(n, true); save();
    toast("「" + n.title + "」生成好了" + (n.confirmed ? "，已自动定版" : "，满意就点确认定版"));
    drainGenQueue();
  }).catch(function(err){
    delete runtime[n.id];
    if (rt.cancelled){
      n.status = n.media ? "done" : "empty";
      toast("已取消生成");
    } else {
      n.status = "error";
      n.error = err && err.message ? err.message : String(err);
      logEvent("error", "生成", "失败「" + n.title + "」" + providerLabel(n.type, n) + "：" + n.error.slice(0, 300));
    }
    renderNode(n, true); save();
    drainGenQueue();
  });
}
function landMedia(n, url, signal, rt){
  if (!url) throw new Error("任务成功但响应里没有结果链接");
  if (String(url).indexOf("data:") === 0){
    n.media = url;
    return (n.type === "image" ? shrinkImage(url) : Promise.resolve(url)).then(function(u){
      n.media = u; return detectMediaRatio(n);
    }).then(function(){ return autoSaveGenerated(n); });
  }
  rt.phase = "下载结果到本地";
  renderNode(n, true);
  return urlToDataUrl(url, signal).then(function(dataUrl){
    return n.type === "image" ? shrinkImage(dataUrl) : dataUrl;
  }).then(function(dataUrl){
    n.media = dataUrl;
    return detectMediaRatio(n);
  }).then(function(){
    return autoSaveGenerated(n);
  }).catch(function(){
    n.media = url; detectMediaRatio(n);
    n.warn = mediaProxyUrl(url)
      ? "已生成，但经本地代理下载到本地仍失败，现在显示的是临时链接，可能 24 小时后过期。请尽快点「下载」保存，或检查代理窗口是否还开着。"
      : "已生成，但下载到本地失败（多半是跨域拦截），现在显示的是临时链接，可能 24 小时后过期。请尽快点「下载」保存；下次双击「start-proxy.bat」用 localhost 打开，生成结果会自动存到本地。";
  });
}
function pollGeneric(n, req, taskId, signal, rt){
  var deadline = Date.now() + 30 * 60 * 1000;
  function once(){
    if (rt.cancelled) return Promise.reject(new Error("cancelled"));
    if (Date.now() > deadline) return Promise.reject(new Error(
      "轮询超过 30 分钟还没出结果，厂商 " + providerLabel(n.type, n) + "，任务 id：" + taskId));
    return providerHeaders(req.cfg).then(function(headers){
      return apiJson(req.pollUrl(taskId), { method: "GET", headers: headers }, signal);
    }).then(function(j){
      var r = req.parsePoll(j);
      if (r.status === "succeeded"){
        if (r.url) return landMedia(n, r.url, signal, rt);
        if (r.fileId){ /* MiniMax: file_id 换下载链接 */
          return providerHeaders(req.cfg).then(function(headers){
            return apiJson(cfgBase(req.cfg) + "/v1/files/retrieve?file_id=" +
              encodeURIComponent(r.fileId), { method: "GET", headers: headers }, signal);
          }).then(function(fj){
            var u = fj && fj.file && fj.file.download_url;
            return landMedia(n, u, signal, rt);
          });
        }
        throw new Error("任务成功但响应里没有结果链接：" + JSON.stringify(j).slice(0, 300));
      }
      if (r.status === "failed") throw new Error("生成任务失败：" + (r.error || "厂商未给出原因"));
      rt.phase = "生成中（" + (r.label || "处理中") + "）";
      var el = nodeEls[n.id];
      var over = el && el.querySelector(".genover div:nth-child(3)");
      if (over) over.innerHTML = esc(rt.phase) + ' · <span data-elapsed>' +
        Math.floor((Date.now() - rt.startedAt)/1000) + "</span> 秒";
      return new Promise(function(res){
        setTimeout(res, Math.max(2, +state.settings.pollSec || 5) * 1000);
      }).then(once);
    });
  }
  return once();
}
function genImage(n, signal, rt){
  var req = buildImageRequest(n);
  return providerHeaders(req.cfg).then(function(headers){
    return apiJsonRetry(req.url, { method: "POST", headers: headers,
      body: JSON.stringify(req.body) }, signal);
  }).then(function(j){
    if (req.pollUrl){
      var taskId = req.parseSubmit(j);
      if (!taskId) throw new Error("提交成功但响应里没有任务 id：" + JSON.stringify(j).slice(0, 300));
      n.taskId = taskId;
      rt.phase = "图片生成中（排队/渲染）";
      renderNode(n, true); save();
      return pollGeneric(n, req, taskId, signal, rt);
    }
    return landMedia(n, req.parseSync(j), signal, rt);
  });
}
function genVideo(n, signal, rt){
  var req = buildVideoRequest(n);
  return providerHeaders(req.cfg).then(function(headers){
    return apiJsonRetry(req.url, { method: "POST", headers: headers,
      body: JSON.stringify(req.body) }, signal);
  }).then(function(j){
    var taskId = req.parseSubmit(j);
    if (!taskId) throw new Error("提交成功但响应里没有任务 id：" + JSON.stringify(j).slice(0, 300));
    n.taskId = taskId;
    logEvent("info", "生成", "视频任务已提交 " + taskId + "（" + providerLabel("video", n) + "）");
    rt.phase = "视频生成中（排队/渲染）";
    renderNode(n, true); save();
    return pollGeneric(n, req, taskId, signal, rt);
  });
}
function buildChatRequest(text){
  var cfg = providerCfgFor("text");
  var system = (state.settings.agentSystem || "").trim() || AGENT_SYSTEM;
  var user = "画布上下文：" + JSON.stringify(agentContext()) + "\n用户指令：" + text;
  var temp = Math.min(2, Math.max(0, +state.settings.agentTemp));
  if (isNaN(temp)) temp = 0.3;
  if (cfg._id === "custom"){
    var vars = { model: cfg.model, system: system, user: user, temperature: temp };
    var url = fillTemplate(cfg.submitUrl, vars);
    if (!url) throw new Error("文本自定义模板还没填提交 URL");
    var tpl = cfg.bodyTemplate ||
      '{"model":"{{model}}","messages":[{"role":"system","content":"{{system}}"},{"role":"user","content":"{{user}}"}],"temperature":{{temperature}}}';
    var body;
    try { body = JSON.parse(fillTemplate(tpl, vars)); }
    catch(e){ throw new Error("文本自定义模板不是合法 JSON：" + e.message); }
    return { cfg: cfg, url: url, body: mergeExtra(body, cfg, "text") };
  }
  return { cfg: cfg, url: cfgBase(cfg) + "/chat/completions",
    body: mergeExtra({ model: cfg.model,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      temperature: temp }, cfg, "text") };
}
function buildChatBody(text){ return buildChatRequest(text).body; }


/* ============ 日志 ============ */
var LOG_KEY = "nodeflow-ark-logs-v1";
var logs = [];
try { logs = JSON.parse(localStorage.getItem(LOG_KEY) || "[]"); if (!Array.isArray(logs)) logs = []; } catch(e){ logs = []; }
var logSaveTimer = null;
function logEvent(level, cat, msg){
  var wf = (typeof activeWorkflow === "function" && activeWorkflow()) ? activeWorkflow().name : "";
  var clean = String(msg == null ? "" : msg);
  if (state.settings.key) clean = clean.split(state.settings.key).join("***");
  logs.push({ t: Date.now(), level: level || "info", cat: cat || "", wf: wf, msg: clean.slice(0, 600) });
  var lim = Math.max(50, +state.settings.logLimit || 500);
  if (logs.length > lim) logs = logs.slice(logs.length - lim);
  clearTimeout(logSaveTimer);
  logSaveTimer = setTimeout(function(){
    try { localStorage.setItem(LOG_KEY, JSON.stringify(logs)); } catch(e){}
  }, 300);
  if (document.getElementById("logPanel") &&
      document.getElementById("logPanel").classList.contains("open")) renderLogs();
}
function fmtTime(t){
  var d = new Date(t), p = function(x){ return (x < 10 ? "0" : "") + x; };
  return p(d.getMonth()+1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}
function filteredLogs(){
  var lv = document.getElementById("logLevel").value;
  var kw = document.getElementById("logSearch").value.trim();
  return logs.filter(function(l){
    return (!lv || l.level === lv) && (!kw || (l.cat + l.msg + l.wf).indexOf(kw) >= 0);
  }).slice().reverse();
}
function renderLogs(){
  var list = document.getElementById("logList");
  var rows = filteredLogs();
  list.innerHTML = rows.length ? rows.map(function(l){
    return '<div class="logrow ' + l.level + '"><span class="lt">' + fmtTime(l.t) + '</span>' +
      '<span class="lc">' + esc(l.cat) + (l.wf ? " · " + esc(l.wf) : "") + '</span>' +
      '<span class="lm">' + esc(l.msg) + '</span></div>';
  }).join("") : '<div class="logempty">没有符合条件的日志</div>';
}
function logsText(){
  return filteredLogs().slice().reverse().map(function(l){
    return fmtTime(l.t) + " [" + l.level + "] [" + l.cat + (l.wf ? "/" + l.wf : "") + "] " + l.msg;
  }).join("\n");
}
function togglePanel(id, open){
  var el = document.getElementById(id);
  var will = open == null ? !el.classList.contains("open") : open;
  el.classList.toggle("open", will);
  if (will && lgAnimOn() && el.animate){
    el.style.transformOrigin = "right center";
    el.animate([
      { transform: "translateX(6%) scale(.965,1.012)" },
      { transform: "translateX(0) scale(1.006,.997)", offset: .62 },
      { transform: "translateX(0) scale(1,1)" }
    ], { duration: 480, easing: "cubic-bezier(.3,1.3,.45,1)" });
  }
  lgScheduleRefresh();
  var tbId = id === "agentPanel" ? "tbAgent" : id === "logPanel" ? "tbLogs" : null;
  if (tbId) setNavActive(will ? tbId : null);
  if (will && id === "logPanel") renderLogs();
  if (will && id === "agentPanel"){
    renderAgentMsgs();
    setTimeout(function(){ document.getElementById("agentText").focus(); }, 60);
  }
  return will;
}

/* ============ 确认框（危险操作默认停取消） ============ */
function showConfirm(text, okLabel, fn){
  var back = document.createElement("div");
  back.className = "confirmback";
  back.innerHTML = '<div class="confirmbox" role="alertdialog"><p>' + esc(text) + '</p>' +
    '<div class="confirmbtns"><button data-c="cancel">取消</button>' +
    '<button data-c="ok" class="dangerok">' + esc(okLabel || "确认") + '</button></div></div>';
  document.body.appendChild(back);
  var cancel = back.querySelector('[data-c="cancel"]');
  cancel.focus();
  lgFlowIn(back.querySelector(".confirmbox"), lgLastTrigger);
  function close(){
    document.removeEventListener("keydown", kd, true);
    lgFlowOut(back.querySelector(".confirmbox"), lgLastTrigger,
      function(){ back.remove(); });
  }
  function kd(e){
    if (e.key === "Escape"){ e.preventDefault(); close(); }
    if (e.key === "Enter" && document.activeElement === cancel){ e.preventDefault(); close(); }
  }
  document.addEventListener("keydown", kd, true);
  cancel.onclick = close;
  back.querySelector('[data-c="ok"]').onclick = function(){ close(); fn && fn(); };
  back.addEventListener("pointerdown", function(e){ if (e.target === back) close(); });
}

/* ============ 画面逻辑扩写 ============ */
function logicTextFor(prompt){
  var p = String(prompt || "");
  var scene = "通用场景";
  if (/教室|课室|讲台|黑板|考试|学生/.test(p)) scene = "中国教室：黑板在前墙正中，讲台在黑板前居中，老师在讲台旁面向学生，课桌椅成排成列全部朝向黑板，学生坐在课桌后低头答题，窗户在侧墙，门在黑板一侧墙角";
  else if (/厨房|做饭|灶台/.test(p)) scene = "厨房：灶台靠墙，操作者站在灶台前朝向灶台，常用物品在伸手可及处，水槽与灶台相邻";
  else if (/街道|马路|街头|巷/.test(p)) scene = "街道：道路向纵深延伸，建筑分列两侧，行人沿人行道方向行走，车辆靠右行驶";
  else if (/办公室|工位|会议/.test(p)) scene = "办公室：工位成排，显示器朝向座椅，使用者面向屏幕，会议桌居中、座椅围桌朝向桌面中心";
  else if (/卧室|床|睡觉/.test(p)) scene = "卧室：床靠墙摆放，床头靠墙，衣柜贴墙，活动区在床边";
  return "【画面逻辑】空间布局：" + scene + "。人物朝向与视线符合所做事情：看向操作对象/对话对象，不背对本应面对的方向，不侧坐、不悬空，脚与地面/座椅真实接触，手与所握物品真实接触。机位：按提示词指定机位；未指定时用能看清主体与空间关系的平视或微俯机位。反向约束：不要人物背对关键对象、不要桌椅朝向不一致、不要多余肢体、不要漂浮物、不要无来源的光影。";
}
function finalPrompt(n){
  var base = promptForApi(n);
  var pre = (state.settings.promptPrefix || "").trim();
  var suf = (state.settings.promptSuffix || "").trim();
  if (pre) base = pre + " " + base;
  if (suf) base = base + " " + suf;
  if (state.settings.logicExpand === false) return base;
  var logic = n.logic || logicTextFor(n.prompt);
  return base + "\n" + logic;
}
function seedValue(){
  if (state.settings.seedMode === "fixed") return Math.max(0, Math.floor(+state.settings.seedValue || 0));
  return Math.floor(Math.random() * 2147483647);
}

/* ============ 工作流与子层 ============ */
function renderWfTabs(){
  var box = document.getElementById("wfTabs");
  if (!box) return;
  box.classList.add("fxbar"); box.dataset.fxkey = "wftabs";
  fxCapture(box);
  var empty = document.getElementById("emptyState");
  if (empty) empty.hidden = state.workflows.length > 0;
  box.innerHTML = "";
  state.workflows.forEach(function(wf){
    var b = document.createElement("button");
    b.className = "wftab" + (wf.id === state.activeWorkflowId ? " on" : "");
    b.textContent = wf.name;
    b.title = "切换工作流（双击/F2 重命名，右键更多）";
    b.onclick = function(){ switchWorkflow(wf.id); };
    b.ondblclick = function(e){ e.preventDefault(); renameWorkflow(wf, b); };
    b.oncontextmenu = function(e){
      e.preventDefault(); e.stopPropagation();
      showPopMenu(e.clientX, e.clientY, [
        { label: "重命名", icon: "paste", fn: function(){ renameWorkflow(wf, b); } },
        { label: "复制工作流", icon: "copy", fn: function(){ copyWorkflow(wf); } },
        { sep: true },
        { label: "删除工作流", icon: "trash", danger: true,
          fn: function(){
            showConfirm("删除工作流「" + wf.name + "」？里面的节点会一起删掉。", "删除", function(){
              deleteWorkflow(wf);
            });
          } }
      ]);
    };
    box.appendChild(b);
  });
  fxPlay(box);
  renderBreadcrumb();
}
function renderBreadcrumb(){
  var bc = document.getElementById("breadcrumb");
  if (!bc) return;
  if (!state.layerPath.length){ bc.hidden = true; bc.innerHTML = ""; return; }
  bc.hidden = false;
  var wf = activeWorkflow();
  var html = '<button data-crumb="-1">' + esc(wf ? wf.name : "工作流") + '</button>';
  state.layerPath.forEach(function(gid, i){
    var g = nodeById(gid);
    html += '<span class="crumbsep">/</span><button data-crumb="' + i + '"' +
      (i === state.layerPath.length - 1 ? ' class="on"' : "") + '>' + esc(g ? g.title : "组") + '</button>';
  });
  html += '<span class="crumbnote">@ 与连线只在同一层内</span>';
  bc.innerHTML = html;
  bc.querySelectorAll("[data-crumb]").forEach(function(b){
    b.onclick = function(){
      var i = +b.dataset.crumb;
      state.layerPath = i < 0 ? [] : state.layerPath.slice(0, i + 1);
      selected = {}; selectedEdge = null;
      nodeEls = {}; worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
      renderAll(); renderBreadcrumb();
    };
  });
}
function switchWorkflow(id){
  if (id === state.activeWorkflowId) return;
  /* 只在当前 id 真实存在时同步, 防止删项目后把旧画布写进别的项目 */
  if (state.workflows.some(function(w){ return w.id === state.activeWorkflowId; })) syncWorkflow();
  state.activeWorkflowId = id;
  var wf = activeWorkflow();
  state.nodes = wf.nodes || []; state.view = wf.view || { x:0, y:0, scale:1 };
  state.counter = wf.counter || { image:0, video:0 }; agentMsgs = wf.agentMsgs || [];
  agentRefs = []; state.layerPath = []; selected = {}; selectedEdge = null;
  nodeEls = {}; worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
  applyView(); renderAll(); renderWfTabs(); renderAgentMsgs(); save();
  logEvent("info", "工作流", "切换到「" + wf.name + "」");
}
function newWorkflow(){
  syncWorkflow();
  var wf = { id: uid(), name: "工作流 " + (state.workflows.length + 1), nodes: [],
    view: { x:0, y:0, scale:1 }, counter: { image:0, video:0 }, agentMsgs: [] };
  state.workflows.push(wf);
  logEvent("info", "工作流", "新建「" + wf.name + "」");
  switchWorkflow(wf.id);
  var tab = document.querySelectorAll(".wftab")[state.workflows.length - 1];
  if (tab) renameWorkflow(wf, tab);
}
function copyWorkflow(wf){
  wf = state.workflows.filter(function(w){ return w.id === wf.id; })[0] || wf;
  if (wf.id === state.activeWorkflowId) syncWorkflow();
  var copy = JSON.parse(JSON.stringify({ name: wf.name + " 副本", nodes: (wf.nodes||[]).map(stripRuntime),
    view: wf.view, counter: wf.counter, agentMsgs: wf.agentMsgs || [] }));
  copy.id = uid();
  state.workflows.push(copy);
  renderWfTabs(); save();
  logEvent("info", "工作流", "复制「" + wf.name + "」");
  toast("已复制工作流「" + copy.name + "」");
}
function deleteWorkflow(wf){
  /* 按 id 精确删除被操作的项目; 删非当前项目不切换、不动当前画布 */
  var idx = -1;
  state.workflows.forEach(function(w, i){ if (w.id === wf.id) idx = i; });
  if (idx < 0) return;
  var target = state.workflows[idx];
  var wasActive = target.id === state.activeWorkflowId;
  if (wasActive) syncWorkflow(); /* 先把当前画布存回它自己, 再删 */
  var removed = state.workflows.splice(idx, 1)[0];
  logEvent("warn", "工作流", "删除「" + removed.name + "」");
  if (wasActive && !state.workflows.length){
    state.activeWorkflowId = "";
    state.nodes = []; state.view = { x:0, y:0, scale:1 };
    state.counter = { image:0, video:0 }; agentMsgs = [];
    agentRefs = []; state.layerPath = []; selected = {}; selectedEdge = null;
    nodeEls = {}; worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
    applyView(); renderAll(); renderAgentMsgs();
  } else if (wasActive){
    var next = state.workflows[Math.min(idx, state.workflows.length - 1)];
    state.activeWorkflowId = next.id;
    state.nodes = next.nodes || []; state.view = next.view || { x:0, y:0, scale:1 };
    state.counter = next.counter || { image:0, video:0 }; agentMsgs = next.agentMsgs || [];
    agentRefs = []; state.layerPath = []; selected = {}; selectedEdge = null;
    nodeEls = {}; worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
    applyView(); renderAll(); renderAgentMsgs();
  }
  renderWfTabs(); save();
  toast("已删除工作流「" + removed.name + "」", false, "撤销", function(){
    state.workflows.splice(Math.min(idx, state.workflows.length), 0, removed);
    if (!state.activeWorkflowId) switchWorkflow(removed.id);
    renderWfTabs(); save();
    logEvent("info", "工作流", "撤销删除，恢复「" + removed.name + "」");
    toast("已恢复工作流「" + removed.name + "」");
  });
}
function renameWorkflow(wf, tabEl){
  wf = state.workflows.filter(function(w){ return w.id === wf.id; })[0] || wf;
  var input = document.createElement("input");
  input.className = "wfrn"; input.value = wf.name;
  tabEl.replaceWith(input);
  input.focus(); input.select();
  var done = false;
  function commit(saveIt){
    if (done) return; done = true;
    if (saveIt && input.value.trim()){ wf.name = input.value.trim(); logEvent("info","工作流","重命名为「"+wf.name+"」"); }
    renderWfTabs(); save();
  }
  input.addEventListener("keydown", function(e){
    e.stopPropagation();
    if (e.key === "Enter" && !e.isComposing) commit(true);
    if (e.key === "Escape") commit(false);
  });
  input.addEventListener("blur", function(){ commit(true); });
}
function enterGroup(g){
  state.layerPath.push(g.id);
  selected = {}; selectedEdge = null;
  nodeEls = {}; worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
  renderAll(); renderBreadcrumb();
  logEvent("info", "工作流", "进入子层「" + g.title + "」");
}
function createGroupFromSelection(){
  var ids = Object.keys(selected).filter(function(id){
    var n = nodeById(id); return n && (n.layerId || null) === currentLayerId();
  });
  if (ids.length < 2){ toast("先框选或 Shift 点选至少 2 个节点再建组", true); return; }
  snapshot();
  var cx = 0, cy = 0;
  ids.forEach(function(id){ var n = nodeById(id); cx += n.x; cy += n.y; });
  var g = createNode("group", cx / ids.length, cy / ids.length);
  g.expanded = false;
  ids.forEach(function(id){
    var n = nodeById(id);
    n.layerId = g.id;
    /* 跨层引用断开（本轮 @ 只在同层） */
    n.refs = n.refs.filter(function(r){ return ids.indexOf(r) >= 0; });
    syncPromptTokens(n, true);
  });
  state.nodes.forEach(function(n){
    if (ids.indexOf(n.id) >= 0 || n.id === g.id) return;
    var before = n.refs.length;
    n.refs = n.refs.filter(function(r){ return ids.indexOf(r) < 0; });
    if (n.refs.length !== before) syncPromptTokens(n, true);
  });
  selected = {}; selected[g.id] = true;
  renderAll(); save();
  logEvent("info", "工作流", "建组「" + g.title + "」含 " + ids.length + " 个节点（跨层引用已断开）");
  toast("已建组，双击组节点进入子层。跨层 @ 本轮不支持，相关引用已断开。");
}
function ungroupNode(g){
  snapshot();
  state.nodes.forEach(function(n){ if (n.layerId === g.id) n.layerId = g.layerId || null; });
  state.nodes = state.nodes.filter(function(n){ return n.id !== g.id; });
  selected = {}; renderAll(); save();
  logEvent("warn", "工作流", "解组「" + g.title + "」");
  toast("已解组，子节点回到当前层", false, "撤销", undo);
}
function duplicateNode(n){
  snapshot();
  var c = JSON.parse(JSON.stringify(stripRuntime(n)));
  c.id = uid(); c.x = n.x + 36; c.y = n.y + 36; c.title = n.title + " 副本";
  c.refs = (n.refs || []).slice();
  if (n.type === "group"){
    /* 复制组：子节点一并复制并指向新组 */
    var kids = state.nodes.filter(function(k){ return k.layerId === n.id; });
    var idMap = {};
    kids.forEach(function(k){
      var kc = JSON.parse(JSON.stringify(stripRuntime(k)));
      kc.id = uid(); kc.layerId = c.id; idMap[k.id] = kc.id;
      state.nodes.push(kc);
    });
    state.nodes.forEach(function(k){
      if (k.layerId === c.id) k.refs = (k.refs || []).map(function(r){ return idMap[r] || r; })
        .filter(function(r){ return !!idMap[Object.keys(idMap).find(function(old){ return idMap[old] === r; })] || Object.values(idMap).indexOf(r) >= 0; });
    });
  }
  state.nodes.push(c);
  selected = {}; selected[c.id] = true;
  renderAll(); save();
  logEvent("info", "节点", "复制「" + n.title + "」");
  return c;
}
function deriveNode(up, type){
  snapshot();
  var spot = findFreeSpot(up.x + 360, up.y);
  var n = createNode(type, spot.x, spot.y);
  n.layerId = up.layerId || null;
  /* 派生不丢提示词: 同类型复制结构与模式（含标签）; 换类型拼好的文字进对方其他要求/自由框 */
  ensurePrompt(up);
  n.promptMode = up.promptMode;
  if (up.type === type){
    if (type === "image") n.pf = JSON.parse(JSON.stringify(up.pf));
    if (type === "video") n.vf = JSON.parse(JSON.stringify(up.vf));
    n.free = JSON.parse(JSON.stringify(up.free || []));
    syncPrompt(n);
  } else if (up.prompt) setNodePrompt(n, up.prompt, false);
  if (up.type !== "group") addRef(n, up.id);
  n.expanded = true;
  selected = {}; selected[n.id] = true;
  renderAll(); save(); focusPrompt(n);
  logEvent("info", "节点", "从「" + up.title + "」派生" + (type === "image" ? "图片" : "视频") + "节点");
  return n;
}
function locateNode(n){
  if ((n.layerId || null) !== currentLayerId()){
    /* 在子层里：逐层进入 */
    var path = [], cur = n;
    while (cur && cur.layerId){ path.unshift(cur.layerId); cur = nodeById(cur.layerId); }
    state.layerPath = path;
    nodeEls = {}; worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
    renderAll(); renderBreadcrumb();
  }
  selected = {}; selected[n.id] = true;
  state.view.x = canvasEl.clientWidth / 2 - (n.x + 150) * state.view.scale;
  state.view.y = canvasEl.clientHeight / 2 - (n.y + 140) * state.view.scale;
  applyView(); renderAll(); save();
}

/* ============ 右键菜单 / 长按 ============ */
function canvasMenuItems(wx, wy){
  return [
    { label: "新建图片节点", icon: "image", hint: "I", fn: function(){
        var n = createNode("image", wx - 150, wy - 60); n.expanded = true;
        selected = {}; selected[n.id] = true; renderAll(); save(); focusPrompt(n); } },
    { label: "新建视频节点", icon: "video", hint: "V", fn: function(){
        var n = createNode("video", wx - 150, wy - 60); n.expanded = true;
        selected = {}; selected[n.id] = true; renderAll(); save(); focusPrompt(n); } },
    { label: "上传图片/视频", icon: "upload", hint: "U", fn: function(){
        uploadTargetNode = null; pickerUploadFor = null;
        pendingUploadAt = { x: wx, y: wy };
        document.getElementById("fileInput").click(); } },
    { label: "粘贴", icon: "paste", fn: function(){ pasteFromClipboard({ x: wx, y: wy }); } },
    { sep: true },
    { label: "建组（选中多节点）", icon: "branch", disabled: Object.keys(selected).length < 2,
      fn: createGroupFromSelection },
    { label: "适应画布", icon: "fit", hint: "F", fn: fitView },
    { label: "打开 Agent", icon: "spark", hint: "A", fn: function(){ togglePanel("agentPanel", true); } },
    { label: "日志", icon: "paste", hint: "L", fn: function(){ togglePanel("logPanel", true); } },
    { label: "设置", icon: "settings", hint: ",", fn: openSettings }
  ];
}
function nodeMenuItems(n){
  if (n.type === "group") return [
    { label: "进入子层", icon: "branch", fn: function(){ enterGroup(n); } },
    { label: "解组", icon: "x", fn: function(){ ungroupNode(n); } },
    { label: "复制组", icon: "copy", fn: function(){ duplicateNode(n); } },
    { sep: true },
    { label: "删除组及子节点", icon: "trash", danger: true, fn: function(){
        var ids = [n.id].concat(state.nodes.filter(function(k){ return k.layerId === n.id; })
          .map(function(k){ return k.id; }));
        showConfirm("删除组「" + n.title + "」和里面 " + (ids.length - 1) + " 个节点？", "删除",
          function(){ deleteNodes(ids); }); } }
  ];
  return [
    { label: editorNodeId === n.id ? "关闭编辑窗口" : "打开编辑窗口", icon: "edit",
      fn: function(){ toggleEditor(n); } },
    { label: "派生图片节点", icon: "image", fn: function(){ deriveNode(n, "image"); } },
    { label: "派生视频节点", icon: "video", fn: function(){ deriveNode(n, "video"); } },
    { label: "复制节点", icon: "copy", fn: function(){ duplicateNode(n); } },
    { sep: true },
    { label: n.confirmed ? "撤回定版" : "确认定版", icon: n.confirmed ? "undo" : "check",
      disabled: !n.media, fn: function(){ n.confirmed = !n.confirmed; renderNode(n); save(); } },
    { label: "下载媒体", icon: "download", disabled: !n.media, fn: function(){ downloadMedia(n); } },
    { label: "建组（选中多节点）", icon: "branch", disabled: Object.keys(selected).length < 2,
      fn: createGroupFromSelection },
    { sep: true },
    { label: "删除节点", icon: "trash", danger: true, fn: function(){ deleteNodes([n.id]); } }
  ];
}
var pendingUploadAt = null;
function pasteFromClipboard(atWorld){
  if (navigator.clipboard && navigator.clipboard.read){
    navigator.clipboard.read().then(function(items){
      var files = [];
      var chain = Promise.resolve();
      items.forEach(function(it){
        it.types.forEach(function(t){
          if (t.indexOf("image/") === 0 || t.indexOf("video/") === 0){
            chain = chain.then(function(){ return it.getType(t); }).then(function(blob){
              files.push(new File([blob], "粘贴." + t.split("/")[1], { type: t }));
            });
          }
        });
      });
      return chain.then(function(){
        if (files.length) handleFiles(files, atWorld);
        else toast("剪贴板里没有图片/视频，可以直接按 Ctrl/Cmd+V 粘贴", true);
      });
    }).catch(function(){ toast("浏览器不让读剪贴板，直接按 Ctrl/Cmd+V 粘贴即可", true); });
  } else {
    toast("直接按 Ctrl/Cmd+V 粘贴即可");
  }
}
document.addEventListener("contextmenu", function(e){
  if (rightDragMoved){ rightDragMoved = false; e.preventDefault(); return; }
  if (state.settings.contextMenu === false) return;
  var t = e.target;
  if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT" || t.isContentEditable)) return;
  var nodeEl = t.closest ? t.closest(".node") : null;
  if (nodeEl){
    e.preventDefault();
    var n = nodeById(nodeEl.dataset.id);
    if (!n) return;
    if (!selected[n.id]) selectOnly(n, null);
    showPopMenu(e.clientX, e.clientY, nodeMenuItems(n));
    return;
  }
  if (t === canvasEl || t === worldEl || t === edgesEl){
    e.preventDefault();
    var w = screenToWorld(e.clientX, e.clientY);
    showPopMenu(e.clientX, e.clientY, canvasMenuItems(w.x, w.y));
  }
});
/* 手机长按 = 右键 */
var longPress = null;
document.addEventListener("pointerdown", function(e){
  if (e.pointerType !== "touch" || state.settings.contextMenu === false) return;
  var t = e.target;
  if (t.closest && t.closest("button,textarea,input,select,video,.handle,#toolbar,#topbar,#agentPanel,#logPanel,#modalBack")) return;
  var nodeEl = t.closest ? t.closest(".node") : null;
  if (!nodeEl && t !== canvasEl && t !== worldEl && t !== edgesEl) return;
  var sx = e.clientX, sy = e.clientY;
  longPress = setTimeout(function(){
    longPress = null;
    if (nodeEl){
      var n = nodeById(nodeEl.dataset.id);
      if (n){ selectOnly(n, null); showPopMenu(sx, sy, nodeMenuItems(n)); }
    } else {
      var w = screenToWorld(sx, sy);
      showPopMenu(sx, sy, canvasMenuItems(w.x, w.y));
    }
  }, 550);
  function cancel(){ if (longPress){ clearTimeout(longPress); longPress = null; }
    document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", cancel); }
  function mv(ev){ if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 12) cancel(); }
  document.addEventListener("pointermove", mv);
  document.addEventListener("pointerup", cancel);
});

/* ============ Agent ============ */
var agentMsgs = [];       /* [{role,text,card:{kind,nodeId,shots,before,after,ids}}] */
var agentRefs = [];       /* @ 顺序对应的节点 id */
var agentUploadPending = false;
function agentRefsAdd(n){
  if (agentRefs.indexOf(n.id) < 0) agentRefs.push(n.id);
  var ta = document.getElementById("agentText");
  var token = "@" + agentRefs.length;
  ta.value = (ta.value ? ta.value.replace(/\s+$/, "") + " " : "") + token + " ";
  togglePanel("agentPanel", true);
}
function pushAgent(role, text, card){
  agentMsgs.push({ role: role, text: text || "", card: card || null });
  if (agentMsgs.length > 200) agentMsgs = agentMsgs.slice(agentMsgs.length - 200);
  syncWorkflow(); save(); renderAgentMsgs();
}
function renderAgentMsgs(){
  var box = document.getElementById("agentMsgs");
  if (!box) return;
  box.innerHTML = agentMsgs.map(function(m, i){
    var card = "";
    if (m.card){
      var c = m.card;
      if (c.kind === "result"){
        var n = nodeById(c.nodeId);
        card = '<div class="agentcard"><div class="actitle">' + esc(n ? n.title : "节点已删除") + '</div>' +
          (c.logic ? '<details><summary>画面逻辑</summary><p>' + esc(c.logic) + '</p></details>' : "") +
          '<div class="acbtns"><button data-agent="locate" data-i="' + i + '">定位</button>' +
          '<button data-agent="regen" data-i="' + i + '">重新生成</button>' +
          '<button data-agent="del" data-i="' + i + '">删除</button></div></div>';
      } else if (c.kind === "plan"){
        card = '<div class="agentcard"><div class="actitle">' + esc(c.title || "计划") + '</div>' +
          '<ol class="aclist">' + (c.items || []).map(function(x){ return "<li>" + esc(x) + "</li>"; }).join("") + '</ol>' +
          (c.done ? '<div class="acdone">已执行</div>' :
            '<div class="acbtns"><button data-agent="confirm" data-i="' + i + '" class="primary">确认执行</button>' +
            '<button data-agent="cancelplan" data-i="' + i + '">取消</button></div>') + '</div>';
      } else if (c.kind === "optimize"){
        card = '<div class="agentcard"><div class="aclabel">原提示词</div><p>' + esc(c.before) + '</p>' +
          '<div class="aclabel">优化后</div><p>' + esc(c.after) + '</p>' +
          (c.done ? '<div class="acdone">已应用</div>' :
            '<div class="acbtns"><button data-agent="applyopt" data-i="' + i + '" class="primary">应用</button>' +
            '<button data-agent="cancelplan" data-i="' + i + '">不用</button></div>') + '</div>';
      }
    }
    return '<div class="amsg ' + m.role + '">' +
      (m.text ? '<div class="abubble">' + esc(m.text) + '</div>' : "") + card + '</div>';
  }).join("");
  box.scrollTop = box.scrollHeight;
  box.querySelectorAll("[data-agent]").forEach(function(b){
    b.onclick = function(){ agentCardAction(b.dataset.agent, +b.dataset.i); };
  });
}
function agentCardAction(act, i){
  var m = agentMsgs[i]; if (!m || !m.card) return;
  var c = m.card;
  if (act === "locate"){ var n = nodeById(c.nodeId); if (n) locateNode(n); }
  else if (act === "regen"){ var n2 = nodeById(c.nodeId); if (n2){ locateNode(n2); generate(n2); } }
  else if (act === "del"){
    var n3 = nodeById(c.nodeId);
    if (!n3) return;
    if (n3.confirmed) showConfirm("「" + n3.title + "」已定版，确认删除？", "删除", function(){ deleteNodes([n3.id]); renderAgentMsgs(); });
    else { deleteNodes([n3.id]); renderAgentMsgs(); }
  }
  else if (act === "confirm"){ c.done = true; executePlan(c.plan, true); renderAgentMsgs(); save(); }
  else if (act === "cancelplan"){ c.done = true; pushAgent("agent", "已取消。"); }
  else if (act === "applyopt"){
    var n4 = nodeById(c.nodeId);
    if (n4){ setNodePrompt(n4, c.after, true); n4.expanded = true; renderAll(n4.id); save(); }
    c.done = true; renderAgentMsgs(); save();
    logEvent("info", "Agent", "应用优化提示词到「" + (n4 ? n4.title : "") + "」");
  }
}
function selectedNode(){
  var ids = Object.keys(selected);
  return ids.length === 1 ? nodeById(ids[0]) : null;
}
function agentContext(){
  return {
    workflow: activeWorkflow() ? activeWorkflow().name : "",
    layer: state.layerPath.map(function(id){ var g = nodeById(id); return g ? g.title : ""; }),
    selected: (function(){ var n = selectedNode();
      return n ? { id: n.id, title: n.title, type: n.type, prompt: n.prompt, confirmed: n.confirmed } : null; })(),
    refs: agentRefs.map(function(id, i){ var n = nodeById(id);
      return n ? { token: "@" + (i+1), id: n.id, title: n.title, type: n.type, confirmed: n.confirmed } : null; })
      .filter(Boolean),
    nodes: layerNodes().slice(0, 40).map(function(n){
      return { id: n.id, title: n.title, type: n.type, confirmed: n.confirmed, hasMedia: !!n.media }; })
  };
}
var AGENT_SYSTEM = "你是节点画布制作助手。只输出一个 JSON 对象，不要解释。格式：" +
  '{"reply":"给用户的一句话","actions":[{"type":"create_image|create_video|derive|optimize_prompt|storyboard|organize|delete|reply",' +
  '"prompt":"提示词","title":"节点名","nodeId":"目标节点id(可选)","deriveType":"image|video",' +
  '"shots":[{"title":"镜头名","prompt":"该镜提示词","type":"image|video"}],' +
  '"logic":"画面逻辑：空间布局/人物朝向/机位/反向约束"}]}。' +
  "规则：只描述画面默认 create_image；提到视频/动起来/镜头运动用 create_video；" +
  "基于选中或@节点用 derive 并填 nodeId；优化提示词用 optimize_prompt，prompt 填优化后的完整提示词；" +
  "拆分镜用 storyboard 给 shots；整理画布用 organize；删除用 delete 并填 nodeId。" +
  "提示词里引用素材用 @1 @2 对应上下文 refs。不要编造不存在的 nodeId。";
function parseAgentPlan(content){
  var m = String(content || "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    var j = JSON.parse(m[0]);
    if (!j || !Array.isArray(j.actions)) return null;
    var okTypes = ["create_image","create_video","derive","optimize_prompt","storyboard","organize","delete","reply"];
    j.actions = j.actions.filter(function(a){ return a && okTypes.indexOf(a.type) >= 0; });
    if (!j.actions.length) return null;
    return j;
  } catch(e){ return null; }
}
function localIntent(text){
  var t = text;
  var sel = selectedNode();
  var refId = agentRefs[0] || (sel && sel.id);
  if (/拆.*分镜|分镜/.test(t)){
    var base = sel && sel.prompt ? sel.prompt : t.replace(/拆.*分镜|分镜/g, "").trim();
    return { reply: "先出分镜计划，你确认后我再建节点（不自动生成）。", actions: [{ type: "storyboard",
      shots: [1,2,3,4].map(function(i){
        return { title: "镜头 " + i, type: "video",
          prompt: base + "（第 " + i + " 镜）" }; }) }] };
  }
  if (/整理/.test(t)) return { reply: "先出整理计划，你确认后执行。", actions: [{ type: "organize" }] };
  if (/优化.*提示词|改.*提示词/.test(t) && sel){
    return { reply: "优化好了，你看对比，点应用才写回。", actions: [{ type: "optimize_prompt",
      nodeId: sel.id, prompt: sel.prompt + "\n" + logicTextFor(sel.prompt) }] };
  }
  if (/删除|删掉/.test(t) && refId)
    return { reply: "删除前先确认。", actions: [{ type: "delete", nodeId: refId }] };
  if (/(派生|基于|参考.*生成|用这张|用这个)/.test(t) && refId){
    var vt = /视频|动起来|运动|镜头/.test(t);
    return { reply: "基于引用节点派生。", actions: [{ type: "derive", nodeId: refId,
      deriveType: vt ? "video" : "image", prompt: t }] };
  }
  var isVideo = /视频|动起来|运动|镜头推|镜头拉|走动|跑动|飘动/.test(t);
  return { reply: isVideo ? "建视频节点生成。" : "建图片节点生成。",
    actions: [{ type: isVideo ? "create_video" : "create_image", prompt: t,
      logic: logicTextFor(t) }] };
}
function planNeedsConfirm(plan){
  var genCount = plan.actions.filter(function(a){
    return ["create_image","create_video","derive"].indexOf(a.type) >= 0; }).length;
  if (genCount > Math.max(1, +state.settings.agentBatchLimit || 6)) return true;
  if (state.settings.agentCostConfirm !== false && genCount > 1) return true;
  return genCount > 1 || plan.actions.some(function(a){
    return ["storyboard","organize","delete"].indexOf(a.type) >= 0; });
}
function planSummaryItems(plan){
  return plan.actions.map(function(a){
    if (a.type === "storyboard") return "拆分镜建 " + (a.shots || []).length + " 个节点（不自动生成）：" +
      (a.shots || []).map(function(x){ return x.title; }).join("、");
    if (a.type === "organize") return "把当前层 " + layerNodes().length + " 个节点按网格排整齐";
    if (a.type === "delete"){ var n = nodeById(a.nodeId);
      return "删除节点「" + (n ? n.title : a.nodeId) + "」" + (n && n.confirmed ? "（已定版）" : ""); }
    if (a.type === "create_video" || a.type === "derive"){
      var tmp = { type: "video", duration: state.settings.defDuration || 5,
        resolution: state.settings.defRes || "480p" };
      var est = estimateVideoCost(tmp);
      return (a.type === "derive" ? "派生" : "新建") + "视频节点并生成" +
        (est.known ? "，预估 " + fmtYuan(est.total) : "");
    }
    return "新建图片节点并生成";
  });
}
function executePlan(plan, confirmed){
  logEvent("info", "Agent", "执行计划：" + plan.actions.map(function(a){ return a.type; }).join(","));
  plan.actions.forEach(function(a){
    if (a.type === "reply") return;
    if (a.type === "create_image" || a.type === "create_video"){
      var type = a.type === "create_video" ? "video" : "image";
      var c = viewCenterWorld();
      var spot = findFreeSpot(c.x - 150, c.y - 120);
      var n = createNode(type, spot.x, spot.y);
      if (a.title) n.title = a.title;
      setNodePrompt(n, a.prompt || "", true);
      n.logic = a.logic || logicTextFor(n.prompt);
      agentRefs.forEach(function(id){
        var u = nodeById(id);
        if (u && (u.layerId || null) === currentLayerId() && u.type !== "group") addRef(n, id);
      });
      n.expanded = true;
      selected = {}; selected[n.id] = true;
      renderAll(); save();
      pushAgent("agent", "", { kind: "result", nodeId: n.id,
        logic: state.settings.logicExpand === false ? "" : n.logic });
      generate(n, { skipCostConfirm: !!confirmed });
    }
    else if (a.type === "derive"){
      var up = nodeById(a.nodeId) || selectedNode() || nodeById(agentRefs[0]);
      if (!up){ pushAgent("agent", "没找到要派生的节点，先选中或 @ 一个。"); return; }
      var dn = deriveNode(up, a.deriveType === "video" ? "video" : "image");
      if (a.prompt){
        var keep = dn.prompt;
        setNodePrompt(dn, a.prompt + (keep ? " " + keep : ""), true);
      }
      dn.logic = a.logic || logicTextFor(dn.prompt);
      renderAll(dn.id); save();
      pushAgent("agent", "", { kind: "result", nodeId: dn.id, logic: dn.logic });
      if (a.prompt) generate(dn, { skipCostConfirm: !!confirmed });
    }
    else if (a.type === "optimize_prompt"){
      var t = nodeById(a.nodeId) || selectedNode();
      if (!t){ pushAgent("agent", "先选中一个节点，我再优化它的提示词。"); return; }
      pushAgent("agent", "", { kind: "optimize", nodeId: t.id, before: t.prompt, after: a.prompt || t.prompt });
    }
    else if (a.type === "storyboard"){
      var shots = a.shots || [];
      var base = viewCenterWorld();
      var prev = null;
      shots.forEach(function(sh, i){
        var sn = createNode(sh.type === "image" ? "image" : "video",
          base.x - 150 + i * 360, base.y - 120);
        sn.title = sh.title || ("镜头 " + (i + 1));
        setNodePrompt(sn, sh.prompt || "", true);
        sn.logic = logicTextFor(sn.prompt);
        if (prev) addRef(sn, prev.id);
        prev = sn;
      });
      renderAll(); save(); fitView();
      pushAgent("agent", "分镜节点建好了（" + shots.length + " 个），没有自动生成，你逐个确认提示词再生成。");
    }
    else if (a.type === "organize"){
      var nodes = layerNodes().slice().sort(function(x, y){ return x.y - y.y || x.x - y.x; });
      var cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
      var origin = nodes.length ? { x: Math.min.apply(null, nodes.map(function(n){ return n.x; })),
        y: Math.min.apply(null, nodes.map(function(n){ return n.y; })) } : { x: 0, y: 0 };
      nodes.forEach(function(n, i){
        n.x = origin.x + (i % cols) * 360;
        n.y = origin.y + Math.floor(i / cols) * 420;
      });
      renderAll(); save(); fitView();
      pushAgent("agent", "当前层已按网格排好。");
    }
    else if (a.type === "delete"){
      var dn2 = nodeById(a.nodeId) || selectedNode();
      if (!dn2){ pushAgent("agent", "没找到要删除的节点。"); return; }
      deleteNodes([dn2.id]);
      pushAgent("agent", "已删除「" + dn2.title + "」，画布底部可撤销。");
    }
  });
}
function handleAgentPlan(plan, viaLocal, note){
  if (plan.reply) pushAgent("agent", plan.reply + (note ? "\n" + note : ""));
  else if (note) pushAgent("agent", note);
  if (planNeedsConfirm(plan)){
    pushAgent("agent", "", { kind: "plan", title: "执行计划（先确认）",
      items: planSummaryItems(plan), plan: plan });
  } else {
    executePlan(plan, false);
  }
}
function agentSend(){
  if (!state.workflows.length){ toast("先新建一个项目，Agent 才能往画布里建节点", true); return; }
  var ta = document.getElementById("agentText");
  var text = ta.value.trim();
  if (!text) return;
  ta.value = "";
  pushAgent("user", text);
  logEvent("info", "Agent", "指令：" + text.slice(0, 80));
  var textCfg = providerCfgFor("text");
  if (state.settings.agentPreferLocal || providerKeyMissing(textCfg)){
    handleAgentPlan(localIntent(text), true,
      state.settings.agentPreferLocal ? "（设置里开了优先本地解析）" : "（文本厂商未填 Key，走了本地解析）");
    agentRefs = []; return;
  }
  pushAgent("agent", "思考中…");
  var thinkingIdx = agentMsgs.length - 1;
  var chatReq;
  try { chatReq = buildChatRequest(text); }
  catch(e){
    agentMsgs.splice(thinkingIdx, 1);
    handleAgentPlan(localIntent(text), true, "（" + e.message + "，走了本地解析）");
    agentRefs = []; return;
  }
  providerHeaders(chatReq.cfg).then(function(headers){
    return apiJsonRetry(chatReq.url, { method: "POST", headers: headers,
      body: JSON.stringify(chatReq.body) });
  }).then(function(j){
    var content = j && j.choices && j.choices[0] && j.choices[0].message &&
      j.choices[0].message.content;
    var plan = parseAgentPlan(content);
    agentMsgs.splice(thinkingIdx, 1);
    if (!plan){
      logEvent("warn", "Agent", "文本模型返回不是合法 JSON 计划，降级本地解析");
      handleAgentPlan(localIntent(text), true, "（文本模型没给出合法计划，走了本地解析）");
    } else {
      handleAgentPlan(plan, false, "");
    }
    agentRefs = [];
  }).catch(function(err){
    agentMsgs.splice(thinkingIdx, 1);
    logEvent("error", "Agent", "文本模型调用失败：" + String(err.message || err).slice(0, 200));
    handleAgentPlan(localIntent(text), true,
      "（文本模型调用失败：" + String(err.message || err).slice(0, 120) + "，走了本地解析）");
    agentRefs = [];
  });
}
/* Agent @ 选择器（复用 atpicker） */
function agentMaybePicker(){
  var ta = document.getElementById("agentText");
  var pos = ta.selectionStart;
  var m = ta.value.slice(0, pos).match(/@([^\s@]*)$/);
  if (!m){ closePicker(); return; }
  var kw = m[1];
  var items = layerNodes().filter(function(u){
    return u.type !== "group" && agentRefs.indexOf(u.id) < 0 && (!kw || u.title.indexOf(kw) >= 0);
  });
  var box = document.getElementById("atpicker");
  var rect = ta.getBoundingClientRect();
  box.style.left = Math.max(8, Math.min(rect.left, innerWidth - 260)) + "px";
  box.style.top = Math.max(8, rect.top - Math.min(308, 60 + items.length * 50) - 8) + "px";
  box.innerHTML = (items.length ? items.map(function(u){
    var thumb = u.media && u.type === "image" ? '<img src="' + u.media + '" alt="">'
      : '<span class="rv">' + icon(u.type) + '</span>';
    return '<button data-apick="' + u.id + '">' + thumb + '<span class="ptitle">' + esc(u.title) +
      '</span><span class="pmeta">' + (u.media ? (u.confirmed ? "已定版" : "未定版") : "空节点") + '</span></button>';
  }).join("") : '<div class="none">当前层没有可引用的节点（@ 只在同一层内）。</div>') +
    '<button data-apick="__upload" class="up">' + icon("upload") + '<span>上传图片/视频并引用</span></button>';
  box.style.display = "block";
  picker.open = true; picker.nodeId = "__agent";
  box.querySelectorAll("[data-apick]").forEach(function(b){
    b.addEventListener("mousedown", function(ev){
      ev.preventDefault();
      /* 删掉手打的 @片段，换成编号 */
      var end = ta.selectionStart;
      var atPos = end - m[0].length;
      ta.value = (ta.value.slice(0, atPos) + ta.value.slice(end)).replace(/\s+$/, "");
      closePicker();
      if (b.dataset.apick === "__upload"){
        agentUploadPending = true;
        document.getElementById("agentFileInput").click();
      } else {
        var n = nodeById(b.dataset.apick);
        if (n) agentRefsAdd(n);
        ta.focus();
      }
    });
  });
}

/* ============ 设置（多厂商 + 高自由度） / 导出导入 ============ */
var SETTINGS_SCHEMA = [
  /* API 通用 */
  { cat:"api", key:"customHeaders", label:"全局自定义请求头 JSON", type:"textarea",
    hint:'如 {"X-Custom":"1"}，合并进所有厂商请求；厂商自己的请求头优先' },
  { cat:"api", key:"extraParamsVideo", label:"视频额外请求参数 JSON", type:"textarea",
    hint:"合并进视频请求体，如 {\"cfg_scale\":0.5}；厂商额外参数优先" },
  { cat:"api", key:"extraParamsImage", label:"图片额外请求参数 JSON", type:"textarea", hint:"合并进图片请求体" },
  { cat:"api", key:"extraParamsText", label:"文本额外请求参数 JSON", type:"textarea", hint:"合并进 Agent 文本请求体" },
  { cat:"api", key:"timeoutSec", label:"单次请求超时", type:"number", min:10, max:900, step:10, unit:"秒" },
  { cat:"api", key:"pollSec", label:"视频/图片轮询间隔", type:"number", min:2, max:60, step:1, unit:"秒" },
  { cat:"api", key:"retryCount", label:"失败自动重试次数", type:"number", min:0, max:5, step:1,
    hint:"只重试网络失败/5xx/429，提交类请求重试可能重复扣费，慎设" },
  { cat:"api", key:"concurrency", label:"同时生成上限", type:"number", min:1, max:8, step:1,
    hint:"超过自动排队，前面完成自动开始" },
  /* 生成默认 */
  { cat:"gen", key:"defRatioImg", label:"图片默认比例", type:"ratio",
    hint:"节点里改一次比例会自动更新这里；也可填任意比例如 5:4" },
  { cat:"gen", key:"defRatioVid", label:"视频默认比例", type:"ratio", allowAdaptive:true,
    hint:"节点里改一次比例会自动更新这里；图片与视频互不影响" },
  { cat:"gen", key:"defRes", label:"视频默认清晰度", type:"select", options:["480p","720p","1080p"] },
  { cat:"gen", key:"defDuration", label:"视频默认时长", type:"number", min:4, max:30, step:1, unit:"秒" },
  { cat:"gen", key:"defAudio", label:"视频默认生成声音", type:"check" },
  { cat:"gen", key:"negPrompt", label:"默认负面提示词", type:"textarea",
    hint:"支持负面词的厂商会带上（可灵/万相/Pika 等）" },
  { cat:"gen", key:"promptPrefix", label:"提示词前缀模板", type:"text", hint:"每次生成自动加在提示词前面" },
  { cat:"gen", key:"promptSuffix", label:"提示词后缀模板", type:"text", hint:"每次生成自动加在提示词后面" },
  { cat:"gen", key:"seedMode", label:"随机种子", type:"select",
    options:[["random","每次随机"],["fixed","固定种子"]] },
  { cat:"gen", key:"seedValue", label:"固定种子值", type:"number", min:0, max:2147483647, step:1 },
  { cat:"gen", key:"watermark", label:"生成结果带水印", type:"check" },
  { cat:"gen", key:"draftMode", label:"样片/草稿模式", type:"check",
    hint:"视频强制 480p、图片降尺寸先验效果，定版再关" },
  { cat:"gen", key:"confirmGate", label:"确认门", type:"check", hint:"上游未定版时拦截下游生成" },
  { cat:"gen", key:"logicExpand", label:"画面逻辑扩写", type:"check",
    hint:"生成前把空间布局、朝向、机位与反向约束写进提示词" },
  { cat:"gen", key:"autoConfirm", label:"生成后自动定版", type:"check" },
  { cat:"gen", key:"costThreshold", label:"费用确认阈值", type:"number", min:0, max:1000, step:0.5, unit:"元",
    hint:"预估超过先确认；0 = 不确认" },
  { cat:"gen", key:"downloadTemplate", label:"下载文件名模板", type:"text",
    hint:"可用 {title} {type} {date} {id}" },
  { cat:"gen", key:"defPromptMode", label:"提示词默认模式", type:"select",
    options:[["struct","结构化（分框+选项标签）"],["free","自由写（单框自由打字）"]],
    hint:"图片/视频编辑窗口顶部也可随时切换；新建节点用上次切换的模式" },
  { cat:"gen", key:"hiddenPromptWords", label:"隐藏的默认选项词", type:"textarea",
    hint:"图片/视频结构化选项里不想看到的词，逗号分隔；默认词不能改字，只能隐藏" },
  /* Agent */
  { cat:"agent", key:"agentTemp", label:"文本模型温度", type:"number", min:0, max:2, step:0.1 },
  { cat:"agent", key:"agentSystem", label:"Agent 系统提示词", type:"textarea",
    hint:"留空用内置。改了也要保持输出 JSON 计划格式，否则自动降级本地解析" },
  { cat:"agent", key:"agentPreferLocal", label:"优先本地解析", type:"check",
    hint:"不调文本模型，直接用本地关键词路由（免费但笨一些）" },
  { cat:"agent", key:"agentBatchLimit", label:"批量生成上限", type:"number", min:1, max:20, step:1,
    hint:"一次计划超过这个数量先出确认卡" },
  { cat:"agent", key:"agentCostConfirm", label:"批量先确认费用", type:"check" },
  /* 外观 */
  { cat:"look", key:"theme", label:"主题", type:"select",
    options:[["dark","深色"],["light","浅色"],["system","跟随系统"]] },
  { cat:"look", key:"accent", label:"强调色", type:"color" },
  { cat:"look", key:"nodeWidth", label:"节点宽度", type:"number", min:220, max:520, step:10, unit:"px" },
  { cat:"look", key:"fontSize", label:"界面字号", type:"number", min:12, max:18, step:1, unit:"px" },
  { cat:"look", key:"dots", label:"点阵背景", type:"check" },
  { cat:"look", key:"dotGap", label:"点阵间距", type:"number", min:12, max:64, step:2, unit:"px" },
  { cat:"look", key:"dotSize", label:"点阵大小", type:"number", min:0.5, max:3, step:0.25, unit:"px" },
  { cat:"look", key:"bgColor", label:"画布背景色", type:"color", allowEmpty:true, hint:"留空跟随主题" },
  { cat:"look", key:"animations", label:"界面动画", type:"check" },
  { cat:"look", key:"glassMode", label:"玻璃效果", type:"select",
    options:[["full","完整（真折射）"],["smooth","流畅（关折射）"]],
    hint:"卡顿时选流畅：关掉边缘折射滤镜，只留轻毛玻璃，滑动更跟手" },
  { cat:"look", key:"toolbarSide", label:"工具栏位置", type:"select",
    options:[["left","左侧"],["right","右侧"]] },
  { cat:"look", key:"agentWidth", label:"Agent/日志面板宽度", type:"number", min:300, max:640, step:20, unit:"px" },
  /* 交互 */
  { cat:"interact", key:"zoomSens", label:"缩放灵敏度", type:"number", min:0.3, max:3, step:0.1, unit:"×" },
  { cat:"interact", key:"panMode", label:"平移画布方式", type:"select",
    options:[["left","左键拖"],["space","空格+拖"],["middle","中键拖"],["right","右键拖（点击出菜单）"]] },
  { cat:"interact", key:"dblClick", label:"双击画布", type:"select",
    options:[["expand","无（默认）"],["image","新建图片节点"],["video","新建视频节点"],["fit","适应画布"],["none","禁用"]] },
  { cat:"interact", key:"deleteConfirm", label:"Delete 删除先确认", type:"check" },
  { cat:"interact", key:"nodeExpanded", label:"新建节点默认打开编辑窗口", type:"check" },
  { cat:"interact", key:"contextMenu", label:"右键菜单", type:"check",
    hint:"关掉恢复浏览器默认右键；手机长按同理" },
  /* 数据 */
  { cat:"data", key:"autosaveMs", label:"自动保存防抖", type:"number", min:0, max:5000, step:50, unit:"毫秒" },
  { cat:"data", key:"logLimit", label:"日志保留条数", type:"number", min:50, max:5000, step:50 },
  { cat:"data", key:"storageWarnMB", label:"存储占用提醒阈值", type:"number", min:0, max:100, step:1, unit:"MB",
    hint:"0 = 不提醒" },
  { cat:"data", key:"exportWithKey", label:"导出默认带 API Key", type:"check",
    hint:"默认关。打开后导出 JSON 会含各厂商 Key，别分享给别人" }
];
var SETTING_CATS = { api:"API", gen:"生成默认", agent:"Agent", look:"外观", interact:"交互", data:"数据" };
function gcd(a, b){ return b ? gcd(b, a % b) : a; }
function normalizeRatioInput(v, allowAdaptive){
  v = String(v || "").trim();
  if (allowAdaptive && (v === "adaptive" || v === "自适应")) return "adaptive";
  var m = v.match(/^(\d+)\s*[:：x×/]\s*(\d+)$/);
  if (!m) return null;
  var a = +m[1], b = +m[2];
  if (!a || !b || a > 64 || b > 64) return null;
  var g = gcd(a, b);
  return (a/g) + ":" + (b/g);
}
function applyAppearance(){
  var s = state.settings;
  var dark = s.theme === "dark" ||
    (s.theme === "system" && window.matchMedia &&
     window.matchMedia("(prefers-color-scheme: dark)").matches) ||
    s.theme !== "light";
  document.body.classList.toggle("light", !dark);
  document.body.classList.toggle("noanim", s.animations === false);
  document.body.classList.toggle("glass-smooth", s.glassMode === "smooth");
  if (typeof lgScheduleRefresh === "function") lgScheduleRefresh();
  document.body.classList.toggle("toolbar-right", s.toolbarSide === "right");
  if (typeof fxPlay === "function") requestAnimationFrame(function(){ fxPlay(document); });
  var root = document.documentElement.style;
  root.setProperty("--accent", s.accent || "#8fb0d8");
  var am = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s.accent || "#8fb0d8");
  if (am) root.setProperty("--accent-soft",
    "rgba(" + parseInt(am[1],16) + "," + parseInt(am[2],16) + "," + parseInt(am[3],16) + ",.14)");
  root.setProperty("--nodew", nodeW() + "px");
  root.setProperty("--uifs", (Math.min(18, Math.max(12, +s.fontSize || 14))) + "px");
  root.setProperty("--dotsize", (+s.dotSize || 1.15) + "px");
  root.setProperty("--agentw", Math.min(640, Math.max(300, +s.agentWidth || 380)) + "px");
  if (s.bgColor) root.setProperty("--bg", s.bgColor);
  else root.removeProperty("--bg");
  applyView();
}
function settingRowHtml(item){
  var v = state.settings[item.key];
  var control = "";
  if (item.type === "check"){
    control = '<label class="switch"><input type="checkbox" data-setkey="' + item.key + '"' +
      (v ? " checked" : "") + '><i></i></label>';
  } else if (item.type === "select"){
    control = '<select data-setkey="' + item.key + '">' + item.options.map(function(o){
      var val = Array.isArray(o) ? o[0] : o, lab = Array.isArray(o) ? o[1] : o;
      return '<option value="' + esc(val) + '"' + (String(v) === String(val) ? " selected" : "") +
        '>' + esc(lab) + '</option>';
    }).join("") + '</select>';
  } else if (item.type === "textarea"){
    control = '<textarea data-setkey="' + item.key + '" rows="2" spellcheck="false">' + esc(v || "") + '</textarea>';
  } else if (item.type === "color"){
    control = '<span class="colorfield"><input type="color" data-setkey="' + item.key +
      '" value="' + esc(/^#[0-9a-f]{6}$/i.test(v || "") ? v : "#e8933a") + '">' +
      (item.allowEmpty ? '<button type="button" class="smallbtn" data-clearcolor="' + item.key + '">跟随主题</button>' : "") +
      '</span>';
  } else if (item.type === "ratio"){
    var presets = ["16:9","9:16","1:1","4:3","3:4","3:2","2:3","21:9"];
    if (item.allowAdaptive) presets.push("adaptive");
    control = '<span class="ratiofield"><select data-ratiosel="' + item.key + '">' +
      presets.map(function(r){
        return '<option value="' + r + '"' + (v === r ? " selected" : "") + '>' +
          (r === "adaptive" ? "自适应" : r) + '</option>';
      }).join("") +
      (presets.indexOf(v) < 0 ? '<option value="' + esc(v) + '" selected>' + esc(v) + '</option>' : "") +
      '</select><input type="text" data-setkey="' + item.key + '" value="' + esc(v || "") +
      '" placeholder="任意比例 5:4" spellcheck="false"></span>';
  } else if (item.type === "number"){
    control = '<span class="numfield"><input type="number" data-setkey="' + item.key +
      '" value="' + esc(v) + '" min="' + item.min + '" max="' + item.max + '" step="' + item.step + '">' +
      (item.unit ? '<span>' + item.unit + '</span>' : "") + '</span>';
  } else {
    control = '<input type="text" data-setkey="' + item.key + '" value="' + esc(v || "") +
      '" spellcheck="false" autocomplete="off">';
  }
  var searchText = (item.label + " " + (item.hint || "") + " " + SETTING_CATS[item.cat]).toLowerCase();
  return '<div class="setrow" data-search="' + esc(searchText) + '" data-cat="' + item.cat + '">' +
    '<div class="opttext"><span>' + esc(item.label) + '</span>' +
    (item.hint ? '<small>' + esc(item.hint) + '</small>' : "") + '</div>' +
    '<div class="setctl">' + control +
    '<button type="button" class="resetbtn" data-resetkey="' + item.key + '" title="恢复默认">↺</button>' +
    '</div></div>';
}
function vendorBlockHtml(kind){
  var title = kind === "video" ? "视频厂商" : kind === "image" ? "图片厂商" : "文本 / Agent 厂商";
  var active = state.settings.providerActive[kind];
  var cfg = state.settings.providerCfg[kind][active];
  var p = PROVIDERS[kind][active];
  var opts = Object.keys(PROVIDERS[kind]).map(function(id){
    return '<option value="' + id + '"' + (id === active ? " selected" : "") + '>' +
      esc(PROVIDERS[kind][id].label) + '</option>';
  }).join("");
  function fld(label, key, type, ph){
    return '<div class="setrow" data-search="' + esc((title + label).toLowerCase()) + '">' +
      '<div class="opttext"><span>' + label + '</span></div><div class="setctl">' +
      (type === "textarea"
        ? '<textarea data-vendor="' + kind + '" data-vkey="' + key + '" rows="2" spellcheck="false" placeholder="' + esc(ph || "") + '">' + esc(cfg[key] || "") + '</textarea>'
        : '<input type="' + type + '" data-vendor="' + kind + '" data-vkey="' + key + '" value="' +
          esc(cfg[key] || "") + '" placeholder="' + esc(ph || "") + '" spellcheck="false" autocomplete="off">') +
      '</div></div>';
  }
  var html = '<div class="vendorblock" data-vendorblock="' + kind + '">' +
    '<div class="vendorhead"><span>' + title + '</span>' +
    '<select data-vendoractive="' + kind + '" aria-label="' + title + '">' + opts + '</select>' +
    '<button type="button" class="smallbtn" data-vendortest="' + kind + '">测试连接</button>' +
    '<button type="button" class="smallbtn" data-modeldetect="' + kind + '">检测已开通模型</button></div>' +
    '<p class="vendor-note">' + esc(p.note) + '</p>';
  if (active === "kling"){
    html += fld("AccessKey", "ak", "text", "可灵开放平台 AccessKey");
    html += fld("SecretKey", "sk", "password", "本地签 JWT，不上传");
  } else if (active !== "custom"){
    html += fld("API Key", "key", "password", p.label + " 的 API Key");
  } else {
    html += fld("API Key（可选）", "key", "password", "模板里可用 {{key}} 以外的方式在请求头里填");
  }
  html += fld("Base URL", "base", "text", p.base || "https://…");
  var models = providerModels(kind, active);
  if (models.length){
    var inList = models.concat(detectedExtraModels(kind, active))
      .some(function(m){ return m.id === cfg.model &&
        modelOpened(kind, active, m.id) !== false; });
    var avail = getAvailability(kind, active);
    var rec = recommendedOpenedModel(kind, active, cfg.model);
    var usableNames = avail ? usableModelList(kind, active).map(function(m){ return m.label; }) : [];
    var availHint = avail
      ? "已检测（" + new Date(avail.at).toLocaleString() + "）：选项只放能用的。能用的：" +
        (usableNames.length ? usableNames.join("、") : "（无）")
      : "点上方「检测已开通模型」用 Key 查哪些能真正使用，选项只放能用的";
    html += '<div class="setrow" data-search="' + esc((title + "模型选择 已开通 检测").toLowerCase()) + '">' +
      '<div class="opttext"><span>模型选择</span><small>' + esc(availHint) +
      (rec ? "；当前模型不能用，可切到「" + esc(rec.label) + "」" : "") +
      '</small></div>' +
      '<div class="setctl"><select data-vendormodel="' + kind + '" aria-label="' + title + '模型选择">' +
      modelSelectOptions(kind, active, cfg.model) +
      '<option value="__custom__"' + (!inList ? " selected" : "") + '>自定义（手填下方 ID）</option>' +
      '</select></div></div>' +
      '<div class="setrow" data-search="' + esc((title + "显示全部模型").toLowerCase()) + '">' +
      "<div class=\"opttext\"><span>显示全部模型</span><small>关：选项只放能用的；开：全部显示，未开通灰显</small></div>" +
      '<div class="setctl"><label class="switch"><input type="checkbox" data-modelshowall' +
      (state.settings.modelShowAll ? " checked" : "") +
      '><i></i></label></div></div>' +
      '<div class="testline" data-modeldetectresult="' + kind + '"></div>';
  }
  html += fld("模型 ID", "model", "text", p.model || "模型 ID");
  html += '<div class="setrow" data-search="' + esc((title + "单价").toLowerCase()) + '">' +
    '<div class="opttext"><span>单价（元/秒，0=未知）</span><small>费用预估用；图片按张填这里也可参考</small></div>' +
    '<div class="setctl"><span class="numfield"><input type="number" data-vendor="' + kind +
    '" data-vkey="price" value="' + esc(cfg.price || 0) + '" min="0" step="0.01"><span>元</span></span></div></div>';
  html += fld("厂商额外参数 JSON", "extra", "textarea", '{"key":"value"}');
  html += fld("厂商请求头 JSON", "headers", "textarea", '{"X-Custom":"1"}');
  if (active === "custom"){
    html += fld("提交 URL", "submitUrl", "text", "https://…/generate");
    html += fld("轮询 URL（同步返回留空）", "pollUrl", "text", "https://…/tasks/{{taskId}}");
    html += fld("请求体模板 JSON", "bodyTemplate", "textarea",
      '{"model":"{{model}}","prompt":"{{prompt}}"}');
    html += fld("任务 ID 路径", "taskIdPath", "text", "id / data.task_id");
    html += fld("状态路径", "statusPath", "text", "status");
    html += fld("结果链接路径", "resultPath", "text", "url / data[0].url");
    html += fld("成功状态值（逗号分隔）", "successValues", "text", "succeeded,completed");
  }
  html += '<div class="testline" data-vendortestresult="' + kind + '"></div></div>';
  return html;
}
function presetsHtml(){
  var rows = (state.settings.modelPresets || []).map(function(pr, i){
    return '<div class="presetrow"><span class="pname">' + esc(pr.name) + '</span>' +
      '<span class="pmeta">' + esc(pr.kind) + ' · ' + esc(pr.model) +
      (pr.price ? ' · ¥' + pr.price + '/秒' : "") + '</span>' +
      '<button type="button" class="smallbtn" data-presetapply="' + i + '">应用</button>' +
      '<button type="button" class="smallbtn danger" data-presetdel="' + i + '">删</button></div>';
  }).join("");
  return '<h3 class="sec">模型预设（可增删改）</h3>' + rows +
    '<div class="presetadd">' +
    '<input id="presetName" type="text" placeholder="名称" autocomplete="off">' +
    '<select id="presetKind"><option value="video">视频</option><option value="image">图片</option><option value="text">文本</option></select>' +
    '<input id="presetModel" type="text" placeholder="模型 ID" autocomplete="off" spellcheck="false">' +
    '<input id="presetPrice" type="number" placeholder="单价" min="0" step="0.01">' +
    '<button type="button" class="smallbtn" id="presetAdd">添加</button></div>' +
    '<p class="hint">应用 = 把模型 ID 与单价填进该类型当前厂商。</p>';
}
function customOptionsHtml(){
  var allFields = PF_FIELDS.filter(function(f){ return f.key !== "other"; })
    .map(function(f){ return { key: f.key, label: "图片·" + f.label }; })
    .concat(VID_FIELDS.filter(function(f){ return f.key !== "other"; })
      .map(function(f){ return { key: f.key, label: "视频·" + f.label }; }));
  var rows = (state.settings.customPromptOptions || []).map(function(c, i){
    var fl = allFields.filter(function(f){ return f.key === c.field; })[0];
    return '<div class="presetrow"><span class="pname">' + esc(c.word) + '</span>' +
      '<span class="pmeta">' + esc(fl ? fl.label : c.field) + ' · ' + esc(c.group) + '</span>' +
      '<button type="button" class="smallbtn danger" data-custoptdel="' + i + '">删</button></div>';
  }).join("");
  return '<h3 class="sec">结构化选项自定义词（图片/视频）</h3>' + rows +
    '<div class="presetadd">' +
    '<select id="custOptField">' + allFields
      .map(function(f){ return '<option value="' + f.key + '">' + f.label + '</option>'; }).join("") + '</select>' +
    '<input id="custOptGroup" type="text" placeholder="子类，如 人物" autocomplete="off">' +
    '<input id="custOptWord" type="text" placeholder="选项词" autocomplete="off">' +
    '<button type="button" class="smallbtn" id="custOptAdd">添加</button></div>' +
    '<p class="hint">加进对应子类的选项面板，点选后以不可编辑标签插入。</p>';
}
function hotkeysHtml(){
  var names = { img:"新建图片", vid:"新建视频", upload:"上传", agent:"Agent",
    logs:"日志", fit:"适应画布", settings:"设置", del:"删除选中" };
  return '<h3 class="sec">快捷键（点按钮后按键改键）</h3>' + Object.keys(names).map(function(k){
    return '<div class="setrow" data-search="快捷键 ' + names[k] + '">' +
      '<div class="opttext"><span>' + names[k] + '</span></div>' +
      '<div class="setctl"><button type="button" class="keybtn" data-hotkey="' + k + '">' +
      esc(state.settings.hotkeys[k]) + '</button>' +
      '<button type="button" class="resetbtn" data-resethotkey="' + k + '" title="恢复默认">↺</button></div></div>';
  }).join("") +
  '<p class="hint">Enter 生成、Shift+Enter 换行、Ctrl/Cmd+Z 撤销、Esc 关闭为固定键。</p>';
}
var settingsUiBuilt = false, settingsUiDirty = true;
function buildSettingsUI(){
  ["api","gen","agent","look","interact","data"].forEach(function(cat){
    var pane = document.querySelector('[data-setpane="' + cat + '"]');
    if (!pane) return;
    var extra = pane.querySelector(".pane-extra");
    var extraHtml = extra ? extra.innerHTML : "";
    var html = "";
    if (cat === "api"){
      html += vendorBlockHtml("video") + vendorBlockHtml("image") + vendorBlockHtml("text") + presetsHtml();
    }
    if (cat === "agent"){
      /* DeepSeek 等文本厂商入口直接放 Agent 页顶部，不用去 API 页翻；
         与 API 页文本块是同一份配置，两边改任意一边同步。 */
      html += '<h3 class="sec">Agent 大模型（DeepSeek 在这里选）</h3>' +
        '<p class="hint">下面选文本厂商（DeepSeek / 火山 / OpenAI 兼容等）、填它自己的 API Key、' +
        '选模型、点测试连接即可。与「API」页的文本块是同一份配置，两边同步，每家 Key 分开存。</p>' +
        vendorBlockHtml("text") +
        '<p class="hint">Agent 大模型只负责理解指令、输出结构化 JSON 操作计划，不直接碰画布和图片：' +
        '计划先经本地校验（动作类型、节点引用、数量上限），校验不过或调用失败自动降级本地解析；' +
        '生成类批量操作会先出确认卡，你确认后才执行。所以换大模型不会把图片操作搞错，' +
        '最多是理解得准不准。</p>';
    }
    html += SETTINGS_SCHEMA.filter(function(i){ return i.cat === cat; }).map(settingRowHtml).join("");
    if (cat === "gen") html += customOptionsHtml();
    if (cat === "interact") html += hotkeysHtml();
    html += '<div class="catreset"><button type="button" class="smallbtn" data-resetcat="' + cat +
      '">恢复本类默认</button></div>';
    if (extraHtml) html += '<div class="pane-extra">' + extraHtml + '</div>';
    pane.innerHTML = html;
  });
  bindSettingsUI();
  if (typeof gselEnhanceAll === "function") gselEnhanceAll(document);
  updateStorageInfo();
  settingsUiBuilt = true; settingsUiDirty = false;
}
function afterSettingsChange(){
  syncLegacyFromProviders();
  applyAppearance();
  renderAll();
  updateModelPill();
  save();
}
function bindSettingsUI(){
  document.querySelectorAll("[data-setkey]").forEach(function(el){
    el.addEventListener("change", function(){
      var key = el.dataset.setkey;
      var item = SETTINGS_SCHEMA.filter(function(i){ return i.key === key; })[0];
      var v;
      if (item && item.type === "check") v = el.checked;
      else if (item && item.type === "number"){
        v = +el.value;
        if (isNaN(v)) v = DEFAULT_SETTINGS[key];
        if (item.min != null) v = Math.max(item.min, v);
        if (item.max != null) v = Math.min(item.max, v);
        el.value = v;
      } else if (item && item.type === "ratio"){
        var r = normalizeRatioInput(el.value, item.allowAdaptive);
        if (!r){ toast("比例格式不对，填如 16:9、5:4" + (item.allowAdaptive ? " 或自适应" : ""), true);
          el.value = state.settings[key]; return; }
        v = r; el.value = r;
      } else v = el.value.trim ? el.value.trim() : el.value;
      if ((key === "customHeaders" || key.indexOf("extraParams") === 0) && v){
        try { parseJsonLoose(v, "设置"); }
        catch(e){ toast(e.message + "，已保留原值", true); el.value = state.settings[key] || ""; return; }
      }
      state.settings[key] = v;
      if (key === "defPromptMode") state.settings.lastPromptMode = v;
      logEvent("info", "设置", "修改 " + (item ? item.label : key));
      afterSettingsChange();
    });
  });
  document.querySelectorAll("[data-ratiosel]").forEach(function(el){
    el.addEventListener("change", function(){
      var key = el.dataset.ratiosel;
      state.settings[key] = el.value;
      var input = document.querySelector('[data-setkey="' + key + '"]');
      if (input) input.value = el.value;
      afterSettingsChange();
    });
  });
  document.querySelectorAll("[data-clearcolor]").forEach(function(el){
    el.addEventListener("click", function(){
      state.settings[el.dataset.clearcolor] = "";
      afterSettingsChange();
    });
  });
  document.querySelectorAll("[data-resetkey]").forEach(function(el){
    el.addEventListener("click", function(){
      var key = el.dataset.resetkey;
      state.settings[key] = DEFAULT_SETTINGS[key];
      buildSettingsUI(); afterSettingsChange();
      toast("已恢复默认");
    });
  });
  document.querySelectorAll("[data-resetcat]").forEach(function(el){
    el.addEventListener("click", function(){
      var cat = el.dataset.resetcat;
      SETTINGS_SCHEMA.filter(function(i){ return i.cat === cat; }).forEach(function(i){
        state.settings[i.key] = DEFAULT_SETTINGS[i.key];
      });
      buildSettingsUI(); afterSettingsChange();
      toast("「" + SETTING_CATS[cat] + "」已恢复默认");
    });
  });
  document.querySelectorAll("[data-vendoractive]").forEach(function(el){
    el.addEventListener("change", function(){
      var kind = el.dataset.vendoractive;
      state.settings.providerActive[kind] = el.value;
      logEvent("info", "设置", kind + " 厂商切换为 " + PROVIDERS[kind][el.value].label);
      buildSettingsUI(); afterSettingsChange();
      switchSettingsTab(currentSettingsTab);
    });
  });
  document.querySelectorAll("[data-vendormodel]").forEach(function(el){
    el.addEventListener("change", function(){
      var kind = el.dataset.vendormodel;
      if (el.value === "__custom__"){
        var inp = document.querySelector('[data-vendor="' + kind + '"][data-vkey="model"]');
        if (inp){ inp.focus(); inp.select(); }
        return;
      }
      var active = state.settings.providerActive[kind];
      var cfg = state.settings.providerCfg[kind][active];
      var m = findProviderModel(kind, active, el.value);
      cfg.model = el.value;
      if (m && m.price != null) cfg.price = m.price;
      if (m && m.res && kind === "video") state.settings.defRes = m.res;
      logEvent("info", "设置", kind + " 模型切换为 " + (m ? m.label : el.value));
      buildSettingsUI(); afterSettingsChange(); switchSettingsTab(currentSettingsTab);
      if (m && m.warn) toast("「" + m.label + "」" + m.warn + "，没开通生成会报错");
    });
  });
  document.querySelectorAll("[data-vendor]").forEach(function(el){
    el.addEventListener("change", function(){
      var kind = el.dataset.vendor, vkey = el.dataset.vkey;
      var active = state.settings.providerActive[kind];
      var cfg = state.settings.providerCfg[kind][active];
      var v = vkey === "price" ? Math.max(0, +el.value || 0) : el.value.trim();
      if ((vkey === "extra" || vkey === "headers") && v){
        try { parseJsonLoose(v, "厂商设置"); }
        catch(e){ toast(e.message + "，已保留原值", true); el.value = cfg[vkey] || ""; return; }
      }
      if (vkey === "base"){ v = normalizeBaseUrl(active, v); el.value = v; }
      cfg[vkey] = v;
      /* 文本块在 API 页与 Agent 页各一份，同步另一份的输入值 */
      document.querySelectorAll('[data-vendor="' + kind + '"][data-vkey="' + vkey + '"]')
        .forEach(function(o){ if (o !== el) o.value = v; });
      afterSettingsChange();
    });
  });
  document.querySelectorAll("[data-vendortest]").forEach(function(el){
    el.addEventListener("click", function(){ testVendor(el.dataset.vendortest); });
  });
  document.querySelectorAll("[data-modeldetect]").forEach(function(el){
    el.addEventListener("click", function(){ detectModels(el.dataset.modeldetect); });
  });
  document.querySelectorAll("[data-modelshowall]").forEach(function(el){
    el.addEventListener("change", function(){
      state.settings.modelShowAll = !!el.checked;
      save(); buildSettingsUI(); switchSettingsTab(currentSettingsTab);
      if (typeof renderEditor === "function") renderEditor();
    });
  });
  var addBtn = document.getElementById("presetAdd");
  if (addBtn) addBtn.addEventListener("click", function(){
    var name = document.getElementById("presetName").value.trim();
    var model = document.getElementById("presetModel").value.trim();
    if (!name || !model){ toast("预设名称和模型 ID 都要填", true); return; }
    state.settings.modelPresets.push({ name: name,
      kind: document.getElementById("presetKind").value, model: model,
      price: Math.max(0, +document.getElementById("presetPrice").value || 0) });
    buildSettingsUI(); afterSettingsChange(); switchSettingsTab(currentSettingsTab);
  });
  document.querySelectorAll("[data-presetapply]").forEach(function(el){
    el.addEventListener("click", function(){
      var pr = state.settings.modelPresets[+el.dataset.presetapply];
      if (!pr) return;
      var cfg = state.settings.providerCfg[pr.kind][state.settings.providerActive[pr.kind]];
      cfg.model = pr.model; cfg.price = pr.price || 0;
      buildSettingsUI(); afterSettingsChange(); switchSettingsTab(currentSettingsTab);
      toast("已应用预设「" + pr.name + "」到" + pr.kind + "当前厂商");
    });
  });
  document.querySelectorAll("[data-presetdel]").forEach(function(el){
    el.addEventListener("click", function(){
      state.settings.modelPresets.splice(+el.dataset.presetdel, 1);
      buildSettingsUI(); afterSettingsChange(); switchSettingsTab(currentSettingsTab);
    });
  });
  document.querySelectorAll("[data-hotkey]").forEach(function(el){
    el.addEventListener("click", function(){
      el.textContent = "按键…";
      function capture(e){
        e.preventDefault(); e.stopPropagation();
        document.removeEventListener("keydown", capture, true);
        if (e.key === "Escape"){ el.textContent = state.settings.hotkeys[el.dataset.hotkey]; return; }
        var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        var conflict = Object.keys(state.settings.hotkeys).filter(function(x){
          return x !== el.dataset.hotkey && state.settings.hotkeys[x] === k;
        })[0];
        if (conflict){
          toast("「" + k + "」已被「" + conflict + "」占用，先改掉它", true);
          el.textContent = state.settings.hotkeys[el.dataset.hotkey];
          return;
        }
        state.settings.hotkeys[el.dataset.hotkey] = k;
        el.textContent = k;
        afterSettingsChange();
      }
      document.addEventListener("keydown", capture, true);
    });
  });
  document.querySelectorAll("[data-resethotkey]").forEach(function(el){
    el.addEventListener("click", function(){
      var k = el.dataset.resethotkey;
      state.settings.hotkeys[k] = DEFAULT_SETTINGS.hotkeys[k];
      buildSettingsUI(); afterSettingsChange(); switchSettingsTab("interact");
    });
  });
  var coa = document.getElementById("custOptAdd");
  if (coa) coa.addEventListener("click", function(){
    var word = document.getElementById("custOptWord").value.trim();
    var group = document.getElementById("custOptGroup").value.trim() || "自定义";
    if (!word){ toast("选项词不能为空", true); return; }
    state.settings.customPromptOptions = state.settings.customPromptOptions || [];
    state.settings.customPromptOptions.push({
      field: document.getElementById("custOptField").value, group: group, word: word });
    buildSettingsUI(); afterSettingsChange(); switchSettingsTab("gen");
  });
  document.querySelectorAll("[data-custoptdel]").forEach(function(el){
    el.addEventListener("click", function(){
      state.settings.customPromptOptions.splice(+el.dataset.custoptdel, 1);
      buildSettingsUI(); afterSettingsChange(); switchSettingsTab("gen");
    });
  });
  var ewk = document.getElementById("exportWithKey");
  if (ewk){
    ewk.checked = !!state.settings.exportWithKey;
    ewk.addEventListener("change", function(){
      state.settings.exportWithKey = ewk.checked; save();
    });
  }
  bindDataButtons();
}
function testVendor(kind){
  var cfg = providerCfgFor(kind);
  function show(ok, msg){ document.querySelectorAll('[data-vendortestresult="' + kind + '"]')
    .forEach(function(box){ box.className = "testline " + (ok ? "ok" : "bad"); box.textContent = msg; }); }
  if (providerKeyMissing(cfg)){ show(false, "先填 Key 再测试。"); return; }
  show(true, "正在连接 " + PROVIDERS[kind][cfg._id].label + "（" + cfgBase(cfg) + "）…");
  /* 探活不用 /models：实测方舟 /api/v3/models 的 OPTIONS 404 且无 CORS 头，
     浏览器必 Failed to fetch；而 chat/completions 等生成接口 OPTIONS 200
     且放行跨域。用故意不存在的模型发 chat 请求探活：不产生费用，
     401/403=Key 无效，400/404 模型错误=Key 有效且接口通。 */
  if (cfg._id === "ark" || cfg._id === "openai" || cfg._id === "deepseek"){
    var probeUrl = cfgBase(cfg) + "/chat/completions";
    providerHeaders(cfg).then(function(headers){
      return fetchTimeout(probeUrl, { method: "POST", headers: headers,
        body: JSON.stringify({ model: "__probe_nonexistent_model__",
          messages: [{ role: "user", content: "hi" }], max_tokens: 1 }) });
    }).then(function(r){
      return r.text().then(function(text){ return { status: r.status, text: text }; });
    }).then(function(res){
      var body = res.text || "";
      var authBad = res.status === 401 || res.status === 403 ||
        /invalid.*(api.?key|token)|authentication|unauthorized/i.test(body);
      if (authBad){
        show(false, "Key 无效（HTTP " + res.status + "）：Key 不对、已重置，或账号未开通 API。" +
          describeHttpError(res.status, body));
        logEvent("error", "API", "测试连接 Key 无效 " + providerLabel(kind));
      } else if (res.status === 400 || res.status === 404 || res.status === 422){
        show(true, "连接成功：接口通、Key 有效（探活模型不存在属预期，不产生费用）。" +
          "当前模型「" + cfg.model + "」是否已开通，生成一次即可确认；未开通会报模型错误。");
        logEvent("info", "API", "测试连接成功（探活）" + providerLabel(kind));
      } else if (res.status === 429){
        show(true, "接口通、Key 有效，但被限流或额度不足（HTTP 429），稍后再试或查余额。");
        logEvent("warn", "API", "测试连接限流 " + providerLabel(kind));
      } else if (res.status >= 200 && res.status < 300){
        show(true, "连接成功：接口通、Key 有效。");
        logEvent("info", "API", "测试连接成功 " + providerLabel(kind));
      } else {
        show(false, "连接失败：" + describeHttpError(res.status, body));
        logEvent("error", "API", "测试连接失败 " + providerLabel(kind) + " HTTP " + res.status);
      }
    }).catch(function(err){
      show(false, "连接失败：" + networkErrorText(err, probeUrl));
      logEvent("error", "API", "测试连接失败 " + providerLabel(kind) + "：" +
        String(err.message || err).slice(0, 200));
    });
    return;
  }
  var url = null;
  if (cfg._id === "runway") url = cfgBase(cfg) + "/organization";
  else if (cfg._id === "luma") url = cfgBase(cfg) + "/generations?limit=1";
  else if (cfg._id === "custom") url = fillTemplate(cfg.submitUrl, { model: cfg.model });
  if (!url){
    show(true, PROVIDERS[kind][cfg._id].label + " 没有无副作用的探活接口，配置已保存，生成一次即验证（失败会原样报错）。");
    return;
  }
  providerHeaders(cfg).then(function(headers){
    return apiJson(url, { method: "GET", headers: headers });
  }).then(function(){
    show(true, "连接成功：接口通、Key 有效。");
    logEvent("info", "API", "测试连接成功 " + providerLabel(kind));
  }).catch(function(err){
    show(false, "连接失败：" + (err.message || err));
    logEvent("error", "API", "测试连接失败 " + providerLabel(kind) + "：" + String(err.message || err).slice(0, 200));
  });
}
var currentSettingsTab = "api";
function switchSettingsTab(cat){
  currentSettingsTab = cat;
  var sn = document.querySelector(".settings-nav");
  if (sn && !sn.classList.contains("fxbar")){ sn.classList.add("fxbar"); sn.dataset.fxkey = "setnav"; }
  document.querySelectorAll("[data-settab]").forEach(function(x){
    x.classList.toggle("on", x.dataset.settab === cat);
  });
  document.querySelectorAll("[data-setpane]").forEach(function(pn){
    pn.hidden = pn.dataset.setpane !== cat;
  });
  if (cat === "data") updateStorageInfo();
  fxPlay(document.querySelector(".settings-nav"));
}
function fillSettingsForm(){ buildSettingsUI(); }
function readSettingsForm(){ syncLegacyFromProviders(); save(); }
function updateStorageInfo(){
  var el = document.getElementById("storageInfo"); if (!el) return;
  var total = 0;
  try {
    for (var i = 0; i < localStorage.length; i++){
      var k = localStorage.key(i);
      total += (localStorage.getItem(k) || "").length * 2;
    }
  } catch(e){}
  el.textContent = "约 " + (total / 1024 / 1024).toFixed(2) + " MB（项目+日志+设置）";
}
function openSettings(){
  /* 设置 UI 缓存：没脏就不重建六个面板（重建是打开设置卡顿主因） */
  if (!settingsUiBuilt || settingsUiDirty) buildSettingsUI();
  else updateStorageInfo();
  var search = document.getElementById("settingsSearch");
  if (search) search.value = "";
  document.getElementById("modalBack").classList.add("open");
  lgFlowIn(document.querySelector(".modal"), lgLastTrigger);
  requestAnimationFrame(function(){
    fxPlay(document.querySelector(".settings-nav"));
  });
}
function closeSettings(){
  var back = document.getElementById("modalBack");
  if (!back.classList.contains("open")) return;
  save();
  lgFlowOut(document.querySelector(".modal"), lgLastTrigger, function(){
    back.classList.remove("open");
  });
}
document.getElementById("modalBack").addEventListener("pointerdown", function(e){
  if (e.target === this) closeSettings();
});
document.getElementById("btnCloseSettings").addEventListener("click", function(){
  closeSettings();
  toast("设置已保存到这台设备的浏览器本地");
});
document.getElementById("btnCloseX").addEventListener("click", closeSettings);
document.getElementById("modelPill").addEventListener("click", openSettings);
document.querySelectorAll("[data-settab]").forEach(function(b){
  b.addEventListener("click", function(){
    var search = document.getElementById("settingsSearch");
    if (search && search.value){ search.value = ""; filterSettings(""); }
    switchSettingsTab(b.dataset.settab);
  });
});
function filterSettings(q){
  q = String(q || "").trim().toLowerCase();
  if (!q){
    document.querySelectorAll(".setrow,.vendorblock").forEach(function(r){ r.style.display = ""; });
    var on = document.querySelector("[data-settab].on");
    switchSettingsTab(on ? on.dataset.settab : "api");
    return;
  }
  document.querySelectorAll("[data-setpane]").forEach(function(pn){
    var any = false;
    pn.querySelectorAll(".setrow").forEach(function(r){
      var hit = (r.dataset.search || r.textContent.toLowerCase()).indexOf(q) >= 0;
      r.style.display = hit ? "" : "none";
      if (hit) any = true;
    });
    pn.querySelectorAll(".vendorblock").forEach(function(b){
      var hit = b.textContent.toLowerCase().indexOf(q) >= 0;
      b.style.display = hit ? "" : "none";
      if (hit) any = true;
    });
    pn.hidden = !any;
  });
}
var settingsSearchEl = document.getElementById("settingsSearch");
if (settingsSearchEl) settingsSearchEl.addEventListener("input", function(){
  filterSettings(settingsSearchEl.value);
});
function bindDataButtons(){
  var bs = document.getElementById("btnStorage");
  if (bs) bs.onclick = updateStorageInfo;
  var pd = document.getElementById("btnPickSaveDir");
  if (pd) pd.onclick = pickSaveDir;
  var cd = document.getElementById("btnClearSaveDir");
  if (cd) cd.onclick = clearSaveDir;
  updateSaveDirUI();
  var cc = document.getElementById("btnClearCanvas");
  if (cc) cc.onclick = function(){
    showConfirm("清空当前工作流「" + (activeWorkflow() ? activeWorkflow().name : "") + "」的全部节点？", "清空", function(){
      snapshot();
      state.nodes = []; state.layerPath = []; selected = {}; selectedEdge = null;
      nodeEls = {}; worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
      renderAll(); renderBreadcrumb(); save();
      logEvent("warn", "数据", "清空当前工作流画布");
      toast("已清空，可撤销", false, "撤销", undo);
    });
  };
  var cl = document.getElementById("btnClearLogs");
  if (cl) cl.onclick = function(){
    showConfirm("清空全部日志？", "清空", function(){
      logs = []; try { localStorage.removeItem(LOG_KEY); } catch(e){}
      renderLogs(); toast("日志已清空");
    });
  };
  var rs = document.getElementById("btnResetSettings");
  if (rs) rs.onclick = function(){
    showConfirm("重置全部设置？各厂商 Key 和配置也会清掉，项目节点不动。", "重置", function(){
      state.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      normalizeSettings(null);
      buildSettingsUI(); afterSettingsChange();
      logEvent("warn", "设置", "全部设置已重置");
      toast("设置已重置");
    });
  };
  var xa = document.getElementById("btnExitApp");
  if (xa) xa.onclick = function(){
    if (location.protocol !== "http:" && location.protocol !== "https:"){
      toast("现在是直接打开的本地文件，没有后台程序要退；用 exe 打开时这里才能退出。", true);
      return;
    }
    showConfirm("退出程序？后台服务会关掉，这个页面也将无法刷新（数据已存在浏览器里，不丢）。",
      "退出", function(){
        fetch("/__exit", { method: "POST" }).then(function(){
          document.body.innerHTML = '<div style="padding:40px;font:16px sans-serif">' +
            '程序已退出，可以关掉这个页签。下次双击「Nodal.exe」重新进入。</div>';
        }).catch(function(){
          toast("没连上后台服务，可能已经退出了，或现在不是 exe 打开的。", true);
        });
      });
  };
  var ex = document.getElementById("btnExportJson");
  if (ex) ex.onclick = function(){ exportProject(false); };
  var exa = document.getElementById("btnExportAll");
  if (exa) exa.onclick = function(){ exportProject(true); };
  var im = document.getElementById("btnImportJson");
  if (im) im.onclick = function(){ document.getElementById("importInput").click(); };
}

function exportProject(all){
  readSettingsForm(); syncWorkflow();
  var ewk = document.getElementById("exportWithKey");
  var withKey = ewk ? ewk.checked : !!state.settings.exportWithKey;
  var settings = JSON.parse(JSON.stringify(state.settings));
  if (!withKey){
    settings.key = "";
    ["video","image","text"].forEach(function(kind){
      Object.keys(settings.providerCfg[kind]).forEach(function(id){
        settings.providerCfg[kind][id].key = "";
        settings.providerCfg[kind][id].ak = "";
        settings.providerCfg[kind][id].sk = "";
      });
    });
  }
  var data;
  if (all){
    data = { app: "nodeflow-ark", version: 2, settings: settings,
      activeWorkflowId: state.activeWorkflowId,
      workflows: state.workflows.map(function(w){ return { id: w.id, name: w.name,
        nodes: (w.nodes||[]).map(stripRuntime), view: w.view, counter: w.counter,
        agentMsgs: w.agentMsgs || [] }; }) };
  } else {
    var wf = activeWorkflow();
    if (!wf){ toast("现在没有项目可导出，先新建一个", true); return; }
    data = { app: "nodeflow-ark", version: 2, settings: settings,
      workflow: { id: wf.id, name: wf.name, nodes: state.nodes.map(stripRuntime),
        view: state.view, counter: state.counter, agentMsgs: agentMsgs } };
  }
  saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    all ? "节点工作流全部.json" : "节点工作流-" + activeWorkflow().name + ".json");
  logEvent("info", "数据", "导出" + (all ? "全部工作流" : "当前工作流") + (withKey ? "（含 Key）" : "（不含 Key）"));
  toast(withKey ? "已导出（包含 API Key，别把这个文件发给别人）" : "已导出（不含 API Key）");
}
document.getElementById("btnExportJson").addEventListener("click", function(){ exportProject(false); });
document.getElementById("btnExportAll").addEventListener("click", function(){ exportProject(true); });
document.getElementById("btnImportJson").addEventListener("click", function(){
  document.getElementById("importInput").click();
});
document.getElementById("importInput").addEventListener("change", function(e){
  var file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  file.text().then(function(text){
    var d = JSON.parse(text);
    snapshot();
    if (d && Array.isArray(d.workflows) && d.workflows.length){
      state.workflows = d.workflows;
      state.activeWorkflowId = d.activeWorkflowId || d.workflows[0].id;
    } else if (d && d.workflow && Array.isArray(d.workflow.nodes)){
      d.workflow.id = uid();
      state.workflows.push(d.workflow);
      state.activeWorkflowId = d.workflow.id;
    } else if (d && Array.isArray(d.nodes)){
      var wf = { id: uid(), name: "导入的工作流", nodes: d.nodes,
        view: d.view || {x:0,y:0,scale:1}, counter: d.counter || {image:0,video:0}, agentMsgs: [] };
      state.workflows.push(wf);
      state.activeWorkflowId = wf.id;
    } else throw new Error("bad");
    if (d.settings){
      var keepKey = state.settings.key;
      var keepProviders = state.settings.providerCfg;
      state.settings = Object.assign({}, DEFAULT_SETTINGS, d.settings);
      normalizeSettings(d.settings);
      normalizeRatioDefaults(d.settings);
      if (!state.settings.key) state.settings.key = keepKey;
      /* 导入文件不带厂商 Key 时保留本机已填的各厂商配置 */
      if (!d.settings.providerCfg && keepProviders) state.settings.providerCfg = keepProviders;
      normalizeSettings(d.settings);
    }
    state.workflows.forEach(function(w){
      (w.nodes || []).forEach(function(n){ ensurePrompt(n); });
    });
    var cur = activeWorkflow();
    state.nodes = cur.nodes || []; state.view = cur.view || {x:0,y:0,scale:1};
    state.counter = cur.counter || {image:0,video:0}; agentMsgs = cur.agentMsgs || [];
    state.layerPath = []; selected = {}; selectedEdge = null;
    nodeEls = {}; worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
    applyView(); renderAll(); renderWfTabs(); renderAgentMsgs(); save(); updateModelPill(); closeSettings();
    logEvent("info", "数据", "导入项目，工作流共 " + state.workflows.length + " 个");
    toast("已导入，当前工作流「" + cur.name + "」共 " + state.nodes.length + " 个节点");
  }).catch(function(){
    toast("导入失败：这个文件不是本工具导出的项目 JSON", true);
  });
});


/* ============ iPhone 液态玻璃导航/分段：选中透镜 + 长按拖动 ============
   悬浮玻璃胶囊，选中项罩玻璃透镜；轻点切换，长按约 250ms 后透镜
   放大 1.15 倍跟随指针，透镜下图标文字被折射放大扭曲（放大克隆层
   + SVG 位移滤镜），松手弹簧吸附最近项并触发切换。
   容器需 .fxbar + data-fxkey，选中项 .on。 */
var fxPrev = {};
function fxRect(bar, btn){
  var br = bar.getBoundingClientRect(), r = btn.getBoundingClientRect();
  var sx = bar.offsetWidth ? br.width / bar.offsetWidth : 1;
  var sy = bar.offsetHeight ? br.height / bar.offsetHeight : 1;
  return { x: (r.left - br.left) / (sx || 1) - (bar.clientLeft || 0),
           y: (r.top - br.top) / (sy || 1) - (bar.clientTop || 0),
           w: r.width / (sx || 1), h: r.height / (sy || 1) };
}
/* 透镜严格等于按钮尺寸，不放大、不溢出（巨圆根治） */
function fxLensRect(r){ return { x: r.x, y: r.y, w: r.w, h: r.h }; }
/* 提示词编辑窗口内禁用透镜/克隆/长按拖动，只保留普通玻璃选中高亮 */
function fxInEditor(bar){ return !!(bar && bar.closest && bar.closest("#editorWin")); }
function fxStrip(bar){
  bar.classList.remove("fxbar","fxwrap","lg-dragging","fx-mag-on");
  delete bar.dataset.fxkey;
  bar.querySelectorAll(":scope > .fxind").forEach(function(x){ x.remove(); });
  bar.querySelectorAll("button.lg-preview").forEach(function(x){ x.classList.remove("lg-preview"); });
}
function fxItems(bar){
  return Array.prototype.slice.call(
    bar.querySelectorAll(":scope > button:not(:disabled)"));
}
/* 换行多排容器（选项 chips 等）不适合单行透镜：选项分布在多行多列时
   禁用透镜/拖动，选中只用玻璃高亮（.fxwrap）。竖导航单列、横栏单行不受影响。 */
function fxIsWrapped(bar){
  var items = fxItems(bar);
  if (items.length < 3) return false;
  var tops = {}, lefts = {};
  items.forEach(function(b){
    tops[Math.round(b.offsetTop / 4)] = 1;
    lefts[Math.round(b.offsetLeft / 4)] = 1;
  });
  return Object.keys(tops).length > 1 && Object.keys(lefts).length > 1;
}
/* 透镜放大封顶：竖导航按钮小，放大倍率压低，透镜不超按钮一圈 */
function fxDragScale(bar){ return 1; } /* 透镜永不放大：任何状态严格等于按钮尺寸 */
function fxMagScale(bar){ return 1.18; } /* 透镜下内容放大倍率（iPhone 式），透镜本体不长大 */
function fxEnsureInd(bar){
  var ind = bar.querySelector(":scope > .fxind");
  if (!ind){
    ind = document.createElement("div");
    ind.className = "fxind";
    ind.setAttribute("aria-hidden", "true");
    ind.innerHTML = '<span class="fxmag"><span class="fxmagin"></span></span>' +
      '<i class="fxlens"></i>';
    bar.insertBefore(ind, bar.firstChild);
  }
  return ind;
}
function fxPlace(ind, r, scale, stretchX, stretchY){
  ind.style.width = r.w + "px"; ind.style.height = r.h + "px";
  var s = 1; /* 禁止任何 scale 放大透镜 */
  ind.style.transform = "translate(" + r.x + "px," + r.y + "px) scale(" +
    (s * (stretchX || 1)).toFixed(3) + "," + (s * (stretchY || 1)).toFixed(3) + ")";
  fxMoveMag(ind, r);
}
function fxCapture(scope){
  if (!scope || !scope.querySelectorAll) return;
  var bars = [];
  if (scope.classList && scope.classList.contains("fxbar")) bars.push(scope);
  scope.querySelectorAll(".fxbar").forEach(function(b){ bars.push(b); });
  bars.forEach(function(bar){
    var on = bar.querySelector(":scope > button.on");
    if (on && bar.dataset.fxkey) fxPrev[bar.dataset.fxkey] = fxLensRect(fxRect(bar, on));
  });
}
function fxPlay(scope){
  if (!scope || !scope.querySelectorAll) return;
  var bars = [];
  if (scope.classList && scope.classList.contains("fxbar")) bars.push(scope);
  scope.querySelectorAll(".fxbar").forEach(function(b){ bars.push(b); });
  bars.forEach(function(bar){
    if (bar._lgDrag) return; /* 拖动中透镜由指针驱动，不被重渲染打断 */
    bar.classList.toggle("fxwrap", fxIsWrapped(bar)); /* 多排 chips 透镜按 chip 尺寸 2D 对齐 */
    var on = bar.querySelector(":scope > button.on");
    var ind = bar.querySelector(":scope > .fxind");
    if (!on){ if (ind) ind.remove(); bar.classList.remove("fx-mag-on"); return; }
    if (!bar.offsetWidth || !on.offsetWidth){ if (ind) ind.remove(); return; }
    ind = fxEnsureInd(bar);
    /* 静止也保留放大克隆层：蓝字只在透镜裁剪区内，透镜外原字保持灰色。
       签名（文案+几何）不变不重建，防重影与无谓开销。 */
    ind._fxMag = fxMagScale(bar);
    var _sig = fxItems(bar).map(function(b){
      var r = fxRect(bar, b);
      return b.textContent + "@" + Math.round(r.x) + "," + Math.round(r.y) +
        "," + Math.round(r.w) + "x" + Math.round(r.h);
    }).join("|") + "#" + bar.offsetWidth + "x" + bar.offsetHeight;
    if (ind._fxSig !== _sig){
      ind._fxSig = _sig;
      fxBuildMag(bar, ind, null);
    }
    ind.classList.add("fx-has-mag");
    bar.classList.add("fx-mag-on");
    var to = fxLensRect(fxRect(bar, on));
    to.x = Math.max(0, Math.min(to.x, Math.max(0, bar.offsetWidth - to.w)));
    to.y = Math.max(0, Math.min(to.y, Math.max(0, bar.offsetHeight - to.h)));
    var from = bar.dataset.fxkey ? fxPrev[bar.dataset.fxkey] : null;
    var noAnim = document.body.classList.contains("noanim") ||
      (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (from && !noAnim && (Math.abs(from.x - to.x) > 1 || Math.abs(from.y - to.y) > 1 ||
        Math.abs(from.w - to.w) > 1 || Math.abs(from.h - to.h) > 1)){
      ind.classList.add("notrans"); fxPlace(ind, from);
      void ind.offsetWidth;
      ind.classList.remove("notrans");
      fxPlace(ind, to);
    } else {
      ind.classList.add("notrans"); fxPlace(ind, to);
      void ind.offsetWidth;
      ind.classList.remove("notrans");
    }
    if (bar.dataset.fxkey) fxPrev[bar.dataset.fxkey] = to;
  });
}
function setNavActive(id){
  document.querySelectorAll("#toolbar button").forEach(function(b){
    b.classList.toggle("on", b.id === id);
  });
  fxPlay(document.getElementById("toolbar"));
}
window.addEventListener("resize", function(){ fxPlay(document); });

/* —— 透镜折射放大层：克隆全部选项，拖动时只露出透镜下被放大扭曲的一块 —— */
var LG_MAG = 1.18; /* 透镜下内容放大倍率 */
function fxBuildMag(bar, ind, cachedRects){
  var magin = ind.querySelector(".fxmagin");
  if (!magin) return null;
  magin.innerHTML = "";
  magin.style.width = bar.offsetWidth + "px";
  magin.style.height = bar.offsetHeight + "px";
  var clones = [];
  fxItems(bar).forEach(function(btn, i){
    var r = (cachedRects && cachedRects[i]) ? cachedRects[i] : fxRect(bar, btn);
    var c = btn.cloneNode(true);
    c.removeAttribute("id"); c.removeAttribute("title");
    c.setAttribute("aria-hidden", "true"); c.tabIndex = -1;
    c.classList.remove("on");
    c.classList.add("fxclone");
    /* 静止时选中项克隆即预览份（竖导航只露一份，防空白/重影） */
    if (btn.classList.contains("on")) c.classList.add("lg-preview");
    c.dataset.fxclone = i;
    c.style.left = r.x + "px"; c.style.top = r.y + "px";
    c.style.width = r.w + "px"; c.style.height = r.h + "px";
    magin.appendChild(c);
    clones.push(c);
  });
  return clones;
}
function fxMoveMag(ind, lens){
  var magin = ind.querySelector(".fxmagin");
  if (!magin) return;
  var mag = ind._fxMag || LG_MAG;
  var cx = lens.x + lens.w / 2, cy = lens.y + lens.h / 2;
  var tx = lens.w / 2 - mag * cx, ty = lens.h / 2 - mag * cy;
  magin.style.transform = "translate(" + tx.toFixed(1) + "px," + ty.toFixed(1) +
    "px) scale(" + mag + ")";
}
/* 透镜边缘扭曲：径向位移滤镜（中央中性、边缘向外推），只作用于放大层 */
var lgLensFilterReady = false;
function lgEnsureLensFilter(){
  if (lgLensFilterReady) return;
  lgLensFilterReady = true;
  try {
    var S = 96, c = document.createElement("canvas");
    c.width = S; c.height = S;
    var ctx = c.getContext("2d");
    var img = ctx.createImageData(S, S);
    for (var j = 0; j < S; j++) for (var i = 0; i < S; i++){
      var dx = (i / S - .5) * 2, dy = (j / S - .5) * 2;
      var d = Math.min(1, Math.hypot(dx, dy));
      var k = d * d * d; /* 边缘才明显扭曲 */
      var idx = (j * S + i) * 4;
      img.data[idx]     = 128 + dx * k * 110;
      img.data[idx + 1] = 128 + dy * k * 110;
      img.data[idx + 2] = 128;
      img.data[idx + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    var NS = "http://www.w3.org/2000/svg";
    var f = document.createElementNS(NS, "filter");
    f.id = "lgLensFx";
    f.setAttribute("x", "-30%"); f.setAttribute("y", "-30%");
    f.setAttribute("width", "160%"); f.setAttribute("height", "160%");
    f.setAttribute("color-interpolation-filters", "sRGB");
    f.innerHTML = '<feImage href="' + c.toDataURL() +
      '" preserveAspectRatio="none" result="map"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="map" scale="16" ' +
      'xChannelSelector="R" yChannelSelector="G"/>';
    var defs = document.getElementById("lgDefs");
    if (defs) defs.appendChild(f);
  } catch(e){}
}

/* —— 长按拖动透镜（鼠标 + 触摸；轻点照常切换） —— */
var lgDrag = null;             /* 进行中的拖动状态 */
var lgSuppressClickUntil = 0;  /* 拖动松手后吞掉随之而来的自然 click */
var lgSyntheticClick = false;  /* 我们主动触发的 click 放行 */
function lgDragAnimOn(){
  return !(document.body.classList.contains("noanim") ||
    (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches));
}
document.addEventListener("click", function(e){
  if (lgSyntheticClick) return;
  if (Date.now() < lgSuppressClickUntil && e.target.closest &&
      e.target.closest(".fxbar")){
    e.preventDefault(); e.stopPropagation();
  }
}, true);
document.addEventListener("contextmenu", function(e){
  if ((lgDrag && lgDrag.active) || Date.now() < lgSuppressClickUntil){
    if (e.target.closest && e.target.closest(".fxbar")) e.preventDefault();
  }
}, true);
document.addEventListener("pointerdown", function(e){
  if (lgDrag) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  var bar = e.target.closest && e.target.closest(".fxbar");
  if (!bar) return;
  var item = e.target.closest("button");
  if (!item || item.parentElement !== bar || item.disabled) return;
  var items = fxItems(bar);
  if (items.length < 2) return;
  var d = {
    bar: bar, items: items, pressed: item, pointerId: e.pointerId,
    startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
    pendingX: e.clientX, pendingY: e.clientY, pendingT: performance.now(),
    lastT: performance.now(), vx: 0, vy: 0, active: false, moved: false,
    timer: 0, introTimer: 0, raf: 0, ind: null, clones: null, geom: null,
    baseW: 0, baseH: 0, nearest: null, preview: null,
    onAtStart: bar.querySelector(":scope > button.on")
  };
  lgDrag = d;
  /* 按住约 200ms 进入滑动；按下后沿栏方向移动超阈值立即进入（视频里按住就能滑） */
  d.timer = setTimeout(function(){ lgDragActivate(d, false); }, 200);
  document.addEventListener("pointermove", lgDragMove, { passive: false });
  document.addEventListener("pointerup", lgDragEnd);
  document.addEventListener("pointercancel", lgDragEnd);
}, true);
function lgDragCleanup(d){
  clearTimeout(d.timer); clearTimeout(d.introTimer);
  if (d.raf) cancelAnimationFrame(d.raf);
  d.raf = 0;
  document.removeEventListener("pointermove", lgDragMove);
  document.removeEventListener("pointerup", lgDragEnd);
  document.removeEventListener("pointercancel", lgDragEnd);
  if (lgDrag === d) lgDrag = null;
}
/* 一次性缓存几何：拖动全程零布局读取（旧版每帧对每项 getBoundingClientRect 是卡顿主因） */
function lgDragGeom(d){
  var bar = d.bar, br = bar.getBoundingClientRect();
  var sx = bar.offsetWidth ? br.width / bar.offsetWidth : 1;
  var sy = bar.offsetHeight ? br.height / bar.offsetHeight : 1;
  var btnRects = d.items.map(function(b){ return fxRect(bar, b); });
  var rects = btnRects.map(fxLensRect);
  var centers = rects.map(function(r){ return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; });
  var xs = centers.map(function(c){ return c.x; }), ys = centers.map(function(c){ return c.y; });
  return { left: br.left, top: br.top, scaleX: sx || 1, scaleY: sy || 1,
    barW: bar.offsetWidth, barH: bar.offsetHeight,
    rects: rects, btnRects: btnRects, centers: centers,
    minX: Math.min.apply(null, xs), maxX: Math.max.apply(null, xs),
    minY: Math.min.apply(null, ys), maxY: Math.max.apply(null, ys),
    horiz: (Math.max.apply(null, xs) - Math.min.apply(null, xs)) >=
           (Math.max.apply(null, ys) - Math.min.apply(null, ys)) };
}
/* 拖动定位：只写 transform（translate+scale），宽高激活时定死不再改 */
function lgDragPlace(d, cx, cy, nr, stretchX, stretchY){
  var s = lgDragAnimOn() ? fxDragScale(d.bar) : 1;
  /* 尺寸比封顶：透镜视觉尺寸不超按钮约 1.25 倍，防巨圆 */
  nr = { x: nr.x, y: nr.y, w: nr.w, h: nr.h }; /* 透镜尺寸跟随目标 chip/按钮 */
  /* 透镜不超出导航胶囊：中心钳制在栏内 */
  if (d.geom){
    cx = Math.max(nr.w/2, Math.min(cx, Math.max(nr.w/2, d.geom.barW - nr.w/2)));
    cy = Math.max(nr.h/2, Math.min(cy, Math.max(nr.h/2, d.geom.barH - nr.h/2)));
  }
  stretchX = 1; stretchY = 1; /* 禁止拉伸，透镜尺寸恒等于目标按钮 */
  if (d.geom){ /* 放大后也不超出胶囊 */
    s = Math.min(s, (2 * Math.min(cx, d.geom.barW - cx)) / nr.w,
                    (2 * Math.min(cy, d.geom.barH - cy)) / nr.h);
    s = 1;
  }
  /* 宽高直接等于目标尺寸（不靠 transform 拉伸，克隆文字不扭曲） */
  d.ind.style.width = nr.w + "px"; d.ind.style.height = nr.h + "px";
  d.ind.style.transform =
    "translate3d(" + (cx - nr.w / 2).toFixed(1) + "px," +
    (cy - nr.h / 2).toFixed(1) + "px,0) scale(" +
    (s * (stretchX || 1)).toFixed(3) + "," +
    (s * (stretchY || 1)).toFixed(3) + ")";
  fxMoveMag(d.ind, { x: cx - nr.w / 2, y: cy - nr.h / 2, w: nr.w, h: nr.h });
}
function lgDragActivate(d, byMove){
  if (lgDrag !== d || d.active) return;
  clearTimeout(d.timer);
  d.active = true;
  var bar = d.bar;
  bar._lgDrag = true;
  if (state.settings.glassMode !== "smooth") lgEnsureLensFilter();
  var ind = fxEnsureInd(bar);
  d.ind = ind;
  d.geom = lgDragGeom(d);
  var pressedIdx = d.items.indexOf(d.pressed);
  var pressedLens = d.geom.rects[pressedIdx];
  d.baseW = pressedLens.w; d.baseH = pressedLens.h;
  d.nearest = d.pressed;
  ind._fxMag = fxMagScale(bar);
  d.clones = fxBuildMag(bar, ind, d.geom.btnRects);
  ind.classList.add("notrans");
  ind.style.width = d.baseW + "px"; ind.style.height = d.baseH + "px";
  var fromItem = d.onAtStart || d.pressed;
  var fromRect = d.geom.rects[d.items.indexOf(fromItem)] || pressedLens;
  var _inv = 1 / (lgDragAnimOn() ? fxDragScale(bar) : 1);
  lgDragPlace(d, fromRect.x + fromRect.w / 2, fromRect.y + fromRect.h / 2,
              fromRect, _inv, _inv);
  void ind.offsetWidth;
  ind.classList.remove("notrans");
  ind.classList.add("lg-lens-up");
  lgDragPreview(d, d.pressed);
  if (navigator.vibrate) try { navigator.vibrate(8); } catch(err){}
  try { bar.setPointerCapture(d.pointerId); } catch(err){}
  if (byMove){
    /* 移动触发：透镜直接贴手指，零延迟跟手，无入场过渡拖尾 */
    bar.classList.add("lg-dragging");
    lgDragFrame(d);
  } else {
    /* 长按触发：透镜从选中项弹簧滑到手指下，之后切零过渡跟手 */
    lgDragPlace(d, pressedLens.x + pressedLens.w / 2,
                pressedLens.y + pressedLens.h / 2, pressedLens, 1, 1);
    d.introTimer = setTimeout(function(){
      if (lgDrag === d && d.active) bar.classList.add("lg-dragging");
    }, 230);
  }
}
function lgDragPreview(d, item){
  if (d.preview === item) return;
  d.preview = item;
  d.items.forEach(function(b, i){
    b.classList.toggle("lg-preview", b === item);
    if (d.clones && d.clones[i])
      d.clones[i].classList.toggle("lg-preview", b === item);
  });
  if (navigator.vibrate) try { navigator.vibrate(4); } catch(err){}
}
/* rAF 合帧：move 只记坐标，一帧最多算一次、写一次 transform */
function lgDragFrame(d){
  d.raf = 0;
  if (lgDrag !== d || !d.active) return;
  var g = d.geom, now = d.pendingT;
  var dt = Math.max(1, now - d.lastT);
  /* 速度平滑，避免拉伸抖动 */
  d.vx = d.vx * .55 + ((d.pendingX - d.lastX) / dt * 1000) * .45;
  d.vy = d.vy * .55 + ((d.pendingY - d.lastY) / dt * 1000) * .45;
  d.lastX = d.pendingX; d.lastY = d.pendingY; d.lastT = now;
  var px = (d.pendingX - g.left) / g.scaleX;
  var py = (d.pendingY - g.top) / g.scaleY;
  var nearest = d.nearest, best = 1e18;
  for (var i = 0; i < g.centers.length; i++){
    var dx = g.centers[i].x - px, dy = g.centers[i].y - py;
    var dist = dx * dx + dy * dy;
    if (dist < best){ best = dist; nearest = d.items[i]; }
  }
  d.nearest = nearest;
  var nr = g.rects[d.items.indexOf(nearest)];
  var cx = Math.max(g.minX, Math.min(g.maxX, px));
  var cy = Math.max(g.minY, Math.min(g.maxY, py));
  var stretch = lgDragAnimOn() ?
    Math.min(.02, Math.hypot(d.vx, d.vy) * .00009) : 0;
  var horiz = Math.abs(d.vx) >= Math.abs(d.vy);
  lgDragPlace(d, cx, cy, nr,
    horiz ? 1 + stretch : 1 - stretch * .55,
    horiz ? 1 - stretch * .55 : 1 + stretch);
  lgDragPreview(d, nearest);
}
function lgDragMove(e){
  var d = lgDrag;
  if (!d || e.pointerId !== d.pointerId) return;
  var dx = e.clientX - d.startX, dy = e.clientY - d.startY;
  if (!d.active){
    if (Math.hypot(dx, dy) <= 6) return;
    /* 沿栏方向滑才接管；垂直于栏的移动交还滚动 */
    var bar = d.bar, br = bar.getBoundingClientRect();
    var horiz = br.width >= br.height;
    var along = horiz ? Math.abs(dx) : Math.abs(dy);
    var across = horiz ? Math.abs(dy) : Math.abs(dx);
    if (!fxIsWrapped(bar) && across > along * 1.4 && across > 10){ lgDragCleanup(d); return; }
    d.pendingX = e.clientX; d.pendingY = e.clientY; d.pendingT = performance.now();
    d.moved = true;
    lgDragActivate(d, true);
    e.preventDefault(); e.stopPropagation();
    return;
  }
  e.preventDefault(); e.stopPropagation();
  d.bar.classList.add("lg-dragging"); /* 入场过渡未完就移动：立即切零过渡跟手 */
  clearTimeout(d.introTimer);
  if (Math.hypot(dx, dy) > 6) d.moved = true;
  d.pendingX = e.clientX; d.pendingY = e.clientY; d.pendingT = performance.now();
  if (!d.raf) d.raf = requestAnimationFrame(function(){ lgDragFrame(d); });
}
function lgDragEnd(e){
  var d = lgDrag;
  if (!d || (e.pointerId !== undefined && e.pointerId !== d.pointerId)) return;
  var wasActive = d.active;
  if (wasActive && e.type === "pointerup" && e.clientX !== undefined){
    /* 松手坐标同步算最后一帧，防合并丢失 */
    d.pendingX = e.clientX; d.pendingY = e.clientY; d.pendingT = performance.now();
    if (d.raf) cancelAnimationFrame(d.raf);
    lgDragFrame(d);
  }
  lgDragCleanup(d);
  if (!wasActive) return; /* 轻点：自然 click 照常切换 */
  var bar = d.bar, ind = d.ind;
  var target = (e.type === "pointercancel") ? (d.onAtStart || d.pressed)
                                           : (d.preview || d.pressed);
  lgSuppressClickUntil = Date.now() + 450;
  d.items.forEach(function(b){ b.classList.remove("lg-preview"); });
  bar.classList.remove("lg-dragging");
  delete bar._lgDrag;
  /* 弹簧吸附：恢复过渡，宽高一次性落到目标尺寸 */
  var to = d.geom.rects[d.items.indexOf(target)] || fxLensRect(fxRect(bar, target));
  if (bar.dataset.fxkey) fxPrev[bar.dataset.fxkey] = to;
  ind.classList.remove("lg-lens-up");
  /* 克隆保留：静止时透镜内仍是放大蓝字，fxPlay 按签名刷新 */
  ind._fxSig = null;
  d.clones = null;
  fxPlace(ind, to, 1);
  var shouldClick = e.type !== "pointercancel" &&
    !(target === d.pressed && target === d.onAtStart && !d.moved);
  if (shouldClick && target.isConnected){
    setTimeout(function(){
      if (!target.isConnected) return;
      lgSyntheticClick = true;
      try { target.click(); } finally { lgSyntheticClick = false; }
      if (bar.isConnected) fxPlay(bar);
    }, lgDragAnimOn() ? 60 : 0);
  } else if (bar.isConnected){
    setTimeout(function(){ fxPlay(bar); }, 60);
  }
}

/* ============ 工具栏 / 初始化 ============ */
var toolbarEl = document.getElementById("toolbar");
toolbarEl.classList.add("fxbar"); toolbarEl.dataset.fxkey = "toolbar";
toolbarEl.addEventListener("click", function(e){
  var b = e.target.closest("button"); if (!b) return;
  if (b.id !== "tbAgent" && b.id !== "tbLogs") setNavActive(b.id);
}, true);
document.getElementById("tbImg").addEventListener("click", function(){ addNodeAtCenter("image"); });
var emptyNewBtn = document.getElementById("emptyNewWorkflow");
if (emptyNewBtn) emptyNewBtn.addEventListener("click", newWorkflow);
document.getElementById("tbVid").addEventListener("click", function(){ addNodeAtCenter("video"); });
document.getElementById("tbUpload").addEventListener("click", function(){
  uploadTargetNode = null; pickerUploadFor = null;
  document.getElementById("fileInput").click();
});
document.getElementById("tbFit").addEventListener("click", fitView);
document.getElementById("tbSettings").addEventListener("click", openSettings);
document.getElementById("tbAgent").addEventListener("click", function(){ togglePanel("agentPanel"); });
document.getElementById("tbLogs").addEventListener("click", function(){ togglePanel("logPanel"); });
document.getElementById("agentClose").addEventListener("click", function(){ togglePanel("agentPanel", false); });
document.getElementById("logClose").addEventListener("click", function(){ togglePanel("logPanel", false); });
document.getElementById("wfAdd").addEventListener("click", newWorkflow);
document.getElementById("agentSend").addEventListener("click", agentSend);
document.getElementById("agentAttach").addEventListener("click", function(){
  agentUploadPending = true;
  document.getElementById("agentFileInput").click();
});
document.getElementById("agentFileInput").addEventListener("change", function(e){
  handleFiles(e.target.files);
  e.target.value = "";
});
var agentTextEl = document.getElementById("agentText");
agentTextEl.addEventListener("input", function(){
  agentTextEl.style.height = "auto";
  agentTextEl.style.height = Math.min(120, agentTextEl.scrollHeight) + "px";
  agentMaybePicker();
});
agentTextEl.addEventListener("keydown", function(e){
  if (picker.open && picker.nodeId === "__agent" && e.key === "Escape"){
    e.preventDefault(); closePicker(); return;
  }
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing){
    e.preventDefault(); closePicker(); agentSend();
    agentTextEl.style.height = "auto";
  }
});
document.getElementById("logLevel").addEventListener("change", renderLogs);
document.getElementById("logSearch").addEventListener("input", renderLogs);
document.getElementById("logCopy").addEventListener("click", function(){
  var text = logsText();
  if (navigator.clipboard && navigator.clipboard.writeText)
    navigator.clipboard.writeText(text).then(function(){ toast("日志已复制"); },
      function(){ toast("复制失败，用导出 .txt", true); });
  else toast("浏览器不支持复制，用导出 .txt", true);
});
document.getElementById("logExport").addEventListener("click", function(){
  saveBlob(new Blob([logsText()], { type: "text/plain" }), "节点工作流日志.txt");
});
document.getElementById("logClear").addEventListener("click", function(){
  showConfirm("清空全部日志？", "清空", function(){
    logs = []; try { localStorage.removeItem(LOG_KEY); } catch(e){}
    renderLogs(); toast("日志已清空");
  });
});
document.getElementById("zoomIn").addEventListener("click", function(){
  zoomAt(canvasEl.clientWidth/2, canvasEl.clientHeight/2, 1.2);
});
document.getElementById("zoomOut").addEventListener("click", function(){
  zoomAt(canvasEl.clientWidth/2, canvasEl.clientHeight/2, 1/1.2);
});
document.getElementById("zoomPct").addEventListener("click", function(){
  zoomAt(canvasEl.clientWidth/2, canvasEl.clientHeight/2, 1 / state.view.scale);
});
document.addEventListener("keydown", function(e){
  var t = e.target;
  var typing = t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" ||
    t.tagName === "SELECT" || t.isContentEditable);
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.getElementById("modalBack").classList.contains("open")) return;
  var k = e.key.toLowerCase();
  var hk = state.settings.hotkeys || {};
  if (k === (hk.img || "i")) addNodeAtCenter("image");
  else if (k === (hk.vid || "v")) addNodeAtCenter("video");
  else if (k === (hk.upload || "u")){ uploadTargetNode = null; pickerUploadFor = null;
    document.getElementById("fileInput").click(); }
  else if (k === (hk.fit || "f")) fitView();
  else if (k === (hk.agent || "a")) togglePanel("agentPanel");
  else if (k === (hk.logs || "l")) togglePanel("logPanel");
  else if (k === (hk.settings || ",")) openSettings();
});

load();
normalizeSettings(null);
state.workflows.forEach(function(w){
  (w.nodes || []).forEach(function(n){ ensurePrompt(n); });
});
worldEl.querySelectorAll(".node").forEach(function(el){ el.remove(); });
applyAppearance();
applyView();
renderAll();
renderWfTabs();
fxPlay(document);
renderAgentMsgs();
updateModelPill();
restoreSaveDir();
logEvent("info", "启动", "工作流「" + (activeWorkflow() ? activeWorkflow().name : "") +
  "」已恢复，节点 " + state.nodes.length + " 个，工作流共 " + state.workflows.length + " 个");
/* 首次打开是干净的空画布，从左侧工具栏新建或上传 */

/* 供自动化验证用的只读钩子 */
window.__nodeflow = {
  state: state, buildImageBody: buildImageBody, buildVideoBody: buildVideoBody,
  generate: generate, addNodeAtCenter: addNodeAtCenter, addRef: addRef,
  syncPromptTokens: syncPromptTokens, renderAll: renderAll, save: save,
  estimateVideoCost: estimateVideoCost, effectiveVideoParams: effectiveVideoParams,
  logEvent: logEvent, getLogs: function(){ return logs; }, buildChatBody: buildChatBody,
  parseAgentPlan: parseAgentPlan, localIntent: localIntent, executePlan: executePlan,
  handleAgentPlan: handleAgentPlan, agentSend: agentSend, finalPrompt: finalPrompt,
  switchWorkflow: switchWorkflow, newWorkflow: newWorkflow, copyWorkflow: copyWorkflow,
  deleteWorkflow: deleteWorkflow, createGroupFromSelection: createGroupFromSelection,
  enterGroup: enterGroup, ungroupNode: ungroupNode, layerNodes: layerNodes,
  canvasMenuItems: canvasMenuItems, nodeMenuItems: nodeMenuItems,
  setAgentRefs: function(ids){ agentRefs = ids.slice(); },
  getAgentMsgs: function(){ return agentMsgs; }, mediaHeight: mediaHeight,
  setSelected: function(ids){ selected={}; ids.forEach(function(id){selected[id]=true;}); },
  filteredLogs: filteredLogs, createNode: createNode, nextNodeTitle: nextNodeTitle,
  deleteNodes: deleteNodes, duplicateNode: duplicateNode, rememberRatio: rememberRatio,
  buildVideoRequest: buildVideoRequest, buildImageRequest: buildImageRequest,
  buildChatRequest: buildChatRequest, providerCfgFor: providerCfgFor,
  providerHeaders: providerHeaders, klingJwt: klingJwt, normalizeSettings: normalizeSettings,
  normalizeBaseUrl: normalizeBaseUrl, cfgBase: cfgBase, fxIsWrapped: fxIsWrapped,
  applyAppearance: applyAppearance, buildSettingsUI: buildSettingsUI,
  renameWorkflow: renameWorkflow, getPath: getPath, fillTemplate: fillTemplate,
  parseJsonLoose: parseJsonLoose, normalizeRatioInput: normalizeRatioInput,
  ensurePf: ensurePf, ensurePrompt: ensurePrompt, insertChip: insertChip,
  insertChipAtCaret: insertChipAtCaret, setNodePrompt: setNodePrompt,
  setPromptMode: setPromptMode, splitPromptToFields: splitPromptToFields,
  splitVideoPromptToFields: splitVideoPromptToFields, serializePField: serializePField,
  promptOptionsFor: promptOptionsFor, syncPromptFromPf: syncPromptFromPf, deriveNode: deriveNode,
  promptFieldsHtml: promptFieldsHtml, freePromptHtml: freePromptHtml,
  openEditor: openEditor, closeEditor: closeEditor, editorHtml: editorHtml,
  detectModels: detectModels, modelOpened: modelOpened,
  parseApiSupported: parseApiSupported, parseModelRowUsable: parseModelRowUsable,
  classifyProbeResult: classifyProbeResult, probeRequestFor: probeRequestFor,
  modelSelectOptions: modelSelectOptions, usableModelList: usableModelList,
  normalizeModelId: normalizeModelId, getAvailability: getAvailability, PROVIDERS: PROVIDERS
};

/* ============================================================
   液态玻璃 2.0：真折射 + 菜单流出 + 四动效
   选型：backdrop-filter:url(#SVG滤镜) + feDisplacementMap 边缘位移图
   + RGB 三通道不同位移量做色散。仅 Chrome/Edge 支持 backdrop-filter
   引用 SVG 滤镜；Safari/Firefox 检测不到支持时不加 .lg-refract，
   自动降级为上一版毛玻璃（blur+saturate），交互完全不变。
   同屏折射玻璃 ≤5 块（导航/编辑窗/面板/设置/菜单优先），节点卡不上。
   ============================================================ */
var lgSupportsRefract = (function(){
  try {
    return !!(window.CSS && CSS.supports &&
      (CSS.supports("backdrop-filter", "url(#lg-probe)") ||
       CSS.supports("-webkit-backdrop-filter", "url(#lg-probe)")));
  } catch(e){ return false; }
})();
function lgAnimOn(){
  return state.settings.animations !== false &&
    !(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
}
/* 记录最近触发按钮，菜单/弹窗从它身上流出来 */
var lgLastTrigger = null;
document.addEventListener("pointerdown", function(e){
  var b = e.target.closest && e.target.closest("button,.promptsum,.node");
  if (b){ var r = b.getBoundingClientRect();
    lgLastTrigger = { x: r.left, y: r.top, w: r.width, h: r.height, t: Date.now() }; }
}, true);

/* —— 折射位移图：圆角矩形 SDF，中央中性灰（不位移），
      靠近边缘一圈梯度指向外侧，背景被吸向边缘弯曲 —— */
function lgDisplacementMap(w, h, radius, edge){
  var dpr = Math.min(1.5, window.devicePixelRatio || 1);
  var scaleRes = Math.min(dpr, Math.sqrt(360000 / Math.max(1, w * h))); /* 像素参数乘 DPR 并封顶保性能 */
  var cw = Math.max(2, Math.round(w * scaleRes)), ch = Math.max(2, Math.round(h * scaleRes));
  var c = document.createElement("canvas"); c.width = cw; c.height = ch;
  var ctx = c.getContext("2d");
  var img = ctx.createImageData(cw, ch);
  var hw = w / 2, hh = h / 2, r = Math.min(radius, hw, hh);
  function sd(x, y){
    var qx = Math.abs(x - hw) - (hw - r), qy = Math.abs(y - hh) - (hh - r);
    var ax = Math.max(qx, 0), ay = Math.max(qy, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
  }
  var e = 1.5;
  for (var j = 0; j < ch; j++){
    var y = (j + .5) / scaleRes;
    for (var i = 0; i < cw; i++){
      var x = (i + .5) / scaleRes;
      var d = sd(x, y); /* <0 在玻璃内，越靠近边缘越接近 0 */
      var t = Math.max(0, Math.min(1, 1 + d / edge));
      var k = t * t * (3 - 2 * t); /* smoothstep：中央 0，边缘 1 */
      var gx = 0, gy = 0;
      if (k > 0){
        gx = (sd(x + e, y) - sd(x - e, y)) / (2 * e);
        gy = (sd(x, y + e) - sd(x, y - e)) / (2 * e);
      }
      var idx = (j * cw + i) * 4;
      img.data[idx]     = 128 + gx * k * 127;
      img.data[idx + 1] = 128 + gy * k * 127;
      img.data[idx + 2] = 128;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}
var lgFilterSeq = 0;
function lgMakeFilter(w, h, radius){
  var edge = Math.max(16, Math.min(54, Math.min(w, h) * .30));
  var disp = edge * .82; /* 位移量：边缘弯曲强度 */
  var id = "lgR" + (++lgFilterSeq);
  var map = lgDisplacementMap(w, h, radius, edge);
  var NS = "http://www.w3.org/2000/svg";
  var f = document.createElementNS(NS, "filter");
  f.id = id;
  f.setAttribute("x", "0"); f.setAttribute("y", "0");
  f.setAttribute("width", w); f.setAttribute("height", h);
  f.setAttribute("filterUnits", "userSpaceOnUse");
  f.setAttribute("color-interpolation-filters", "sRGB");
  /* RGB 分通道：R 位移略大、B 略小，边缘出克制红/蓝彩边（色散） */
  function chan(scale, row, res){
    return '<feDisplacementMap in="SourceGraphic" in2="map" scale="' + scale.toFixed(1) +
      '" xChannelSelector="R" yChannelSelector="G" result="d' + res + '"/>' +
      '<feColorMatrix in="d' + res + '" result="c' + res + '" values="' + row + '"/>';
  }
  f.innerHTML =
    '<feImage href="' + map + '" x="0" y="0" width="' + w + '" height="' + h +
      '" preserveAspectRatio="none" result="map"/>' +
    chan(disp * 1.07, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0", "R") +
    chan(disp,        "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0", "G") +
    chan(disp * .93,  "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0", "B") +
    '<feBlend in="cR" in2="cG" mode="screen" result="rg"/>' +
    '<feBlend in="rg" in2="cB" mode="screen"/>';
  var defs = document.getElementById("lgDefs");
  if (defs) defs.appendChild(f);
  return id;
}
/* 折射目标：按优先级取可见的至多 5 块 */
var LG_TARGETS = ["#toolbar", "#editorWin", "#popmenu", "#atpicker"];
var lgApplied = new Map(); /* el -> {id,w,h} */
function lgVisible(el){
  if (!el || el.hidden) return false;
  var cs = getComputedStyle(el);
  if (cs.display === "none" || cs.visibility === "hidden") return false;
  if ((el.id === "agentPanel" || el.id === "logPanel") && !el.classList.contains("open")) return false;
  if (el.classList.contains("modal") &&
      !document.getElementById("modalBack").classList.contains("open")) return false;
  return el.offsetWidth > 8 && el.offsetHeight > 8;
}
var lgHoverEl = null;      /* 指针悬停的玻璃层：只有它（和拖动中）上真折射 */
var lgFilterCache = {};    /* elKey|w|h -> filterId，悬停反复进出不重建位移图 */
function lgRefreshRefraction(){
  if (typeof lgApplied === "undefined") return;
  var smooth = state.settings.glassMode === "smooth";
  var want = [];
  if (!smooth){
    LG_TARGETS.forEach(function(sel){
      var el = document.querySelector(sel);
      if (!el || !lgVisible(el)) return;
      /* 静止降级轻毛玻璃；悬停/聚焦/透镜拖动时才启用折射 */
      if (el === lgHoverEl || el.contains(document.activeElement) ||
          (lgDrag && lgDrag.active && el.contains(lgDrag.bar)))
        want.push(el);
    });
  }
  want = want.slice(0, 3); /* 同屏折射玻璃不超过 3 块保性能 */
  /* 撤掉不再需要的 */
  lgApplied.forEach(function(info, el){
    if (want.indexOf(el) < 0){
      el.classList.remove("lg-refract");
      el.style.backdropFilter = ""; el.style.webkitBackdropFilter = "";
      lgApplied.delete(el); /* 滤镜留缓存，重新悬停直接复用 */
    }
  });
  if (!lgSupportsRefract) return; /* 降级：保持毛玻璃 */
  want.forEach(function(el){
    var w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    var info = lgApplied.get(el);
    if (info && Math.abs(info.w - w) <= 2 && Math.abs(info.h - h) <= 2) return;
    var radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 18;
    var cacheKey = (el.id || el.className) + "|" + w + "|" + h;
    var id = lgFilterCache[cacheKey];
    if (!id || !document.getElementById(id)){
      id = lgMakeFilter(w, h, radius);
      lgFilterCache[cacheKey] = id;
    }
    el.classList.add("lg-refract");
    /* 文字多的编辑窗/设置加大模糊保可读，折射仍在边缘；其余保持清透 */
    var blurPx = (el.id === "editorWin" || el.classList.contains("modal")) ? 7 :
      el.id === "gselMenu" ? 10 : 1.6;
    var bf = "url(#" + id + ") blur(" + blurPx + "px) saturate(150%) brightness(1.02)";
    el.style.backdropFilter = bf;
    el.style.webkitBackdropFilter = bf;
    lgApplied.set(el, { id: id, w: w, h: h });
  });
}
var lgRefreshTimer = null;
function lgScheduleRefresh(){
  clearTimeout(lgRefreshTimer);
  lgRefreshTimer = setTimeout(lgRefreshRefraction, 90);
}

/* —— 菜单从按钮流出来 / 吸回去 —— */
function lgBaseTransform(el){
  var t = getComputedStyle(el).transform;
  return (!t || t === "none") ? "" : t + " ";
}
function lgFlowIn(el, origin){
  if (!el) return;
  el._lgTok = (el._lgTok || 0) + 1;
  el.classList.remove("lg-closing");
  lgScheduleRefresh();
  if (!lgAnimOn() || !el.animate) return;
  var r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  var o = origin || lgLastTrigger || { x: r.left + r.width / 2, y: r.top, w: 40, h: 40 };
  var ox = Math.max(0, Math.min(r.width, o.x + (o.w || 0) / 2 - r.left));
  var oy = Math.max(0, Math.min(r.height, o.y + (o.h || 0) / 2 - r.top));
  var sx = Math.max(.06, Math.min(.55, ((o.w || 36) / r.width) || .2));
  var sy = Math.max(.06, Math.min(.55, ((o.h || 36) / r.height) || .2));
  var base = lgBaseTransform(el);
  var prevOrigin = el.style.transformOrigin;
  el.style.transformOrigin = ox + "px " + oy + "px";
  el.classList.add("lg-flow", "lg-flowing");
  var anim = el.animate([
    { transform: base + "scale(" + sx + "," + sy + ")", opacity: .35,
      borderRadius: "999px", easing: "cubic-bezier(.25,.9,.35,1)" },
    { transform: base + "scale(1.025,.99)", opacity: 1, offset: .68,
      easing: "cubic-bezier(.3,1.4,.45,1)" },
    { transform: base + "scale(1,1)", opacity: 1 }
  ], { duration: 400, fill: "none" });
  setTimeout(function(){ el.classList.remove("lg-flowing"); }, 90);
  anim.onfinish = anim.oncancel = function(){
    el.style.transformOrigin = prevOrigin;
    el.classList.remove("lg-flowing");
  };
}
function lgFlowOut(el, origin, done){
  if (!el){ done && done(); return; }
  var tok = (el._lgTok = (el._lgTok || 0) + 1);
  function finish(){
    if (el._lgTok !== tok) return; /* 已被重新打开，取消隐藏 */
    el.classList.remove("lg-closing", "lg-flowing");
    done && done();
    lgScheduleRefresh();
  }
  if (!lgAnimOn() || !el.animate || el.hidden ||
      getComputedStyle(el).display === "none"){ finish(); return; }
  var r = el.getBoundingClientRect();
  var o = origin || lgLastTrigger || { x: r.left + r.width / 2, y: r.top + r.height, w: 40, h: 40 };
  var ox = Math.max(0, Math.min(r.width, o.x + (o.w || 0) / 2 - r.left));
  var oy = Math.max(0, Math.min(r.height, o.y + (o.h || 0) / 2 - r.top));
  var sx = Math.max(.06, Math.min(.55, ((o.w || 36) / r.width) || .2));
  var sy = Math.max(.06, Math.min(.55, ((o.h || 36) / r.height) || .2));
  var base = lgBaseTransform(el);
  var prevOrigin = el.style.transformOrigin;
  el.style.transformOrigin = ox + "px " + oy + "px";
  el.classList.add("lg-flow", "lg-flowing", "lg-closing");
  var anim = el.animate([
    { transform: base + "scale(1,1)", opacity: 1 },
    { transform: base + "scale(" + sx + "," + sy + ")", opacity: .3,
      borderRadius: "999px" }
  ], { duration: 260, easing: "cubic-bezier(.55,0,.75,.4)", fill: "forwards" });
  var doneOnce = false;
  function animDone(){
    if (doneOnce) return; doneOnce = true;
    el.style.transformOrigin = prevOrigin;
    try { anim.cancel(); } catch(e){}
    finish();
  }
  anim.onfinish = animDone;
  setTimeout(animDone, 560); /* 兜底：重滤镜下动画回调迟到也保证关掉 */
}
/* 选项面板在流内从箭头处展开/收回（高度形变 + 内容模糊→清晰） */
function lgExpandPanel(panel){
  if (!panel || !lgAnimOn() || !panel.animate) return;
  panel.classList.add("lg-flowing");
  var h = panel.scrollHeight;
  panel.animate([
    { height: "0px", opacity: .4 },
    { height: h + "px", opacity: 1 }
  ], { duration: 340, easing: "cubic-bezier(.3,1.25,.45,1)" });
  setTimeout(function(){ panel.classList.remove("lg-flowing"); }, 90);
}
function lgCollapsePanel(panel, done){
  if (!panel || panel.hidden){ done && done(); return; }
  if (!lgAnimOn() || !panel.animate){ panel.hidden = true; done && done(); return; }
  panel.classList.add("lg-flowing");
  var anim = panel.animate([
    { height: panel.scrollHeight + "px", opacity: 1 },
    { height: "0px", opacity: .4 }
  ], { duration: 230, easing: "cubic-bezier(.55,0,.75,.4)", fill: "forwards" });
  var doneOnce2 = false;
  function animDone2(){
    if (doneOnce2) return; doneOnce2 = true;
    panel.hidden = true;
    panel.classList.remove("lg-flowing");
    try { anim.cancel(); } catch(e){}
    done && done();
    if (typeof positionEditor === "function") positionEditor();
  }
  anim.onfinish = animDone2;
  setTimeout(animDone2, 520);
}

/* —— ④ 流光：高光角度跟随鼠标（atan2） —— */
var lgSpecEls = [];
function lgCollectSpec(){
  lgSpecEls = [];
  ["#toolbar", "#editorWin", "#popmenu", "#atpicker",
   "#zoombar", "#wfTabs"].forEach(function(sel){
    var el = document.querySelector(sel);
    if (el){ el.classList.add("lg-spec"); lgSpecEls.push(el); }
  });
}
var lgMouse = { x: innerWidth / 2, y: 0 }, lgSpecRaf = 0;
var lgHoverRect = null, lgSpecLastT = 0, lgSpecLastAng = null;
document.addEventListener("pointerover", function(e){
  if (lgHoverEl && lgHoverEl.contains(e.target)) return; /* 还在同一玻璃内：零重算 */
  var el = null;
  for (var i = 0; i < lgSpecEls.length; i++)
    if (lgSpecEls[i].contains(e.target)){ el = lgSpecEls[i]; break; }
  if (el !== lgHoverEl){
    lgHoverEl = el;
    lgHoverRect = el ? el.getBoundingClientRect() : null; /* 几何只在进入时读一次 */
    lgSpecLastAng = null;
    lgScheduleRefresh();
  }
}, { passive: true });
document.addEventListener("pointermove", function(e){
  /* 静止/非悬停玻璃/流畅档：零持续重算；悬停时 60ms 节流 + 角度变化<2°不重绘 */
  if (lgSpecRaf || (lgDrag && lgDrag.active) ||
      state.settings.glassMode === "smooth" || document.hidden) return;
  var el = lgHoverEl, r = lgHoverRect;
  if (!el || !r || !r.width) return;
  var now = performance.now();
  if (now - lgSpecLastT < 60) return;
  lgMouse.x = e.clientX; lgMouse.y = e.clientY;
  lgSpecRaf = requestAnimationFrame(function(){
    lgSpecRaf = 0; lgSpecLastT = performance.now();
    if (el !== lgHoverEl || !el.isConnected) return;
    var ang = Math.atan2(lgMouse.y - (r.top + r.height / 2),
                         lgMouse.x - (r.left + r.width / 2)) * 180 / Math.PI + 90;
    if (lgSpecLastAng !== null && Math.abs(ang - lgSpecLastAng) < 2) return;
    lgSpecLastAng = ang;
    el.style.setProperty("--lg-ang", ang.toFixed(1) + "deg");
  });
}, { passive: true });
window.addEventListener("resize", function(){ lgHoverRect = null; }, { passive: true });

/* —— ① 形变 Squash + ② 回弹 Spring（按钮按压） —— */
/* 导航/分段按钮由透镜长按拖动接管，不再叠加按压形变 */
var LG_SQUASH_SEL = ".sendbtn,#agentSend,#zoombar button,#wfAdd,.pfarrow"; /* 词条由透镜拖动接管，不叠按压形变 */
document.addEventListener("pointerdown", function(e){
  if (!lgAnimOn()) return;
  var b = e.target.closest && e.target.closest(LG_SQUASH_SEL);
  if (!b || b.disabled) return;
  b.classList.add("lg-squash", "lg-squashing");
  function release(){
    document.removeEventListener("pointerup", release);
    document.removeEventListener("pointercancel", release);
    b.classList.remove("lg-squashing");
    if (b.isConnected && b.animate){
      /* 松手过冲晃动衰减：横纵分开回弹 */
      b.animate([
        { transform: "scale(1.07,.9)" },
        { transform: "scale(.965,1.035)", offset: .38 },
        { transform: "scale(1.016,.992)", offset: .68 },
        { transform: "scale(1,1)" }
      ], { duration: 460, easing: "cubic-bezier(.3,1.3,.45,1)" });
    }
  }
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);
}, true);
/* 编辑窗口拖动朝方向拉长，松手弹簧回稳 */
(function(){
  var head = document.getElementById("editorHead");
  if (!head) return;
  var lastX = 0, dragging = false;
  head.addEventListener("pointerdown", function(e){
    if (e.target.closest("button") || innerWidth <= 700 || !lgAnimOn()) return;
    dragging = true; lastX = e.clientX;
  });
  var edRaf = 0, edVx = 0;
  document.addEventListener("pointermove", function(e){
    if (!dragging) return;
    edVx = e.clientX - lastX; lastX = e.clientX;
    if (edRaf) return; /* rAF 合帧：一帧只写一次 transform */
    edRaf = requestAnimationFrame(function(){
      edRaf = 0;
      if (!dragging) return;
      var s = editorScale();
      var stretch = 1 + Math.min(.055, Math.abs(edVx) * .0016);
      var skew = Math.max(-2.4, Math.min(2.4, edVx * .06));
      editorWin.style.transform =
        "scale(" + s + ") scaleX(" + stretch.toFixed(3) + ") skewX(" + skew.toFixed(2) + "deg)";
    });
  }, { passive: true });
  document.addEventListener("pointerup", function(){
    if (!dragging) return;
    dragging = false;
    if (editorWin.hidden) return;
    var s = editorScale();
    editorWin.animate([
      { transform: editorWin.style.transform },
      { transform: "scale(" + s + ") scaleX(.985) skewX(0deg)", offset: .45 },
      { transform: "scale(" + s + ") scaleX(1.008)", offset: .72 },
      { transform: "scale(" + s + ")" }
    ], { duration: 460, easing: "cubic-bezier(.3,1.3,.45,1)" });
    positionEditor();
  });
})();

/* —— 初始化与观察：可见性/尺寸变化时重算折射（≤5 块） —— */
lgCollectSpec();
lgRefreshRefraction();
if (window.ResizeObserver){
  var lgRO = new ResizeObserver(lgScheduleRefresh);
  LG_TARGETS.forEach(function(sel){
    var el = document.querySelector(sel);
    if (el) lgRO.observe(el);
  });
}
if (window.MutationObserver){
  var lgMO = new MutationObserver(lgScheduleRefresh);
  ["editorWin", "agentPanel", "logPanel", "popmenu", "atpicker", "modalBack"].forEach(function(id){
    var el = document.getElementById(id);
    if (el) lgMO.observe(el, { attributes: true, attributeFilter: ["class", "hidden"] });
  });
}
window.addEventListener("resize", lgScheduleRefresh);
if (window.__nodeflow){
  window.__nodeflow.lgSupportsRefract = lgSupportsRefract;
  window.__nodeflow.lgAppliedCount = function(){ return lgApplied.size; };
  window.__nodeflow.lgRefreshRefraction = lgRefreshRefraction;
}

/* ============================================================
   玻璃下拉：所有原生 <select> 换液态玻璃菜单（2026-12-31）
   原生 select 保留在 DOM 作数据源（隐藏、tabIndex=-1），可见按钮为
   玻璃胶囊，展开菜单从按钮流出（lgFlowIn/Out）、选中项透镜高亮。
   选值时写回 select.value 并派发 input+change（冒泡），与原生语义
   一致，现有监听/持久化零改动。动态渲染的 select 由
   MutationObserver 自动增强。菜单打开才上折射，关后释放。
   ============================================================ */
var gselMenu = document.createElement("div");
gselMenu.id = "gselMenu";
gselMenu.setAttribute("role", "listbox");
gselMenu.className = "lg-spec";
document.body.appendChild(gselMenu);
if (typeof LG_TARGETS !== "undefined") LG_TARGETS.push("#gselMenu");
if (typeof lgSpecEls !== "undefined") lgSpecEls.push(gselMenu);
var gselState = { sel: null, wrap: null, btn: null, hl: -1, open: false, origin: null };

function gselSync(sel){
  var wrap = sel.parentElement;
  if (!wrap || !wrap.classList.contains("gsel")) return;
  var lab = wrap.querySelector(".gsel-lab");
  var opt = sel.options[sel.selectedIndex];
  if (lab) lab.textContent = opt ? opt.textContent : "";
  var btn = wrap.querySelector(".gsel-btn");
  if (btn){
    btn.disabled = !!sel.disabled;
    var al = sel.getAttribute("aria-label");
    if (al) btn.setAttribute("aria-label", al);
  }
}
function gselSyncAll(){
  document.querySelectorAll(".gsel>select").forEach(gselSync);
}
function gselEnhance(sel){
  if (!sel || sel.dataset.gsel) return;
  sel.dataset.gsel = "1";
  var wrap = document.createElement("span");
  wrap.className = "gsel";
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  sel.tabIndex = -1;
  sel.setAttribute("aria-hidden", "true");
  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "gsel-btn";
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = '<span class="gsel-lab"></span>' +
    '<svg class="gsel-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="m6 9 6 6 6-6"/></svg>';
  wrap.appendChild(btn);
  gselSync(sel);
  btn.addEventListener("click", function(e){
    e.preventDefault();
    if (gselState.open && gselState.sel === sel) gselClose(true);
    else gselOpen(sel, wrap, btn);
  });
  btn.addEventListener("keydown", function(e){
    if (gselState.open && gselState.sel === sel) return; /* 打开时走全局键盘 */
    if (e.key === "ArrowDown" || e.key === "ArrowUp"){
      e.preventDefault();
      gselOpen(sel, wrap, btn);
    }
  });
  sel.addEventListener("change", function(){ gselSync(sel); });
}
function gselEnhanceAll(root){
  (root || document).querySelectorAll("select").forEach(gselEnhance);
}
function gselPaint(){
  var opts = gselMenu.querySelectorAll(".gsel-opt");
  opts.forEach(function(b, i){ b.classList.toggle("hl", i === gselState.hl); });
  var cur = opts[gselState.hl];
  if (cur) cur.scrollIntoView({ block: "nearest" });
}
function gselOpen(sel, wrap, btn){
  if (gselState.open && gselState.sel !== sel) gselClose(false);
  gselSync(sel);
  gselState.sel = sel; gselState.wrap = wrap; gselState.btn = btn;
  gselState.hl = Math.max(0, sel.selectedIndex);
  gselMenu.innerHTML = "";
  Array.prototype.forEach.call(sel.options, function(o, i){
    var b = document.createElement("button");
    b.type = "button";
    b.className = "gsel-opt" + (i === sel.selectedIndex ? " sel" : "");
    b.disabled = !!o.disabled;
    b.setAttribute("role", "option");
    b.setAttribute("aria-selected", i === sel.selectedIndex ? "true" : "false");
    b.innerHTML =
      '<svg class="gsel-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="m4.5 12.5 5 5 10-11"/></svg>' +
      '<span class="gsel-ot">' + esc(o.textContent) + "</span>";
    b.addEventListener("pointerenter", function(){ gselState.hl = i; gselPaint(); });
    b.addEventListener("click", function(){ gselPick(i); });
    gselMenu.appendChild(b);
  });
  var r = btn.getBoundingClientRect();
  gselState.origin = { x: r.left, y: r.top, w: r.width, h: r.height };
  gselMenu.style.display = "block";
  gselMenu.style.width = Math.min(320, Math.max(r.width, 224)) + "px";
  var mh = Math.min(gselMenu.scrollHeight, innerHeight - 16);
  gselMenu.style.maxHeight = mh + "px";
  var below = innerHeight - r.bottom - 10, above = r.top - 10;
  var top;
  if (mh <= below || below >= above){
    top = r.bottom + 6;
    gselMenu.style.maxHeight = Math.max(120, Math.min(mh, below)) + "px";
  } else {
    gselMenu.style.maxHeight = Math.max(120, Math.min(mh, above)) + "px";
    top = Math.max(8, r.top - 6 - Math.min(mh, above));
  }
  gselMenu.style.left =
    Math.max(8, Math.min(r.left, innerWidth - gselMenu.offsetWidth - 8)) + "px";
  gselMenu.style.top = top + "px";
  gselState.open = true;
  wrap.classList.add("open");
  btn.setAttribute("aria-expanded", "true");
  gselPaint();
  if (typeof lgFlowIn === "function") lgFlowIn(gselMenu, gselState.origin);
  /* 打开才上折射：把菜单设为悬停玻璃层触发 lgRefreshRefraction */
  if (typeof lgHoverEl !== "undefined"){ lgHoverEl = gselMenu; }
  if (typeof lgScheduleRefresh === "function") lgScheduleRefresh();
}
function gselPick(i){
  var sel = gselState.sel;
  if (!sel) return;
  var opt = sel.options[i];
  if (!opt || opt.disabled) return;
  var changed = sel.selectedIndex !== i;
  sel.selectedIndex = i;
  gselSync(sel);
  gselClose(true);
  if (changed){
    sel.dispatchEvent(new Event("input", { bubbles: true }));
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  }
}
function gselClose(refocus){
  if (!gselState.open) return;
  var wrap = gselState.wrap, btn = gselState.btn;
  gselState.open = false;
  if (wrap) wrap.classList.remove("open");
  if (btn) btn.setAttribute("aria-expanded", "false");
  function hide(){
    gselMenu.style.display = "none";
    /* 关后释放折射 */
    gselMenu.classList.remove("lg-refract");
    gselMenu.style.backdropFilter = ""; gselMenu.style.webkitBackdropFilter = "";
    if (typeof lgApplied !== "undefined") lgApplied.delete(gselMenu);
    if (typeof lgHoverEl !== "undefined" && lgHoverEl === gselMenu) lgHoverEl = null;
    if (typeof lgScheduleRefresh === "function") lgScheduleRefresh();
  }
  if (typeof lgFlowOut === "function") lgFlowOut(gselMenu, gselState.origin, hide);
  else hide();
  gselState.sel = null; gselState.wrap = null; gselState.btn = null;
  if (refocus && btn && btn.isConnected) btn.focus({ preventScroll: true });
}
document.addEventListener("pointerdown", function(e){
  if (!gselState.open) return;
  if (gselMenu.contains(e.target)) return;
  if (gselState.wrap && gselState.wrap.contains(e.target)) return;
  gselClose(false);
}, true);
document.addEventListener("keydown", function(e){
  if (!gselState.open || !gselState.sel) return;
  var n = gselState.sel.options.length;
  function move(d){
    var i = gselState.hl;
    for (var g = 0; g < n; g++){
      i = (i + d + n) % n;
      if (!gselState.sel.options[i].disabled) break;
    }
    gselState.hl = i; gselPaint();
  }
  if (e.key === "ArrowDown"){ e.preventDefault(); move(1); }
  else if (e.key === "ArrowUp"){ e.preventDefault(); move(-1); }
  else if (e.key === "Home"){ e.preventDefault(); gselState.hl = 0; gselPaint(); }
  else if (e.key === "End"){ e.preventDefault(); gselState.hl = n - 1; gselPaint(); }
  else if (e.key === "Enter" && !e.isComposing){ e.preventDefault(); gselPick(gselState.hl); }
  else if (e.key === " "){ e.preventDefault(); gselPick(gselState.hl); }
  else if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); gselClose(true); }
  else if (e.key === "Tab"){ gselClose(false); }
  else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey){
    var kw = e.key.toLowerCase();
    for (var i = 0; i < n; i++){
      if (gselState.sel.options[i].textContent.toLowerCase().indexOf(kw) === 0){
        gselState.hl = i; gselPaint(); break;
      }
    }
  }
}, true);
window.addEventListener("resize", function(){ if (gselState.open) gselClose(false); });
document.addEventListener("scroll", function(e){
  if (gselState.open && e.target !== gselMenu && !gselMenu.contains(e.target))
    gselClose(false);
}, true);
document.addEventListener("change", function(){ gselSyncAll(); });
gselEnhanceAll(document);
if (window.MutationObserver){
  new MutationObserver(function(muts){
    var need = false;
    muts.forEach(function(m){
      m.addedNodes.forEach(function(nd){
        if (nd.nodeType !== 1) return;
        if (nd.tagName === "SELECT" || (nd.querySelector && nd.querySelector("select")))
          need = true;
      });
    });
    if (need) gselEnhanceAll(document);
  }).observe(document.body, { childList: true, subtree: true });
}
if (window.__nodeflow){
  window.__nodeflow.gselOpenCount = function(){
    return document.querySelectorAll(".gsel").length;
  };
  window.__nodeflow.gselIsOpen = function(){ return gselState.open; };
  window.__nodeflow.saveBlob = saveBlob;
  window.__nodeflow.setSaveDirHandle = function(h){ saveDirHandle = h; saveDirName = h ? (h.name||"") : ""; updateSaveDirUI("granted"); };
  window.__nodeflow.saveDirInfo = function(){ return { name: saveDirName, has: !!saveDirHandle, supported: saveDirSupported() }; };
  window.__nodeflow.autoSaveGenerated = autoSaveGenerated;
}

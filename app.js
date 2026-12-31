var NODAL_VERSION = "v2026.12.31-1340";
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
  defRes: "480p", defResVid: "480p", defResImg: "2K", /* 清晰度图片/视频分别记忆：选哪个后面默认哪个，切模型不改 */
  defDuration: 5, defAudio: true,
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
/* 安全：媒体 URL 白名单（导入 JSON/厂商返回不可信，防属性注入与 javascript: 等） */
function safeMediaUrl(u){
  u = String(u || "");
  if (/^data:image\/(png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i.test(u)) return u;
  if (/^data:video\/(mp4|webm|quicktime);base64,[a-z0-9+/=\s]+$/i.test(u)) return u;
  if (/^blob:/i.test(u)) return u;
  try { var x = new URL(u); if (x.protocol === "https:" || x.protocol === "http:") return u; } catch(e){}
  return "";
}
function mediaSrc(u){ return esc(safeMediaUrl(u)); }
function safeFileName(name){
  var n = String(name || "file").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/^\.+/, "").replace(/\.+$/, "").slice(0, 120);
  if (!n || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(n)) n = "file-" + n;
  return n;
}
function stripDangerousKeys(o){
  if (!o || typeof o !== "object") return o;
  if (Array.isArray(o)){ o.forEach(stripDangerousKeys); return o; }
  Object.keys(o).forEach(function(k){
    if (k === "__proto__" || k === "constructor" || k === "prototype") delete o[k];
    else stripDangerousKeys(o[k]);
  });
  return o;
}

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
/* 清晰度记忆：图片（1K/2K/4K）与视频（480p/720p/1080p）分别记，
   用户在节点里选哪个，后面新建/派生/Agent 建的同类节点默认哪个；
   切模型/厂商/自动切模型都不许改记忆，模型不支持时只降当前节点。 */
var VID_RES = ["480p","720p","1080p"], IMG_RES = ["1K","2K","4K"];
function normalizeResDefaults(raw){
  var st = state.settings;
  if (raw && !raw.defResVid && /^(480|720|1080)p$/.test(raw.defRes || "")) st.defResVid = raw.defRes;
  if (!/^(480|720|1080)p$/.test(st.defResVid || "")) st.defResVid = "480p";
  if (!/^(1K|2K|4K)$/.test(st.defResImg || "")) st.defResImg = "2K";
  st.defRes = st.defResVid; /* 兼容旧版读取 */
}
function rememberedRes(type){
  return type === "image" ? (state.settings.defResImg || "2K")
                          : (state.settings.defResVid || state.settings.defRes || "480p");
}
function rememberRes(n){
  if (!n || (n.type !== "image" && n.type !== "video")) return;
  if (n.type === "image"){ if (IMG_RES.indexOf(n.resolution) >= 0) state.settings.defResImg = n.resolution; }
  else if (VID_RES.indexOf(n.resolution) >= 0){
    state.settings.defResVid = n.resolution; state.settings.defRes = n.resolution;
  }
}
/* 模型最高支持清晰度（目录 res 是该模型常用档，按已知上限保守判定）：
   mini/fast 最高 720p，其余视频模型不降档。返回降档后的值或 null=不用降 */
function clampResForModel(type, modelId, res){
  if (type === "video" && /seedance-2-0-(mini|fast)/.test(modelId || "") && res === "1080p") return "720p";
  return null;
}
function sanitizeImportedData(d){
  stripDangerousKeys(d);
  var workflows = [];
  var src = Array.isArray(d.workflows) ? d.workflows
    : (d.workflow ? [d.workflow] : (Array.isArray(d.nodes) ? [{name:"导入的工作流",nodes:d.nodes,view:d.view,counter:d.counter,agentMsgs:[]}] : []));
  src.slice(0,50).forEach(function(w){
    if (!w || typeof w !== "object") return;
    var nodes = (Array.isArray(w.nodes) ? w.nodes : []).slice(0,500).filter(function(n){
      return n && typeof n === "object" && ["image","video","group"].indexOf(n.type) >= 0;
    }).map(function(n){
      n.id = String(n.id || uid()).slice(0,80);
      n.title = String(n.title || "节点").slice(0,120);
      n.prompt = String(n.prompt || "").slice(0,20000);
      n.media = n.media ? (safeMediaUrl(n.media) || null) : null;
      if (!n.media) n.confirmed = false;
      n.refs = (Array.isArray(n.refs) ? n.refs : []).slice(0,20).map(String);
      n.x = Math.max(-1e6, Math.min(1e6, +n.x || 0));
      n.y = Math.max(-1e6, Math.min(1e6, +n.y || 0));
      if (n.error) n.error = String(n.error).slice(0,2000);
      if (n.warn) n.warn = String(n.warn).slice(0,2000);
      return n;
    });
    var msgs = (Array.isArray(w.agentMsgs) ? w.agentMsgs : []).slice(-200).map(function(m){
      m = (m && typeof m === "object") ? m : {};
      var card = (m.card && typeof m.card === "object") ? m.card : null;
      if (card){ card.done = true; delete card.plan; } /* 导入的计划卡一律失效，防点击执行外来计划 */
      return { role: m.role === "user" ? "user" : "agent",
        text: String(m.text || "").slice(0,5000), card: card };
    });
    workflows.push({ id: String(w.id || uid()).slice(0,80),
      name: String(w.name || "工作流").slice(0,80), nodes: nodes,
      view: (w.view && typeof w.view === "object") ? w.view : {x:0,y:0,scale:1},
      counter: (w.counter && typeof w.counter === "object") ? w.counter : {image:0,video:0},
      agentMsgs: msgs });
  });
  d.workflows = workflows;
  return d;
}
function load(){
  try {
    var raw = localStorage.getItem(LS_KEY);
    if (!raw){ ensureWorkflow(); return; }
    var d = sanitizeImportedData(JSON.parse(raw));
    state._hadData = true;
    if (d.settings) state.settings = Object.assign({}, DEFAULT_SETTINGS, d.settings);
    normalizeSettings(d.settings);
    normalizeRatioDefaults(d.settings); normalizeResDefaults(d.settings);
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
    if (typeof repairTailFrameLinks === "function" && repairTailFrameLinks()) save();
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
/* 画布安全区：避开左侧/右侧工具栏、顶部品牌与工作流标签、底部 Dock、
   打开的 Agent/日志面板。适应画布、定位、新建节点、拖节点都以它为准，
   节点不再被工具栏/品牌遮住够不着。 */
function safeInsets(){
  var W = canvasEl.clientWidth, H = canvasEl.clientHeight;
  var ins = { left: 24, right: 24, top: 76, bottom: 24 };
  if (W > 700){
    if (state.settings.toolbarSide === "right") ins.right = 96; else ins.left = 96;
  } else { ins.top = 64; ins.bottom = 104; }
  ["agentPanel", "logPanel"].forEach(function(id){
    var el = document.getElementById(id);
    if (el && el.classList.contains("open"))
      ins.right = Math.max(ins.right, Math.min(W * 0.94, el.offsetWidth || 380) + 16);
  });
  if (ins.left + ins.right > W - 120) ins.right = Math.max(12, W - ins.left - 120);
  if (ins.top + ins.bottom > H - 120) ins.bottom = Math.max(12, H - ins.top - 120);
  return ins;
}
function fitView(){
  if (!layerNodes().length){ state.view = { x: 0, y: 0, scale: 1 }; applyView(); save(); return; }
  var minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
  layerNodes().forEach(function(n){
    var el = nodeEls[n.id]; var h = el ? el.offsetHeight : 240;
    minX=Math.min(minX,n.x); minY=Math.min(minY,n.y);
    maxX=Math.max(maxX,n.x+nodeW()); maxY=Math.max(maxY,n.y+h);
  });
  var W = canvasEl.clientWidth, H = canvasEl.clientHeight, ins = safeInsets(), pad = 28;
  var aw = Math.max(120, W - ins.left - ins.right - pad*2);
  var ah = Math.max(120, H - ins.top - ins.bottom - pad*2);
  var s = Math.min(1.2, Math.max(0.15, Math.min(aw/(maxX-minX), ah/(maxY-minY))));
  state.view.scale = s;
  state.view.x = ins.left + pad + (aw - (maxX-minX)*s)/2 - minX*s;
  state.view.y = ins.top + pad + (ah - (maxY-minY)*s)/2 - minY*s;
  applyView(); save();
}
function viewCenterWorld(){
  var ins = safeInsets();
  return screenToWorld((ins.left + canvasEl.clientWidth - ins.right)/2,
                       (ins.top + canvasEl.clientHeight - ins.bottom)/2);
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
    duration: state.settings.defDuration || 5, resolution: rememberedRes(type),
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
      ? '<img class="fthumb" src="' + mediaSrc(u.media) + '" alt="">'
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
/* 连线方向纠正：已有图片（有媒体）连到视频节点时，无论从哪边拖，
   都作首帧/尾帧上游，而不是变成视频的下游图片。
   空图片节点仍按拖动方向（派生图）。 */
function smartConnect(down, up){
  if (down.type === "image" && up.type === "video" && down.media &&
      frameRefIndexes(up).length < 2 && up.refs.indexOf(down.id) < 0){
    var role = frameRefIndexes(up).length === 0 ? "首帧" : "尾帧";
    if (addRef(up, down.id)){
      toast("已连入作" + role + "（@" + up.refs.length + "）");
      return up;
    }
    return null;
  }
  return addRef(down, up.id) ? down : null;
}
/* 修复旧数据：视频已有首帧、另一张有媒体的图片却连成视频下游时，
   自动改作尾帧（截图里尾帧未连就是这种）。只修恰好一个候选的情况。 */
function repairTailFrameLinks(){
  var changed = false;
  (state.workflows || []).forEach(function(wf){
    var nodes = wf.nodes || [], byId = {};
    nodes.forEach(function(n){ byId[n.id] = n; });
    nodes.forEach(function(v){
      if (v.type !== "video") return;
      var imgRefs = (v.refs || []).filter(function(id){ return byId[id] && byId[id].type === "image"; });
      if (imgRefs.length !== 1) return;
      var cands = nodes.filter(function(n){
        return n.type === "image" && n.media && (n.refs || []).indexOf(v.id) >= 0 &&
               v.refs.indexOf(n.id) < 0;
      });
      if (cands.length !== 1) return;
      var img = cands[0], k = img.refs.indexOf(v.id) + 1;
      img.refs = img.refs.filter(function(r){ return r !== v.id; });
      ensurePrompt(img);
      promptSegLists(img).forEach(function(segs){
        segs.forEach(function(seg){
          if (seg.t === "text")
            seg.v = seg.v.replace(new RegExp("@" + k + "(?!\\d)\\s?"), "");
        });
      });
      syncPrompt(img);
      v.refs.push(img.id);
      ensurePrompt(v);
      var vsegs = v.promptMode === "free" ? v.free : promptStore(v).other;
      var cur = segsText(vsegs);
      vsegs.push({ t: "text", v: (cur ? " " : "") + "@" + v.refs.length + " " });
      syncPrompt(v);
      changed = true;
      logEvent("info", "节点", "尾帧连线已修复：「" + img.title + "」改作「" + v.title + "」尾帧");
    });
  });
  return changed;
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
   图片：主体/场景/风格/时间/保留什么/改变什么/其他要求，
     拼接 时间→主体→场景→风格；保留：…；改变：…，其他要求。
   视频：主体→动作→切镜头→效果；保留：…；改变：…，其他要求。
   「保留什么/改变什么」图生图、引用参考时最有用（文生图可空，不拼进提示词）。
   双模式：结构化=分框+选项标签；自由写=单个大框自由打字，也能插入选项标签。
   选项词是不可编辑 chip（像抖音话题）。模式按节点记住，新建节点用上次模式。 */
var PF_FIELDS = [
  { key: "subject", label: "主体", ph: "谁/什么：人物、生物或物品" },
  { key: "scene", label: "场景", ph: "在哪：自然、建筑、天气" },
  { key: "style", label: "风格", ph: "画面风格、色调、光源、景别…" },
  { key: "time", label: "时间", ph: "年代、季节、时刻" },
  { key: "keep", label: "保留什么", ph: "参考图里不变的：主体、脸、服装、构图…（文生图可空）" },
  { key: "change", label: "改变什么", ph: "要改的：换背景、换服装、换表情…（文生图可空）" },
  { key: "other", label: "其他要求", ph: "自由补充，输入 @ 引用图片" }
];
var PF_ORDER = ["time", "subject", "scene", "style", "other", "keep", "change"];
var VID_FIELDS = [
  { key: "v_subject", label: "主体", ph: "谁/什么在画面里：人物、生物或物品" },
  { key: "v_action", label: "动作", ph: "主体做什么：动作、速度、表情变化" },
  { key: "v_camera", label: "切镜头", ph: "镜头怎么拍/怎么切：景别、运镜、切镜方式" },
  { key: "v_effect", label: "效果", ph: "画面效果：风格、光影、氛围、特效" },
  { key: "keep", label: "保留什么", ph: "参考里不变的：主体、服装、场景、画风…（文生视频可空）" },
  { key: "change", label: "改变什么", ph: "要改的：换背景、换动作、换季节…（文生视频可空）" },
  { key: "other", label: "其他要求", ph: "台词、声音、负面要求，输入 @ 引用图片/视频" }
];
var VID_ORDER = ["v_subject", "v_action", "v_camera", "v_effect", "other", "keep", "change"];
function pfEmpty(){ return { subject: [], scene: [], style: [], time: [], keep: [], change: [], other: [] }; }
function vfEmpty(){ return { v_subject: [], v_action: [], v_camera: [], v_effect: [], keep: [], change: [], other: [] }; }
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
  /* 保留/改变带前缀拼入：…；保留：主体不变；改变：换成街道背景，…（空则不拼） */
  var out = "", prevKey = "";
  promptOrderFields(n).forEach(function(k){
    var v = segsText(store[k]);
    if (!v) return;
    if (k === "keep") v = "保留：" + v;
    if (k === "change") v = "改变：" + v;
    if (out) out += (k === "keep" || k === "change" ||
      prevKey === "keep" || prevKey === "change") ? "；" : "，";
    out += v; prevKey = k;
  });
  n.prompt = out;
  return n.prompt;
}
/* 从整句里拆「保留：…；改变：…」回两框（自由写→结构化、Agent 建节点用） */
function parseKeepChange(text){
  var t = String(text || "");
  var keep = "", change = "";
  var km = t.match(/保留\s*[：:]?\s*([^；;。\n]+?)(?=[，,]\s*(?:改变|改成|换成|生成|比例|\d+\s*[:：])|[；;。\n]|$)/);
  if (km) keep = km[1].replace(/[，,]\s*$/, "").trim();
  var cm = t.match(/(?:改变|改成|换成)\s*[：:]?\s*([^；;。\n]+?)(?=[，,]\s*(?:保留|生成|比例|\d+\s*[:：]|\d+\s*秒)|[；;。\n]|$)/);
  if (cm) change = cm[1].replace(/[，,]\s*$/, "").trim();
  return { keep: keep, change: change };
}
function setKeepChange(n, keep, change){
  ensurePrompt(n);
  var store = promptStore(n);
  if (!store) return;
  if (keep) store.keep = [{ t: "text", v: keep }];
  if (change) store.change = [{ t: "text", v: change }];
  syncPrompt(n);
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
    /* 「保留：…；改变：…」拆回两框，其余全文进其他要求，不丢字 */
    var kc = parseKeepChange(text);
    if (kc.keep) store.keep = [{ t: "text", v: kc.keep }];
    if (kc.change) store.change = [{ t: "text", v: kc.change }];
    var rest = text.replace(/保留\s*[：:]?\s*[^；;。\n]+[；;。]?/, "")
                   .replace(/(?:改变|改成|换成)\s*[：:]?\s*[^；;。\n]+[；;。]?/, "")
                   .replace(/^[，,；;。\s]+|[，,；;。\s]+$/g, "").trim();
    if (rest) store.other = [{ t: "text", v: rest }];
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
  keep: [
    { name: "保留", subs: [
      { name: "主体", words: ["主体不变","脸不变","五官不变","发型不变","服装不变","姿势不变","表情不变"] },
      { name: "画面", words: ["构图不变","背景不变","场景不变","画风不变","色调不变","光线不变","比例不变"] }
    ]}
  ],
  change: [
    { name: "改变", subs: [
      { name: "换什么", words: ["换背景","换服装","换发型","换表情","换动作","换季节","换时间","换场景","换画风","换色调"] },
      { name: "改成", words: ["改成白天","改成夜晚","改成冬天","改成夏天","改成写实风","改成动画风"] }
    ]}
  ],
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
        (v === "adaptive" ? "自适应" : esc(v)) + '</button>';
    }).join("") + '</div>';
  }
  var roles = refRoles(n);
  var refHtml = n.refs.map(function(id, i){
    var u = nodeById(id);
    if (!u) return "";
    var thumb = u.media && u.type === "image"
      ? '<img src="' + mediaSrc(u.media) + '" alt="">'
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
  if (n.type === "image"){
    if (IMG_RES.indexOf(n.resolution) < 0) n.resolution = rememberedRes("image");
    videoParams = '<div class="paramrow"><span class="plabel">清晰度</span>' +
      segHtml("resolution", IMG_RES, n.resolution, "seg-res") + '</div>';
  }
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
    mediaHtml = (firstMedia ? '<img src="' + mediaSrc(firstMedia.media) + '" alt="">' : '') +
      '<div class="groupover"><div class="groupcount">' + kids.length + ' 个节点</div>' +
      '<div class="grouphint">双击进入子层</div></div>';
  } else if (n.media){
    mediaHtml = n.type === "image"
      ? '<img loading="lazy" decoding="async" src="' + mediaSrc(n.media) + '" alt="' + esc(n.title) + '" draggable="false">'
      : '<video src="' + mediaSrc(n.media) + '" controls playsinline preload="metadata"></video>';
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
      html += '<path data-edge-from="' + esc(upId) + '" data-edge-to="' + esc(n.id) + '" class="' + (sel ? "sel" : "") +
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
      if (seg.dataset.seg === "resolution") rememberRes(n);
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
      scheduleAutoDetect(n.type); /* 节点里切厂商自动检测 */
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
      /* 切模型不改画质记忆；模型不支持当前画质才就近降当前节点并提示 */
      var clamped = clampResForModel(n.type, mv, n.resolution);
      if (clamped){ toast("该模型最高 " + clamped + "，本节点已降档（默认画质记忆不变）"); n.resolution = clamped; }
      if (mm && mm.warn) toast("「" + mm.label + "」" + mm.warn + "，没开通生成会报错");
      renderEditor(); renderNode(n); save(); updateModelPill();
      scheduleAutoDetect(n.type); /* 节点里切模型自动检测 */
      return;
    }
    if (e.target.matches("[data-model-override]")){
      n.modelOverride = e.target.value.trim();
      save(); updateModelPill();
      scheduleAutoDetect(n.type);
      return;
    }
    var p = e.target.dataset && e.target.dataset.param;
    if (!p) return;
    if (p === "duration") n.duration = Math.min(30, Math.max(4, +e.target.value || 5));
    else if (p === "genAudio") n.genAudio = e.target.checked;
    else n[p] = e.target.value;
    if (p === "ratio") rememberRatio(n);
    if (p === "resolution") rememberRes(n);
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
    /* 钳制：拖动中节点不进工具栏/品牌/面板遮挡区（按整组包围盒算） */
    var ins = safeInsets(), v = state.view;
    var minOx = Math.min.apply(null, orig.map(function(o){ return o.x; }));
    var minOy = Math.min.apply(null, orig.map(function(o){ return o.y; }));
    var maxOx = Math.max.apply(null, orig.map(function(o){ return o.x; })) + nodeW();
    var maxOy = Math.max.apply(null, orig.map(function(o){
      var el = nodeEls[o.n.id]; return o.y + (el ? el.offsetHeight : 240); }));
    var loX = (ins.left - v.x) / v.scale - minOx;
    var hiX = (canvasEl.clientWidth - ins.right - v.x) / v.scale - maxOx;
    var loY = (ins.top - v.y) / v.scale - minOy;
    var hiY = (canvasEl.clientHeight - ins.bottom - v.y) / v.scale - maxOy;
    dx = hiX >= loX ? Math.max(loX, Math.min(hiX, dx)) : Math.max(loX, dx);
    dy = hiY >= loY ? Math.max(loY, Math.min(hiY, dy)) : Math.max(loY, dy);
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
      var host = side === "out" ? smartConnect(target, n) : smartConnect(n, target);
      if (host){ host.expanded = true; }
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
  /* 全部可引用节点都列出：已引用的标注编号、可再次插入，不要误报没有 */
  var all = layerNodes().filter(function(u){
    return u.id !== n.id && u.type !== "group"; });
  picker.items = all.filter(function(u){
    return !kw || u.title.indexOf(kw) >= 0; });
  picker.hl = 0;
  var box = document.getElementById("atpicker");
  var rect = ta.getBoundingClientRect();
  /* 在编辑窗口里打开时与窗口同比例缩放；Agent 等其它入口不缩放 */
  var ps = ta.closest && ta.closest("#editorWin") ? editorScale() : 1;
  box.style.transform = ps === 1 ? "" : "scale(" + ps + ")";
  var html = picker.items.map(function(u, i){
    var thumb = u.media && u.type === "image"
      ? '<img src="' + mediaSrc(u.media) + '" alt="">'
      : '<span class="rv">' + icon(u.type) + '</span>';
    var refIdx = n.refs.indexOf(u.id);
    var meta = refIdx >= 0 ? "已引用 @" + (refIdx + 1) + " · 点击再次插入编号"
      : (u.media ? (u.confirmed ? "已定版" : "未定版") : "空节点");
    return '<button data-pick="' + u.id + '" class="' + (i === picker.hl ? "hl" : "") + '">' + thumb +
      '<span class="ptitle">' + esc(u.title) + '</span><span class="pmeta">' +
      meta + '</span></button>';
  }).join("");
  if (!picker.items.length)
    html = '<div class="none">' + (all.length
      ? "没有匹配「" + esc(kw) + "」的节点，删掉关键词看全部。"
      : "画布上没有可引用的节点，先新建或上传一个。") + '</div>';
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
    /* 已引用的再次插入原编号，不重复连线 */
    var existIdx = n.refs.indexOf(upId);
    if (existIdx < 0) n.refs.push(upId);
    var token = "@" + (existIdx >= 0 ? existIdx + 1 : n.refs.length);
    segs.push({ t: "text", v: (segsText(segs) ? " " : "") + token + " " });
    if (fieldEl.hasAttribute("data-free")) n.free = segs;
    else promptStore(n)[fieldEl.dataset.pfield] = segs;
    syncPrompt(n);
    closePicker();
    renderAll(n.id); save(); focusPrompt(n);
    return;
  }
  var existIdx2 = n.refs.indexOf(upId);
  if (existIdx2 >= 0){
    ensurePrompt(n);
    var segs2 = n.promptMode === "free" ? n.free : promptStore(n).other;
    segs2.push({ t: "text", v: (segsText(segs2) ? " " : "") + "@" + (existIdx2 + 1) + " " });
    syncPrompt(n); renderAll(n.id);
  } else if (addRef(n, upId)) renderAll(n.id);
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
  var list = Array.prototype.slice.call(files || []).slice(0, 20);
  var totalSize = list.reduce(function(a,f){ return a + (f.size || 0); }, 0);
  if (totalSize > 100 * 1024 * 1024){ toast("一次上传总大小超过 100MB，已拒绝", true); return; }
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
      if (file.type === "image/svg+xml"){ toast("SVG 可能含脚本，已拒绝上传：" + file.name + "，请转成 PNG/JPG", true); return; }
      if (isImg && file.size > 25 * 1024 * 1024){
        toast("图片「" + file.name + "」超过 25MB，已跳过。", true); return; }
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
  name = safeFileName(name);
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
    : fetch(mediaProxyUrl(n.media) || n.media, mediaProxyUrl(n.media) ? {headers:{"X-Nodal-Client":"1"}} : undefined).then(function(r){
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
  fetch(via || n.media, via ? {headers:{"X-Nodal-Client":"1"}} : undefined).then(function(r){
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.blob();
  }).then(function(blob){
    return saveBlob(blob, name);
  }).then(function(r){
    if (r.where === "dir") toast("已保存到「" + saveDirName + "/" + r.name + "」");
  }).catch(function(){
    if (saveDirHandle) toast("下载媒体失败，临时链接可能已过期", true);
    else { var sm = safeMediaUrl(n.media); if (sm) window.open(sm, "_blank", "noopener,noreferrer"); }
  });
}
function downloadBlob(blob, name){
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url; a.download = safeFileName(name);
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
                 { id:"doubao-seedance-2-5-flash-261115", label:"Seedance 2.5 Flash", res:"720p", warn:"需预留金开通" },
                 { id:"doubao-seedance-2-5-260628", label:"Seedance 2.5", res:"720p", warn:"需预留金开通" },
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
  if (!Array.isArray(s.proxyAllowHosts)) s.proxyAllowHosts = [];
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
   判定依据：方舟以无费用探针为准。api_supported 只是模型支持哪些 API，
   启用≠账号开通（实测标「能用」却生成报 ModelNotOpen），只作参考、不作判定。
   每个目录模型都探针：故意无效参数请求，报 ModelNotOpen=不能用，
   报参数错误=已开通（参数在开通校验之后被拒），绝不真生成、绝不扣费。
   非方舟厂商列表接口通常只回可用模型，按列出=能用。
   缓存 v3：{v:3, ids:[探针确认能用], blocked:[确认不能用], probe:{id:结果}, allIds, labels, at, method}，不含 Key。
   旧缓存（api_supported 口径）作废、要求重新检测。
   file:// 直连会被 CORS 拦，经本地代理（localhost）打开时 cfgBase 自动走 /ark 代理可读响应。 */
function availKey(kind, id){ return kind + ":" + id; }
function getAvailability(kind, id){
  var a = state.settings.modelAvailability || {};
  var e = a[availKey(kind, id)] || null;
  return (e && e.v === 3 && Array.isArray(e.ids)) ? e : null;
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
  if ((entry.blocked || []).some(function(x){ return normalizeModelId(x) === want; })) return false;
  if (entry.ids.some(function(x){ return normalizeModelId(x) === want; })) return true;
  return false; /* 检测过且不在能用名单里 = 不能用（包括根本没列出的） */
}
/* 生成撞 ModelNotOpen：该模型立即标记不能用、从选项移除（不再标能用） */
function markModelBlocked(kind, id, modelId){
  if (!modelId) return;
  if (!state.settings.modelAvailability) state.settings.modelAvailability = {};
  var key = availKey(kind, id);
  var e = getAvailability(kind, id) ||
    { v: 3, ids: [], blocked: [], probe: {}, allIds: [], labels: {}, at: Date.now(), method: "生成报错" };
  var want = normalizeModelId(modelId);
  e.ids = e.ids.filter(function(x){ return normalizeModelId(x) !== want; });
  e.blocked = e.blocked || [];
  if (!e.blocked.some(function(x){ return normalizeModelId(x) === want; })) e.blocked.push(modelId);
  e.probe = e.probe || {}; e.probe[modelId] = false;
  state.settings.modelAvailability[key] = e;
  save();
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
  if (/ModelNotFound|InvalidEndpointOrModel|model not found|模型不存在|endpoint.*not found/i.test(t)) return false;
  if (status >= 200 && status < 300) return true;
  /* 只有明确的参数错误才算已开通（过了开通校验、死在参数上）；
     泛化 404 不算，避免把不存在/未开通误标能用 */
  if (/InvalidParameter|invalid parameter|parameter.*invalid|参数.*(错误|不合法|无效)|missing.*(parameter|field)|required.*field/i.test(t))
    return true;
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
/* —— 自动检测：打开应用/填改 Key/切厂商/切模型时后台跑，手动按键保留强制重检 ——
   防抖调度；同一厂商并发合并（在途返回同一 Promise）；
   缓存 24 小时内且 Key 指纹未变、当前模型已有结论时不重探；
   自动失败只 toast 提示一次（同类错误本会话不重复刷），成功不打扰。 */
var MODEL_AVAIL_TTL_MS = 24 * 3600 * 1000;
var modelDetectInFlight = {}, modelDetectTimers = {}, modelDetectFailNotified = {};
function keyFingerprint(cfg){
  var str = [cfg.key || "", cfg.ak || "", cfg.sk || "", cfg.base || ""].join("|");
  var h = 5381;
  for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36) + ":" + str.length; /* 只存指纹判 Key 是否变过，不存 Key */
}
function availabilityFresh(kind, id, cfg){
  var e = getAvailability(kind, id);
  if (!e || Date.now() - e.at > MODEL_AVAIL_TTL_MS) return false;
  if (e.fp && cfg && e.fp !== keyFingerprint(cfg)) return false; /* 换了 Key 必须重检 */
  if (cfg && cfg.model){
    var want = normalizeModelId(cfg.model);
    var known = (e.ids || []).concat(e.blocked || [], e.allIds || [])
      .some(function(x){ return normalizeModelId(x) === want; }) ||
      (e.probe && Object.keys(e.probe).some(function(x){
        return normalizeModelId(x) === want; }));
    if (!known) return false; /* 切到缓存里没结论的模型，补检一次 */
  }
  return true;
}
function setModelDetectingUI(kind){
  var busy = Object.keys(modelDetectInFlight).some(function(k){
    return k.indexOf(kind + ":") === 0; });
  document.querySelectorAll('[data-modeldetect="' + kind + '"]').forEach(function(b){
    b.disabled = busy;
    b.textContent = busy ? "检测中…" : "检测已开通模型";
  });
  if (busy) document.querySelectorAll('[data-modeldetectresult="' + kind + '"]')
    .forEach(function(box){
      if (!box.textContent) { box.className = "testline ok";
        box.textContent = "正在后台检测能用的模型…"; } });
}
function autoDetectFailOnce(kind, msg){
  var sig = kind + ":" + msg;
  if (modelDetectFailNotified[sig]) return;
  modelDetectFailNotified[sig] = true;
  toast("模型自动检测失败：" + msg + "（点「检测已开通模型」可手动重试）", true);
}
function scheduleAutoDetect(kind, delay){
  if (modelDetectTimers[kind]) clearTimeout(modelDetectTimers[kind]);
  modelDetectTimers[kind] = setTimeout(function(){
    modelDetectTimers[kind] = null;
    detectModels(kind, { auto: true });
  }, delay == null ? 800 : delay);
}
function scheduleAutoDetectAll(delay){
  ["video", "image", "text"].forEach(function(kind, i){
    scheduleAutoDetect(kind, (delay == null ? 600 : delay) + i * 500);
  });
}
function detectModels(kind, opts){
  opts = opts || {};
  var cfg = providerCfgFor(kind);
  var flightKey = kind + ":" + cfg._id;
  if (modelDetectInFlight[flightKey]) return modelDetectInFlight[flightKey]; /* 并发合并 */
  if (!opts.force && availabilityFresh(kind, cfg._id, cfg))
    return Promise.resolve(true); /* 缓存没过期不重探 */
  var p = Promise.resolve(detectModelsRun(kind, opts, cfg)).then(function(r){
    delete modelDetectInFlight[flightKey]; setModelDetectingUI(kind); return r;
  }, function(err){
    delete modelDetectInFlight[flightKey]; setModelDetectingUI(kind); throw err;
  });
  modelDetectInFlight[flightKey] = p;
  setModelDetectingUI(kind);
  return p;
}
function detectModelsRun(kind, opts, cfg){
  var auto = !!opts.auto;
  function show(ok, msg){ document.querySelectorAll('[data-modeldetectresult="' + kind + '"]')
    .forEach(function(box){ box.className = "testline " + (ok ? "ok" : "bad"); box.textContent = msg; }); }
  function fail(msg, shortMsg){
    show(false, msg);
    if (auto) autoDetectFailOnce(kind, shortMsg || msg);
    return false;
  }
  if (providerKeyMissing(cfg)){
    if (auto) return Promise.resolve(false); /* 没填 Key 自动检测静默跳过 */
    show(false, "先填 Key 再检测能用的模型。"); return Promise.resolve(false);
  }
  if (!auto) confirmCustomProxyHost(cfg); /* 自动检测绝不弹确认框 */
  else if (typeof isLocalProxyPage === "function" && isLocalProxyPage()){
    var host0 = "";
    try { host0 = new URL(String(cfg.base || "")).hostname.toLowerCase(); } catch(e){}
    if (host0 && typeof proxyHostAllowed === "function" && !proxyHostAllowed(host0)){
      logEvent("info", "API", "自动检测跳过：自定义域名 " + host0 + " 未放行代理");
      return Promise.resolve(false);
    }
  }
  var url = null;
  if (cfg._id === "ark" || cfg._id === "openai" || cfg._id === "deepseek") url = cfgBase(cfg) + "/models";
  else if (cfg._id === "wan") url = proxyUrlFor("https://dashscope.aliyuncs.com/compatible-mode/v1/models");
  if (!url){
    if (!auto) show(false, PROVIDERS[kind][cfg._id].label + " 没有可用的模型列表接口，保留全部目录显示；" +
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
      logEvent("error", "API", "检测能用模型 Key 无效 " + providerLabel(kind));
      return fail("检测失败：Key 无效（HTTP " + res.status + "），查 Key 是否填对/已重置。",
        "Key 无效（HTTP " + res.status + "）");
    }
    if (res.status === 404 || res.status === 405){
      logEvent("warn", "API", "检测能用模型接口不支持 " + providerLabel(kind));
      return fail("检测失败：该厂商模型列表接口不支持（HTTP " + res.status + "），保留全部目录显示。",
        "模型列表接口不支持（HTTP " + res.status + "）");
    }
    if (res.status < 200 || res.status >= 300){
      logEvent("error", "API", "检测能用模型失败 " + providerLabel(kind) + " HTTP " + res.status);
      return fail("检测失败：" + describeHttpError(res.status, res.text),
        "HTTP " + res.status);
    }
    var j = null;
    try { j = JSON.parse(res.text); } catch(e){}
    var rows = (j && (j.data || j.models || j.items)) || [];
    rows = rows.filter(function(m){ return m && (typeof m === "string" || m.id || m.name || m.model); });
    if (!rows.length){
      return fail("检测接口返回为空，没法判断哪些能用，保留全部目录显示（不覆盖上次结果）。",
        "接口返回为空");
    }
    var allIds = [], labels = {}, usableIds = [], unknownRows = [];
    rows.forEach(function(m){
      var id = typeof m === "string" ? m : (m.id || m.name || m.model);
      allIds.push(id);
      if (m && typeof m === "object" && m.name && m.name !== id) labels[id] = m.name;
      /* 方舟：api_supported 只作参考，usable 一律等探针确认，这里不预填 */
      var usable = cfg._id === "ark" ? null
        : (typeof m === "string" ? true : parseModelRowUsable(kind, cfg._id, m));
      if (usable === true) usableIds.push(id);
      else if (usable === null) unknownRows.push(id);
    });
    /* 方舟以探针为准：每个目录模型 + 当前模型逐个探针确认（不探全部可见模型） */
    var catalog = providerModels(kind, cfg._id);
    var probeTargets = [], probeResults = {};
    if (cfg._id === "ark"){
      catalog.forEach(function(m){ probeTargets.push(m.id); });
      if (cfg.model && probeTargets.indexOf(cfg.model) < 0) probeTargets.push(cfg.model);
    }
    var probed = 0;
    function finish(){
      if (!state.settings.modelAvailability) state.settings.modelAvailability = {};
      state.settings.modelAvailability[availKey(kind, cfg._id)] = {
        v: 3, ids: usableIds, allIds: allIds, labels: labels, at: Date.now(),
        fp: keyFingerprint(cfg),
        blocked: probeTargets.filter(function(x){ return probeResults[x] === false; }),
        probe: probeResults,
        method: cfg._id === "ark" ? "探针逐个确认" : "模型列表"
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
      /* 自动检测后台完成不打断输入：设置没开只标脏，编辑窗里正在打字不重渲染 */
      var settingsOpen = document.getElementById("modalBack") &&
        document.getElementById("modalBack").classList.contains("open");
      if (!auto || settingsOpen){ buildSettingsUI(); switchSettingsTab(currentSettingsTab); }
      else settingsUiDirty = true;
      var ae = document.activeElement;
      var typingInEditor = ae && ae.closest && ae.closest("#editorWin");
      if (typeof renderEditor === "function" && !(auto && typingInEditor)) renderEditor();
      var box2 = null;
      var msg = "检测完成：可见 " + allIds.length + " 个模型，能真正使用的 " +
        usable.length + " 个，选项里只放能用的（+自定义）。\n能用的：" +
        (usableNames.length ? usableNames.join("、") : "（无，目录内模型都未开通，去控制台开通后再检测）") +
        (switched ? "\n当前模型「" + switched.from + "」不能用，已自动切到「" +
          switched.to.label + "」。" : "");
      document.querySelectorAll('[data-modeldetectresult="' + kind + '"]')
        .forEach(function(b){ b.className = "testline ok"; b.textContent = msg; });
      if (switched) toast("当前模型不能用，已自动切到「" + switched.to.label + "」");
      else if (!auto) toast("能用模型检测完成：" + usable.length + " 个");
      return true;
    }
    if (!probeTargets.length) return finish();
    show(true, "正在用无费用探针逐个确认 " +
      probeTargets.length + " 个目录模型是否真开通（故意无效参数，不生成不扣费）…");
    var chain = Promise.resolve();
    probeTargets.forEach(function(mid){
      chain = chain.then(function(){
        return probeModelUsable(kind, cfg, headersRef, mid).then(function(r){
          probed++;
          probeResults[mid] = r;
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
    if (auto) autoDetectFailOnce(kind, String(err && err.message || err).slice(0, 80));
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
  /* 额外参数不得覆盖核心字段（防导入设置改模型/提示词/数量多扣费） */
  var globalExtra = parseJsonLoose(
    kind === "video" ? state.settings.extraParamsVideo :
    kind === "image" ? state.settings.extraParamsImage : state.settings.extraParamsText,
    "额外请求参数");
  var cfgExtra = parseJsonLoose(cfg.extra, "厂商额外参数");
  var merged = Object.assign({}, body, stripDangerousKeys(globalExtra), stripDangerousKeys(cfgExtra));
  ["model","prompt","content","messages","n","duration","seconds"].forEach(function(k){
    if (k in body) merged[k] = body[k]; });
  return merged;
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
var confirmedEndpointHosts = {};
function validateProviderEndpoint(cfg){
  var raw = cfg._id === "custom" ? (cfg.submitUrl || cfg.base) : cfg.base;
  if (!raw) return;
  var u;
  try { u = new URL(String(raw)); } catch(e){ throw new Error("厂商地址不合法：" + raw); }
  var local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
  if (u.protocol !== "https:" && !local)
    throw new Error("厂商地址必须用 https（本机地址除外），拒绝把 Key 发往明文地址：" + u.host);
  if (u.username || u.password) throw new Error("厂商地址里不要带账号密码");
  if (cfg._id !== "custom" && cfg._id !== "openai" && !local &&
      !proxyHostWhitelisted(u.hostname) && !confirmedEndpointHosts[u.hostname]){
    if (!window.confirm("「" + PROVIDERS[cfg._kind][cfg._id].label + "」的地址域名是 " + u.hostname +
        "，不在已知厂商域名里。\n你的 API Key 将发往这个域名，确认它可信吗？"))
      throw new Error("已取消：未确认的厂商域名 " + u.hostname);
    confirmedEndpointHosts[u.hostname] = true;
  }
}
function providerHeaders(cfg){
  validateProviderEndpoint(cfg);
  var extra = {};
  try { extra = Object.assign({}, parseJsonLoose(state.settings.customHeaders, "自定义请求头"),
    parseJsonLoose(cfg.headers, "厂商请求头"));
    Object.keys(extra).forEach(function(k){
      if (/^(authorization|x-api-key|content-type|host|cookie|origin|referer)$/i.test(k) ||
          !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k) || /[\r\n]/.test(String(extra[k])))
        delete extra[k];
    }); }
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

/* —— 通用本地代理：localhost 打开时各厂商请求统一走 /proxy/<域名>/...
   本地代理（exe / proxy.py）补 CORS 头。已知厂商域名白名单自动放行；
   自定义 Base 域名必须用户明确确认后才放行（确认记录存设置并向代理注册，
   代理只接受本机页面 Origin 的注册）。内网/localhost 域名永不代理。 */
var PROXY_HOST_SUFFIXES = [
  "volces.com", "deepseek.com", "klingai.com", "aliyuncs.com",
  "runwayml.com", "lumalabs.ai", "pika.art", "minimaxi.com",
  "minimax.chat", "openai.com"
];
function isLocalProxyPage(){
  return /^https?:$/.test(location.protocol) &&
    /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
}
function hostIsPrivateName(host){
  host = String(host || "").toLowerCase();
  if (!host || host === "localhost" || /\.local$/.test(host)) return true;
  var m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m){
    var a = +m[1], b = +m[2];
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  return host.indexOf(":") >= 0; /* IPv6 字面量一律不代理 */
}
function proxyHostWhitelisted(host){
  host = String(host || "").toLowerCase();
  return PROXY_HOST_SUFFIXES.some(function(suf){
    return host === suf || host.slice(-(suf.length + 1)) === "." + suf;
  });
}
function proxyHostAllowed(host){
  host = String(host || "").toLowerCase();
  if (hostIsPrivateName(host)) return false;
  if (proxyHostWhitelisted(host)) return true;
  return (state.settings.proxyAllowHosts || []).indexOf(host) >= 0;
}
function proxyUrlFor(url){
  if (!isLocalProxyPage() || !url) return url;
  try {
    var u = new URL(String(url));
    if (u.protocol !== "https:") return url;
    if (!proxyHostAllowed(u.hostname)) return url;
    return location.origin + "/proxy/" + u.hostname + u.pathname + u.search;
  } catch(e){ return url; }
}
function registerProxyHosts(){
  if (!isLocalProxyPage()) return Promise.resolve(false);
  var hosts = state.settings.proxyAllowHosts || [];
  if (!hosts.length) return Promise.resolve(false);
  return fetch(location.origin + "/__proxy_allow", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Nodal-Allow": "1" },
    body: JSON.stringify({ hosts: hosts })
  }).then(function(r){ return r.ok; }).catch(function(){ return false; });
}
/* 自定义域名确认闸：测试/检测/生成前调用。白名单与已确认域名直接过；
   新自定义域名弹确认，确认后存设置并向本地代理注册；拒绝则直连。 */
function confirmCustomProxyHost(cfg){
  if (!isLocalProxyPage() || !cfg) return false;
  var raw = cfg._id === "custom" ? (cfg.submitUrl || cfg.base) : cfg.base;
  var host = "";
  try { host = new URL(String(raw || "")).hostname.toLowerCase(); } catch(e){}
  if (!host || hostIsPrivateName(host) || proxyHostAllowed(host)){
    registerProxyHosts();
    return proxyHostAllowed(host);
  }
  var ok = window.confirm("这个厂商的域名「" + host + "」不在已知厂商白名单里。\n" +
    "允许本地代理转发到它吗？转发后浏览器能读到响应（补跨域头），" +
    "你的 Key 只经本机代理发往该域名。\n取消则直连，可能被跨域拦截。");
  if (!ok) return false;
  state.settings.proxyAllowHosts = state.settings.proxyAllowHosts || [];
  if (state.settings.proxyAllowHosts.indexOf(host) < 0)
    state.settings.proxyAllowHosts.push(host);
  save();
  registerProxyHosts();
  logEvent("info", "API", "用户确认本地代理转发自定义域名 " + host);
  return true;
}
function proxyRouteHint(cfg){
  if (!isLocalProxyPage())
    return "当前是 file:// 直连，厂商响应可能被跨域拦截；用 Nodal.exe（localhost）打开可走本地代理。";
  var raw = cfg._id === "custom" ? (cfg.submitUrl || cfg.base) : cfg.base;
  var host = "";
  try { host = new URL(String(raw || "")).hostname.toLowerCase(); } catch(e){}
  if (!host) return "填 Base URL 后，localhost 打开时已知厂商域名自动走本地代理补跨域头。";
  if (hostIsPrivateName(host)) return "域名 " + host + " 是内网/localhost，本地代理不转发（防 SSRF），将直连。";
  if (proxyHostWhitelisted(host)) return "连接方式：经本地代理转发到 " + host + "（白名单，自动补跨域头）。";
  if (proxyHostAllowed(host)) return "连接方式：经本地代理转发到 " + host + "（你已确认放行）。";
  return "连接方式：直连 " + host + "（自定义域名未确认放行，可能被跨域拦截；点测试连接时会询问确认）。";
}
/* Base URL 规范化：火山方舟只填根域名（缺 /api/v3）是连接失败常见因，自动补；
   尾斜杠去掉；误填完整端点（/models 等）剥回 Base。自定义代理域名不乱改路径。 */
function normalizeBaseUrl(id, base, forRequest){
  var b = String(base || "").trim().replace(/\/+$/, "");
  if (!b) return id === "ark" ? "https://ark.cn-beijing.volces.com/api/v3"
    : id === "deepseek" ? "https://api.deepseek.com" : "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(b) && b.indexOf(".") > 0) b = "https://" + b;
  try {
    var u = new URL(b);
    var path = u.pathname.replace(/\/+$/, "");
    if (id === "ark" && /(^|\.)volces\.com$/i.test(u.hostname)){
      path = path.replace(/\/(models|chat\/completions|images\/generations|contents\/generations\/tasks(\/.*)?)$/, "");
      if (path === "" || path === "/") path = "/api/v3";
      else if (path === "/api") path = "/api/v3";
    }
    if (id === "deepseek" && /(^|\.)deepseek\.com$/i.test(u.hostname)){
      path = path.replace(/\/(models|chat\/completions)$/, "");
      if (path === "/v1") path = ""; /* 官方 Base 不带 /v1 也可，统一根域名 */
    }
    /* localhost 打开时已知/已确认域名统一走通用本地代理补 CORS；
       用户手填的 localhost 代理地址（/ark、/proxy 等）原样保留 */
    if (/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) return u.origin + path;
    /* 保存/显示用直连 Base；只有真正发请求（cfgBase）才套本地代理，
       免得设置里存进 localhost 代理地址、换打开方式就失效 */
    return forRequest ? proxyUrlFor(u.origin + path) : u.origin + path;
  } catch(e){ return b; }
}
function cfgBase(cfg){ return normalizeBaseUrl(cfg._id, cfg.base, true); }
function fetchTimeout(url, opts, signal){
  var ctrl = new AbortController();
  var timer = setTimeout(function(){ ctrl.abort(); }, (state.settings.timeoutSec || 180) * 1000);
  if (signal) signal.addEventListener("abort", function(){ ctrl.abort(); });
  opts = opts || {};
  try { var fu = new URL(String(url), location.href);
    if (fu.origin === location.origin && /^(localhost|127\.0\.0\.1)$/.test(fu.hostname)){
      opts.headers = Object.assign({}, opts.headers || {}, { "X-Nodal-Client": "1" });
    } } catch(e){}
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
      ? "\n你现在是双击 index.html（file://）打开：厂商错误响应常不带跨域头，浏览器读不到、只报 Failed to fetch。" +
        "请改用 Nodal.exe（或 start-proxy.bat）在 http://localhost:8765/ 打开，各厂商请求会自动走本地代理补跨域头。"
      : "\n若仍失败，确认 Nodal.exe 还在运行；自定义域名需在设置里确认放行后才走本地代理。");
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
function imgSizeFor(ratio, res){
  var base = res === "1K" ? 1024 : res === "4K" ? 4096 : 2048;
  var p = String(ratio).split(":"); var ar = (+p[0])/(+p[1]);
  if (!ar || !isFinite(ar)) ar = 16/9;
  var w = ar >= 1 ? base : Math.round(base * ar);
  var h = ar >= 1 ? Math.round(base / ar) : base;
  return (Math.round(w/8)*8) + "x" + (Math.round(h/8)*8);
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
    url = proxyUrlFor(fillTemplate(cfg.submitUrl, vars));
    if (!url) throw new Error("自定义模板还没填提交 URL（设置 → API → 视频厂商选自定义模板）");
    var tpl = cfg.bodyTemplate || '{"model":"{{model}}","prompt":"{{prompt}}","ratio":"{{ratio}}","duration":{{duration}}}';
    try { body = JSON.parse(fillTemplate(tpl, vars)); }
    catch(e){ throw new Error("自定义请求体模板填完占位符后不是合法 JSON：" + e.message); }
    pollUrl = function(t){ return proxyUrlFor(fillTemplate(cfg.pollUrl, Object.assign({}, vars, { taskId: t }))); };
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
      size: state.settings.draftMode ? "1024x576" : imgSizeFor(n.ratio, n.resolution),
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
      parameters: { size: imgSizeFor(n.ratio, n.resolution).replace("x", "*"), n: 1,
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
    body = { model: cfg.model, prompt: prompt, size: imgSizeFor(n.ratio, n.resolution), n: 1 };
    if (refList.length) body.image = refList;
    url = base + "/images/generations";
    parseSync = function(j){
      var d = j && j.data && j.data[0];
      if (!d) throw new Error("响应里没有图片数据：" + JSON.stringify(j).slice(0, 300));
      return d.b64_json ? "data:image/png;base64," + d.b64_json : d.url;
    };
  } else {
    var vars = { prompt: prompt, model: cfg.model, ratio: n.ratio,
      size: imgSizeFor(n.ratio, n.resolution), firstFrame: refList[0] || "",
      negative: neg, seed: seed };
    url = proxyUrlFor(fillTemplate(cfg.submitUrl, vars));
    if (!url) throw new Error("自定义模板还没填提交 URL（设置 → API → 图片厂商选自定义模板）");
    var tpl = cfg.bodyTemplate || '{"model":"{{model}}","prompt":"{{prompt}}"}';
    try { body = JSON.parse(fillTemplate(tpl, vars)); }
    catch(e){ throw new Error("自定义请求体模板填完占位符后不是合法 JSON：" + e.message); }
    if (cfg.pollUrl){
      pollUrl = function(t){ return proxyUrlFor(fillTemplate(cfg.pollUrl, Object.assign({}, vars, { taskId: t }))); };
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
/* 生成前模型可用性闸：已检测到当前模型未开通时，自动切已开通同类并提示；
   没有任何能用模型时拦截说明，不让它直接报 ModelNotOpen 失败。 */
function ensureUsableModel(n){
  var cfg = providerCfgFor(n.type, n);
  if (!cfg.model) return true;
  if (modelOpened(n.type, cfg._id, cfg.model) !== false) return true;
  var usable = usableModelList(n.type, cfg._id);
  var fromLabel = (findProviderModel(n.type, cfg._id, cfg.model) || {}).label || cfg.model;
  if (!usable.length){
    toast("「" + fromLabel + "」未开通，且检测结果里没有能用的" +
      (n.type === "image" ? "图片" : "视频") + "模型。去厂商控制台开通后，在设置里点「检测已开通模型」再生成。", true);
    logEvent("warn", "生成", "拦截：模型未开通且无可用同类 " + providerLabel(n.type, n));
    openSettings();
    return false;
  }
  var to = usable[0];
  if (n.modelOverride) n.modelOverride = to.id;
  else {
    var live = state.settings.providerCfg[n.type][cfg._id];
    live.model = to.id;
    if (to.price) live.price = to.price;
    syncLegacyFromProviders();
  }
  save();
  if (typeof renderEditor === "function") renderEditor();
  toast("「" + fromLabel + "」未开通，已自动切到能用的「" + to.label + "」再生成");
  logEvent("warn", "生成", "模型未开通自动切换：" + fromLabel + " → " + to.label);
  return true;
}
function validateGenerate(n){
  if (n.type === "group"){ toast("组节点不能直接生成，双击进入子层操作里面的节点", true); return false; }
  var cfg = providerCfgFor(n.type, n);
  if (providerKeyMissing(cfg)){
    openSettings();
    toast("先给「" + PROVIDERS[n.type][cfg._id].label + "」填 API Key 才能生成。Key 只存在你这台设备的浏览器本地。", true);
    return false;
  }
  if (!ensureUsableModel(n)) return false;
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
  opts = opts || {};
  syncPromptTokens(n, false);
  if (n.status === "generating") return;
  /* 还没检测过可用模型时，生成前先自动检测一次（方舟列出≠开通，
     不检测就会直接撞 ModelNotOpen，如 Seedream 5.5 未开通） */
  if (!opts._modelChecked && n.type !== "group"){
    var cfg0 = providerCfgFor(n.type, n);
    if (cfg0._id === "ark" && !providerKeyMissing(cfg0) && cfg0.model &&
        modelOpened(n.type, cfg0._id, cfg0.model) === null){
      toast("生成前先检测哪些模型能用…");
      detectModels(n.type).then(function(){
        generate(n, Object.assign({}, opts, { _modelChecked: true }));
      }, function(){
        generate(n, Object.assign({}, opts, { _modelChecked: true }));
      });
      return;
    }
  }
  confirmCustomProxyHost(providerCfgFor(n.type, n));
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
    } else if (/ModelNotOpen|has not activated|未开通/i.test(String(err && err.message || err)) &&
               !(opts && opts._modelRetried)){
      /* 撞上未开通：该模型立即标记不能用、从选项移除，切能用同类重试；
         没有已知能用模型时先探针检测再重试，不再把未开通标能用 */
      var cfgE = providerCfgFor(n.type, n);
      var errText = String(err && err.message || err);
      var named = errText.match(/model\s+([A-Za-z0-9._-]+)/i);
      markModelBlocked(n.type, cfgE._id, (named && named[1]) || cfgE.model);
      n.status = "empty"; n.error = "";
      renderNode(n, true); save(); drainGenQueue();
      logEvent("warn", "生成", "ModelNotOpen，已标记不能用并切换重试「" + n.title + "」");
      if (usableModelList(n.type, cfgE._id).length && ensureUsableModel(n)){
        generate(n, Object.assign({}, opts, { _modelChecked: true, _modelRetried: true }));
      } else {
        toast("模型未开通，正在探针检测能用的模型并自动切换重试…");
        detectModels(n.type, { force: true }).then(function(ok){
          if (ok && usableModelList(n.type, cfgE._id).length)
            generate(n, Object.assign({}, opts, { _modelChecked: true, _modelRetried: true }));
          else {
            n.status = "error"; n.error = errText;
            renderNode(n, true); save();
          }
        });
      }
      return;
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
function buildChatRequest(text, opts){
  opts = opts || {};
  var cfg = providerCfgFor("text");
  var system = opts.system || ((state.settings.agentSystem || "").trim() || AGENT_SYSTEM);
  var user = opts.user || ("画布上下文：" + JSON.stringify(agentContext()) + "\n用户指令：" + text);
  var temp = Math.min(2, Math.max(0, +state.settings.agentTemp));
  if (isNaN(temp)) temp = 0.3;
  if (cfg._id === "custom"){
    var vars = { model: cfg.model, system: system, user: user, temperature: temp };
    var url = proxyUrlFor(fillTemplate(cfg.submitUrl, vars));
    if (!url) throw new Error("文本自定义模板还没填提交 URL");
    var tpl = cfg.bodyTemplate ||
      '{"model":"{{model}}","messages":[{"role":"system","content":"{{system}}"},{"role":"user","content":"{{user}}"}],"temperature":{{temperature}}}';
    var body;
    try { body = JSON.parse(fillTemplate(tpl, vars)); }
    catch(e){ throw new Error("文本自定义模板不是合法 JSON：" + e.message); }
    if (opts.messages) body.messages = opts.messages;
    return { cfg: cfg, url: url, body: mergeExtra(body, cfg, "text") };
  }
  var chatBody = { model: cfg.model,
    messages: opts.messages || [{ role: "system", content: system }, { role: "user", content: user }] };
  if (/reasoner/i.test(cfg.model || "")){
    /* DeepSeek reasoner 不支持 temperature / JSON 模式，带了会被拒或忽略 */
  } else {
    chatBody.temperature = temp;
    if (cfg._id === "deepseek" && !opts.chat) chatBody.response_format = { type: "json_object" };
  }
  return { cfg: cfg, url: cfgBase(cfg) + "/chat/completions",
    body: mergeExtra(chatBody, cfg, "text") };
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
  var secrets = [state.settings.key];
  try { ["video","image","text"].forEach(function(k){
    Object.keys(state.settings.providerCfg[k] || {}).forEach(function(id){
      var c = state.settings.providerCfg[k][id];
      secrets.push(c.key, c.ak, c.sk);
    }); }); } catch(e){}
  secrets.forEach(function(sec){
    if (sec && String(sec).length >= 6) clean = clean.split(String(sec)).join("***"); });
  clean = clean.replace(/(Bearer\s+)[A-Za-z0-9._\-]{8,}/gi, "$1***")
    .replace(/((?:api[_-]?key|access[_-]?token|authorization)["'\s:=]+)[^"'\s,]+/gi, "$1***");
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
  /* Agent 按用户要求建的节点：提示词原文发送，不加前后缀、不逻辑扩写 */
  if (n.agentStrict) return base;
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
  var ins = safeInsets();
  state.view.x = (ins.left + canvasEl.clientWidth - ins.right) / 2 - (n.x + nodeW()/2) * state.view.scale;
  state.view.y = (ins.top + canvasEl.clientHeight - ins.bottom) / 2 - (n.y + 140) * state.view.scale;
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
  var existIdx = agentRefs.indexOf(n.id);
  if (existIdx < 0) agentRefs.push(n.id);
  var ta = document.getElementById("agentText");
  var token = "@" + (existIdx >= 0 ? existIdx + 1 : agentRefs.length);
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
          (c.done ? '<div class="acdone">' + (c.done === "cancelled" ? "已取消，未执行" : "已执行") + '</div>' :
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
    return '<div class="amsg ' + (m.role === "user" ? "user" : "agent") + '">' +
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
  else if (act === "confirm"){ c.done = true; executePlan(c.plan, true, c.spec); renderAgentMsgs(); save(); }
  else if (act === "cancelplan"){ c.done = "cancelled"; renderAgentMsgs(); save();
    pushAgent("agent", "已取消，没有执行任何操作。"); }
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
/* Agent 权限上下文：各厂商配置状态 + 检测到的能用/不能用模型 + 画布状态。
   只给状态不给秘密：绝不注入 Key/AK/SK 明文，也不注入 Base URL 里的凭据。 */
function agentProviderContext(){
  var out = {};
  ["video", "image", "text"].forEach(function(kind){
    var activeId = providerIdFor(kind);
    out[kind] = Object.keys(PROVIDERS[kind]).map(function(id){
      var cfg = Object.assign({}, (state.settings.providerCfg[kind] || {})[id] || {});
      cfg._id = id; cfg._kind = kind;
      var entry = getAvailability(kind, id);
      var usable = entry ? usableModelList(kind, id).map(function(m){
        return { id: m.id, label: m.label,
                 price: m.price != null ? m.price : (cfg.price || null) }; }) : null;
      var blocked = entry ? providerModels(kind, id)
        .filter(function(m){ return modelOpened(kind, id, m.id) === false; })
        .map(function(m){ return { id: m.id, label: m.label }; }) : null;
      return {
        providerId: id, label: PROVIDERS[kind][id].label,
        active: id === activeId,
        hasKey: !providerKeyMissing(cfg),
        currentModel: cfg.model || "",
        currentModelUsable: modelOpened(kind, id, cfg.model),
        price: cfg.price != null ? cfg.price : null,
        detected: !!entry,
        detectedAt: entry ? entry.at : null,
        detectMethod: entry ? (entry.method || "") : null,
        usableModels: usable,
        blockedModels: blocked,
        catalogModels: providerModels(kind, id).map(function(m){
          return { id: m.id, label: m.label, price: m.price != null ? m.price : null,
                   warn: m.warn || null }; })
      };
    });
  });
  return out;
}
function agentContext(){
  var nodes = layerNodes();
  return {
    workflow: activeWorkflow() ? activeWorkflow().name : "",
    workflows: state.workflows.map(function(w){
      return { name: w.name, active: w.id === state.activeWorkflowId }; }),
    layer: state.layerPath.map(function(id){ var g = nodeById(id); return g ? g.title : ""; }),
    selected: (function(){ var n = selectedNode();
      return n ? { id: n.id, title: n.title, type: n.type, prompt: n.prompt, confirmed: n.confirmed } : null; })(),
    selectedIds: Object.keys(selected),
    refs: agentRefs.map(function(id, i){ var n = nodeById(id);
      return n ? { token: "@" + (i+1), id: n.id, title: n.title, type: n.type, confirmed: n.confirmed } : null; })
      .filter(Boolean),
    nodes: nodes.slice(0, 40).map(function(n){
      return { id: n.id, title: n.title, type: n.type, confirmed: n.confirmed,
               hasMedia: !!n.media, status: n.status || "",
               prompt: String(n.prompt || "").slice(0, 200),
               refs: (n.refs || []).slice() }; }),
    edges: nodes.reduce(function(acc, n){
      (n.refs || []).forEach(function(up){ acc.push({ from: up, to: n.id }); });
      return acc;
    }, []),
    providers: agentProviderContext(),
    settings: {
      defRatioImg: state.settings.defRatioImg, defRatioVid: state.settings.defRatioVid,
      defResImg: state.settings.defResImg, defResVid: state.settings.defResVid,
      defDuration: state.settings.defDuration, confirmGate: state.settings.confirmGate,
      agentPreferLocal: state.settings.agentPreferLocal
    }
  };
}
/* 只读查询意图：问模型有没有/当前设置/节点状态，直接查直接答，不建节点 */
function isAgentQuery(text){
  var t = String(text || "").trim();
  if (!t) return false;
  if (/(哪个|什么|哪些|有没有|可用|能用|可以使用|开通|查|检测|看看|看一下|告诉我|现在|当前).{0,14}(大模型|模型|厂商)/.test(t) &&
      !/(生成|画|做|建).{0,10}(图|图片|视频|节点)/.test(t)) return true;
  if (/(大模型|模型).{0,10}(有没有|可用|能用|可以使用|开通|哪些|什么)/.test(t)) return true;
  if (/(当前|现在|目前).{0,8}(设置|配置|用的|模型|厂商|画质|比例)/.test(t)) return true;
  if (/(画布|节点).{0,10}(状态|有几个|几个|有什么|哪些|情况)/.test(t)) return true;
  if (/^(查|检测|看一下|看看)(一下)?(模型|设置|节点|画布)/.test(t)) return true;
  return false;
}
function queryKindsFor(text){
  var t = String(text || "");
  var kinds = [];
  if (/视频|seedance|可灵|kling|万相.*视频|runway|luma|pika|海螺/i.test(t)) kinds.push("video");
  if (/图片|图像|seedream|生图|画图/i.test(t)) kinds.push("image");
  if (/文本|聊天|deepseek|agent|对话/i.test(t)) kinds.push("text");
  return kinds.length ? kinds : ["video", "image", "text"];
}
function kindLabel(kind){ return kind === "video" ? "视频" : kind === "image" ? "图片" : "文本"; }
function agentModelReport(kind){
  var ctx = agentProviderContext()[kind];
  var act = ctx.filter(function(p){ return p.active; })[0] || ctx[0];
  var lines = ["【" + kindLabel(kind) + "】当前厂商：" + act.label +
    "，当前模型：" + (act.currentModel || "未设置") +
    "，Key：" + (act.hasKey ? "已填" : "没填")];
  if (!act.hasKey){
    lines.push("还没填 Key，没法检测哪些模型开通。去设置 → API 填 " + act.label + " 的 Key 后再问我。");
    return lines.join("\n");
  }
  if (!act.detected){
    lines.push("还没检测过这个厂商的可用模型，目录里有：" +
      act.catalogModels.map(function(m){ return m.label; }).join("、") +
      "。目录列出不等于已开通。");
    return lines.join("\n");
  }
  lines.push("检测结果（" + (act.detectMethod || "模型列表") + "）：能用的 " +
    act.usableModels.length + " 个" +
    (act.usableModels.length
      ? "：" + act.usableModels.map(function(m){
          return m.label + (m.price ? "（¥" + m.price + "/秒）" : ""); }).join("、")
      : "，目录内模型都未开通，去厂商控制台开通后再检测。"));
  if (act.blockedModels && act.blockedModels.length)
    lines.push("不能用的（未开通）：" +
      act.blockedModels.map(function(m){ return m.label; }).join("、"));
  lines.push("当前模型" + (act.currentModelUsable === true ? "能用 ✓"
    : act.currentModelUsable === false ? "不能用 ✗，生成前会自动切到能用的，或让我帮你切（我会先出计划卡确认）"
    : "可用性未知"));
  var others = ctx.filter(function(p){ return !p.active && p.hasKey; });
  if (others.length)
    lines.push("其他已填 Key 的厂商：" + others.map(function(p){
      return p.label + "（当前模型 " + (p.currentModel || "未设置") +
        (p.detected ? "，能用 " + p.usableModels.length + " 个" : "，未检测") + "）";
    }).join("；"));
  return lines.join("\n");
}
function agentStatusReport(){
  var ctx = agentContext();
  var lines = ["当前工作流：「" + (ctx.workflow || "无") + "」，共 " +
    ctx.workflows.length + " 个工作流；当前层 " + ctx.nodes.length + " 个节点、" +
    ctx.edges.length + " 条连线。"];
  if (ctx.nodes.length)
    lines.push("节点：" + ctx.nodes.map(function(n){
      return "「" + n.title + "」" + (n.type === "video" ? "视频" : n.type === "image" ? "图片" : n.type) +
        (n.hasMedia ? (n.confirmed ? "·已定版" : "·未定版") : "·空") +
        (n.status && n.status !== "empty" && n.status !== "done" ? "·" + n.status : "");
    }).join("、"));
  lines.push("默认：图片 " + ctx.settings.defRatioImg + " / " + ctx.settings.defResImg +
    "，视频 " + ctx.settings.defRatioVid + " / " + ctx.settings.defResVid +
    " / " + ctx.settings.defDuration + " 秒；定版门 " +
    (ctx.settings.confirmGate ? "开" : "关") + "。");
  return lines.join("\n");
}
/* 只读查询执行：没检测过就先触发检测再答；查询不建节点、不生成、不改设置 */
function agentQueryReply(text, kindsOverride){
  var kinds = kindsOverride && kindsOverride.length ? kindsOverride : queryKindsFor(text);
  var wantStatus = /(设置|配置|节点|画布|状态|画质|比例)/.test(text) &&
    !/(大模型|模型).{0,10}(有没有|可用|能用|可以使用|开通)/.test(text);
  var pending = kinds.filter(function(kind){
    var cfg = providerCfgFor(kind);
    return !providerKeyMissing(cfg) && !getAvailability(kind, cfg._id) &&
      ["ark", "openai", "deepseek", "wan"].indexOf(cfg._id) >= 0;
  });
  function answer(){
    var parts = [];
    if (wantStatus || kinds.length === 3 && /(设置|状态)/.test(text))
      parts.push(agentStatusReport());
    kinds.forEach(function(kind){ parts.push(agentModelReport(kind)); });
    pushAgent("agent", parts.join("\n\n"));
  }
  if (!pending.length){ answer(); return Promise.resolve(true); }
  pushAgent("agent", "我先检测一下" + pending.map(kindLabel).join("、") +
    "模型哪些真开通（无费用探针，不生成不扣费）…");
  var chain = Promise.resolve();
  pending.forEach(function(kind){
    chain = chain.then(function(){ return detectModels(kind); });
  });
  return chain.then(function(){ answer(); return true; }, function(){ answer(); return true; });
}
var AGENT_SYSTEM = "你是节点画布制作助手。只输出一个 JSON 对象，不要解释。格式：" +
  '{"reply":"给用户的一句话","actions":[{"type":"create_image|create_video|derive|optimize_prompt|storyboard|organize|delete|query_models|query_status|switch_model|switch_provider|reply",' +
  '"prompt":"提示词","title":"节点名","nodeId":"目标节点id(可选)","deriveType":"image|video",' +
  '"count":1,"ratio":"9:16","duration":5,"resolution":"720p","model":"模型id","generate":true,' +
  '"shots":[{"title":"镜头名","prompt":"该镜提示词","type":"image|video"}],' +
  '"logic":"画面逻辑：空间布局/人物朝向/机位/反向约束"}]}。' +
  "规则：只描述画面默认 create_image；提到视频/动起来/镜头运动用 create_video；" +
  "基于选中或@节点用 derive 并填 nodeId；优化提示词用 optimize_prompt，prompt 填优化后的完整提示词；" +
  "拆分镜用 storyboard 给 shots；整理画布用 organize；删除用 delete 并填 nodeId。" +
  "提示词里引用素材用 @1 @2 对应上下文 refs。不要编造不存在的 nodeId。" +
  "严格按用户要求干活：prompt 必须逐字复制用户给的画面描述原文，不改写、不扩写、不加风格词；" +
  "只有用户明确要求优化提示词时才允许改写。数量 count、比例 ratio、时长 duration、清晰度 resolution、" +
  "模型 model 只填用户明确说过的，没说的留空用默认；用户说只建节点不生成时 generate=false。" +
  "不多建节点：用户没说数量就只建 1 个；不自动生成用户没要求的；引用只用用户写了的 @编号。" +
  "问候、闲聊、提问且没有明确生成/建节点意图时，只用 reply 动作回复，绝不建节点、不生成。" +
  "上下文里有 providers：各厂商是否填 Key、当前模型、检测到的能用/不能用模型名单，你知道大模型有没有，" +
  "不要说查不到。问哪些模型能用用 query_models（kind 填 video|image|text），问设置/节点状态用 query_status；" +
  "查询类直接执行不用确认。用户要求切模型/切厂商时用 switch_model/switch_provider（填 kind、providerId、model），" +
  "这类改设置必须先出计划卡等用户确认，绝不直接改。生成/删除/批量同样先计划卡确认。";
/* 意图判定：没有明确生成/操作意图的话（问候、闲聊、提问、纯描述）绝不建节点。
   这是硬闸：本地兜底和文本模型计划都要过它。 */
function hasExplicitIntent(text){
  var t = String(text || "").trim();
  if (!t) return false;
  /* 问句/讨论/闲聊默认聊天；只有直接祈使（帮我/请/直接/现在+动作）才算干活 */
  var imperative = /^(帮我|请帮我|请|直接|现在|马上|给我|替我)/.test(t);
  var chatty = /(聊聊|聊一下|讨论|谈谈|想想|看看|说说|为什么|怎么|如何|能不能|可不可以|可以吗|是不是|有没有|什么|吗[？?]?$|呢[？?]?$|[？?]$|你好|您好|hello|hi\b|hey\b|在吗|谢谢|辛苦|你是谁|你能做什么|有什么功能)/i.test(t);
  if (chatty && !imperative) return false;
  /* 动作词 + 对象：光有动作词或光描述画面都不算 */
  var verbObj = /(生成|画|绘制|做|建|创建|新建|派生|出).{0,12}(图|图片|视频|节点|分镜|镜头|海报|壁纸|动画|片子)/.test(t)
    || /(图|图片|视频|节点).{0,8}(生成|派生|动起来)/.test(t)
    || /(删除|删掉|移除).{0,10}(节点|图片|视频|这个|它|@)/.test(t)
    || /(整理|排版|对齐).{0,6}(画布|节点)/.test(t)
    || /(优化|改写|润色|修改).{0,8}(提示词|prompt)/i.test(t)
    || /(拆|做|生成|排).{0,6}分镜/.test(t)
    || /(换背景|改图|图生图|图生视频|文生图|文生视频)/.test(t)
    || /参考.{0,8}(生成|派生|做|画)/.test(t)
    || /(用这张|用这个|基于).{0,12}(生成|派生|做|画|改)/.test(t)
    || /(画|绘制)(一|个|张|只|幅|条)/.test(t)
    || /(切|换|改用|切换).{0,10}(模型|厂商)/.test(t)
    || /^(切到|换成|改用|切换到)/.test(t)
    || /^(生成|画|做|建|创建|新建|删除|整理|优化|拆分镜|派生)[：:，,\s]/.test(t);
  if (verbObj) return true;
  /* 明确祈使 + 生成类动作（对象可省略，如「帮我生成」） */
  if (imperative && /(生成|画|做|建|删除|整理|优化|派生|分镜)/.test(t)) return true;
  return false;
}
function isChatOnly(text){
  return !hasExplicitIntent(text);
}
/* ===== 严格按用户要求：从原话提取数量/比例/时长/模型/引用/提示词原文 =====
   文本模型给的计划必须先过 enforcePlanSpec 对齐到这份 spec 才能执行：
   提示词不改写扩写、数量不多建、没说的用默认并在计划卡标明。 */
function cnNumVal(s){
  var map = { "一":1,"二":2,"两":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9,"十":10 };
  if (/^\d+$/.test(s)) return +s;
  if (s === "十") return 10;
  var m = /^十([一二三四五六七八九])$/.exec(s); if (m) return 10 + map[m[1]];
  m = /^([二三四五六七八九])十([一二三四五六七八九])?$/.exec(s);
  if (m) return map[m[1]] * 10 + (m[2] ? map[m[2]] : 0);
  return map[s] || null;
}
function extractPromptVerbatim(text){
  var t = String(text || "").trim();
  /* 冒号后是用户给的提示词原文：取该段，再剥掉尾随的参数话（比例/模型/时长） */
  var colon = t.match(/(?:生成|画|做|建|创建|新建|派生|提示词|描述)[^：:\n]{0,24}[：:]\s*([\s\S]+)$/);
  if (colon && colon[1].trim()) t = colon[1].trim();
  /* 去掉指令脚手架（帮我生成一张图片/视频、数量、比例、时长、模型等参数话），
     剩下的画面描述逐字保留 */
  t = t.replace(/^(帮我|请帮我|请|直接|现在|马上|给我|替我)\s*/, "");
  t = t.replace(/^(生成|画|绘制|做|建|创建|新建|派生|出)\s*/, "");
  t = t.replace(/^(一|两|二|三|四|五|六|七|八|九|十|\d+)\s*(张|个|条|段|幅)?\s*/, "");
  t = t.replace(/^(图片|图|视频|节点|海报|壁纸|动画|片子|镜头)\s*/, "");
  t = t.replace(/[，,；;。]?\s*(用|使用)\s*(seedream|seedance|kling|可灵|万相|wan|runway|luma|pika|海螺|hailuo|sora|gpt-image|dall-?e)[^，,；;。]*/gi, "");
  t = t.replace(/^(生成|画|绘制|做|建|创建|新建|派生|出)\s*/, "");
  t = t.replace(/^(一|两|二|三|四|五|六|七|八|九|十|\d+)\s*(张|个|条|段|幅)?\s*/, "");
  t = t.replace(/^(图片|图|视频|节点|海报|壁纸|动画|片子|镜头)\s*/, "");
  t = t.replace(/[，,；;。]?\s*(比例|画幅)?\s*\d+\s*[:：]\s*\d+/g, "");
  t = t.replace(/[，,；;。]?\s*(竖屏|横屏|方图|正方形)/g, "");
  t = t.replace(/[，,；;。]?\s*\d+\s*(秒|s\b)/gi, "");
  t = t.replace(/[，,；;。]?\s*(480|720|1080)p/gi, "");
  t = t.replace(/^[：:，,、\s]+/, "").replace(/[，,；;。\s]+$/, "").trim();
  return t;
}
function findModelInText(text){
  var t = String(text || "").toLowerCase().replace(/[\s_-]+/g, "");
  var best = null;
  ["image", "video"].forEach(function(kind){
    Object.keys(PROVIDERS[kind]).forEach(function(pid){
      (PROVIDERS[kind][pid].models || []).forEach(function(m){
        var label = m.label.replace(/（[^）]*）/g, "").trim();
        var keys = [m.id, label].map(function(x){
          return String(x).toLowerCase().replace(/[\s_-]+/g, ""); });
        keys.forEach(function(k){
          if (k.length >= 5 && t.indexOf(k) >= 0 &&
              (!best || k.length > best.keyLen))
            best = { kind: kind, providerId: pid, modelId: m.id,
                     label: label, keyLen: k.length };
        });
      });
    });
  });
  return best;
}
function extractUserSpec(text){
  var t = String(text || "");
  var spec = { raw: t, count: null, ratio: null, duration: null, resolution: null,
    model: null, refs: [], noGenerate: false, createOnly: false,
    optimize: false, storyboard: false, shots: null, prompt: "",
    keep: "", change: "" };
  var cm = t.match(/(\d+|[一二两三四五六七八九十]+)\s*(张|幅|条|段|个)\s*(图片|图|视频|节点|海报|壁纸|动画|片子)?/);
  if (cm && !/第/.test(t.slice(Math.max(0, cm.index - 1), cm.index)))
    spec.count = cnNumVal(cm[1]);
  var sm = t.match(/(\d+|[一二两三四五六七八九十]+)\s*(个)?\s*(镜头|分镜)/);
  if (sm) spec.shots = cnNumVal(sm[1]);
  var rm = t.match(/(\d+)\s*[:：]\s*(\d+)/);
  if (rm) spec.ratio = rm[1] + ":" + rm[2];
  else if (/竖屏|竖版/.test(t)) spec.ratio = "9:16";
  else if (/横屏|横版/.test(t)) spec.ratio = "16:9";
  else if (/方图|正方形|1比1/.test(t)) spec.ratio = "1:1";
  var dm = t.match(/(\d+(?:\.\d+)?)\s*(秒|s\b)/i);
  if (dm) spec.duration = Math.round(+dm[1]);
  var resm = t.match(/(480|720|1080)\s*p/i);
  if (resm) spec.resolution = resm[1] + "p";
  else { var iresm = t.match(/\b(1K|2K|4K)\b/i); if (iresm) spec.resolution = iresm[1].toUpperCase(); }
  spec.model = findModelInText(t);
  var seen = {};
  t.replace(/@(\d+)/g, function(s, d){
    var k = +d;
    if (!seen[k]){ seen[k] = true; spec.refs.push(k); }
    return s;
  });
  spec.noGenerate = /(不要|别|先不|不用|无需|禁止)[^，。]{0,6}(生成|出图)/.test(t) ||
    /只(建|创建|新建)[^，。]{0,8}节点/.test(t);
  spec.createOnly = spec.noGenerate ||
    /(建|创建|新建|加|添加)(一|两|二|三|四|五|六|七|八|九|十|\d+)?\s*(个)?\s*(图片|视频)?\s*节点/.test(t) &&
    !/(生成|出图|画|做成|动起来)/.test(t.replace(/节点/g, ""));
  spec.optimize = /(优化|改写|润色|修改).{0,8}(提示词|prompt)/i.test(t);
  spec.storyboard = /分镜/.test(t);
  var kc = parseKeepChange(t);
  spec.keep = kc.keep; spec.change = kc.change;
  spec.prompt = extractPromptVerbatim(t)
    .replace(/保留\s*[：:]?\s*[^；;。\n]+[；;。]?/, "")
    .replace(/(?:改变|改成|换成)\s*[：:]?\s*[^；;。\n]+[；;。]?/, "")
    .replace(/^[，,；;。\s]+|[，,；;。\s]+$/g, "").trim();
  return spec;
}
function specDefaultsFor(type){
  var cfg = providerCfgFor(type);
  return {
    ratio: type === "video" ? (state.settings.defRatioVid || "16:9")
                            : (state.settings.defRatioImg || "16:9"),
    duration: state.settings.defDuration || 5,
    resolution: rememberedRes(type),
    model: cfg.model, providerId: cfg._id,
    providerLabel: PROVIDERS[type][cfg._id].label
  };
}
/* 把模型/本地计划强制对齐用户 spec：数量、提示词原文、参数、引用、生成与否 */
function enforcePlanSpec(plan, spec){
  if (!plan || !Array.isArray(plan.actions)) return plan;
  var acts = plan.actions.filter(function(a){ return a.type !== "reply"; });
  if (!acts.length) return plan;
  /* 优化提示词只在用户明确要求时保留，否则丢弃（不擅自改写） */
  if (!spec.optimize)
    acts = acts.filter(function(a){ return a.type !== "optimize_prompt"; });
  var creates = acts.filter(function(a){
    return ["create_image","create_video","derive"].indexOf(a.type) >= 0; });
  if (creates.length){
    var want = spec.count != null ? Math.max(1, Math.min(12, spec.count)) : 1;
    /* 不多建：超出用户数量的截掉；不够的按同一要求补齐到用户数量 */
    while (creates.length > want){
      var drop = creates.pop();
      acts.splice(acts.indexOf(drop), 1);
    }
    while (creates.length < want){
      var copy = JSON.parse(JSON.stringify(creates[0]));
      acts.push(copy); creates.push(copy);
    }
  }
  acts.forEach(function(a){
    if (["create_image","create_video","derive"].indexOf(a.type) < 0) return;
    var type = a.type === "create_video" ||
      (a.type === "derive" && a.deriveType === "video") ? "video" : "image";
    /* 提示词逐字用用户原文；用户没给描述时才保留计划里的 */
    if (spec.prompt) a.prompt = spec.prompt;
    a.ratio = spec.ratio || a.ratio || null;
    if (type === "video"){
      a.duration = spec.duration != null ? spec.duration : (a.duration || null);
      a.resolution = spec.resolution || a.resolution || null;
    }
    if (spec.model && spec.model.kind === type){
      a.model = spec.model.modelId;
      a.providerId = spec.model.providerId;
    }
    a.generate = !spec.noGenerate && !spec.createOnly && a.generate !== false;
    a.refTokens = spec.refs.slice();
  });
  if (spec.storyboard){
    acts.forEach(function(a){
      if (a.type !== "storyboard" || !Array.isArray(a.shots)) return;
      if (spec.shots != null){
        a.shots = a.shots.slice(0, spec.shots);
        while (a.shots.length < spec.shots)
          a.shots.push({ title: "镜头 " + (a.shots.length + 1), type: "video",
            prompt: spec.prompt || "" });
      }
      a.generate = false; /* 分镜只建节点，不自动生成 */
    });
  }
  plan.actions = acts.length ? acts : [{ type: "reply" }];
  plan.spec = spec;
  return plan;
}
function isSimpleCreateOnly(plan, spec){
  return !!spec && spec.createOnly && plan.actions.length === 1 &&
    ["create_image","create_video"].indexOf(plan.actions[0].type) >= 0 &&
    plan.actions[0].generate === false;
}
function chatReplyFor(text){
  var t = String(text || "").trim();
  if (/^(deepseek\s*)?(你好|您好|hi|hello|hey|在吗|早上好|下午好|晚上好)/i.test(t))
    return "你好，我是 Nodal 的 Agent。想做图或视频就直接说，比如「生成一张橘猫在街边的图片」，我会建节点并生成；也可以让我拆分镜、优化提示词或整理画布。";
  if (/谢谢|辛苦/.test(t)) return "不客气。需要生成图片/视频、拆分镜或优化提示词时直接告诉我。";
  if (/(你是谁|你能做什么|怎么用|有什么功能|帮助|help)/i.test(t))
    return "我能按你的话在画布上建图片/视频节点并生成、基于 @ 引用的节点派生、拆分镜、优化提示词、整理画布；也能查各厂商哪些大模型能用、当前设置和节点状态（问我「哪个大模型可以使用」就行，没检测过我会先检测）。没有明确生成意图时我只聊天，不会乱建节点。";
  return "收到。这句没有明确的生成意图，我先不建节点。如果你想按这句话生成图片，回复「生成图片：」加上描述；做视频就说「生成视频：」加上描述。";
}
function parseAgentPlan(content){
  var raw = String(content || "").trim();
  if (!raw) return null;
  /* 去掉代码块围栏与前后缀说明文字 */
  raw = raw.replace(/```(?:json)?/gi, "").trim();
  var okTypes = ["create_image","create_video","derive","optimize_prompt","storyboard","organize","delete","query_models","query_status","switch_model","switch_provider","reply"];
  function normalize(j){
    if (!j || typeof j !== "object") return null;
    if (!Array.isArray(j.actions)){
      if (j.type && okTypes.indexOf(j.type) >= 0) j = { reply: j.reply || "", actions: [j] };
      else if (typeof j.reply === "string" && j.reply) j = { reply: j.reply, actions: [{ type: "reply" }] };
      else return null;
    }
    j.actions = j.actions.filter(function(a){ return a && okTypes.indexOf(a.type) >= 0; })
      .slice(0, 12)
      .map(function(a){
        if (a.prompt) a.prompt = String(a.prompt).slice(0, 4000);
        if (a.title) a.title = String(a.title).slice(0, 80);
        if (Array.isArray(a.shots)) a.shots = a.shots.slice(0, 12);
        a.count = a.count != null ? Math.max(1, Math.min(12, +a.count || 1)) : null;
        a.ratio = /^\d+:\d+$/.test(a.ratio || "") ? a.ratio : null;
        a.duration = a.duration != null ? Math.max(1, Math.min(60, +a.duration || 0)) || null : null;
        a.resolution = /^(480|720|1080)p$/.test(a.resolution || "") || /^(1K|2K|4K)$/.test(a.resolution || "") ? a.resolution : null;
        a.model = a.model ? String(a.model).slice(0, 120) : null;
        a.generate = a.generate === false ? false : true;
        a.kind = ["video","image","text"].indexOf(a.kind) >= 0 ? a.kind : null;
        a.providerId = a.providerId ? String(a.providerId).slice(0, 40) : null;
        return a;
      });
    if (!j.actions.length)
      return (typeof j.reply === "string" && j.reply)
        ? { reply: j.reply, actions: [{ type: "reply" }] } : null;
    return j;
  }
  /* 逐个尝试平衡括号的 JSON 对象（reasoner 常在 JSON 前后带思考文字） */
  for (var i = 0; i < raw.length; i++){
    if (raw[i] !== "{") continue;
    var depth = 0, inStr = false, esc = false;
    for (var k = i; k < raw.length; k++){
      var ch = raw[k];
      if (inStr){
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}"){
        depth--;
        if (depth === 0){
          var cand = raw.slice(i, k + 1);
          var tries = [cand, cand.replace(/,\s*([}\]])/g, "$1")];
          for (var ti = 0; ti < tries.length; ti++){
            try { var plan = normalize(JSON.parse(tries[ti])); if (plan) return plan; }
            catch(e){}
          }
          break;
        }
      }
    }
  }
  return null;
}
function localIntent(text){
  var t = text;
  if (isAgentQuery(t)){
    var qk = queryKindsFor(t);
    if (/(设置|配置|节点|画布|状态)/.test(t) && !/(模型|厂商)/.test(t))
      return { reply: "", actions: [{ type: "query_status" }] };
    return { reply: "", actions: qk.map(function(k){
      return { type: "query_models", kind: k }; }) };
  }
  if (/(切|换|改用|切换).{0,10}(模型|厂商)/.test(t) ||
      (/^(切到|换成|改用|切换到)/.test(t) && findModelInText(t))){
    var sm = findModelInText(t);
    if (sm) return { reply: "切模型先出计划卡，你确认后才改设置。",
      actions: [{ type: "switch_model", kind: sm.kind,
                  providerId: sm.providerId, model: sm.modelId }] };
    return { reply: "你想切到哪个模型？说模型名，比如「切到 Seedream 4.0」，我先出计划卡确认。",
      actions: [{ type: "reply" }] };
  }
  if (isChatOnly(t))
    return { reply: chatReplyFor(t), actions: [{ type: "reply" }] };
  var sel = selectedNode();
  var refId = agentRefs[0] || (sel && sel.id);
  var spec0 = extractUserSpec(t);
  if (/拆.*分镜|分镜/.test(t)){
    var base = spec0.prompt || (sel && sel.prompt ? sel.prompt : "");
    var shotCount = spec0.shots != null ? spec0.shots : 4;
    var shotIdx = [];
    for (var si2 = 1; si2 <= shotCount; si2++) shotIdx.push(si2);
    return { reply: "先出分镜计划，你确认后我再建节点（不自动生成）。", actions: [{ type: "storyboard",
      shots: shotIdx.map(function(i){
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
    return { reply: "基于引用节点派生，先看计划卡确认。", actions: [{ type: "derive", nodeId: refId,
      deriveType: vt ? "video" : "image", prompt: spec0.prompt }] };
  }
  var isVideo = /视频|动起来|运动|镜头推|镜头拉|走动|跑动|飘动/.test(t);
  return { reply: spec0.createOnly ? "建节点（不生成）。" :
      (isVideo ? "先看计划卡，确认后建视频节点生成。" : "先看计划卡，确认后建图片节点生成。"),
    actions: [{ type: isVideo ? "create_video" : "create_image", prompt: spec0.prompt }] };
}
function planNeedsConfirm(plan, spec){
  /* 权限边界：只读查询直接执行；生成/删除/批量/改设置先计划卡确认；
     只有简单建节点（不生成）可直接执行 */
  if (isSimpleCreateOnly(plan, spec)) return false;
  return plan.actions.some(function(a){
    return ["reply", "query_models", "query_status"].indexOf(a.type) < 0; });
}
function actionTypeOf(a){
  return a.type === "create_video" ||
    (a.type === "derive" && a.deriveType === "video") ? "video" : "image";
}
function estimateActionCost(a){
  var type = actionTypeOf(a);
  if (a.generate === false) return { known: true, total: 0, note: "不生成，¥0" };
  if (type === "video"){
    var def = specDefaultsFor("video");
    var tmp = { type: "video", duration: a.duration || def.duration,
      resolution: a.resolution || def.resolution,
      modelOverride: a.model || null, provider: a.providerId || null };
    var est = estimateVideoCost(tmp);
    return est.known ? { known: true, total: est.total }
      : { known: false, note: "单价未知，以厂商账单为准" };
  }
  var cfg = providerCfgFor("image", a.model ? { modelOverride: a.model, provider: a.providerId } : null);
  if (+cfg.price > 0) return { known: true, total: +cfg.price };
  return { known: false, note: "图片单价未填，以厂商账单为准" };
}
function planSummaryItems(plan, spec){
  spec = spec || plan.spec || extractUserSpec("");
  var items = [];
  items.push("我理解你要：" + (spec.raw || plan.reply || "按计划执行"));
  var creates = plan.actions.filter(function(a){
    return ["create_image","create_video","derive"].indexOf(a.type) >= 0; });
  if (creates.length)
    items.push("节点数量：" + creates.length + " 个" +
      (spec.count != null ? "（你指定的）" : "（你没说数量，默认 1 个，不多建）"));
  var totalCost = 0, costKnown = true, costNotes = [];
  plan.actions.forEach(function(a, ai){
    if (a.type === "storyboard"){
      items.push("拆分镜建 " + (a.shots || []).length + " 个节点（不自动生成）" +
        (spec.shots != null ? "，镜头数按你说的" : "，镜头数默认"));
      (a.shots || []).forEach(function(sh){
        items.push("· " + (sh.title || "镜头") + "提示词：「" + (sh.prompt || "") + "」");
      });
      return;
    }
    if (a.type === "organize"){
      items.push("把当前层 " + layerNodes().length + " 个节点按网格排整齐，不改提示词不生成");
      return;
    }
    if (a.type === "query_models" || a.type === "query_status"){
      items.push("只读查询" + (a.type === "query_status" ? "当前设置/节点状态"
        : kindLabel(a.kind || "video") + "可用模型") + "，不改任何东西");
      return;
    }
    if (a.type === "switch_model" || a.type === "switch_provider"){
      var sk = a.kind || "video";
      var sp = PROVIDERS[sk] && PROVIDERS[sk][a.providerId || providerIdFor(sk)];
      var sm2 = a.model ? findProviderModel(sk, a.providerId || providerIdFor(sk), a.model) : null;
      items.push("改设置：" + kindLabel(sk) + "切到厂商「" + (sp ? sp.label : a.providerId) + "」" +
        (a.model ? "、模型「" + (sm2 ? sm2.label : a.model) + "」" : "") +
        "，确认后才改，不生成不扣费");
      return;
    }
    if (a.type === "delete"){ var n = nodeById(a.nodeId);
      items.push("删除节点「" + (n ? n.title : a.nodeId) + "」" +
        (n && n.confirmed ? "（已定版）" : "") + "，不建新节点");
      return;
    }
    if (a.type === "optimize_prompt"){
      var t = nodeById(a.nodeId);
      items.push("优化「" + (t ? t.title : "选中节点") + "」的提示词（你明确要求的），" +
        "优化后先给对比、你点应用才写回");
      return;
    }
    var type = actionTypeOf(a);
    var def = specDefaultsFor(type);
    var ratio = a.ratio || def.ratio;
    var model = a.model || def.model;
    var head = (creates.length > 1 ? "第 " + (ai + 1) + " 个：" : "") +
      (a.type === "derive" ? "派生" : "新建") + (type === "video" ? "视频" : "图片") +
      "节点" + (a.generate === false ? "（只建不生成）" : "并生成");
    items.push(head);
    items.push("提示词原文：「" + (a.prompt || "（空）") + "」不改写不扩写");
    if (spec.keep) items.push("保留什么：" + spec.keep);
    if (spec.change) items.push("改变什么：" + spec.change);
    var param = "比例 " + ratio + (spec.ratio ? "（你指定的）" : "（默认）");
    if (type === "video")
      param += "，时长 " + (a.duration || def.duration) + " 秒" +
        (spec.duration != null ? "（你指定的）" : "（默认）") +
        "，清晰度 " + (a.resolution || def.resolution) +
        (spec.resolution ? "（你指定的）" : "（默认）");
    param += "，模型 " + model + (spec.model ? "（你指定的）" : "（当前默认）");
    items.push(param);
    if (a.refTokens && a.refTokens.length)
      items.push("引用：" + a.refTokens.map(function(k){
        var u = nodeById(agentRefs[k - 1]);
        return "@" + k + (u ? "「" + u.title + "」" : "（找不到）");
      }).join("、") + "，按你写的 @ 原样连");
    else items.push("引用：无");
    var est = estimateActionCost(a);
    if (est.known) totalCost += est.total;
    else { costKnown = false; if (est.note) costNotes.push(est.note); }
  });
  if (creates.length)
    items.push("预计费用：" + (costKnown ? fmtYuan(totalCost)
      : (totalCost > 0 ? "至少 " + fmtYuan(totalCost) + "，" : "") +
        (costNotes[0] || "以厂商账单为准")));
  return items;
}
function applyActionToNode(n, a, spec){
  var type = n.type;
  var def = specDefaultsFor(type);
  n.ratio = a.ratio || def.ratio;
  if (type === "video"){
    n.duration = a.duration || def.duration;
    n.resolution = a.resolution || def.resolution;
  }
  if (a.model) n.modelOverride = a.model;
  if (a.providerId) n.provider = a.providerId;
  /* 提示词原文整段进其他要求，不分框拆分重排；保留/改变填两框 */
  setNodePrompt(n, a.prompt || "", false);
  if (spec && (spec.keep || spec.change)) setKeepChange(n, spec.keep, spec.change);
  n.agentStrict = true; /* 生成时不加逻辑扩写/前后缀，原文发送 */
  n.logic = "";
  /* 只连用户写了的 @，原样对应；没写的引用一律不连 */
  var linked = [], missed = [];
  (a.refTokens || []).forEach(function(k){
    var id = agentRefs[k - 1];
    var u = id && nodeById(id);
    if (u && (u.layerId || null) === currentLayerId() && u.type !== "group" &&
        n.refs.indexOf(id) < 0){
      n.refs.push(id); linked.push("@" + k + "「" + u.title + "」");
    } else if (u && n.refs.indexOf(id) >= 0) linked.push("@" + k + "「" + u.title + "」");
    else missed.push("@" + k);
  });
  if (linked.length) syncPrompt(n);
  return { linked: linked, missed: missed };
}
function executePlan(plan, confirmed, spec){
  if (!plan || !Array.isArray(plan.actions)) return;
  spec = spec || plan.spec || extractUserSpec("");
  var actions = plan.actions.slice(0, 12);
  logEvent("info", "Agent", "执行计划：" + actions.map(function(a){ return a.type; }).join(","));
  var done = [], failed = [], created = [];
  actions.forEach(function(a){
    if (a.type === "reply") return;
    if (a.type === "create_image" || a.type === "create_video"){
      var type = a.type === "create_video" ? "video" : "image";
      var c = viewCenterWorld();
      var spot = findFreeSpot(c.x - 150 + created.length * 360, c.y - 120);
      var n = createNode(type, spot.x, spot.y);
      if (a.title) n.title = a.title;
      var link = applyActionToNode(n, a, spec);
      n.expanded = true;
      selected = {}; selected[n.id] = true;
      renderAll(); save();
      created.push(n);
      pushAgent("agent", "", { kind: "result", nodeId: n.id, logic: "" });
      done.push("建了" + (type === "video" ? "视频" : "图片") + "节点「" + n.title + "」" +
        (link.linked.length ? "，引用 " + link.linked.join("、") : "") +
        (a.generate === false ? "，只建不生成" : "，已提交生成"));
      if (link.missed.length)
        failed.push("引用 " + link.missed.join("、") + " 没连上：节点不在当前层或已删除");
      if (a.generate !== false) generate(n, { skipCostConfirm: !!confirmed });
    }
    else if (a.type === "derive"){
      var up = nodeById(a.nodeId) || selectedNode() || nodeById(agentRefs[0]);
      if (!up){ failed.push("派生没做：没找到要派生的节点，先选中或 @ 一个"); return; }
      var dn = deriveNode(up, a.deriveType === "video" ? "video" : "image");
      /* 派生默认连上游；用户写了 @ 时以 @ 为准，不额外连别的 */
      if (a.refTokens && a.refTokens.length)
        dn.refs = dn.refs.filter(function(id){
          return a.refTokens.some(function(k){ return agentRefs[k - 1] === id; }); });
      var link2 = applyActionToNode(dn, a, spec);
      renderAll(dn.id); save();
      created.push(dn);
      pushAgent("agent", "", { kind: "result", nodeId: dn.id, logic: "" });
      done.push("从「" + up.title + "」派生了「" + dn.title + "」" +
        (a.generate === false ? "，只建不生成" : "，已提交生成"));
      if (link2.missed.length)
        failed.push("引用 " + link2.missed.join("、") + " 没连上：节点不在当前层或已删除");
      if (a.generate !== false) generate(dn, { skipCostConfirm: !!confirmed });
    }
    else if (a.type === "optimize_prompt"){
      var t = nodeById(a.nodeId) || selectedNode();
      if (!t){ failed.push("优化没做：先选中一个节点"); return; }
      pushAgent("agent", "", { kind: "optimize", nodeId: t.id, before: t.prompt, after: a.prompt || t.prompt });
      done.push("优化对比已出，等你点应用才写回「" + t.title + "」");
    }
    else if (a.type === "storyboard"){
      var shots = a.shots || [];
      var base = viewCenterWorld();
      var prev = null;
      shots.forEach(function(sh, i){
        var sn = createNode(sh.type === "image" ? "image" : "video",
          base.x - 150 + i * 360, base.y - 120);
        sn.title = sh.title || ("镜头 " + (i + 1));
        setNodePrompt(sn, sh.prompt || "", false);
        if (spec.keep || spec.change) setKeepChange(sn, spec.keep, spec.change);
        sn.agentStrict = true; sn.logic = "";
        if (prev) sn.refs.push(prev.id);
        prev = sn; created.push(sn);
      });
      renderAll(); save(); fitView();
      done.push("分镜建了 " + shots.length + " 个节点，没有自动生成");
    }
    else if (a.type === "organize"){
      var nodes = layerNodes().slice().sort(function(x, y){ return x.y - y.y || x.x - x.x; });
      var cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
      var origin = nodes.length ? { x: Math.min.apply(null, nodes.map(function(n){ return n.x; })),
        y: Math.min.apply(null, nodes.map(function(n){ return n.y; })) } : { x: 0, y: 0 };
      nodes.forEach(function(n, i){
        n.x = origin.x + (i % cols) * 360;
        n.y = origin.y + Math.floor(i / cols) * 420;
      });
      renderAll(); save(); fitView();
      done.push("当前层 " + nodes.length + " 个节点已按网格排好");
    }
    else if (a.type === "query_models"){
      agentQueryReply("", [a.kind || "video"]);
      done.push("已查询" + kindLabel(a.kind || "video") + "可用模型（只读）");
    }
    else if (a.type === "query_status"){
      pushAgent("agent", agentStatusReport());
      done.push("已查询当前设置/节点状态（只读）");
    }
    else if (a.type === "switch_model" || a.type === "switch_provider"){
      var sk2 = a.kind || "video";
      var pid = a.providerId || providerIdFor(sk2);
      if (!PROVIDERS[sk2] || !PROVIDERS[sk2][pid]){
        failed.push("切换没做：不认识的厂商 " + pid); return;
      }
      state.settings.providerActive[sk2] = pid;
      if (a.model){
        var live2 = state.settings.providerCfg[sk2][pid];
        live2.model = a.model;
        var mm = findProviderModel(sk2, pid, a.model);
        if (mm && mm.price) live2.price = mm.price;
      }
      syncLegacyFromProviders(); save();
      buildSettingsUI(); switchSettingsTab(currentSettingsTab);
      if (typeof renderEditor === "function") renderEditor();
      done.push("已切换" + kindLabel(sk2) + "厂商为「" + PROVIDERS[sk2][pid].label + "」" +
        (a.model ? "、模型「" + ((findProviderModel(sk2, pid, a.model) || {}).label || a.model) + "」" : ""));
      logEvent("info", "Agent", "用户确认后切换" + kindLabel(sk2) + "厂商/模型：" +
        PROVIDERS[sk2][pid].label + " / " + (a.model || ""));
      scheduleAutoDetect(sk2);
    }
    else if (a.type === "delete"){
      var dn2 = nodeById(a.nodeId) || selectedNode();
      if (!dn2){ failed.push("删除没做：没找到要删除的节点"); return; }
      deleteNodes([dn2.id]);
      done.push("已删除「" + dn2.title + "」，画布底部可撤销");
    }
  });
  /* 执行后逐项对照汇报（纯只读查询不刷对照报告，查询结果本身就是汇报） */
  var onlyQuery = actions.every(function(a){
    return ["reply","query_models","query_status"].indexOf(a.type) >= 0; });
  if (!onlyQuery && (done.length || failed.length)){
    var lines = ["做完了，对照你的要求："];
    var creates = actions.filter(function(a){
      return ["create_image","create_video","derive"].indexOf(a.type) >= 0; });
    if (creates.length){
      lines.push("· 数量：你要 " + (spec.count != null ? spec.count : 1) +
        " 个，建了 " + created.length + " 个");
      lines.push("· 提示词原文：「" + (spec.prompt || creates[0].prompt || "") +
        "」，未改写未扩写");
      if (spec.keep) lines.push("· 保留什么：" + spec.keep);
      if (spec.change) lines.push("· 改变什么：" + spec.change);
      var a0 = creates[0], type0 = actionTypeOf(a0), def0 = specDefaultsFor(type0);
      lines.push("· 比例 " + (a0.ratio || def0.ratio) +
        (spec.ratio ? "（你指定的）" : "（默认）") +
        (type0 === "video" ? "，时长 " + (a0.duration || def0.duration) + " 秒" +
          (spec.duration != null ? "（你指定的）" : "（默认）") : "") +
        "，模型 " + (a0.model || def0.model) +
        (spec.model ? "（你指定的）" : "（当前默认）"));
      lines.push("· 引用：" + (spec.refs.length
        ? spec.refs.map(function(k){ return "@" + k; }).join("、") : "无"));
      lines.push("· 生成：" + (creates.some(function(a){ return a.generate !== false; })
        ? "已提交生成，结果出来看节点" : "按要求只建节点、没生成"));
    }
    done.forEach(function(d){ lines.push("· " + d); });
    failed.forEach(function(f){ lines.push("· 没做到：" + f); });
    pushAgent("agent", lines.join("\n"));
  }
}
function handleAgentPlan(plan, viaLocal, note, text){
  /* 硬闸：无明确意图时，任何来源的计划都不许建节点/生成 */
  if (text != null && isChatOnly(text) && !isAgentQuery(text) &&
      plan.actions.some(function(a){
        return ["reply", "query_models", "query_status"].indexOf(a.type) < 0; })){
    logEvent("warn", "Agent", "无明确生成意图，拦截建节点计划，只回复");
    plan = { reply: chatReplyFor(text), actions: [{ type: "reply" }] };
    note = "";
  }
  var spec = text != null ? extractUserSpec(text) : (plan.spec || extractUserSpec(""));
  plan = enforcePlanSpec(plan, spec);
  if (!plan.actions.some(function(a){ return a.type !== "reply"; })){
    if (plan.reply) pushAgent("agent", plan.reply + (note ? "\n" + note : ""));
    else if (note) pushAgent("agent", note);
    return;
  }
  if (planNeedsConfirm(plan, spec)){
    if (plan.reply) pushAgent("agent", plan.reply + (note ? "\n" + note : ""));
    else if (note) pushAgent("agent", note);
    pushAgent("agent", "", { kind: "plan", title: "执行计划（确认后才执行）",
      items: planSummaryItems(plan, spec), plan: plan, spec: spec });
  } else {
    /* 简单建节点直接执行，并在对话里报清做了什么 */
    executePlan(plan, false, spec);
  }
}
/* 聊天模式：走文本模型正常对话，绝不建节点；没 Key 本地简短回复 */
function agentChatReply(text){
  var textCfg = providerCfgFor("text");
  if (state.settings.agentPreferLocal || providerKeyMissing(textCfg)){
    pushAgent("agent", chatReplyFor(text) +
      (providerKeyMissing(textCfg) ? "\n（还没填文本模型 Key，填了 DeepSeek 等就能正常聊天；设置 → Agent 页顶部）" : ""));
    return;
  }
  pushAgent("agent", "思考中…");
  var thinkingIdx = agentMsgs.length - 1;
  var history = agentMsgs.slice(0, thinkingIdx).filter(function(m){
    return (m.role === "user" || m.role === "agent") && m.text && m.text !== "思考中…";
  }).slice(-10).map(function(m){
    return { role: m.role === "user" ? "user" : "assistant", content: String(m.text).slice(0, 2000) };
  });
  var messages = [{ role: "system", content:
    "你是 Nodal（节点式 AI 图片/视频生成工具）里的 Agent 助手，正常聊天、答疑、讨论剧情和创意。" +
    "你有权限知道当前状态，下面上下文里有各厂商是否填 Key、当前模型、检测到的能用/不能用模型、画布节点与设置，" +
    "问模型有没有就按上下文直接回答，绝不要说查不到或没有接口；上下文里没有 Key 明文，也不要索要 Key。" +
    "这一轮用户没有下生成指令：只对话回复，不要声称已建节点或已生成；如果话题适合生成，可以建议用户说「生成一张…」。" +
    "回复简洁自然，用中文。\n当前状态上下文：" + JSON.stringify(agentContext()) }].concat(history);
  if (!history.length || history[history.length-1].content !== text)
    messages.push({ role: "user", content: text });
  var req;
  try { req = buildChatRequest(text, { chat: true, messages: messages }); }
  catch(e){
    agentMsgs.splice(thinkingIdx, 1);
    pushAgent("agent", chatReplyFor(text) + "\n（聊天模型没配好：" + e.message + "）");
    return;
  }
  providerHeaders(req.cfg).then(function(headers){
    return apiJsonRetry(req.url, { method: "POST", headers: headers, body: JSON.stringify(req.body) });
  }).then(function(j){
    var msg = j && j.choices && j.choices[0] && j.choices[0].message;
    var content = msg && (msg.content || msg.reasoning_content);
    agentMsgs.splice(thinkingIdx, 1);
    pushAgent("agent", String(content || "").trim() || chatReplyFor(text));
  }).catch(function(err){
    agentMsgs.splice(thinkingIdx, 1);
    pushAgent("agent", chatReplyFor(text) + "\n（聊天模型调用失败：" +
      String(err.message || err).slice(0, 120) + "，没有执行任何操作）");
  });
}
function agentSend(){
  if (!state.workflows.length){ toast("先新建一个项目，Agent 才能往画布里建节点", true); return; }
  var ta = document.getElementById("agentText");
  var text = ta.value.trim();
  if (!text) return;
  ta.value = "";
  pushAgent("user", text);
  logEvent("info", "Agent", "指令：" + text.slice(0, 80));
  if (isAgentQuery(text)){
    agentQueryReply(text);
    agentRefs = []; return;
  }
  if (isChatOnly(text)){
    agentChatReply(text);
    agentRefs = []; return;
  }
  var textCfg = providerCfgFor("text");
  if (state.settings.agentPreferLocal || providerKeyMissing(textCfg)){
    handleAgentPlan(localIntent(text), true,
      state.settings.agentPreferLocal ? "（设置里开了优先本地解析）" : "（文本厂商未填 Key，走了本地解析）", text);
    agentRefs = []; return;
  }
  pushAgent("agent", "思考中…");
  var thinkingIdx = agentMsgs.length - 1;
  var chatReq;
  try { chatReq = buildChatRequest(text); }
  catch(e){
    agentMsgs.splice(thinkingIdx, 1);
    handleAgentPlan(localIntent(text), true, "（" + e.message + "，走了本地解析）", text);
    agentRefs = []; return;
  }
  providerHeaders(chatReq.cfg).then(function(headers){
    return apiJsonRetry(chatReq.url, { method: "POST", headers: headers,
      body: JSON.stringify(chatReq.body) });
  }).then(function(j){
    var msg = j && j.choices && j.choices[0] && j.choices[0].message;
    /* reasoner 的正文可能在 reasoning_content，content 为空时也要读 */
    var content = msg && (msg.content || msg.reasoning_content);
    var plan = parseAgentPlan(content);
    agentMsgs.splice(thinkingIdx, 1);
    if (!plan){
      var snippet = String(content || "").replace(/\s+/g, " ").slice(0, 120);
      logEvent("warn", "Agent", "文本模型返回不是合法 JSON 计划：" + snippet);
      if (hasExplicitIntent(text))
        handleAgentPlan(localIntent(text), true,
          "（文本模型没给出合法计划，已按你的明确指令走本地解析。模型原话：" + snippet + "）", text);
      else
        pushAgent("agent", "文本模型没给出合法计划，我没有执行任何操作。模型原话：" +
          (snippet || "（空）") + "。把指令说明确一点再试，比如「生成一张……」。");
    } else {
      handleAgentPlan(plan, false, "", text);
    }
    agentRefs = [];
  }).catch(function(err){
    agentMsgs.splice(thinkingIdx, 1);
    logEvent("error", "Agent", "文本模型调用失败：" + String(err.message || err).slice(0, 200));
    if (hasExplicitIntent(text))
      handleAgentPlan(localIntent(text), true,
        "（文本模型调用失败：" + String(err.message || err).slice(0, 120) +
        "，已按你的明确指令走本地解析）", text);
    else
      pushAgent("agent", "文本模型调用失败，我没有执行任何操作。原因：" +
        String(err.message || err).slice(0, 160));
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
  var allAgent = layerNodes().filter(function(u){ return u.type !== "group"; });
  var items = allAgent.filter(function(u){
    return !kw || u.title.indexOf(kw) >= 0;
  });
  var box = document.getElementById("atpicker");
  var rect = ta.getBoundingClientRect();
  box.style.left = Math.max(8, Math.min(rect.left, innerWidth - 260)) + "px";
  box.style.top = Math.max(8, rect.top - Math.min(308, 60 + items.length * 50) - 8) + "px";
  box.innerHTML = (items.length ? items.map(function(u){
    var thumb = u.media && u.type === "image" ? '<img src="' + mediaSrc(u.media) + '" alt="">'
      : '<span class="rv">' + icon(u.type) + '</span>';
    var refIdx = agentRefs.indexOf(u.id);
    var meta = refIdx >= 0 ? "已引用 @" + (refIdx + 1) + " · 点击再次插入编号"
      : (u.media ? (u.confirmed ? "已定版" : "未定版") : "空节点");
    return '<button data-apick="' + u.id + '">' + thumb + '<span class="ptitle">' + esc(u.title) +
      '</span><span class="pmeta">' + meta + '</span></button>';
  }).join("") : '<div class="none">' + (allAgent.length
      ? "没有匹配「" + esc(kw) + "」的节点，删掉关键词看全部。"
      : "当前层没有可引用的节点（@ 只在同一层内），先新建或上传一个。") + '</div>') +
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
  { cat:"gen", key:"defResImg", label:"图片默认清晰度", type:"select", options:["1K","2K","4K"],
    hint:"节点里选一次会自动更新这里，后面新建图片默认这个画质" },
  { cat:"gen", key:"defResVid", label:"视频默认清晰度", type:"select", options:["480p","720p","1080p"],
    hint:"节点里选一次会自动更新这里，后面新建视频默认这个画质；切模型不改" },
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
    '<button type="button" class="smallbtn" data-modeldetect="' + kind + '"' +
    (Object.keys(modelDetectInFlight).some(function(k){ return k.indexOf(kind + ":") === 0; })
      ? ' disabled>检测中…</button></div>' : '>检测已开通模型</button></div>') +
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
  html += '<div class="setrow" data-search="' + esc((title + "连接方式 本地代理 跨域").toLowerCase()) + '">' +
    '<div class="opttext"><span>连接方式</span><small>' + esc(proxyRouteHint(
      Object.assign({}, cfg, { _id: active, _kind: kind }))) + '</small></div>' +
    '<div class="setctl"><button type="button" class="smallbtn" data-proxyallow="' + kind +
    '">确认放行自定义域名</button></div></div>';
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
      : "填 Key 后会自动后台检测哪些能真正使用，选项只放能用的；也可点上方按钮手动重检";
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
    .concat(VID_FIELDS.filter(function(f){
        return f.key !== "other" && f.key !== "keep" && f.key !== "change"; })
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
      if (key === "defResVid") state.settings.defRes = v; /* 画质记忆与设置同步 */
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
      scheduleAutoDetect(kind); /* 切厂商自动检测 */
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
      /* 切模型不改画质记忆（defResVid 保持用户选的） */
      logEvent("info", "设置", kind + " 模型切换为 " + (m ? m.label : el.value));
      buildSettingsUI(); afterSettingsChange(); switchSettingsTab(currentSettingsTab);
      scheduleAutoDetect(kind); /* 切模型自动检测（缓存有结论则不重探） */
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
      if (["key","ak","sk","base","model"].indexOf(vkey) >= 0)
        scheduleAutoDetect(kind, 400); /* 填/改 Key 自动检测 */
    });
    /* 输入中防抖：停手 2 秒先落值再自动检测，不用等失焦 */
    el.addEventListener("input", function(){
      var kind = el.dataset.vendor, vkey = el.dataset.vkey;
      if (["key","ak","sk","base","model"].indexOf(vkey) < 0) return;
      if (el._autoDetectTimer) clearTimeout(el._autoDetectTimer);
      el._autoDetectTimer = setTimeout(function(){
        var active = state.settings.providerActive[kind];
        var cfg = state.settings.providerCfg[kind][active];
        var v = el.value.trim();
        if (vkey === "base") v = normalizeBaseUrl(active, v);
        if (cfg[vkey] === v) return;
        cfg[vkey] = v;
        document.querySelectorAll('[data-vendor="' + kind + '"][data-vkey="' + vkey + '"]')
          .forEach(function(o){ if (o !== el) o.value = v; });
        afterSettingsChange();
        scheduleAutoDetect(kind, 200);
      }, 2000);
    });
  });
  document.querySelectorAll("[data-vendortest]").forEach(function(el){
    el.addEventListener("click", function(){ testVendor(el.dataset.vendortest); });
  });
  document.querySelectorAll("[data-proxyallow]").forEach(function(el){
    el.addEventListener("click", function(){
      var kind = el.dataset.proxyallow;
      var cfg = providerCfgFor(kind);
      var host = "";
      try { host = new URL(String(cfg._id === "custom" ? (cfg.submitUrl || cfg.base) : cfg.base)).hostname; } catch(e){}
      if (host && proxyHostWhitelisted(host)) toast(host + " 是已知厂商白名单域名，已自动走本地代理");
      else if (confirmCustomProxyHost(cfg)){ toast("已放行 " + host + " 经本地代理转发"); buildSettingsUI(); switchSettingsTab(currentSettingsTab); }
      else toast("未放行：自定义域名将直连，可能被跨域拦截", true);
    });
  });
  document.querySelectorAll("[data-modeldetect]").forEach(function(el){
    el.addEventListener("click", function(){ detectModels(el.dataset.modeldetect, { force: true }); });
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
      scheduleAutoDetect(pr.kind);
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
  confirmCustomProxyHost(cfg);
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
  else if (cfg._id === "custom") url = proxyUrlFor(fillTemplate(cfg.submitUrl, { model: cfg.model }));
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
        fetch("/__exit", { method: "POST", headers: { "X-Nodal-Client": "1" } }).then(function(){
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
    settings.key = ""; settings.customHeaders = "";
    ["video","image","text"].forEach(function(kind){
      Object.keys(settings.providerCfg[kind]).forEach(function(id){
        settings.providerCfg[kind][id].key = "";
        settings.providerCfg[kind][id].ak = "";
        settings.providerCfg[kind][id].sk = "";
        settings.providerCfg[kind][id].headers = "";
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
  if (file.size > 64 * 1024 * 1024){ toast("导入文件超过 64MB，已拒绝", true); return; }
  file.text().then(function(text){
    var d = sanitizeImportedData(JSON.parse(text));
    if (d.settings && !window.confirm("导入文件带有设置（可能包含厂商地址、请求头、额外参数）。\n确认应用这些设置吗？取消则只导入工作流，保留本机设置和 Key。"))
      delete d.settings;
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
      normalizeRatioDefaults(d.settings); normalizeResDefaults(d.settings);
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
scheduleAutoDetectAll(800); /* 打开应用自动后台检测能用模型（缓存没过期不重探） */
logEvent("info", "启动", "工作流「" + (activeWorkflow() ? activeWorkflow().name : "") +
  "」已恢复，节点 " + state.nodes.length + " 个，工作流共 " + state.workflows.length + " 个");
/* 首次打开是干净的空画布，从左侧工具栏新建或上传 */

/* 供自动化验证用的只读钩子 */
registerProxyHosts();
window.__nodeflow = {
  state: state, buildImageBody: buildImageBody, buildVideoBody: buildVideoBody,
  generate: generate, addNodeAtCenter: addNodeAtCenter, addRef: addRef, smartConnect: smartConnect, repairTailFrameLinks: repairTailFrameLinks, frameRefIndexes: frameRefIndexes, refRoles: refRoles,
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
  deleteNodes: deleteNodes, duplicateNode: duplicateNode, rememberRatio: rememberRatio, rememberRes: rememberRes,
  rememberedRes: rememberedRes, clampResForModel: clampResForModel, imgSizeFor: imgSizeFor,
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
  detectModels: detectModels, modelOpened: modelOpened, markModelBlocked: markModelBlocked,
  scheduleAutoDetect: scheduleAutoDetect, scheduleAutoDetectAll: scheduleAutoDetectAll,
  availabilityFresh: availabilityFresh,
  keyFingerprint: keyFingerprint,
  getModelDetectInFlight: function(){ return modelDetectInFlight; },
  agentContext: agentContext, agentProviderContext: agentProviderContext,
  isAgentQuery: isAgentQuery, agentQueryReply: agentQueryReply,
  agentModelReport: agentModelReport, handleAgentPlan: handleAgentPlan,
  executePlan: executePlan, planNeedsConfirm: planNeedsConfirm, localIntent: localIntent,
  parseApiSupported: parseApiSupported, parseModelRowUsable: parseModelRowUsable,
  classifyProbeResult: classifyProbeResult, probeRequestFor: probeRequestFor,
  modelSelectOptions: modelSelectOptions, usableModelList: usableModelList,
  normalizeModelId: normalizeModelId, getAvailability: getAvailability, PROVIDERS: PROVIDERS,
  ensureUsableModel: ensureUsableModel, isChatOnly: isChatOnly,
  hasExplicitIntent: hasExplicitIntent, chatReplyFor: chatReplyFor,
  extractUserSpec: extractUserSpec, enforcePlanSpec: enforcePlanSpec,
  planSummaryItems: planSummaryItems, planNeedsConfirm: planNeedsConfirm,
  parseKeepChange: parseKeepChange, setKeepChange: setKeepChange,
  openPickerItems: openPickerItems, insertRef: insertRef,
  agentMaybePicker: agentMaybePicker, agentRefsAdd: agentRefsAdd,
  getAgentRefs: function(){ return agentRefs; }, syncPrompt: syncPrompt,
  promptFieldsHtml: promptFieldsHtml,
  safeInsets: safeInsets, fitView: fitView, locateNode: locateNode,
  proxyUrlFor: proxyUrlFor, proxyHostAllowed: proxyHostAllowed,
  proxyHostWhitelisted: proxyHostWhitelisted, confirmCustomProxyHost: confirmCustomProxyHost,
  proxyRouteHint: proxyRouteHint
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

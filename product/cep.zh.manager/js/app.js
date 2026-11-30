/* ZyYu-CEP通用汉化管理 - modern editor prototype (no build step). */
(function () {
  'use strict';

  // CEP 9/10 ship Chromium < 84, where flexbox `gap` is silently ignored.
  // Mark those hosts so the stylesheet can fall back to child margins.
  var chromeMajor = (function () {
    var m = /Chrome\/(\d+)/i.exec(navigator.userAgent || '');
    return m ? parseInt(m[1], 10) : 0;
  })();
  if (chromeMajor > 0 && chromeMajor < 84) {
    document.documentElement.classList.add('legacy-flex-gap');
  }

  var host = window.__adobe_cep__;
  var FS = (window.cep && window.cep.fs) || null;

  function nativePath(p) {
    return decodeURI(p || '').replace(/^file:\/\/\//i, '').replace(/^file:\/\//i, '').replace(/\\/g, '/');
  }
  function appDataPath() {
    try { return nativePath(host.getSystemPath('userData')); } catch (e) { return ''; }
  }

  var APP = appDataPath();
  var BASE = APP.replace(/\/+$/, '') + '/CEP-ZH';
  var DICT = BASE + '/dict';
  var EXT = DICT + '/extensions';
  var CONTROL = BASE + '/control.json';
  var AGENT_STATE = BASE + '/state.json';
  var CONFIG = BASE + '/config.json';
  var GITHUB_URL = 'https://github.com/Three-LEI/CEP-ZH';
  var BILI_URL = 'https://space.bilibili.com/353544977';
  var WEB_TRANSLATE_PROMPT = [
    '你是一名专业的软件 UI 本地化翻译。下面我会粘贴若干行 CEP 面板文本，每行格式严格为：',
    '',
    '原文=译文',
    '',
    '请把每一行“=”左侧的英文 UI 原文翻译成简体中文，并填写到“=”右侧。',
    '',
    '规则：',
    '1. 只返回与输入相同行数的“原文=译文”，不要解释、不要 Markdown 代码块、不要编号。',
    '2. 保留每行第一个“=”作为分隔符；原文或译文中已有的“=”继续保留。',
    '3. 保留占位符、快捷键、URL、文件路径、数字、标点、括号、前缀和后缀。',
    '4. 短标签和混合标签也要翻译，例如 Amount: -> 数量：, Color 1 -> 颜色 1, EaseOut( -> 缓出(。',
    '5. 如果右侧已有中文，保留或改成更自然的中文，不要删除。',
    '6. 如果某行确实无法翻译，输出原文=原文。',
    '7. 不要合并或拆分行，不要添加输入之外的额外行。',
    '',
    '下面开始：'
  ].join('\n');
  var APP_VERSION = (function () {
    var el = document.querySelector('.version');
    return (el && el.textContent ? el.textContent : '0.3.0').replace(/^v/i, '').trim();
  })();
  var RELEASES_URL = GITHUB_URL + '/releases/latest';
  var LATEST_RELEASE_API = 'https://api.github.com/repos/Three-LEI/CEP-ZH/releases/latest';
  var UPDATE_DISMISS_KEY = 'cepzh.update.dismissed';
  var UPDATE_CHECK_KEY = 'cepzh.update.checkedAt';
  var EXTENSION = '';
  try { EXTENSION = nativePath(host.getSystemPath('extension')); } catch (e) {}
  var BUNDLED = EXTENSION + '/dict';

  var S = {
    view: 'plugin',
    key: null,
    control: { enabled: true, autoCapture: true, autoTranslate: false, captureSelected: false, captureViewportOnly: false, selectedBundle: '', disabledPlugins: [], skipPlugins: [], collectToken: '' },
    agent: null,
    common: { strings: {}, patterns: [] },
    filter: 'all',
    search: '',
    pluginSearch: '',
    globalSearch: '',
    page: 1,
    pageSize: 50,
    tableMode: 'table',
    lineDirty: false,
    globalFilter: 'all',
    globalPage: 1,
    lastDictJson: '',
    addKind: 'plugin',
    theme: 'dark',
    apiDirty: false,
    sig: '',
    exportSelected: null,
    exportLog: '尚未操作',
    importOverwrite: false,
    translationRunning: false,
    lastTranslationSeen: '',
    translationSeen: {},
    trOverlayFlash: null,
    apiTesting: false,
    apiTestToken: '',
    debugDismissed: '',
    debugSig: '',
    repairToken: '',
    repairToastToken: '',
    lastAutoSeen: '',
    lastAutoTranslateSeen: '',
    maintainToken: '',
    lastMaintainSeen: '',
    filterSearch: '',
    rulesRefreshToken: '',
    rulesRefreshAt: 0,
    rulesFetchedAtSeen: '',
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function sanitizeKey(s) { return String(s || 'unknown').replace(/[^\w.-]+/g, '_'); }
  function isJunk(s) {
    if (!s) return true;
    if (/[{}]/.test(s)) return true;
    if (/(?:fill|stroke|font-size|font-family|background|opacity|color|margin|padding|display)\s*:/i.test(s)) return true;
    if (/^(?:https?|file):\/\//i.test(s)) return true;
    return false;
  }
  function toast(msg, ms) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, ms || 1800);
  }

  function ensureDir(p) {
    if (!FS || !p) return false;
    var r = FS.makedir(p);
    return r.err === 0 || r.err === 10 || r.err === 12;
  }
  function readJson(p, fallback) {
    if (!FS) return fallback;
    var r = FS.readFile(p);
    if (r.err !== 0 || !r.data) return fallback;
    try { return JSON.parse(String(r.data).replace(/^\uFEFF/, '')); } catch (e) { return fallback; }
  }
  function writeJson(p, obj) {
    if (!FS) { toast('cep.fs 不可用'); return false; }
    ensureDir(p.substring(0, p.lastIndexOf('/')));
    var r = FS.writeFile(p, JSON.stringify(obj, null, 2));
    if (r.err !== 0) { toast('写入失败：' + p); return false; }
    return true;
  }
  function listDir(p) {
    if (!FS) return [];
    var r = FS.readdir(p);
    return r.err === 0 ? r.data : [];
  }

  function seedDefaults() {
    if (!FS) return;
    ensureDir(BASE); ensureDir(DICT); ensureDir(EXT);
    if (!readJson(DICT + '/global.json', null) && readJson(BUNDLED + '/global.json', null)) {
      var g = FS.readFile(BUNDLED + '/global.json');
      if (g.err === 0) FS.writeFile(DICT + '/global.json', g.data);
    }
    if (!listDir(EXT).length) {
      var files = listDir(BUNDLED + '/extensions');
      for (var i = 0; i < files.length; i++) {
        if (!/\.json$/i.test(files[i])) continue;
        var f = FS.readFile(BUNDLED + '/extensions/' + files[i]);
        if (f.err === 0) FS.writeFile(EXT + '/' + files[i], f.data);
      }
    }
  }

  function loadCommon() {
    var user = readJson(DICT + '/global.json', { strings: {} });
    var bundled = readJson(BUNDLED + '/global.json', { strings: {} });
    var strings = {};
    Object.assign(strings, bundled.strings || {});
    Object.keys(user.strings || {}).forEach(function (k) {
      var v = user.strings[k];
      if (v) strings[k] = v;
      else if (!(k in strings)) strings[k] = '';
    });
    S.common = { strings: strings, patterns: [].concat(bundled.patterns || [], user.patterns || []) };
  }

  function loadPlugin(key) {
    var user = readJson(EXT + '/' + key + '.json', { name: key, strings: {}, patterns: [] });
    var bundled = readJson(BUNDLED + '/extensions/' + key + '.json', { name: key, strings: {}, patterns: [] });
    if (!user.strings) user.strings = {};
    if (!bundled.strings) bundled.strings = {};
    return { key: key, name: user.name || bundled.name || key, user: user, bundled: bundled };
  }

  function pluginKeys() {
    var set = new Set();
    listDir(EXT).forEach(function (n) { if (/\.json$/i.test(n)) set.add(n.replace(/\.json$/i, '')); });
    listDir(BUNDLED + '/extensions').forEach(function (n) { if (/\.json$/i.test(n)) set.add(n.replace(/\.json$/i, '')); });
    if (S.agent && Array.isArray(S.agent.panels)) {
      S.agent.panels.forEach(function (p) {
        if (p.bundleId && !p.bundleId.startsWith('cep.zh.')) set.add(sanitizeKey(p.bundleId));
      });
    }
    set.delete('cep.zh.manager');
    set.delete('cep.zh.agent');
    return Array.from(set).sort(function (a, b) { return a.localeCompare(b); });
  }

  function pluginEntries(key) {
    var p = loadPlugin(key);
    var common = S.common.strings;
    var keys = new Set();
    Object.keys(p.user.strings || {}).forEach(function (k) { keys.add(k); });
    Object.keys(p.bundled.strings || {}).forEach(function (k) { keys.add(k); });
    var out = [];
    keys.forEach(function (orig) {
      if (isJunk(orig)) return;
      var hasUser = Object.prototype.hasOwnProperty.call(p.user.strings || {}, orig);
      var uv = hasUser ? (p.user.strings[orig] || '') : '';
      var bv = p.bundled.strings[orig] || '';
      var cv = common[orig] || '';
      // An empty plugin value falls back to the built-in/common dictionary;
      // the runtime uses the same precedence.
      var tr = uv ? uv : (bv || cv || '');
      var status = uv ? 'plugin' : (bv ? 'builtin' : (cv ? 'common' : 'untranslated'));
      // The Agent remembers words the API echoed unchanged; show them as
      // intentionally untranslated instead of a pending translation.
      var ignored = !uv && Array.isArray(p.user.unchanged) && p.user.unchanged.indexOf(orig) >= 0;
      out.push({ orig: orig, tr: tr, uv: uv, bv: bv, cv: cv, status: status, ignored: ignored });
    });
    out.sort(function (a, b) {
      var au = a.status === 'untranslated' ? 0 : 1;
      var bu = b.status === 'untranslated' ? 0 : 1;
      if (au !== bu) return au - bu;
      return a.orig.localeCompare(b.orig);
    });
    return out;
  }

  function pluginStats(key) {
    var e = pluginEntries(key);
    var stats = { total: e.length, translated: 0, common: 0, untranslated: 0 };
    e.forEach(function (x) {
      if (x.status === 'untranslated') stats.untranslated++;
      else if (x.status === 'common') stats.common++;
      else stats.translated++;
    });
    return stats;
  }

  function agentFresh() {
    if (!S.agent || !S.agent.updatedAt) return false;
    var t = Date.parse(S.agent.updatedAt);
    return Number.isFinite(t) && Date.now() - t < 8000;
  }
  function loadAgent() {
    S.agent = readJson(AGENT_STATE, null);
  }
  function loadControl() {
    var c = readJson(CONTROL, {});
    S.control = {
      enabled: c.enabled !== false,
      autoCapture: c.autoCapture !== false,
      autoTranslate: c.autoTranslate === true,
      captureSelected: c.captureSelected === true,
      captureViewportOnly: c.captureViewportOnly === true,
      selectedBundle: c.selectedBundle || '',
      disabledPlugins: Array.isArray(c.disabledPlugins) ? c.disabledPlugins : [],
      skipPlugins: Array.isArray(c.skipPlugins) ? c.skipPlugins.map(String) : [],
      collectToken: c.collectToken || '',
    };
    if ($('autoCaptureToggle')) $('autoCaptureToggle').checked = S.control.autoCapture;
    if ($('autoTranslateToggle')) $('autoTranslateToggle').checked = S.control.autoTranslate;
    if ($('captureSelectedToggle')) $('captureSelectedToggle').checked = S.control.captureSelected;
    if ($('captureViewportToggle')) $('captureViewportToggle').checked = S.control.captureViewportOnly;
  }
  function saveControl(patch) {
    var current = readJson(CONTROL, {});
    var next = Object.assign({}, current, patch || {});
    if (!Array.isArray(next.disabledPlugins)) next.disabledPlugins = [];
    if (!Array.isArray(next.skipPlugins)) next.skipPlugins = [];
    if (writeJson(CONTROL, next)) {
      S.control = {
        enabled: next.enabled !== false,
        autoCapture: next.autoCapture !== false,
        autoTranslate: next.autoTranslate === true,
        captureSelected: next.captureSelected === true,
        captureViewportOnly: next.captureViewportOnly === true,
        selectedBundle: next.selectedBundle || '',
        disabledPlugins: next.disabledPlugins,
        skipPlugins: Array.isArray(next.skipPlugins) ? next.skipPlugins.map(String) : [],
        collectToken: next.collectToken || '',
      };
      if ($('autoCaptureToggle')) $('autoCaptureToggle').checked = S.control.autoCapture;
      if ($('autoTranslateToggle')) $('autoTranslateToggle').checked = S.control.autoTranslate;
      if ($('captureSelectedToggle')) $('captureSelectedToggle').checked = S.control.captureSelected;
      if ($('captureViewportToggle')) $('captureViewportToggle').checked = S.control.captureViewportOnly;
    }
  }

  function apiProvider() {
    var cfg = readJson(CONFIG, {});
    var p = String(cfg.provider || '').toLowerCase();
    return (!p || p === 'none') ? '' : p;
  }

  function setGlobalEnabled(enabled) {
    saveControl({ enabled: enabled });
    $('globalToggle').checked = enabled;
    if ($('compactToggle')) $('compactToggle').checked = enabled;
    renderCompactStatus();
    $('agentStatus').textContent = 'AGENT / APPLYING…';
    toast(enabled ? '已开启全局汉化' : '已请求恢复原文');
    setTimeout(refreshAgent, 280);
    setTimeout(refreshAgent, 1100);
  }

  function applyCompactMode() {
    var width = document.documentElement.clientWidth || window.innerWidth || 0;
    var height = document.documentElement.clientHeight || window.innerHeight || 0;
    var compact = width > 0 && height > 0 && (width < 500 || height < 460);
    var micro = compact && (width < 320 || height < 320);
    document.body.classList.toggle('compact', compact);
    document.body.classList.toggle('micro', micro);
    var toggle = $('compactToggle');
    if (toggle) toggle.checked = S.control.enabled;
    renderCompactStatus();
  }

  function renderCompactStatus() {
    var state = $('compactState');
    var agent = $('compactAgent');
    if (state) state.textContent = S.control.enabled ? '已开启' : '已关闭';
    if (agent) {
      if (!S.agent || !agentFresh()) agent.textContent = 'AGENT / OFFLINE';
      else if (S.translationRunning) agent.textContent = 'AGENT / TRANSLATING';
      else agent.textContent = 'AGENT / RUNNING · ' + ((S.agent.panels || []).length) + ' PANELS';
    }
  }

  function hostInfo() {
    var env = {};
    try { env = JSON.parse(host.getHostEnvironment()); } catch (e) {}
    return env;
  }
  function applyTheme(mode) {
    S.theme = mode === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', S.theme);
    Array.prototype.forEach.call(document.querySelectorAll('[data-set-theme]'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-set-theme') === S.theme);
    });
    try { localStorage.setItem('cepzh.theme.v3', S.theme); } catch (e) {}
  }

  function envValue(name) {
    try {
      if (typeof process !== 'undefined' && process.env && process.env[name]) return process.env[name];
    } catch (e) {}
    return '';
  }

  function localDataPath() {
    var value = envValue('LOCALAPPDATA');
    if (value) return nativePath(value);
    return APP.replace(/[\\/]Roaming[\\/]?$/i, '/Local');
  }

  function tempPath() {
    var value = envValue('TEMP') || envValue('TMP');
    return value ? nativePath(value) : localDataPath() + '/Temp';
  }

  function desktopPath() {
    try {
      var value = nativePath(host.getSystemPath('desktop'));
      if (value) return value;
    } catch (e) {}
    var profile = envValue('USERPROFILE');
    return profile ? nativePath(profile) + '/Desktop' : '';
  }

  function commonFilesPath() {
    try {
      var value = nativePath(host.getSystemPath('commonFiles'));
      if (value) return value;
    } catch (e) {}
    return nativePath(envValue('CommonProgramFiles') || 'C:/Program Files/Common Files');
  }

  function pathExists(path) {
    if (!FS || !path) return false;
    try {
      var st = FS.stat(path);
      return st && st.err === 0;
    } catch (e) { return false; }
  }

  function formatPathSize(path) {
    if (!FS) return '';
    try {
      var st = FS.stat(path);
      if (!st || st.err !== 0 || !st.size) return '';
      var size = st.size;
      if (size < 1024) return size + ' B';
      if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
      return (size / 1024 / 1024).toFixed(1) + ' MB';
    } catch (e) { return ''; }
  }

  function localItems() {
    var local = localDataPath();
    var temp = tempPath();
    var adobe = APP ? APP + '/Adobe/CEP/extensions' : '';
    var common = commonFilesPath();
    var desktop = desktopPath();
    var agent = local + '/CEP-ZH/agent';
    var tools = agent + '/tools/cep-zh';
    var items = [
      { group: '用户数据', label: '用户配置与状态', path: BASE, kind: 'dir', desc: 'config.json、control.json、state.json、debug-baseline.json' },
      { group: '用户数据', label: '用户字典', path: DICT, kind: 'dir', desc: 'global.json 与插件译文' },
      { group: '用户数据', label: '插件字典', path: EXT, kind: 'dir', desc: '每个 CEP 插件一个 JSON 文件' },
      { group: '用户数据', label: '内置字典', path: BUNDLED, kind: 'dir', desc: '管理器自带的默认词语和模式' },
      { group: '用户数据', label: 'AI / 翻译配置', path: CONFIG, kind: 'file', desc: 'provider、模型、API Key、目标语言' },
      { group: '用户数据', label: '全局控制', path: CONTROL, kind: 'file', desc: '全局开关、插件开关、翻译/修复指令' },
      { group: '用户数据', label: 'Agent 运行状态', path: AGENT_STATE, kind: 'file', desc: '面板连接、注入状态、待修复 .debug' },
      { group: '用户数据', label: '调试基线', path: BASE + '/debug-baseline.json', kind: 'file', desc: '扩展与 .debug 扫描基线' },
      { group: 'Agent', label: 'Agent 安装目录', path: agent, kind: 'dir', desc: '运行时脚本、修复工具和状态' },
      { group: 'Agent', label: '调试分配 / 备份索引', path: tools + '/state.json', kind: 'file', desc: '.debug 端口分配和 .cep-zh.bak 备份记录' },
      { group: 'Agent', label: '抓词 / 扫描缓存', path: tools + '/catalog', kind: 'dir', desc: 'catalog 命令输出的面板字符串缓存' },
      { group: 'Agent', label: '修复工具', path: agent + '/bin/CEP汉化修复工具.exe', kind: 'file', desc: '管理员权限写入 .debug 的原生工具' },
      { group: '管理面板', label: '宿主打开脚本', path: EXTENSION + '/jsx/cepzh-open.jsx', kind: 'file', desc: '通过 ExtendScript 打开文件和文件夹' }
    ];
    if (local) {
      items.push(
        { group: '安装器', label: '本地数据根目录', path: local + '/CEP-ZH', kind: 'dir', desc: 'Agent、Node、缓存和版本信息（安装器不在此保存副本）' },
        { group: '运行时', label: 'Node.js 运行时', path: local + '/CEP-ZH/node', kind: 'dir', desc: '便携 Node.js（未使用系统 Node 时）' },
        { group: '缓存', label: '字体缓存', path: local + '/CEP-ZH/font-cache', kind: 'dir', desc: '旧版管理器字体缓存，可安全删除' },
        { group: '安装器', label: '已安装版本', path: local + '/CEP-ZH/version.json', kind: 'file', desc: '已安装运行时版本信息' }
      );
    }
    if (temp) {
      items.push(
        { group: '缓存', label: 'CEP 各版本代码缓存', path: temp + '/cep_cache', kind: 'dir', desc: '每个 Adobe 版本独立：*_cep.zh.manager.panel / *_cep.zh.agent' },
        { group: '日志 / 临时', label: '安装日志', path: temp + '/CEP-ZH-installer.log', kind: 'file', desc: '安装、下载与 .debug 初始化日志' },
        { group: '日志 / 临时', label: '安装临时目录', path: temp, kind: 'dir', desc: 'CEP-ZH-installer-* 下载/解压目录，正常会自动清理' },
        { group: '日志 / 临时', label: '提权任务目录', path: temp + '/CEP-ZH', kind: 'dir', desc: '修复工具 job/result 临时文件' }
      );
    }
    if (adobe) {
      items.push(
        { group: 'Adobe', label: '管理器扩展', path: adobe + '/cep.zh.manager', kind: 'dir', desc: '管理面板本体' },
        { group: 'Adobe', label: 'CEP 扩展根目录', path: adobe, kind: 'dir', desc: '所有 CEP 扩展，含 .debug / .cep-zh.bak' },
        { group: 'Adobe', label: '插件 .debug / 备份', path: adobe, kind: 'dir', desc: '按插件分布；具体文件见调试分配索引' }
      );
    }
    if (common) {
      items.push({ group: 'Adobe', label: 'CEP 安装目录', path: common + '/Adobe/CEP', kind: 'dir', desc: 'Adobe CEP 运行时目录' });
    }
    return items.filter(function (item) { return item.path; });
  }

  var lastOpenAt = 0;

  function canOpenNow() {
    var now = Date.now();
    if (now - lastOpenAt < 700) return false;
    lastOpenAt = now;
    return true;
  }

  function jsxString(value) {
    return '"' + String(value == null ? '' : value)
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n') + '"';
  }

  function openViaJsx(action, path, isFile, onError) {
    if (action !== 'path' || !host || typeof host.evalScript !== 'function' || !EXTENSION) {
      onError();
      return;
    }
    var jsx = EXTENSION + '/jsx/cepzh-open.jsx';
    var expr = '$.evalFile(' + jsxString(jsx) + '); CEPZH_OPEN_PATH(' +
      jsxString(path) + ',' + (isFile ? 'true' : 'false') + ');';
    try {
      host.evalScript(expr, function (result) {
        if (String(result) !== 'OK') onError();
      });
    } catch (e) {
      onError();
    }
  }

  function explorerOpen(path, isFile) {
    if (!canOpenNow()) return;
    openViaJsx('path', path, isFile, function () {
      copyPath(path);
      toast('宿主未能打开，路径已复制');
    });
  }

  function openUrlSafe(url, skipGuard) {
    if (!skipGuard && !canOpenNow()) return;
    try {
      if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) {
        window.cep.util.openURLInDefaultBrowser(url);
        return;
      }
    } catch (e) {}
    copyPath(url);
    toast('无法打开浏览器，链接已复制');
  }

  function openInstallerUpdate() {
    openUrlSafe(RELEASES_URL);
  }
  function fallbackCopy(text) {
    try {
      var input = document.createElement('textarea');
      input.value = text;
      input.style.position = 'fixed';
      input.style.opacity = '0';
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      toast('路径已复制');
    } catch (e) { toast('无法复制路径'); }
  }

  function copyPath(path) {
    var text = String(path).replace(/\//g, '\\');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { toast('路径已复制'); }, function () { fallbackCopy(text); });
        return;
      }
    } catch (e) {}
    fallbackCopy(text);
  }

  function renderStoragePaths() {
    var list = $('pathList');
    if (!list) return;
    var items = localItems();
    if (!items.length) {
      list.innerHTML = '<div class="path-empty">没有可显示的本机路径。</div>';
      return;
    }
    var html = '';
    items.forEach(function (item, i) {
      var exists = pathExists(item.path);
      var size = item.kind === 'file' ? formatPathSize(item.path) : '';
      var state = exists ? (size || '存在') : '未生成';
      html += '<div class="path-row">' +
        '<div class="path-kind">' + esc(item.group) + '</div>' +
        '<div class="path-main"><code>' + esc(String(item.path).replace(/\//g, '\\')) + '</code>' +
        '<div class="path-desc">' + esc(item.label + (item.desc ? ' · ' + item.desc : '')) + '</div></div>' +
        '<span class="path-state' + (exists ? ' on' : '') + '">' + esc(state) + '</span>' +
        '<div class="path-actions">' +
        '<button class="btn" type="button" data-open="' + i + '">打开</button>' +
        '<button class="btn" type="button" data-copy="' + i + '">复制</button></div></div>';
    });
    list.innerHTML = html;
    Array.prototype.forEach.call(list.querySelectorAll('[data-open]'), function (b) {
      b.onclick = function () { var item = items[Number(b.getAttribute('data-open'))]; if (item) explorerOpen(item.path, item.kind === 'file'); };
    });
    Array.prototype.forEach.call(list.querySelectorAll('[data-copy]'), function (b) {
      b.onclick = function () { var item = items[Number(b.getAttribute('data-copy'))]; if (item) copyPath(item.path); };
    });
  }

  function renderAbout() {
    var gh = $('githubUrl');
    var gl = $('githubLink');
    var bl = $('biliLink');
    if (gh) gh.textContent = GITHUB_URL;
    if (gl) gl.href = GITHUB_URL;
    if (bl) bl.href = BILI_URL;
    renderStoragePaths();
  }

  /* ---------------- sidebar / views ---------------- */

  function switchView(view) {
    if (view !== 'plugin') flushLineView();
    S.view = view;
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === view);
    });
    $('viewPlugin').classList.toggle('hidden', view !== 'plugin');
    $('viewGlobal').classList.toggle('hidden', view !== 'global');
    $('viewSettings').classList.toggle('hidden', view !== 'settings');
    $('viewExport').classList.toggle('hidden', view !== 'export');
    $('viewAbout').classList.toggle('hidden', view !== 'about');
    $('sidePlugins').classList.toggle('hidden', view === 'settings' || view === 'export' || view === 'about');
    if (view === 'global') renderGlobal();
    if (view === 'settings') renderSettings();
    if (view === 'export') renderExport();
    if (view === 'about') renderAbout();
    if (view === 'plugin') renderPlugin();
    updateTranslateOverlay();
  }

  /**
   * Friendly name for the plugin list: the name registered in the extension
   * manifest (state.json `pluginNames`, e.g. "Motion 4"), then the live panel
   * title, then the dictionary name. The bundle id stays only as the tooltip.
   */
  function pluginLabel(key) {
    var names = (S.agent && S.agent.pluginNames) || {};
    if (names[key] && names[key].charAt(0) !== '%') return names[key];
    if (S.agent && Array.isArray(S.agent.panels)) {
      for (var i = 0; i < S.agent.panels.length; i++) {
        var p = S.agent.panels[i];
        if (sanitizeKey(p.bundleId) !== key) continue;
        if (p.name && p.name.charAt(0) !== '%') return p.name;
        if (p.title) return p.title;
      }
    }
    var rec = loadPlugin(key);
    if (rec.name && rec.name !== key) return rec.name;
    return key;
  }

  function selectPlugin(key) {
    flushLineView();
    S.key = key;
    S.page = 1;
    S.filter = 'all';
    if (S.control.selectedBundle !== key) saveControl({ selectedBundle: key });
    Array.prototype.forEach.call(document.querySelectorAll('#filterSeg button'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-filter') === 'all');
    });
    switchView('plugin');
    renderPlugins();
  }

  function renderPlugins() {
    var keys = pluginKeys();
    var q = S.pluginSearch.trim().toLowerCase();
    var live = {};
    if (S.agent && Array.isArray(S.agent.panels)) S.agent.panels.forEach(function (p) { live[sanitizeKey(p.bundleId)] = true; });
    $('pluginCount').textContent = keys.length;
    var html = '';
    keys.forEach(function (key) {
      var st = pluginStats(key);
      var label = pluginLabel(key);
      if (q && label.toLowerCase().indexOf(q) < 0 && key.toLowerCase().indexOf(q) < 0) return;
      html += '<div class="plugin-item' + (S.key === key ? ' active' : '') + (live[key] ? ' live' : '') + '" data-key="' + esc(key) + '">' +
        '<span class="dot"></span><span class="pname" title="' + esc(key) + '">' + esc(label) + '</span>' +
        (st.untranslated ? '<span class="pbadge">' + st.untranslated + '</span>' : '') +
        '<span class="pcount">' + st.total + '</span></div>';
    });
    $('pluginList').innerHTML = html || '<div class="empty">没有插件字典</div>';
    Array.prototype.forEach.call(document.querySelectorAll('.plugin-item'), function (el) {
      el.onclick = function () { selectPlugin(el.getAttribute('data-key')); };
    });
  }

  /* ---------------- filter / skip rules ---------------- */

  function skipRuleMap() {
    var map = {};
    var rules = (S.agent && S.agent.skipRules) || {};
    (rules.entries || []).forEach(function (e) {
      if (e && e.bundleId) map[e.bundleId] = e;
    });
    (S.control.skipPlugins || []).forEach(function (id) {
      if (!map[id]) map[id] = { bundleId: id, source: 'user', locked: false, reason: '用户选择不汉化' };
    });
    return map;
  }

  function filterCatalog() {
    var cat = (S.agent && Array.isArray(S.agent.pluginCatalog)) ? S.agent.pluginCatalog.slice() : [];
    var seen = {};
    cat.forEach(function (p) { if (p && p.bundleId) seen[p.bundleId] = true; });
    pluginKeys().forEach(function (key) {
      if (seen[key]) return;
      seen[key] = true;
      cat.push({
        bundleId: key, name: pluginLabel(key), hosts: [], installed: [], hasDebug: false,
        skipped: false, locked: false, reason: '', source: '', live: false,
      });
    });
    var rules = skipRuleMap();
    Object.keys(rules).forEach(function (id) {
      if (seen[id]) return;
      seen[id] = true;
      cat.push({
        bundleId: id, name: '', hosts: [], installed: [], hasDebug: false,
        skipped: true, locked: !!rules[id].locked, reason: rules[id].reason || '',
        source: rules[id].source || '', live: false, missing: true,
      });
    });
    cat.forEach(function (p) {
      var r = rules[p.bundleId];
      p.skipped = !!r;
      p.locked = !!(r && r.locked);
      p.reason = r ? (r.reason || '') : '';
      p.source = r ? (r.source || '') : '';
    });
    cat.sort(function (a, b) {
      if (!!a.live !== !!b.live) return a.live ? -1 : 1;
      if (!!a.skipped !== !!b.skipped) return a.skipped ? 1 : -1;
      return String(a.name || a.bundleId).localeCompare(String(b.name || b.bundleId));
    });
    return cat;
  }

  function formatRuleTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (!isFinite(d.getTime())) return iso;
    function p(n) { return n < 10 ? '0' + n : String(n); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function filterDialogOpen() {
    var d = $('filterDialog');
    return !!(d && d.open);
  }

  function openFilterDialog() {
    var d = $('filterDialog');
    if (!d || d.open) return;
    renderFilter();
    if (d.showModal) d.showModal();
    else d.setAttribute('open', '');
    setTimeout(refreshAgent, 300);
  }

  function closeFilterDialog() {
    var d = $('filterDialog');
    if (!d) return;
    if (d.close) d.close();
    else d.removeAttribute('open');
  }

  function updateFilterBadge() {
    var badge = $('filterBadge');
    if (!badge) return;
    var map = {};
    var rules = (S.agent && S.agent.skipRules) || {};
    (rules.entries || []).forEach(function (e) { if (e && e.bundleId) map[e.bundleId] = true; });
    (S.control.skipPlugins || []).forEach(function (id) { map[id] = true; });
    var n = Object.keys(map).length;
    badge.textContent = String(n);
    badge.classList.toggle('hidden', n === 0);
  }

  function renderFilter() {
    var list = $('filterList');
    if (!list) return;
    var rules = (S.agent && S.agent.skipRules) || {};
    var entries = rules.entries || [];
    var builtin = (rules.builtin || []).length;
    var remote = (rules.remote || []).length;
    var status = $('filterStatus');
    if (status) {
      var src = rules.source ? String(rules.source).replace(/^.*\//, '') : '';
      status.textContent = '规则 v' + (rules.version || 1) +
        ' · 内置 ' + builtin + ' · 远程 ' + remote +
        (rules.fetchedAt ? (' · 同步于 ' + formatRuleTime(rules.fetchedAt)) : ' · 远程规则尚未同步') +
        (src ? (' · ' + src) : '');
    }
    var cat = filterCatalog();
    var skipped = cat.filter(function (p) { return p.skipped; }).length;
    var badge = $('filterBadge');
    if (badge) {
      badge.textContent = String(skipped);
      badge.classList.toggle('hidden', skipped === 0);
    }
    var html = '';
    cat.forEach(function (p) {
      var checked = !p.skipped;
      var stateText = p.locked
        ? (p.source === 'builtin' ? '内置禁用' : '远程禁用')
        : (p.skipped ? '已跳过' : '汉化中');
      var rowClass = p.locked ? 'locked' : (p.skipped ? 'skipped' : '');
      var hosts = (p.installed && p.installed.length ? p.installed : p.hosts) || [];
      html += '<label class="filter-row ' + rowClass + '" data-id="' + esc(p.bundleId) + '">' +
        '<span class="filter-check"><input type="checkbox" data-filter-id="' + esc(p.bundleId) + '"' +
          (checked ? ' checked' : '') + (p.locked ? ' disabled' : '') + ' /></span>' +
        '<span class="filter-name"><b>' + esc(p.name || p.bundleId) + '</b><small>' + esc(p.bundleId) + '</small></span>' +
        '<span class="filter-hosts">' + esc(hosts.join(', ') || '-') + '</span>' +
        '<span class="filter-state"><span class="filter-badge ' + (p.locked ? 'locked' : (p.skipped ? 'skipped' : 'on')) + '">' + stateText + '</span>' +
          (p.live ? '<span class="filter-live">LIVE</span>' : '') +
          (p.reason ? '<small class="filter-reason" title="' + esc(p.reason) + '">' + esc(p.reason) + '</small>' : '') +
        '</span></label>';
    });
    list.innerHTML = html || '<div class="empty">没有扫描到插件</div>';
    Array.prototype.forEach.call(list.querySelectorAll('input[data-filter-id]'), function (cb) {
      cb.onchange = function () { toggleFilterPlugin(cb.getAttribute('data-filter-id'), cb.checked); };
    });
  }

  function toggleFilterPlugin(id, checked) {
    var rule = skipRuleMap()[id];
    if (rule && rule.locked) {
      toast('该插件由内置/远程规则强制跳过，不能修改', 4200);
      renderFilter();
      return;
    }
    var list = (S.control.skipPlugins || []).slice();
    var idx = list.indexOf(id);
    if (checked) { if (idx >= 0) list.splice(idx, 1); }
    else if (idx < 0) list.push(id);
    saveControl({ skipPlugins: list });
    S.control.skipPlugins = list;
    toast(checked
      ? ('已恢复汉化：' + id + '；重开面板后生效')
      : ('已加入不汉化名单：' + id + '，正在删除 .debug…'), 4200);
    renderFilter();
    setTimeout(refreshAgent, 1200);
    setTimeout(refreshAgent, 3600);
  }

  function requestRulesRefresh() {
    var token = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    S.rulesRefreshToken = token;
    S.rulesRefreshAt = Date.now();
    S.rulesFetchedAtSeen = (S.agent && S.agent.skipRules && S.agent.skipRules.fetchedAt) || '';
    saveControl({ rulesRefreshToken: token, rulesRefreshRequestedAt: Date.now() });
    toast('已请求同步远程过滤规则…', 3000);
    setTimeout(refreshAgent, 900);
  }

  function clearRulesRefreshToken() {
    S.rulesRefreshToken = '';
    var c = readJson(CONTROL, {});
    if (c.rulesRefreshToken || c.rulesRefreshRequestedAt) {
      delete c.rulesRefreshToken;
      delete c.rulesRefreshRequestedAt;
      writeJson(CONTROL, c);
    }
  }

  function setAllFilter(checked) {
    var cat = filterCatalog();
    var list = [];
    if (!checked) {
      cat.forEach(function (p) { if (!p.locked) list.push(p.bundleId); });
    }
    saveControl({ skipPlugins: list });
    S.control.skipPlugins = list;
    renderFilter();
    toast(checked ? '已取消全部手动跳过（内置/远程规则仍生效）' : ('已将 ' + list.length + ' 个插件加入不汉化名单'), 4200);
    setTimeout(refreshAgent, 1200);
    setTimeout(refreshAgent, 3600);
  }

  function renderHost() {
    var env = hostInfo();
    var name = env.appName || env.appId || 'Adobe';
    var ver = env.appVersion || '';
    var loc = env.appLocale || env.appUILocale || '';
    var line = $('hostLine');
    if (line) line.textContent = name + (ver ? ' ' + ver : '') + (env.appId ? ' · ' + env.appId : '') + (loc ? ' · ' + loc : '');
    $('dictPath').textContent = DICT;
    $('settingsPaths').textContent = '用户字典：' + DICT + '\n内置字典：' + BUNDLED + '\n控制：' + CONTROL + '\nAgent 状态：' + AGENT_STATE;
  }

  /* ---------------- table ---------------- */

  function statusLabel(status) {
    if (status === 'plugin') return '已翻译';
    if (status === 'builtin') return '内置';
    if (status === 'common') return '公共';
    return '未翻译';
  }
  function statusClass(status) {
    if (status === 'plugin' || status === 'builtin') return 'plugin';
    if (status === 'common') return 'common';
    return 'untranslated';
  }

  function filteredEntries(entries) {
    var q = S.search.trim().toLowerCase();
    return entries.filter(function (e) {
      if (S.filter === 'untranslated' && e.status !== 'untranslated') return false;
      if (S.filter === 'translated' && !(e.status === 'plugin' || e.status === 'builtin')) return false;
      if (!q) return true;
      return e.orig.toLowerCase().indexOf(q) >= 0 || (e.tr || '').toLowerCase().indexOf(q) >= 0;
    });
  }

  function renderPager(el, page, total, pageSize, cb) {
    var pages = Math.max(1, Math.ceil(total / pageSize));
    page = Math.min(page, pages);
    el.innerHTML = '<span>' + (total ? ((page - 1) * pageSize + 1) + '–' + Math.min(total, page * pageSize) + ' / ' + total : '0 条') + '</span>' +
      '<button data-page="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>‹</button>' +
      '<span>' + page + ' / ' + pages + '</span>' +
      '<button data-page="' + (page + 1) + '"' + (page >= pages ? ' disabled' : '') + '>›</button>';
    Array.prototype.forEach.call(el.querySelectorAll('button'), function (b) {
      b.onclick = function () { cb(Number(b.getAttribute('data-page'))); };
    });
  }

  /* ---------------- table / line text views ---------------- */

  var lineSaveTimer = null;

  function encodeLineValue(value) {
    return String(value == null ? '' : value).replace(/\r?\n/g, '\\n');
  }

  function decodeLineValue(value) {
    return String(value == null ? '' : value).replace(/\\n/g, '\n');
  }

  function entriesToLines(list) {
    return list.map(function (e) {
      return encodeLineValue(e.orig) + '=' + encodeLineValue(e.tr);
    }).join('\n');
  }

  function parseLineView(text, list) {
    var known = {};
    list.forEach(function (e) { known[e.orig] = e; });
    var updates = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var idx = line.indexOf('=');
      if (idx < 0) return;
      var orig = decodeLineValue(line.slice(0, idx).trim());
      var tr = decodeLineValue(line.slice(idx + 1).trim());
      if (!Object.prototype.hasOwnProperty.call(known, orig)) return;
      updates.push({ orig: orig, tr: tr, entry: known[orig] });
    });
    return updates;
  }

  function renderPluginStats() {
    if (!S.key) return;
    var st = pluginStats(S.key);
    $('pluginStats').innerHTML =
      '<div class="stat"><b>' + st.total + '</b><span>总词条</span></div>' +
      '<div class="stat ok"><b>' + st.translated + '</b><span>已翻译</span></div>' +
      '<div class="stat warn"><b>' + st.common + '</b><span>公共回退</span></div>' +
      '<div class="stat bad"><b>' + st.untranslated + '</b><span>未翻译</span></div>';
  }

  function applyLineView(showToast) {
    if (S.tableMode !== 'lines' || !S.key) return 0;
    var list = filteredEntries(pluginEntries(S.key));
    var updates = parseLineView($('pluginTextEditor').value, list);
    var p = loadPlugin(S.key);
    if (!p.user.strings) p.user.strings = {};
    var changed = 0;
    updates.forEach(function (u) {
      // Compare with what is currently shown (including built-in/common
      // fallback), so pressing Apply without edits never copies fallback
      // values into the plugin dictionary.
      if (u.tr === u.entry.tr) return;
      p.user.strings[u.orig] = u.tr;
      changed++;
    });
    if (changed) {
      writeJson(EXT + '/' + S.key + '.json', p.user);
      S.sig = '';
      renderPlugins();
      renderPluginStats();
    }
    S.lineDirty = false;
    if (showToast) toast(changed ? '已应用 ' + changed + ' 条修改' : '没有需要应用的修改');
    return changed;
  }

  function flushLineView() {
    if (S.tableMode === 'lines' && S.lineDirty) {
      clearTimeout(lineSaveTimer);
      applyLineView(false);
    }
  }

  function updateViewModeUI() {
    Array.prototype.forEach.call(document.querySelectorAll('#viewModeSeg button'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-viewmode') === S.tableMode);
    });
  }

  function setTableMode(mode) {
    if (mode !== 'lines') mode = 'table';
    if (mode === S.tableMode) return;
    flushLineView();
    S.tableMode = mode;
    S.page = 1;
    updateViewModeUI();
    renderPlugin();
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'readonly');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text, okMessage) {
    function ok() { toast(okMessage || '已复制'); }
    function fail() { toast('复制失败，请手动选中文本复制', 3000); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok).catch(function () {
        if (fallbackCopy(text)) ok(); else fail();
      });
    } else if (fallbackCopy(text)) {
      ok();
    } else {
      fail();
    }
  }

  function renderLineView(list) {
    updateViewModeUI();
    $('pluginTableScroll').classList.add('hidden');
    $('pluginEmpty').classList.add('hidden');
    $('pluginPager').classList.add('hidden');
    $('pluginTextView').classList.remove('hidden');
    if (!S.lineDirty) $('pluginTextEditor').value = entriesToLines(list);
    $('tableInfo').textContent = list.length + ' 条 · 逐行文本（不分页）';
    updateTranslationUI();
  }

  function renderPlugin() {
    if (!S.key) {
      $('dictSearch').value = S.search;
      $('pluginTitle').textContent = '选择一个插件';
      $('pluginMeta').textContent = '左侧选择插件，或打开一个 CEP 面板后点击“捕获全部”。';
      $('pluginRows').innerHTML = '';
      $('pluginTableScroll').classList.remove('hidden');
      $('pluginTextView').classList.add('hidden');
      $('pluginPager').classList.remove('hidden');
      $('pluginEmpty').classList.remove('hidden');
      $('pluginEmpty').textContent = '还没有选择插件';
      $('pluginStats').innerHTML = '';
      $('pluginPager').innerHTML = '';
      $('pluginToggle').checked = false;
      updateTranslationUI();
      return;
    }
    $('dictSearch').value = S.search;
    var p = loadPlugin(S.key);
    var entries = pluginEntries(S.key);
    var disabled = S.control.disabledPlugins.indexOf(S.key) >= 0 ||
      (S.agent && Array.isArray(S.agent.panels) && S.agent.panels.some(function (x) { return sanitizeKey(x.bundleId) === S.key && x.disabled; }));
    $('pluginTitle').textContent = p.name || S.key;
    $('pluginMeta').textContent = S.key + ' · ' + entries.length + ' 条词条 · 右上角开关仅控制当前插件';
    $('pluginToggle').checked = !disabled;
    renderPluginStats();

    var list = filteredEntries(entries);
    if (S.tableMode === 'lines') {
      renderLineView(list);
      return;
    }

    $('pluginTableScroll').classList.remove('hidden');
    $('pluginTextView').classList.add('hidden');
    $('pluginPager').classList.remove('hidden');
    updateViewModeUI();
    var page = Math.min(S.page, Math.max(1, Math.ceil(list.length / S.pageSize)));
    S.page = page;
    var slice = list.slice((page - 1) * S.pageSize, page * S.pageSize);
    var html = '';
    slice.forEach(function (e) {
      var badge = e.ignored ? '不译' : statusLabel(e.status);
      var cls = e.ignored ? 'ignored' : statusClass(e.status);
      html += '<tr data-orig="' + esc(e.orig) + '">' +
        '<td><div class="orig">' + esc(e.orig) + '</div></td>' +
        '<td><input class="tr-input" data-orig="' + esc(e.orig) + '" value="' + esc(e.tr) + '" placeholder="' + (e.ignored ? '不译（接口原样返回）' : '未翻译') + '" /></td>' +
        '<td><span class="badge ' + cls + '"' + (e.ignored ? ' title="接口原样返回，自动翻译已跳过"' : '') + '>' + badge + '</span></td>' +
        '<td><button class="row-del" data-del="' + esc(e.orig) + '" title="删除该词条">×</button></td></tr>';
    });
    $('pluginRows').innerHTML = html;
    $('pluginEmpty').classList.toggle('hidden', list.length > 0);
    $('pluginEmpty').textContent = entries.length ? '没有匹配的词条' : '还没有词条。正在打开的插件会自动捕获，也可以点击“捕获全部”或手动添加。';
    $('tableInfo').textContent = list.length + ' 条匹配';
    renderPager($('pluginPager'), page, list.length, S.pageSize, function (n) { S.page = n; renderPlugin(); });
    bindRows('plugin', S.key);
    updateTranslationUI();
  }

  function renderGlobal() {
    $('globalDictSearch').value = S.globalSearch;
    var keys = Object.keys(S.common.strings || {}).filter(function (k) { return !isJunk(k); });
    var entries = keys.map(function (orig) {
      var tr = S.common.strings[orig] || '';
      return { orig: orig, tr: tr, status: tr ? 'plugin' : 'untranslated' };
    }).sort(function (a, b) {
      var au = a.status === 'untranslated' ? 0 : 1, bu = b.status === 'untranslated' ? 0 : 1;
      if (au !== bu) return au - bu;
      return a.orig.localeCompare(b.orig);
    });
    var total = entries.length;
    var untranslated = entries.filter(function (e) { return !e.tr; }).length;
    $('globalStats').innerHTML =
      '<div class="stat"><b>' + total + '</b><span>总词条</span></div>' +
      '<div class="stat ok"><b>' + (total - untranslated) + '</b><span>已翻译</span></div>' +
      '<div class="stat bad"><b>' + untranslated + '</b><span>未翻译</span></div>';

    var q = S.globalSearch.trim().toLowerCase();
    var list = entries.filter(function (e) {
      if (S.globalFilter === 'untranslated' && e.tr) return false;
      if (S.globalFilter === 'translated' && !e.tr) return false;
      return !q || e.orig.toLowerCase().indexOf(q) >= 0 || (e.tr || '').toLowerCase().indexOf(q) >= 0;
    });
    var page = Math.min(S.globalPage, Math.max(1, Math.ceil(list.length / S.pageSize)));
    S.globalPage = page;
    var slice = list.slice((page - 1) * S.pageSize, page * S.pageSize);
    var html = '';
    slice.forEach(function (e) {
      html += '<tr data-orig="' + esc(e.orig) + '">' +
        '<td><div class="orig">' + esc(e.orig) + '</div></td>' +
        '<td><input class="tr-input" data-orig="' + esc(e.orig) + '" value="' + esc(e.tr) + '" placeholder="' + (e.ignored ? '不译（接口原样返回）' : '未翻译') + '" /></td>' +
        '<td><span class="badge ' + (e.tr ? 'plugin' : 'untranslated') + '">' + (e.tr ? '已翻译' : '未翻译') + '</span></td>' +
        '<td><button class="row-del" data-del="' + esc(e.orig) + '" title="删除">×</button></td></tr>';
    });
    $('globalRows').innerHTML = html;
    $('globalEmpty').classList.toggle('hidden', list.length > 0);
    $('globalTableInfo').textContent = list.length + ' 条匹配';
    renderPager($('globalPager'), page, list.length, S.pageSize, function (n) { S.globalPage = n; renderGlobal(); });
    bindRows('global');
  }

  var saveTimers = {};
  function bindRows(kind, key) {
    Array.prototype.forEach.call(document.querySelectorAll((kind === 'plugin' ? '#pluginRows' : '#globalRows') + ' .tr-input'), function (inp) {
      var orig = inp.getAttribute('data-orig');
      var timerKey = kind + '|' + (key || '') + '|' + orig;
      inp.oninput = function () {
        clearTimeout(saveTimers[timerKey]);
        saveTimers[timerKey] = setTimeout(function () { saveValue(kind, key, orig, inp.value); }, 650);
      };
      inp.onkeydown = function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
      };
      inp.onblur = function () { saveValue(kind, key, orig, inp.value); };
    });
    Array.prototype.forEach.call(document.querySelectorAll((kind === 'plugin' ? '#pluginRows' : '#globalRows') + ' .row-del'), function (btn) {
      btn.onclick = function () { deleteValue(kind, key, btn.getAttribute('data-del')); };
    });
  }

  function saveValue(kind, key, orig, value) {
    value = String(value == null ? '' : value);
    if (kind === 'plugin') {
      if (!key) return;
      var p = loadPlugin(key);
      if (!p.user.strings) p.user.strings = {};
      p.user.strings[orig] = value;
      if (writeJson(EXT + '/' + key + '.json', p.user)) {
        if (S.view === 'plugin' && S.key === key) {
          $('pluginTitle').textContent = p.name || key;
          var st = pluginStats(key);
          $('pluginStats').innerHTML =
            '<div class="stat"><b>' + st.total + '</b><span>总词条</span></div>' +
            '<div class="stat ok"><b>' + st.translated + '</b><span>已翻译</span></div>' +
            '<div class="stat warn"><b>' + st.common + '</b><span>公共回退</span></div>' +
            '<div class="stat bad"><b>' + st.untranslated + '</b><span>未翻译</span></div>';
        }
      }
    } else {
      var file = DICT + '/global.json';
      var g = readJson(file, { name: 'Common CEP UI terms', strings: {} });
      if (!g.strings) g.strings = {};
      g.strings[orig] = value;
      if (writeJson(file, g)) { loadCommon(); if (S.view === 'global') renderGlobal(); }
    }
  }

  function deleteValue(kind, key, orig) {
    if (kind === 'plugin') {
      if (!key) return;
      var p = loadPlugin(key);
      delete p.user.strings[orig];
      if (Array.isArray(p.user.unchanged)) {
        p.user.unchanged = p.user.unchanged.filter(function (w) { return w !== orig; });
      }
      if (writeJson(EXT + '/' + key + '.json', p.user)) { toast('已删除词条'); renderPlugin(); renderPlugins(); }
    } else {
      var file = DICT + '/global.json';
      var g = readJson(file, { strings: {} });
      delete g.strings[orig];
      if (writeJson(file, g)) { loadCommon(); renderGlobal(); toast('已删除公共词条'); }
    }
  }

  function clearPluginTranslations() {
    if (!S.key) { toast('先选择一个插件'); return; }
    var entries = pluginEntries(S.key);
    if (!entries.length) { toast('当前插件没有可清空的词条'); return; }
    if (!confirm('清空 ' + (loadPlugin(S.key).name || S.key) + ' 的译文？\n\n词条会保留，译文会变为空白；之后可以重新翻译或手动填写。')) return;
    var p = loadPlugin(S.key);
    var strings = {};
    entries.forEach(function (e) { strings[e.orig] = ''; });
    p.user.strings = strings;
    delete p.user.unchanged;
    p.user.cleared = true;
    if (writeJson(EXT + '/' + S.key + '.json', p.user)) {
      S.sig = '';
      renderPlugin();
      renderPlugins();
      toast('已清空译文，词条已保留');
    }
  }

  function clearPluginEntries() {
    if (!S.key) { toast('先选择一个插件'); return; }
    var p = loadPlugin(S.key);
    var userCount = Object.keys(p.user.strings || {}).length +
      (Array.isArray(p.user.patterns) ? p.user.patterns.length : 0);
    if (!userCount) { toast('当前插件没有本机词条'); return; }
    var name = p.name || S.key;
    if (!confirm('清空 ' + name + ' 的全部词条？\n\n会删除本机字典里的 ' + userCount +
      ' 条词条 / 规则（含已翻译内容），内置字典不受影响；面板会恢复英文。此操作不可撤销。')) return;
    p.user.name = p.user.name || name;
    p.user.strings = {};
    p.user.patterns = [];
    delete p.user.unchanged;
    p.user.cleared = true;
    if (writeJson(EXT + '/' + S.key + '.json', p.user)) {
      S.sig = '';
      renderPlugin();
      renderPlugins();
      toast('已清空词条，面板将恢复英文', 2600);
      setTimeout(refreshAgent, 700);
    }
  }

  /* ---------------- settings / agent ---------------- */

  function updateApiTestUI() {
    var btn = $('btnTestApi');
    if (!btn) return;
    btn.disabled = !!S.apiTesting || !!S.translationRunning;
    btn.textContent = S.apiTesting ? '测试中…' : '测试连接';
  }

  /**
   * Ask the Agent to clean the current plugin's dictionary: empty entries the
   * translation API always echoes unchanged (they can never be translated) and
   * whitespace/case duplicates. The Agent only touches what is provably useless.
   */
  function requestMaintain() {
    if (!S.key) { toast('先选择一个插件'); return; }
    if (S.maintainToken) { toast('正在整理，请稍候'); return; }
    if (!agentFresh()) { toast('Agent 未运行，请先打开 Adobe 并等待 Agent 启动', 4000); return; }
    var name = pluginLabel(S.key);
    if (!confirm('整理 ' + name + ' 的词典？\n\n只会清理“接口原样返回、永远无法翻译”的空词条，' +
      '并合并空格/大小写重复的词条；其他词条和译文保持不动。')) return;
    var ctl = readJson(CONTROL, {});
    var token = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    ctl.maintainTask = { token: token, scope: 'plugin', bundleId: S.key };
    if (!writeJson(CONTROL, ctl)) return;
    S.maintainToken = token;
    toast('正在整理词典…', 2600);
    updateTranslationUI();
    setTimeout(refreshAgent, 400);
    setTimeout(refreshAgent, 1200);
  }

  var TR_OVERLAY_TITLES = { manual: 'AI 翻译中', auto: '自动翻译中', queued: '等待翻译', done: '翻译完成', error: '翻译失败' };

  function translateScopeLabel(bundleId) {
    if (!bundleId) return '全部字典';
    return pluginLabel(bundleId) || bundleId;
  }

  /**
   * Floating progress card over the entry table. It reflects the manual task,
   * the auto-translate batch and the queued state, and briefly keeps the
   * finished/error result before hiding again.
   */
  function updateTranslateOverlay() {
    var el = $('translateOverlay');
    if (!el) return;
    var tr = S.agent && S.agent.translation;
    var autoTr = S.agent && S.agent.autoTranslate;
    var now = Date.now();
    var mode = '';
    var data = null;
    if (S.translationRunning) {
      if (tr && tr.running) {
        data = tr;
        mode = tr.auto ? 'auto' : 'manual';
      } else {
        data = { bundleId: S.key, total: 0, done: 0 };
        mode = 'manual';
      }
    } else if (S.trOverlayFlash && S.trOverlayFlash.until > now) {
      mode = S.trOverlayFlash.status;
      data = S.trOverlayFlash;
    } else if (autoTr && autoTr.status === 'queued' && (Number(autoTr.queued) || 0) > 0) {
      mode = 'queued';
      data = autoTr;
    }
    if (!mode || S.view !== 'plugin') {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    el.classList.toggle('is-done', mode === 'done');
    el.classList.toggle('is-error', mode === 'error');
    el.classList.toggle('is-queued', mode === 'queued');
    var total = Number(data.total) || 0;
    var done = Number(data.done) || 0;
    var indeterminate = (mode === 'manual' || mode === 'auto' || mode === 'queued') && !total;
    el.classList.toggle('is-indeterminate', indeterminate);
    $('toTitle').textContent = TR_OVERLAY_TITLES[mode] || 'AI 翻译';
    var sub;
    if (mode === 'queued') {
      sub = (Number(data.queued) || 0) + ' 个插件排队 · ' + translateScopeLabel(data.bundleId);
    } else if (mode === 'done') {
      sub = '+' + (Number(data.translated) || 0) + ' 条译文 · ' + translateScopeLabel(data.bundleId);
    } else if (mode === 'error') {
      var err = String(data.error || data.message || '未知错误');
      sub = err.length > 42 ? err.slice(0, 42) + '…' : err;
    } else if (total) {
      sub = translateScopeLabel(data.bundleId) + ' · ' + done + ' / ' + total + ' 条';
    } else {
      sub = translateScopeLabel(data.bundleId) + ' · 准备中…';
    }
    $('toSub').textContent = sub;
    var fill = $('toFill');
    if (mode === 'done' || mode === 'error') fill.style.width = '100%';
    else fill.style.width = (total ? Math.max(3, Math.min(100, Math.round(done / total * 100))) : 0) + '%';
    var statA;
    var statB;
    if (mode === 'done') {
      statA = '已翻译 +' + (Number(data.translated) || 0);
      statB = '跳过 ' + (Number(data.skipped) || 0);
    } else if (mode === 'error') {
      statA = '任务中止';
      statB = '详见提示';
    } else if (mode === 'queued') {
      statA = '队列 ' + (Number(data.queued) || 0);
      statB = '等待开始';
    } else {
      statA = '进度 ' + done + ' / ' + total;
      statB = '跳过 ' + (Number(data.skipped) || 0);
    }
    $('toStatA').textContent = statA;
    $('toStatB').textContent = statB;
  }

  function updateTranslationUI() {
    var running = !!S.translationRunning || !!S.maintainToken;
    if ($('btnAi')) {
      $('btnAi').disabled = running || !S.key;
      $('btnAi').textContent = running ? '翻译中…' : 'AI 翻译';
    }
    if ($('btnTranslateAll')) {
      $('btnTranslateAll').disabled = running;
      $('btnTranslateAll').textContent = running ? '翻译中…' : 'AI 翻译全部字典';
      $('btnTranslateAll').classList.toggle('running', running);
    }
    var clear = $('btnClearPlugin');
    if (clear) {
      var count = S.key ? pluginEntries(S.key).length : 0;
      clear.disabled = running || !S.key || count === 0;
      clear.textContent = '清空译文';
    }
    var clearEntries = $('btnClearEntries');
    if (clearEntries) {
      var userCount = 0;
      if (S.key) {
        var up = loadPlugin(S.key);
        userCount = Object.keys(up.user.strings || {}).length +
          (Array.isArray(up.user.patterns) ? up.user.patterns.length : 0);
      }
      clearEntries.disabled = running || !S.key || userCount === 0;
      clearEntries.textContent = '清空词条';
    }
    var maintain = $('btnMaintain');
    if (maintain) {
      maintain.disabled = running || !S.key;
      maintain.textContent = S.maintainToken ? '整理中…' : '整理词典';
    }
    if ($('autoTranslateToggle')) $('autoTranslateToggle').checked = !!S.control.autoTranslate;
    updateApiTestUI();
  }

  function requestTranslate(scope) {
    if (S.translationRunning) { toast('已有翻译任务在运行'); return; }
    var cfg = readJson(CONFIG, {});
    if (!cfg.provider || cfg.provider === 'none') {
      toast('请先在设置里配置翻译 API', 2600);
      switchView('settings');
      return;
    }
    if (scope === 'plugin' && !S.key) { toast('先选择一个插件'); return; }
    var current = readJson(CONTROL, {});
    current.translationTask = {
      token: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      scope: scope === 'all' ? 'all' : 'plugin',
      bundleId: scope === 'all' ? '' : S.key,
    };
    if (!writeJson(CONTROL, current)) return;
    S.translationRunning = true;
    updateTranslationUI();
    updateTranslateOverlay();
    $('agentStatus').textContent = 'TRANSLATE / QUEUED';
    toast(scope === 'all' ? '已请求 AI 翻译全部字典' : '已请求 AI 翻译当前插件', 2600);
    setTimeout(refreshAgent, 300);
    setTimeout(refreshAgent, 1200);
  }

  function testApiConnection() {
    if (S.apiTesting) return;
    if (S.translationRunning) { toast('翻译任务进行中，请稍后再测试'); return; }
    if (!agentFresh()) { toast('Agent 未运行，请先打开 Adobe 并等待 Agent 启动', 5000); return; }
    if (S.apiDirty) saveSettings();
    var cfg = readJson(CONFIG, {});
    if (!cfg.provider || cfg.provider === 'none') {
      toast('请先选择并保存翻译 API', 3000);
      switchView('settings');
      return;
    }
    var token = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    var current = readJson(CONTROL, {});
    current.testApiTask = { token: token, requestedAt: Date.now() };
    if (!writeJson(CONTROL, current)) { toast('写入测试任务失败', 4000); return; }
    S.apiTestToken = token;
    S.apiTesting = true;
    updateApiTestUI();
    toast('正在测试 API 连接…', 2200);
    setTimeout(refreshAgent, 400);
    setTimeout(refreshAgent, 1500);
    setTimeout(function () {
      if (S.apiTestToken !== token) return;
      S.apiTestToken = '';
      S.apiTesting = false;
      updateApiTestUI();
      toast('测试超时：Agent 未返回结果，请确认 Agent 正在运行', 6000);
    }, 25000);
  }

  function looksTranslatableText(s) {
    if (typeof s !== 'string') return false;
    var k = s.replace(/\s+/g, ' ').trim();
    if (!k || k.length > 240) return false;
    if (!/[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F]/.test(k)) return false;
    if (/[{}]/.test(k)) return false;
    if (/(?:fill|stroke|font-size|font-family|background|opacity|color|margin|padding|display)\s*:/i.test(k)) return false;
    if (/^(?:https?|file):\/\//i.test(k)) return false;
    if (/^[\d\s.,+\-:/%()]+$/.test(k)) return false;
    return true;
  }

  function translateAllInfo() {
    var keys = pluginKeys();
    var plugins = 0;
    var entries = 0;
    var chars = 0;
    keys.forEach(function (key) {
      var count = 0;
      pluginEntries(key).forEach(function (e) {
        // Common-fallback entries can still be translated into the plugin
        // dictionary after 0.7.9, so include them in the warning estimate.
        if ((e.status !== 'untranslated' && e.status !== 'common') || !looksTranslatableText(e.orig)) return;
        count++;
        entries++;
        chars += e.orig.length;
      });
      if (count) plugins++;
    });
    return { plugins: plugins, entries: entries, chars: chars };
  }

  function openTranslateAllConfirm() {
    if (S.translationRunning) { toast('已有翻译任务在运行'); return; }
    var cfg = readJson(CONFIG, {});
    if (!cfg.provider || cfg.provider === 'none') {
      toast('请先在设置里配置翻译 API', 2600);
      switchView('settings');
      return;
    }
    var info = translateAllInfo();
    if (!info.entries) {
      toast('全部插件都没有需要翻译的未翻译词条', 3200);
      return;
    }
    $('translateAllSummary').textContent =
      '将处理 ' + info.plugins + ' 个插件，共 ' + info.entries + ' 条未翻译词条（约 ' + info.chars + ' 个字符）。';
    var dialog = $('translateAllDialog');
    if (dialog && !dialog.open) dialog.showModal();
  }

  function ensureSelectedExports(keys) {
    if (!(S.exportSelected instanceof Set)) S.exportSelected = new Set(keys);
    var valid = new Set(keys);
    Array.from(S.exportSelected).forEach(function (k) { if (!valid.has(k)) S.exportSelected.delete(k); });
  }

  function renderExport() {
    var keys = pluginKeys();
    ensureSelectedExports(keys);
    var list = $('exportList');
    var html = '';
    keys.forEach(function (key) {
      var p = loadPlugin(key);
      var st = pluginStats(key);
      html += '<label class="export-item"><input type="checkbox" data-export-key="' + esc(key) + '"' +
        (S.exportSelected.has(key) ? ' checked' : '') + ' />' +
        '<span class="ename" title="' + esc(key) + '">' + esc(p.name || key) + '</span>' +
        '<span class="ecount">' + st.total + '</span></label>';
    });
    list.innerHTML = html || '<div class="empty">没有插件字典</div>';
    Array.prototype.forEach.call(list.querySelectorAll('input[data-export-key]'), function (cb) {
      cb.onchange = function () {
        var k = cb.getAttribute('data-export-key');
        if (cb.checked) S.exportSelected.add(k); else S.exportSelected.delete(k);
        renderExport();
      };
    });
    $('exportCount').textContent = S.exportSelected.size + ' / ' + keys.length;
    $('btnExport').disabled = S.exportSelected.size === 0;
    $('importOverwrite').checked = !!S.importOverwrite;
    $('exportLog').textContent = S.exportLog;
  }

  function chooseFolder(title) {
    if (!FS || !FS.showOpenDialog) return null;
    var r = FS.showOpenDialog(false, true, title, '');
    if (!r || r.err !== 0 || !r.data) return null;
    var list = Array.isArray(r.data) ? r.data : [r.data];
    return list.length ? nativePath(list[0]) : null;
  }

  function stamp() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  function exportTo(parent) {
    var keys = Array.from(S.exportSelected || []).filter(function (k) { return pluginKeys().indexOf(k) >= 0; });
    if (!keys.length) { toast('至少选择一个插件'); return null; }
    var base = parent.replace(/\/+$/, '') + '/CEP-ZH-dict-' + stamp();
    var folder = base;
    var n = 1;
    while (FS.readdir(folder).err === 0 && n < 100) { folder = base + '-' + n; n++; }
    ensureDir(folder);
    var written = [];
    keys.forEach(function (key) {
      var p = loadPlugin(key);
      var all = new Set(Object.keys(p.bundled.strings || {}).concat(Object.keys(p.user.strings || {})));
      var strings = {};
      all.forEach(function (s) {
        var t = (p.user.strings && p.user.strings[s]) || (p.bundled.strings && p.bundled.strings[s]) || '';
        strings[s] = t;
      });
      if (writeJson(folder + '/' + key + '.json', { name: p.name || key, strings: strings, patterns: p.user.patterns || [] })) written.push(key);
    });
    writeJson(folder + '/_export.json', {
      app: 'CEP-ZH', version: '0.2.0', exportedAt: new Date().toISOString(), files: written,
    });
    S.exportLog = '已导出 ' + written.length + ' 个插件字典\n' + folder;
    renderExport();
    toast('已导出 ' + written.length + ' 个字典文件', 2600);
    return folder;
  }

  function exportDictionaries() {
    var parent = chooseFolder('选择导出位置');
    if (parent) exportTo(parent);
  }

  function importFrom(folder) {
    var files = [];
    function addDir(dir) {
      listDir(dir).forEach(function (name) {
        if (!/\.json$/i.test(name) || /^_/.test(name)) return;
        var data = readJson(dir + '/' + name, null);
        if (!data || typeof data.strings !== 'object' || !data.strings) return;
        files.push({ name: name, data: data });
      });
    }
    addDir(folder);
    addDir(folder + '/extensions');
    if (!files.length) {
      S.exportLog = '没有在文件夹中找到有效的字典 JSON\n' + folder;
      renderExport();
      toast('没有找到可导入的字典');
      return;
    }
    var stat = { files: 0, entries: 0, global: 0 };
    files.forEach(function (item) {
      var name = item.name;
      var data = item.data;
      if (name.toLowerCase() === 'global.json') {
        var g = readJson(DICT + '/global.json', { name: 'Common CEP UI terms', strings: {} });
        if (!g.strings) g.strings = {};
        Object.keys(data.strings).forEach(function (s) {
          var t = data.strings[s];
          if (typeof t !== 'string') return;
          if (t && (S.importOverwrite || !g.strings[s])) { g.strings[s] = t; stat.global++; }
          else if (!t && !(s in g.strings)) g.strings[s] = '';
        });
        writeJson(DICT + '/global.json', g);
      } else {
        var key = sanitizeKey(name.replace(/\.json$/i, ''));
        var local = readJson(EXT + '/' + key + '.json', { name: key, strings: {}, patterns: [] });
        if (!local.strings) local.strings = {};
        Object.keys(data.strings).forEach(function (s) {
          var t = data.strings[s];
          if (typeof t !== 'string') return;
          if (t && (S.importOverwrite || !local.strings[s])) { local.strings[s] = t; stat.entries++; }
          else if (!t && !(s in local.strings)) local.strings[s] = '';
        });
        local.name = local.name || data.name || key;
        if (writeJson(EXT + '/' + key + '.json', local)) stat.files++;
      }
    });
    S.exportLog = '导入完成：' + stat.files + ' 个插件文件，' + stat.entries + ' 条插件译文，' +
      stat.global + ' 条公共译文\n' + folder;
    loadCommon();
    S.sig = '';
    renderPlugins();
    renderExport();
    toast('导入完成：' + stat.files + ' 个插件文件', 3000);
    return stat;
  }

  function importDictionaries() {
    var folder = chooseFolder('选择字典文件夹');
    if (folder) importFrom(folder);
  }

  function renderSettings() {
    var cfg = readJson(CONFIG, {});
    if (!S.apiDirty) {
      $('apiProvider').value = cfg.provider || 'none';
      $('apiBase').value = cfg.baseUrl || '';
      $('apiModel').value = cfg.model || '';
      $('apiKey').value = cfg.apiKey || '';
      $('apiLang').value = cfg.targetLang || 'zh-CN';
    }
    var a = S.agent;
    var lines = [];
    if (a) {
      lines.push('AGENT / ' + (agentFresh() ? 'RUNNING' : 'STALE'));
      lines.push('PID    ' + (a.agentPid || '-'));
      lines.push('SYNC   ' + (a.updatedAt || '-'));
      lines.push('GLOBAL ' + (a.enabled !== false ? 'ON' : 'OFF'));
      lines.push('PANELS ' + ((a.panels || []).length));
      (a.panels || []).slice(0, 12).forEach(function (p) {
        lines.push('  :' + p.port + '  ' + (p.bundleId || p.extId || '?') + '  ' + (p.injected ? 'ON' : 'OFF') + (p.disabled ? ' / DISABLED' : ''));
      });
    } else {
      lines.push('AGENT / OFFLINE');
      lines.push('请确认隐藏扩展 cep.zh.agent 已启动。');
    }
    $('agentDetail').textContent = lines.join('\n');
    var all = $('btnRepairAllDebug');
    if (all) {
      var count = pendingDebug().length;
      all.disabled = !!S.repairToken || repairRunning() || count === 0;
      all.textContent = count ? ('修复全部 .debug · ' + count) : '修复全部 .debug';
    }
  }

  function pendingDebug() {
    return S.agent && Array.isArray(S.agent.pendingDebug) ? S.agent.pendingDebug : [];
  }

  function repairRunning() {
    var rep = S.agent && S.agent.lastRepair;
    return !!(rep && rep.status === 'running');
  }

  function requestDebugRepair() {
    if (S.repairToken) return;
    if (repairRunning()) {
      toast('修复正在进行，请等待当前管理员进程完成');
      return;
    }
    if (!pendingDebug().length) {
      toast('没有缺失 .debug 的插件');
      return;
    }
    var token = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    S.repairToken = token;
    S.repairToastToken = '';
    saveControl({ repairDebugToken: token, repairDebugRequestedAt: Date.now() });
    renderDebugNotice();
    toast('已请求修复全部缺失 .debug；如弹出 UAC 请选择“是”…', 4000);
    setTimeout(refreshAgent, 500);
  }

  function renderDebugNotice() {
    var pending = pendingDebug();
    var badge = $('debugBadge');
    var notice = $('debugNotice');
    var overlay = $('debugOverlay');
    if (!badge || !notice) return;

    var n = pending.length;
    badge.textContent = String(n);
    badge.classList.toggle('hidden', n === 0);

    if (!n) {
      notice.classList.add('hidden');
      if (overlay) overlay.classList.add('hidden');
      document.body.classList.remove('has-debug');
      S.debugSig = '';
      return;
    }

    var sig = pending.map(function (p) { return p.path || p.bundleId || ''; }).join('|');
    S.debugSig = sig;
    if (S.debugDismissed === sig) {
      notice.classList.add('hidden');
      if (overlay) overlay.classList.add('hidden');
      document.body.classList.remove('has-debug');
      return;
    }

    var names = pending.slice(0, 2).map(function (p) {
      return p.bundleId || p.path || '未命名插件';
    }).join('、');
    var unwritable = pending.filter(function (p) { return !p.writable; }).length;
    var title = '发现 ' + n + ' 个插件缺少 .debug';
    var sub = names + (n > 2 ? ' 等' : '') + ' · CEP9–11 需要补写；CEP12 代理已覆盖的插件可忽略。';
    if (unwritable) sub += ' 系统目录将请求管理员权限。';
    if (S.repairToken) sub = '已请求修复，正在等待管理员写入；如出现 UAC 请选择“是”。';

    $('debugTitle').textContent = title;
    $('debugSub').textContent = sub;
    var busy = !!S.repairToken || repairRunning();
    $('btnRepairDebug').disabled = busy;
    var all = $('btnRepairAllDebug');
    if (all) {
      all.disabled = busy || n === 0;
      all.textContent = n ? ('修复全部 .debug · ' + n) : '修复全部 .debug';
    }
    notice.classList.remove('hidden');
    if (overlay) overlay.classList.remove('hidden');
    document.body.classList.add('has-debug');
  }

  function refreshAgent() {
    loadAgent();
    var fresh = agentFresh();
    var tr = S.agent && S.agent.translation;
    S.translationRunning = !!(tr && tr.running);
    if (fresh) {
      if (tr && tr.running) {
        $('agentStatus').textContent = (tr.auto ? 'AUTO TRANSLATE / ' : 'TRANSLATE / ') + (tr.done || 0) + ' / ' + (tr.total || 0);
      } else {
        var at = S.agent.autoTranslate;
        if (at && at.enabled && at.status === 'queued') $('agentStatus').textContent = 'AUTO TRANSLATE / QUEUED';
        else $('agentStatus').textContent = 'AGENT / RUNNING · ' + ((S.agent.panels || []).length) + ' PANELS';
      }
      var last = S.agent.lastCollect;
      $('lastCollect').textContent = last ? ((last.auto ? 'AUTO CAPTURE' : 'CAPTURE') + ' / +' + last.added + ' · ' + (last.at || '')) : '';
    } else {
      $('agentStatus').textContent = 'AGENT / OFFLINE';
      $('lastCollect').textContent = '';
    }
    if (tr && !tr.running && tr.token && !S.translationSeen[tr.token]) {
      S.translationSeen[tr.token] = true;
      var seenTokens = Object.keys(S.translationSeen);
      if (seenTokens.length > 20) {
        for (var si = 0; si < seenTokens.length - 20; si++) delete S.translationSeen[seenTokens[si]];
      }
      S.translationRunning = false;
      S.trOverlayFlash = tr.error
        ? { status: 'error', error: tr.error, bundleId: tr.bundleId, until: Date.now() + 7000 }
        : {
            status: 'done',
            translated: tr.translated || 0,
            skipped: tr.skipped || 0,
            unchanged: tr.unchanged || 0,
            bundleId: tr.bundleId,
            until: Date.now() + 3000,
          };
      var ctl = readJson(CONTROL, {});
      if (ctl.translationTask && ctl.translationTask.token === tr.token) {
        delete ctl.translationTask;
        writeJson(CONTROL, ctl);
      }
      if (tr.error) {
        if (!(tr.auto && document.hidden)) {
          toast((tr.auto ? '自动翻译失败：' : 'AI 翻译失败：') + tr.error, tr.auto ? 4200 : 6000);
        }
      } else {
        var unchanged = tr.unchanged || 0;
        var note = unchanged ? ('，' + unchanged + ' 条同原文未写入') : '';
        if (!(tr.auto && document.hidden)) {
          toast((tr.auto ? '自动翻译完成：+' : 'AI 翻译完成：+') + (tr.translated || 0) + ' 条，跳过 ' + (tr.skipped || 0) + ' 条' + note, tr.auto ? 3400 : 5200);
        }
        S.sig = '';
        setTimeout(function () {
          loadCommon();
          renderPlugins();
          if (S.view === 'plugin') renderPlugin();
          else if (S.view === 'global') renderGlobal();
        }, 260);
      }
    }
    // Auto-translate can refuse to run when the API is missing; say so once.
    var autoTr = S.agent && S.agent.autoTranslate;
    if (autoTr && autoTr.at && autoTr.at !== S.lastAutoTranslateSeen) {
      S.lastAutoTranslateSeen = autoTr.at;
      if (autoTr.status === 'api-missing') {
        toast('自动翻译未执行：翻译 API 未启用，请先在设置里选择并保存接口', 6000);
      } else if (autoTr.status === 'error' && !S.translationRunning) {
        toast('自动翻译失败：' + (autoTr.message || '未知错误'), 5200);
      }
    }
    var test = S.agent && S.agent.apiTest;
    if (S.apiTestToken && test && test.token === S.apiTestToken && test.status !== 'running') {
      var testToken = S.apiTestToken;
      S.apiTestToken = '';
      S.apiTesting = false;
      updateApiTestUI();
      if (test.status === 'ok') toast('API ' + test.message, 6000);
      else toast('API 连接失败：' + test.message, 7000);
      var testCtl = readJson(CONTROL, {});
      if (testCtl.testApiTask && testCtl.testApiTask.token === testToken) {
        delete testCtl.testApiTask;
        writeJson(CONTROL, testCtl);
      }
    }
    var maintain = S.agent && S.agent.lastMaintain;
    if (S.maintainToken && maintain && maintain.token === S.maintainToken && maintain.status !== 'running') {
      var maintainToken = S.maintainToken;
      S.maintainToken = '';
      updateTranslationUI();
      if (maintain.status === 'error') {
        toast('整理词典失败：' + (maintain.message || '未知错误'), 6000);
      } else {
        toast(maintain.message || ('整理完成：清理 ' + (maintain.removed || 0) + ' 条'), 5000);
        S.sig = '';
        loadCommon();
        renderPlugins();
        if (S.view === 'plugin') renderPlugin();
      }
      var maintCtl = readJson(CONTROL, {});
      if (maintCtl.maintainTask && maintCtl.maintainTask.token === maintainToken) {
        delete maintCtl.maintainTask;
        writeJson(CONTROL, maintCtl);
      }
    }
    var rep = S.agent && S.agent.lastRepair;
    if (S.repairToken && rep && rep.token === S.repairToken && rep.status !== 'running') {
      var remaining = pendingDebug().length;
      var failed = rep.status === 'error';
      var finished = rep.status === 'done' || (rep.status === 'elevated' && remaining === 0);
      var stale = rep.status === 'elevated' && rep.at && (Date.now() - Date.parse(rep.at) > 120000);
      if (finished || failed || stale) {
        if (S.repairToastToken !== rep.token) {
          S.repairToastToken = rep.token;
          if (finished) toast(rep.message || '已写入 .debug，请重启 Adobe 应用', 5000);
          else toast(failed ? ('修复失败：' + (rep.message || '未知错误')) : '等待管理员写入超时，可重试', 5000);
        }
        S.repairToken = '';
        saveControl({ repairDebugToken: '', repairDebugRequestedAt: 0 });
        setTimeout(refreshAgent, 400);
      }
    }
    var auto = S.agent && S.agent.lastAutoDebug;
    if (auto && auto.at && auto.count > 0 && auto.at !== S.lastAutoSeen &&
        Date.now() - Date.parse(auto.at) < 120000) {
      S.lastAutoSeen = auto.at;
      if (auto.status === 'done') toast(auto.message || '新插件已自动写入 .debug，请重启 Adobe 应用', 5200);
      else toast(auto.message || '部分新插件需要手动修复', 5200);
    }
    renderDebugNotice();
    renderCompactStatus();
    updateTranslationUI();
    updateTranslateOverlay();
    if (S.rulesRefreshToken) {
      var rules = (S.agent && S.agent.skipRules) || {};
      var fetchedAt = rules.fetchedAt || '';
      if (fetchedAt && fetchedAt !== S.rulesFetchedAtSeen) {
        toast('过滤规则已同步：当前 ' + ((rules.entries || []).length) + ' 个插件在不汉化名单', 5200);
        clearRulesRefreshToken();
        renderFilter();
      } else if (S.rulesRefreshAt && Date.now() - S.rulesRefreshAt > 20000) {
        toast('规则同步超时：请检查网络后重试', 5200);
        clearRulesRefreshToken();
      }
    }
    updateFilterBadge();
    if (filterDialogOpen()) renderFilter();
    if (S.view === 'settings') renderSettings();
  }

  function parseVersion(v) {
    return String(v || '').replace(/^v/i, '').split(/[.\-+]/).map(function (x) {
      var n = parseInt(x, 10);
      return isFinite(n) ? n : 0;
    });
  }

  function isNewerVersion(latest, current) {
    var a = parseVersion(latest), b = parseVersion(current);
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = a[i] || 0, y = b[i] || 0;
      if (x !== y) return x > y;
    }
    return false;
  }

  function installedVersion() {
    try {
      var data = readJson(localDataPath() + '/CEP-ZH/version.json', {});
      return String(data.version || '').replace(/^v/i, '').trim();
    } catch (e) { return ''; }
  }

  function showUpdateBanner(tag) {
    var version = String(tag || '').replace(/^v/i, '');
    var local = installedVersion();
    var panelNeeds = version && isNewerVersion(version, APP_VERSION);
    var localNeeds = local && (
      isNewerVersion(APP_VERSION, local) || (version && isNewerVersion(version, local))
    );
    if (!panelNeeds && !localNeeds) return;
    var shown = panelNeeds ? version : APP_VERSION;
    var dismissKey = shown + '|' + (local || '');
    try {
      if (localStorage.getItem(UPDATE_DISMISS_KEY) === dismissKey) return;
    } catch (e) {}
    $('updateVersion').textContent = localNeeds && !panelNeeds
      ? ('v' + local + ' → v' + APP_VERSION)
      : ('v' + shown);
    $('updateNotice').classList.remove('hidden');
    $('updateNotice').setAttribute('data-tag', dismissKey);
  }

  function checkForUpdates() {
    var local = installedVersion();
    if (local && isNewerVersion(APP_VERSION, local)) showUpdateBanner(APP_VERSION);
    try {
      var checked = Number(localStorage.getItem(UPDATE_CHECK_KEY) || 0);
      if (Date.now() - checked < 6 * 3600 * 1000) return;
    } catch (e) {}
    var xhr = new XMLHttpRequest();
    xhr.open('GET', LATEST_RELEASE_API, true);
    xhr.timeout = 12000;
    xhr.setRequestHeader('Accept', 'application/vnd.github+json');
    xhr.onload = function () {
      try { localStorage.setItem(UPDATE_CHECK_KEY, String(Date.now())); } catch (e) {}
      if (xhr.status < 200 || xhr.status >= 300) return;
      var data = null;
      try { data = JSON.parse(xhr.responseText); } catch (e) { return; }
      if (!data || !data.tag_name) return;
      showUpdateBanner(data.tag_name);
    };
    xhr.onerror = xhr.ontimeout = function () {};
    xhr.send();
  }

  /* ---------------- actions ---------------- */

  function requestCollect() {
    var token = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    saveControl({ collectToken: token });
    toast('已请求捕获全部，Agent 正在扫描面板…', 2400);
    setTimeout(function () { refreshAgent(); loadCommon(); renderPlugins(); if (S.view === 'plugin') renderPlugin(); }, 1600);
    setTimeout(function () { refreshAgent(); loadCommon(); renderPlugins(); if (S.view === 'plugin') renderPlugin(); }, 3500);
  }

  function saveSettings() {
    var cfg = readJson(CONFIG, {});
    cfg.provider = $('apiProvider').value;
    cfg.baseUrl = $('apiBase').value.trim();
    cfg.model = $('apiModel').value.trim();
    cfg.apiKey = $('apiKey').value.trim();
    cfg.targetLang = $('apiLang').value.trim() || 'zh-CN';
    if (writeJson(CONFIG, cfg)) {
      S.apiDirty = false;
      toast('API 配置已保存（本机）');
    }
  }

  function openAdd(kind) {
    if (kind === 'plugin' && !S.key) { toast('先选择一个插件'); return; }
    S.addKind = kind;
    $('addTitle').textContent = kind === 'plugin' ? ('添加到 ' + (S.key || '插件')) : '添加公共词条';
    $('addOriginal').value = '';
    $('addTranslation').value = '';
    $('addDialog').showModal();
    setTimeout(function () { $('addOriginal').focus(); }, 30);
  }

  function submitAdd(ev) {
    ev.preventDefault();
    var orig = $('addOriginal').value.trim();
    var tr = $('addTranslation').value;
    if (!orig) return;
    if (S.addKind === 'plugin') {
      if (!S.key) return;
      var p = loadPlugin(S.key);
      p.user.strings[orig] = tr;
      writeJson(EXT + '/' + S.key + '.json', p.user);
    } else {
      var g = readJson(DICT + '/global.json', { name: 'Common CEP UI terms', strings: {} });
      g.strings[orig] = tr;
      writeJson(DICT + '/global.json', g);
      loadCommon();
    }
    $('addDialog').close();
    renderPlugins();
    if (S.view === 'plugin') renderPlugin(); else if (S.view === 'global') renderGlobal();
    toast('已添加词条');
  }

  /* ---------------- wiring ---------------- */

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (b) {
      b.onclick = function () {
        if (b.getAttribute('data-view') === 'plugin' && !S.key) {
          var keys = pluginKeys();
          if (keys.length) S.key = keys[0];
        }
        switchView(b.getAttribute('data-view'));
      };
    });
    $('pluginSearch').oninput = function () {
      S.pluginSearch = this.value;
      renderPlugins();
    };
    if ($('btnFilterAll')) $('btnFilterAll').onclick = function () { setAllFilter(true); };
    if ($('btnFilterNone')) $('btnFilterNone').onclick = function () { setAllFilter(false); };
    if ($('btnRulesRefresh')) $('btnRulesRefresh').onclick = requestRulesRefresh;
    if ($('btnFilterPanel')) $('btnFilterPanel').onclick = openFilterDialog;
    if ($('btnCloseFilter')) $('btnCloseFilter').onclick = closeFilterDialog;
    if ($('filterDialog')) {
      $('filterDialog').addEventListener('close', function () { updateFilterBadge(); });
      $('filterDialog').addEventListener('click', function (e) {
        if (e.target === this) closeFilterDialog();
      });
    }
    $('dictSearch').oninput = function () {
      flushLineView();
      S.search = this.value;
      S.page = 1;
      renderPlugin();
    };
    $('globalDictSearch').oninput = function () {
      S.globalSearch = this.value;
      S.globalPage = 1;
      renderGlobal();
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-set-theme]'), function (b) {
      b.onclick = function () { applyTheme(b.getAttribute('data-set-theme')); };
    });
    $('globalToggle').onchange = function () {
      setGlobalEnabled(this.checked);
    };
    if ($('compactToggle')) {
      $('compactToggle').onchange = function () {
        setGlobalEnabled(this.checked);
      };
    }
    $('btnRepairDebug').onclick = requestDebugRepair;
    $('btnDismissDebug').onclick = function () {
      S.debugDismissed = S.debugSig;
      renderDebugNotice();
    };
    if ($('btnRepairAllDebug')) $('btnRepairAllDebug').onclick = requestDebugRepair;
    if ($('btnUpdate')) {
      $('btnUpdate').onclick = openInstallerUpdate;
    }
    if ($('btnUpdateDismiss')) {
      $('btnUpdateDismiss').onclick = function () {
        var tag = $('updateNotice').getAttribute('data-tag') || '';
        try { if (tag) localStorage.setItem(UPDATE_DISMISS_KEY, tag); } catch (e) {}
        $('updateNotice').classList.add('hidden');
      };
    }
    if ($('btnRefreshPaths')) $('btnRefreshPaths').onclick = renderStoragePaths;
    if ($('githubLink')) {
      $('githubLink').onclick = function (e) {
        e.preventDefault();
        openUrlSafe(GITHUB_URL);
      };
    }
    if ($('biliLink')) {
      $('biliLink').onclick = function (e) {
        e.preventDefault();
        openUrlSafe(BILI_URL);
      };
    }
    $('pluginToggle').onchange = function () {
      if (!S.key) return;
      var disabled = S.control.disabledPlugins.slice();
      var idx = disabled.indexOf(S.key);
      if (this.checked) { if (idx >= 0) disabled.splice(idx, 1); }
      else { if (idx < 0) disabled.push(S.key); }
      saveControl({ disabledPlugins: disabled });
      $('agentStatus').textContent = 'AGENT / APPLYING…';
      toast(this.checked ? '该插件已开启汉化' : '该插件已恢复原文');
      setTimeout(refreshAgent, 280);
      setTimeout(refreshAgent, 1100);
    };
    $('btnCollect').onclick = requestCollect;
    if ($('autoCaptureToggle')) {
      $('autoCaptureToggle').onchange = function () {
        saveControl({ autoCapture: this.checked });
        toast(this.checked ? '已开启自动捕获' : '已关闭自动捕获');
      };
    }
    if ($('captureSelectedToggle')) {
      $('captureSelectedToggle').onchange = function () {
        var patch = { captureSelected: this.checked };
        if (this.checked && S.key) patch.selectedBundle = S.key;
        saveControl(patch);
        if (this.checked) {
          toast(S.key ? ('自动捕获只作用于：' + pluginLabel(S.key)) : '自动捕获只作用于左侧选中的插件', 3200);
        } else {
          toast('自动捕获恢复为所有面板');
        }
      };
    }
    if ($('captureViewportToggle')) {
      $('captureViewportToggle').onchange = function () {
        saveControl({ captureViewportOnly: this.checked });
        toast(this.checked ? '仅捕获当前可见区域，滚动时会补捕' : '捕获整个面板内容');
      };
    }
    if ($('autoTranslateToggle')) {
      $('autoTranslateToggle').onchange = function () {
        if (this.checked) {
          var provider = apiProvider();
          if (!provider) {
            this.checked = false;
            saveControl({ autoTranslate: false });
            toast('未启用翻译 API：请先在设置里选择接口并保存', 4600);
            return;
          }
          saveControl({ autoTranslate: true });
          toast('已开启自动翻译（' + provider + '）：检测到新词条会自动翻译' +
            (agentFresh() ? '' : '，Agent 运行后生效'), 3800);
          setTimeout(refreshAgent, 400);
        } else {
          saveControl({ autoTranslate: false });
          toast('已关闭自动翻译');
        }
      };
    }
    $('btnRefresh').onclick = function () {
      refreshAgent(); loadControl(); loadCommon();
      var before = JSON.stringify(S.common);
      renderPlugins(); renderHost();
      if (S.view === 'plugin') renderPlugin(); else if (S.view === 'global') renderGlobal();
      toast('已刷新');
    };
    $('btnAdd').onclick = function () { openAdd('plugin'); };
    $('btnClearPlugin').onclick = clearPluginTranslations;
    $('btnClearEntries').onclick = clearPluginEntries;
    $('btnMaintain').onclick = requestMaintain;
    $('btnAddCommon').onclick = function () { openAdd('global'); };
    $('btnAi').onclick = function () { requestTranslate('plugin'); };
    $('btnTranslateAll').onclick = openTranslateAllConfirm;
    $('translateAllCancel').onclick = function () { $('translateAllDialog').close(); };
    $('translateAllConfirm').onclick = function () {
      $('translateAllDialog').close();
      requestTranslate('all');
    };
    $('btnTestApi').onclick = testApiConnection;
    $('btnExport').onclick = exportDictionaries;
    $('btnExportAll').onclick = function () {
      S.exportSelected = new Set(pluginKeys());
      renderExport();
    };
    $('btnExportNone').onclick = function () {
      S.exportSelected = new Set();
      renderExport();
    };
    $('btnImport').onclick = importDictionaries;
    $('importOverwrite').onchange = function () { S.importOverwrite = this.checked; };
    $('btnSaveApi').onclick = saveSettings;
    $('btnRefreshAgent').onclick = function () { refreshAgent(); toast('Agent 状态已刷新'); };
    $('btnRestartAgent').onclick = function () {
      if (!confirm('重启后台 Agent？\n\n正在进行的捕获和翻译会中断，几秒后自动恢复。')) return;
      if (!FS) { toast('cep.fs 不可用'); return; }
      ensureDir(BASE + '/agent');
      var r = FS.writeFile(BASE + '/agent/restart.token', String(Date.now()));
      if (!r || r.err !== 0) { toast('写入重启标记失败'); return; }
      toast('已请求重启 Agent，约 5 秒内生效', 3200);
      setTimeout(refreshAgent, 1500);
      setTimeout(refreshAgent, 6000);
    };
    ['apiProvider', 'apiBase', 'apiModel', 'apiKey', 'apiLang'].forEach(function (id) {
      $(id).onfocus = function () { S.apiDirty = true; };
      $(id).oninput = function () { S.apiDirty = true; };
      $(id).onchange = function () { S.apiDirty = true; };
    });
    $('addCancel').onclick = function () { $('addDialog').close(); };
    $('addForm').onsubmit = submitAdd;

    Array.prototype.forEach.call(document.querySelectorAll('#filterSeg button'), function (b) {
      b.onclick = function () {
        flushLineView();
        S.filter = b.getAttribute('data-filter'); S.page = 1;
        Array.prototype.forEach.call(document.querySelectorAll('#filterSeg button'), function (x) { x.classList.toggle('active', x === b); });
        renderPlugin();
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll('#viewModeSeg button'), function (b) {
      b.onclick = function () { setTableMode(b.getAttribute('data-viewmode')); };
    });
    $('pluginTextEditor').oninput = function () {
      S.lineDirty = true;
      clearTimeout(lineSaveTimer);
      lineSaveTimer = setTimeout(function () { applyLineView(false); }, 800);
    };
    $('pluginTextEditor').onblur = function () {
      if (S.lineDirty) applyLineView(false);
    };
    $('btnApplyTextView').onclick = function () {
      clearTimeout(lineSaveTimer);
      applyLineView(true);
    };
    $('btnCopyTextView').onclick = function () {
      copyText($('pluginTextEditor').value, '已复制逐行文本');
    };
    $('btnCopyPrompt').onclick = function () {
      copyText(WEB_TRANSLATE_PROMPT, '已复制网页端翻译提示词');
    };
    Array.prototype.forEach.call(document.querySelectorAll('#globalFilterSeg button'), function (b) {
      b.onclick = function () {
        S.globalFilter = b.getAttribute('data-filter'); S.globalPage = 1;
        Array.prototype.forEach.call(document.querySelectorAll('#globalFilterSeg button'), function (x) { x.classList.toggle('active', x === b); });
        renderGlobal();
      };
    });

    document.addEventListener('keydown', function (ev) {
      var tag = (ev.target && ev.target.tagName) || '';
      var editing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (ev.key === '/' && !editing) {
        ev.preventDefault();
        var input = S.view === 'global' ? $('globalDictSearch') : $('dictSearch');
        input.focus();
        input.select();
      } else if (ev.key === 'Escape') {
        var active = document.activeElement;
        if (active === $('pluginSearch')) {
          active.value = '';
          S.pluginSearch = '';
          renderPlugins();
        } else if (active === $('dictSearch')) {
          active.value = '';
          S.search = '';
          renderPlugin();
        } else if (active === $('globalDictSearch')) {
          active.value = '';
          S.globalSearch = '';
          renderGlobal();
        }
        if (active && active.blur) active.blur();
      }
    });
  }

  function dataSignature() {
    var user = S.key ? readJson(EXT + '/' + S.key + '.json', null) : null;
    var bundled = S.key ? readJson(BUNDLED + '/extensions/' + S.key + '.json', null) : null;
    var panels = (S.agent && Array.isArray(S.agent.panels) ? S.agent.panels : []).map(function (p) {
      return [p.bundleId || '', p.port, !!p.injected, !!p.disabled];
    });
    return JSON.stringify([
      S.common.strings,
      S.key,
      user,
      bundled,
      listDir(EXT).join('|'),
      listDir(BUNDLED + '/extensions').join('|'),
      panels,
    ]);
  }

  function poll() {
    var active = document.activeElement;
    var typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
    refreshAgent();
    loadControl();
    if (!typing) {
      loadCommon();
      var sig = dataSignature();
      if (sig !== S.sig) {
        S.sig = sig;
        renderPlugins();
        if (S.view === 'plugin' && S.key) renderPlugin();
        else if (S.view === 'global') renderGlobal();
        else if (S.view === 'settings') renderSettings();
      }
    }
    $('globalToggle').checked = S.control.enabled;
    if ($('compactToggle')) $('compactToggle').checked = S.control.enabled;
    applyCompactMode();
    if (S.view === 'plugin' && S.key) {
      var disabled = S.control.disabledPlugins.indexOf(S.key) >= 0;
      $('pluginToggle').checked = !disabled;
    }
  }

  function init() {
    if (!host || !FS) {
      document.body.innerHTML = '<div style="padding:24px;color:#ddd;font:13px sans-serif">CEP API / cep.fs 不可用，无法读写字典。</div>';
      return;
    }
    seedDefaults();
    loadCommon();
    loadControl();
    loadAgent();
    S.lastTranslationSeen = (S.agent && S.agent.translation && S.agent.translation.token) || '';
    var theme = 'dark';
    try {
      var saved = localStorage.getItem('cepzh.theme.v3');
      if (saved === 'light' || saved === 'dark') theme = saved;
    } catch (e) {}
    applyTheme(theme);
    renderHost();
    renderPlugins();
    var keys = pluginKeys();
    var liveKeys = (S.agent && Array.isArray(S.agent.panels) ? S.agent.panels : [])
      .map(function (p) { return sanitizeKey(p.bundleId); });
    S.key = null;
    var bestScore = -1;
    for (var i = 0; i < keys.length; i++) {
      if (liveKeys.indexOf(keys[i]) < 0) continue;
      var st = pluginStats(keys[i]);
      var score = st.total + (st.untranslated ? 1000 : 0);
      if (score > bestScore) { bestScore = score; S.key = keys[i]; }
    }
    if (!S.key) {
      for (var j = 0; j < keys.length; j++) {
        if (pluginStats(keys[j]).total > 0) { S.key = keys[j]; break; }
      }
    }
    if (!S.key && keys.length) S.key = keys[0];
    // Keep the Agent's "only capture the selected plugin" target in sync with
    // whatever the manager auto-selected on startup.
    if (S.key && S.control.selectedBundle !== S.key) saveControl({ selectedBundle: S.key });
    bind();
    switchView('plugin');
    refreshAgent();
    $('globalToggle').checked = S.control.enabled;
    if ($('compactToggle')) $('compactToggle').checked = S.control.enabled;
    S.sig = dataSignature();
    applyCompactMode();
    window.addEventListener('resize', applyCompactMode);
    setTimeout(checkForUpdates, 1500);
    setInterval(poll, 1200);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

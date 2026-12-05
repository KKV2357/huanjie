/**
 * 沙箱垫片源码
 *
 * 这段字符串会被注入到 sandbox iframe 里，负责三件事：
 *   1. 定义 window.TavernHelper / tavern_events / toastr 等酒馆脚本期待的对象
 *   2. 把每个方法转成 postMessage RPC（脚本永远碰不到宿主内存）
 *   3. 接收宿主广播的事件，分发给脚本注册的回调
 *
 * 为什么用字符串而不是真实的 TS 文件：
 * 真实文件会被 webpack 打进主 bundle，它的作用域里就有 import、有模块系统，
 * 而我们需要的恰恰是「一个干净的、什么都拿不到的全局环境」。
 */

export const SHIM_SOURCE = String.raw`
(function () {
  var MARK = '__huanjie_script_host__';
  var pending = new Map();
  var seq = 0;
  var disposed = false;

  function post(msg) {
    try { parent.postMessage(Object.assign({ __mark: MARK }, msg), '*'); } catch (e) {}
  }

  // ───────── RPC ─────────
  // [B-11] 超时要按方法给：原来的 15s 一刀切，把 generate / generateRaw 这种
  // 「真去等一次 LLM 生成」的调用也按 15s 掐断 —— 脚本拿到「API 超时」，
  // 而宿主那边的生成其实还在跑，结果被整个丢掉。生成类给 5 分钟。
  var RPC_TIMEOUT_DEFAULT = 15000;
  var RPC_TIMEOUT_GENERATE = 300000;

  function rpc(method, args, timeoutMs) {
    if (disposed) return Promise.reject(new Error('脚本宿主已卸载'));
    var limit = timeoutMs || RPC_TIMEOUT_DEFAULT;
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      pending.set(id, { resolve: resolve, reject: reject });
      post({ kind: 'rpc', id: id, method: method, args: args || [] });
      setTimeout(function () {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error('API 超时（' + Math.round(limit / 1000) + 's）：' + method));
        }
      }, limit);
    });
  }

  // ───────── 事件 ─────────
  var handlers = Object.create(null);

  function emitLocal(name, payload) {
    var set = handlers[name];
    if (!set || !set.size) return;
    Array.from(set).forEach(function (fn) {
      try { fn(payload); } catch (e) { console.error('[事件回调异常] ' + name, e); }
    });
  }

  var tavern_events = {
    MESSAGE_SENT: 'MESSAGE_SENT',
    MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
    MESSAGE_UPDATED: 'MESSAGE_UPDATED',
    MESSAGE_DELETED: 'MESSAGE_DELETED',
    MESSAGE_SWIPED: 'MESSAGE_SWIPED',
    GENERATION_STARTED: 'GENERATION_STARTED',
    GENERATION_ENDED: 'GENERATION_ENDED',
    GENERATION_STOPPED: 'GENERATION_STOPPED',
    GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
    CHAT_CHANGED: 'CHAT_CHANGED',
    CHARACTER_EDITED: 'CHARACTER_EDITED',
    WORLDINFO_UPDATED: 'WORLDINFO_UPDATED'
  };

  // ───────── TavernHelper ─────────
  function call(method) {
    return function () {
      return rpc(method, Array.prototype.slice.call(arguments));
    };
  }

  /** 会真正等一次模型生成的调用：超时另算，别按普通读接口的 15s 掐 */
  function callGenerate(method) {
    return function () {
      return rpc(method, Array.prototype.slice.call(arguments), RPC_TIMEOUT_GENERATE);
    };
  }

  var TavernHelper = {
    // 读取
    getChatMessages: call('getChatMessages'),
    getLastMessageId: call('getLastMessageId'),
    getChatMessage: call('getChatMessage'),
    getCharacter: call('getCharacter'),
    getCharacterNames: call('getCharacterNames'),
    getWorldbookNames: call('getWorldbookNames'),
    getLorebookEntries: call('getLorebookEntries'),
    getPresetNames: call('getPresetNames'),

    // 写入
    setChatMessages: call('setChatMessages'),
    createChatMessages: call('createChatMessages'),
    deleteChatMessages: call('deleteChatMessages'),
    setLorebookEntries: call('setLorebookEntries'),

    // 变量
    getVariables: call('getVariables'),
    setVariables: call('setVariables'),
    replaceVariables: call('replaceVariables'),
    insertOrAssignVariables: call('insertOrAssignVariables'),
    deleteVariable: call('deleteVariable'),

    // 宏 / 正则
    substitudeMacros: call('substitudeMacros'),
    formatAsTavernRegexedString: call('formatAsTavernRegexedString'),

    // 生成
    generate: callGenerate('generate'),
    generateRaw: callGenerate('generateRaw'),

    getTavernHelperVersion: call('getTavernHelperVersion'),

    // 事件
    eventOn: function (name, fn) {
      if (typeof fn !== 'function') return;
      if (!handlers[name]) handlers[name] = new Set();
      handlers[name].add(fn);
    },
    eventOnce: function (name, fn) {
      if (typeof fn !== 'function') return;
      var wrapped = function (payload) {
        TavernHelper.eventOff(name, wrapped);
        try { fn(payload); } catch (e) { console.error(e); }
      };
      TavernHelper.eventOn(name, wrapped);
    },
    eventOff: function (name, fn) {
      if (!handlers[name]) return;
      if (fn) handlers[name].delete(fn);
      else delete handlers[name];
    },
    eventEmit: function (name, payload) {
      emitLocal(name, payload);
    },

    // 界面类：本项目没有对应 DOM，空实现（不抛错，避免脚本整段崩掉）
    setButton: function () { return Promise.resolve(); },
    getButton: function () { return Promise.resolve([]); },
    triggerSlash: function () {
      return Promise.reject(new Error('本项目没有斜杠命令系统'));
    }
  };

  // 变量更新的函数式写法：沙箱内先取快照、执行函数、把结果整体回传
  TavernHelper.updateVariablesWith = function (updater, options) {
    var scope = (options && options.type) || 'chat';
    return TavernHelper.getVariables({ type: scope }).then(function (vars) {
      var next;
      try {
        next = typeof updater === 'function' ? updater(vars) : vars;
      } catch (e) {
        return Promise.reject(e);
      }
      var merged = Object.assign({}, vars, next || {});
      return TavernHelper.setVariables(merged, { type: scope }).then(function () { return merged; });
    });
  };

  // ───────── 全局对象 ─────────
  window.TavernHelper = TavernHelper;
  window.TH = TavernHelper;
  window.tavern_events = tavern_events;
  window.iframe_events = {};
  window.getVariables = TavernHelper.getVariables;
  window.setVariables = TavernHelper.setVariables;
  window.substitudeMacros = TavernHelper.substitudeMacros;

  window.toastr = {
    info: function (text) { post({ kind: 'toast', level: 'info', text: String(text) }); },
    success: function (text) { post({ kind: 'toast', level: 'success', text: String(text) }); },
    warning: function (text) { post({ kind: 'toast', level: 'warning', text: String(text) }); },
    error: function (text) { post({ kind: 'toast', level: 'error', text: String(text) }); }
  };

  // jQuery / SillyTavern —— 现在提供**真上下文**（镜像由宿主推送，见 context 消息）
  //
  // getContext() 在酒馆里是同步的，而 postMessage 是异步的，所以只能在沙箱里维护一份
  // 镜像：宿主每次对话/角色/请求头变化就推一次快照，脚本读的是这份快照。
  // 代价是「刚写入就立刻读」可能读到上一次的值，这也正是酒馆里 debounce 的语义。
  var ctx = {
    chat: [],
    characters: [],
    characterId: 0,
    name1: 'User',
    name2: 'Character',
    chatMetadata: {},
    extensionSettings: {},
    preset: {},
    requestHeaders: {}
  };

  function buildContext() {
    return {
      chat: ctx.chat,
      characters: ctx.characters,
      characterId: ctx.characterId,
      name1: ctx.name1,
      name2: ctx.name2,
      chatMetadata: ctx.chatMetadata,
      extensionSettings: ctx.extensionSettings,
      preset: ctx.preset,
      getRequestHeaders: function () { return Object.assign({}, ctx.requestHeaders); },
      getCharacters: function () { return ctx.characters; },
      // 事件总线和 TavernHelper.eventOn 是同一个：酒馆里这两条路本来就指向同一个 EventSource，
      // 插件两种写法都有（新版走 getContext().eventSource，老版走 TavernHelper），必须都通。
      eventSource: {
        on: function (name, fn) { TavernHelper.eventOn(name, fn); },
        once: function (name, fn) { TavernHelper.eventOnce(name, fn); },
        off: function (name, fn) { TavernHelper.eventOff(name, fn); },
        removeListener: function (name, fn) { TavernHelper.eventOff(name, fn); },
        emit: function (name, payload) { emitLocal(name, payload); },
        addListener: function (name, fn) { TavernHelper.eventOn(name, fn); }
      },
      eventTypes: tavern_events,
      // 斜杠命令：本项目没有，给一个不报错的空壳，避免脚本在初始化阶段整段崩掉
      SlashCommandParser: { addCommand: function () {}, addCommandObject: function () {}, commands: {} },
      SlashCommand: { fromProps: function (p) { return p || {}; }, parser: { addCommand: function () {} } },
      SlashCommandArgument: { fromProps: function (p) { return p || {}; } },
      substituteParams: function (s) { return s; },
      renderExtensionTemplateAsync: function () { return Promise.resolve(''); },
      // 脚本改完 extension_settings 会调它；不落盘的话下次启动配置就没了
      saveSettingsDebounced: function () {
        try { post({ kind: 'extensionSettings', data: ctx.extensionSettings }); } catch (e) {}
      },
      saveSettings: function () {
        try { post({ kind: 'extensionSettings', data: ctx.extensionSettings }); } catch (e) {}
      },
      debounce: function (fn) { return fn; }
    };
  }

  window.SillyTavern = {
    getContext: buildContext,
    getContextSafe: buildContext,
    libs: {},
    chat: [],
    characters: []
  };
  window.getRequestHeaders = function () { return Object.assign({}, ctx.requestHeaders); };
  window.getContext = buildContext;

  // ───────── 把酒馆全局镜像到宿主窗口 ─────────
  //
  // 酒馆脚本普遍写成 window.parent.SillyTavern.getContext() / window.top.TavernHelper，
  // 因为酒馆助手本身就跑在同源 iframe 里，父窗口就是酒馆本体。
  // 本项目沙箱已放开 allow-same-origin，这里把同一套对象挂到父窗口，
  // 让 parentWin.SillyTavern.getContext() 能拿到真数据，而不是静默跳过。
  try {
    var hostWin = (window.parent && window.parent !== window) ? window.parent : null;
    if (hostWin) {
      hostWin.SillyTavern = window.SillyTavern;
      hostWin.TavernHelper = TavernHelper;
      hostWin.TH = TavernHelper;
      hostWin.tavern_events = tavern_events;
      hostWin.getContext = buildContext;
      hostWin.getRequestHeaders = window.getRequestHeaders;
      if (!hostWin.toastr) hostWin.toastr = window.toastr;
    }
  } catch (e) {
    // 父窗口不可写（极端情况下被沙箱策略挡住）时不影响沙箱内脚本自身运行
  }

  // ───────── 补全端点：让插件的 fetch 补丁有东西可拦 ─────────
  //
  // 插件只会拦 /api/backends/*/generate。我们把自己的一次生成伪造成这个 URL 交给它，
  // 等它改写完 body，再通过 rpcStream 把 body 送回宿主，由宿主发真实请求。
  // 上游 SSE 会一条条流回这里的 ReadableStream，插件就能像在酒馆里一样拆流处理。
  var ST_GEN_RX = /\/api\/backends\/(chat|text)-completions\/generate/;
  var rawFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  var streamSeq = 1000000;

  /** 建立一条「宿主回灌」的 SSE 流；返回 Response 与三个控制函数 */
  function openBridgeStream(id) {
    var controllerRef = null;
    var closed = false;
    var stream = new ReadableStream({
      start: function (c) { controllerRef = c; },
      cancel: function () { closed = true; }
    });
    var enc = new TextEncoder();
    return {
      response: new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
      }),
      push: function (text) {
        if (closed || !controllerRef || !text) return;
        try { controllerRef.enqueue(enc.encode(text)); } catch (e) { closed = true; }
      },
      end: function () {
        if (closed || !controllerRef) return;
        closed = true;
        try { controllerRef.close(); } catch (e) {}
      },
      fail: function (message) {
        if (closed || !controllerRef) return;
        closed = true;
        try { controllerRef.error(new Error(message)); } catch (e) {}
      }
    };
  }

  var bridgeStreams = Object.create(null);

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (ST_GEN_RX.test(String(url))) {
      var id = ++streamSeq;
      var s = openBridgeStream(id);
      bridgeStreams[id] = s;
      var body = '';
      try {
        body = init && init.body ? (typeof init.body === 'string' ? init.body : JSON.stringify(init.body)) : '';
      } catch (e) { body = ''; }
      post({ kind: 'rpcStream', id: id, method: 'net.generate', args: [body] });
      return Promise.resolve(s.response);
    }
    // 其它地址一律不放行：脚本没有权限访问任意网络
    if (rawFetch && /^(data:|blob:)/.test(String(url))) return rawFetch(input, init);
    return Promise.reject(new Error('脚本宿主的 fetch 只支持酒馆补全端点（/api/backends/.../generate）'));
  };

  // ───────── 用「已被插件 patch 的 fetch」跑一次请求 ─────────
  function runPluginFetch(streamId, url, init) {
    var resRef = null;
    Promise.resolve()
      .then(function () { return window.fetch(url, init); })
      .then(function (res) {
        resRef = res;
        var pairs = [];
        try {
          if (res.headers && res.headers.forEach) {
            res.headers.forEach(function (v, k) { pairs.push([k, v]); });
          }
        } catch (e) {}
        post({ kind: 'pluginFetchHeaders', streamId: streamId, status: res.status || 200, headers: pairs });
        if (!res.body || typeof res.body.getReader !== 'function') {
          return Promise.resolve(res.text ? res.text() : '').then(function (t) {
            if (t) post({ kind: 'pluginFetchChunk', streamId: streamId, text: t });
          });
        }
        var reader = res.body.getReader();
        var dec = new TextDecoder();
        function pump() {
          return reader.read().then(function (r) {
            if (r.done) return;
            if (r.value) {
              var text = dec.decode(r.value, { stream: true });
              if (text) post({ kind: 'pluginFetchChunk', streamId: streamId, text: text });
            }
            return pump();
          });
        }
        return pump();
      })
      .then(function () { post({ kind: 'pluginFetchEnd', streamId: streamId }); })
      .catch(function (e) {
        post({ kind: 'pluginFetchError', streamId: streamId, error: String((e && e.message) || e) });
      });
  }

  // ───────── console 转发 ─────────
  ['log', 'warn', 'error'].forEach(function (level) {
    var original = console[level];
    console[level] = function () {
      try {
        var args = Array.prototype.slice.call(arguments).map(function (a) {
          if (typeof a === 'string') return a;
          try { return JSON.stringify(a); } catch (e) { return String(a); }
        });
        post({ kind: 'log', level: level, args: args });
      } catch (e) {}
      if (original) original.apply(console, arguments);
    };
  });

  window.addEventListener('error', function (ev) {
    post({ kind: 'error', message: String(ev.message || 'unknown error'), stack: String(ev.error && ev.error.stack || '') });
  });
  window.addEventListener('unhandledrejection', function (ev) {
    post({ kind: 'error', message: '未处理的 Promise 拒绝：' + String(ev.reason) });
  });

  // ───────── 接收宿主指令 ─────────
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.__mark !== MARK) return;

    if (d.kind === 'rpcResult') {
      var p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      if (d.ok) p.resolve(d.result);
      else p.reject(new Error(d.error || '宿主 API 调用失败'));
      return;
    }

    // 流式 RPC 的回灌：上游 SSE 片段
    if (d.kind === 'rpcChunk') {
      var bs = bridgeStreams[d.id];
      if (bs) bs.push(d.text);
      return;
    }
    if (d.kind === 'rpcEnd') {
      var be = bridgeStreams[d.id];
      if (be) { be.end(); delete bridgeStreams[d.id]; }
      return;
    }
    if (d.kind === 'rpcFail') {
      var bf = bridgeStreams[d.id];
      if (bf) { bf.fail(d.error || '上游请求失败'); delete bridgeStreams[d.id]; }
      return;
    }

    // 上下文镜像更新
    if (d.kind === 'context') {
      var payload = d.payload || {};
      ctx.chat = payload.chat || [];
      ctx.characters = payload.characters || [];
      ctx.characterId = typeof payload.characterId === 'number' ? payload.characterId : 0;
      ctx.name1 = payload.name1 || 'User';
      ctx.name2 = payload.name2 || 'Character';
      ctx.chatMetadata = payload.chatMetadata || {};
      ctx.extensionSettings = payload.extensionSettings || {};
      ctx.preset = payload.preset || {};
      ctx.requestHeaders = payload.requestHeaders || {};
      window.SillyTavern.chat = ctx.chat;
      window.SillyTavern.characters = ctx.characters;
      return;
    }

    // 宿主请求「用插件 patch 过的 fetch 发一次请求」
    if (d.kind === 'pluginFetchRun') {
      runPluginFetch(d.streamId, d.url, d.init || {});
      return;
    }

    if (d.kind === 'event') {
      emitLocal(d.name, d.payload);
      return;
    }

    if (d.kind === 'run') {
      post({ kind: 'runStart', id: d.id });
      try {
        // 顶层 await 无法在 Function 里用，包一层 async IIFE
        var fn = new Function('"use strict"; return (async function(){\n' + d.code + '\n})();');
        Promise.resolve(fn())
          .then(function () { post({ kind: 'done', id: d.id }); })
          .catch(function (e) {
            post({ kind: 'error', message: String(e && e.message || e), stack: String(e && e.stack || '') });
            post({ kind: 'done', id: d.id });
          });
      } catch (e) {
        post({ kind: 'error', message: String(e && e.message || e), stack: String(e && e.stack || '') });
        post({ kind: 'done', id: d.id });
      }
      return;
    }

    if (d.kind === 'dispose') {
      disposed = true;
      handlers = Object.create(null);
    }
  });

  post({ kind: 'ready' });
  // 就绪后立刻要一份上下文镜像，否则脚本初始化时 getContext() 读到的是空数组
  post({ kind: 'contextRequest' });
})();
`;

/** 沙箱文档骨架：除了垫片什么都没有，保证「拿不到主应用任何东西」 */
export function buildSandboxDocument(shim: string = SHIM_SOURCE): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>script sandbox</title></head>
<body><script>${shim}<\/script></body></html>`;
}

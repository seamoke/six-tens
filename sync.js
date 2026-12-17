// 把打卡记录同步到使用者自己的 GitHub 私有仓库，每年一个文件（2026.json）。
// 每一项都带修改时间，两台设备都改过时，以后改的为准。
window.createSync = function (o) {
  "use strict";
  var API = "https://api.github.com", CKEY = "six-tens-sync", MKEY = "six-tens-meta";
  var DAY = /^\d{4}-\d\d-\d\d$/, FILE = /^(\d{4})\.json$/;
  var cfg = read(CKEY), busy = false, again = false, timer = 0;

  function read(k) { try { return JSON.parse(localStorage.getItem(k)) || null; } catch (e) { return null; } }
  function meta() { var m = read(MKEY) || {}; return { mods: m.mods || {}, shas: m.shas || {}, dirty: m.dirty || {} }; }
  function setMeta(m) { localStorage.setItem(MKEY, JSON.stringify(m)); }
  function fail(msg) { var e = new Error(msg); e.shown = true; return e; }

  // 本机刚改了某天的某几项
  function touch(day, ids) {
    var m = meta(), t = m.mods[day] = m.mods[day] || {};
    ids.forEach(function (id) { t[id] = Math.max(Date.now(), (t[id] || 0) + 1); });
    m.dirty[day.slice(0, 4)] = 1; setMeta(m);
    schedule(1500);
  }
  // 某一年的内容，键排好序，便于比较
  function yearDoc(year) {
    var all = o.load(), mods = meta().mods, out = { app: "six-tens", days: {}, mods: {} };
    Object.keys(all).sort().forEach(function (k) {
      if (k.slice(0, 4) !== year || !DAY.test(k)) return;
      o.ids.forEach(function (id) {
        var t = mods[k] && mods[k][id];
        if (all[k][id] === true || t) (out.days[k] = out.days[k] || {})[id] = all[k][id] === true;
        if (t) (out.mods[k] = out.mods[k] || {})[id] = t;
      });
    });
    return JSON.stringify(out);
  }
  // 把云端的一年合并进本机；本机有云端没有的内容时返回 true
  function merge(year, text) {
    var r; try { r = JSON.parse(text); } catch (e) { r = null; }
    if (!r || r.app !== "six-tens" || !r.days) throw fail("云端文件 " + year + ".json 内容不对，已停止同步，本机记录不受影响。");
    var all = o.load(), m = meta(), rm = r.mods || {};
    Object.keys(r.days).forEach(function (k) {
      if (!DAY.test(k) || k.slice(0, 4) !== year || !r.days[k]) return;
      o.ids.forEach(function (id) {
        if (typeof r.days[k][id] !== "boolean") return;
        var rv = r.days[k][id], rt = Number(rm[k] && rm[k][id]) || 0;
        var lv = !!(all[k] && all[k][id] === true), lt = (m.mods[k] && m.mods[k][id]) || 0;
        if (rt > lt || (rt === lt && rv && !lv)) {
          all[k] = Object.assign({}, all[k]); all[k][id] = rv;
          if (rt) (m.mods[k] = m.mods[k] || {})[id] = rt;
        }
      });
    });
    o.save(all); setMeta(m); o.changed();
    return yearDoc(year) !== text;
  }

  async function call(c, path, opt) {
    var res;
    try {
      res = await fetch(API + "/repos/" + c.repo + path, Object.assign({ cache: "no-store", headers: {
        Authorization: "Bearer " + c.token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"
      } }, opt));
    } catch (e) { var x = fail("没有网络，联网后会自动补传。"); x.offline = true; throw x; }
    if (res.status === 401) throw fail("令牌不对或已过期，请重新生成并填入。");
    if (res.status === 403 || res.status === 429) {
      if (res.headers.get("x-ratelimit-remaining") === "0" || res.status === 429) throw fail("请求太频繁，稍后会自动再试。");
      throw fail("令牌没有写入权限。生成时 Contents 要选 Read and write。");
    }
    if (res.status >= 500) throw fail("GitHub 暂时出错，稍后会自动再试。");
    return res;
  }
  async function check(c) {
    var res = await call(c, "");
    if (!res.ok) throw fail("找不到仓库 " + c.repo + "，或令牌没有选中它。");
    if ((await res.json()).private !== true) throw fail("仓库 " + c.repo + " 是公开的，别人会看到你的记录。请先改成私有。");
  }
  async function pass(c) {
    var res = await call(c, "/contents/"), remote = {};
    if (res.ok) (await res.json()).forEach(function (f) { var y = FILE.exec(f.name); if (y) remote[y[1]] = f.sha; });
    else if (res.status !== 404) throw fail("读取云端失败，稍后会自动再试。");
    var m = meta(), years = {};
    Object.keys(remote).forEach(function (y) { if (m.shas[y] !== remote[y]) years[y] = 1; });
    Object.keys(m.dirty).forEach(function (y) { years[y] = 1; });
    for (var y of Object.keys(years).sort()) {
      var sha = remote[y];
      if (sha && meta().shas[y] !== sha) {
        res = await call(c, "/contents/" + y + ".json");
        if (!res.ok) return false;
        var file = await res.json();
        var ahead = merge(y, atob(String(file.content).replace(/\s/g, "")));
        sha = file.sha;
        m = meta(); m.shas[y] = sha; if (ahead) m.dirty[y] = 1; else delete m.dirty[y]; setMeta(m);
      }
      if (!meta().dirty[y]) continue;
      var body = yearDoc(y), req = { message: "更新 " + y + " 年记录", content: btoa(body) };
      if (sha) req.sha = sha;
      res = await call(c, "/contents/" + y + ".json", { method: "PUT", body: JSON.stringify(req) });
      if (res.status === 409 || res.status === 422) return false; // 另一台设备刚写过，重新合并
      if (!res.ok) throw fail("找不到仓库，或令牌没有写入权限。");
      var saved = await res.json();
      m = meta(); m.shas[y] = saved.content.sha; if (yearDoc(y) === body) delete m.dirty[y]; setMeta(m);
    }
    return true;
  }
  async function full(c) {
    for (var i = 0; i < 4; i++) {
      if (await pass(c)) return;
      await new Promise(function (r) { setTimeout(r, 300 + Math.random() * 500); });
    }
    throw fail("云端正忙，稍后会自动再试。");
  }
  async function sync() {
    if (!cfg) return;
    if (busy) { again = true; return; }
    busy = true; clearTimeout(timer); o.status("busy");
    var ok = false;
    try { await full(cfg); ok = true; o.status("ok"); }
    catch (e) { o.status(e.offline ? "offline" : "error", e.shown ? e.message : "同步出错：" + e.message); }
    busy = false;
    if (again) { again = false; schedule(300); }
    else if (!ok) schedule(60000);
    else if (Object.keys(meta().dirty).length) schedule(1500);
  }
  function schedule(ms) { if (!cfg) return; clearTimeout(timer); timer = setTimeout(sync, ms); }

  async function connect(repo, token) {
    if (busy) throw fail("正在同步，请稍等。");
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw fail("仓库要写成“用户名/仓库名”。");
    if (!token) throw fail("请填入令牌。");
    var c = { repo: repo, token: token }, m;
    busy = true; o.status("busy");
    try {
      await check(c);
      m = meta(); m.shas = {}; m.dirty = {};
      Object.keys(o.load()).forEach(function (k) { if (DAY.test(k)) m.dirty[k.slice(0, 4)] = 1; });
      m.dirty[String(new Date().getFullYear())] = 1; // 顺便确认能写入
      setMeta(m);
      await full(c);
      localStorage.setItem(CKEY, JSON.stringify(c)); cfg = c; o.status("ok"); schedule(1500);
    } catch (e) { o.status(cfg ? "ok" : "off"); throw e.shown ? e : fail("开启失败：" + e.message); }
    finally { busy = false; }
  }
  function disconnect() { clearTimeout(timer); cfg = null; localStorage.removeItem(CKEY); o.status("off"); }

  window.addEventListener("online", sync);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden || Object.keys(meta().dirty).length) sync();
  });
  o.status(cfg ? "busy" : "off");
  sync();
  return { touch: touch, sync: sync, connect: connect, disconnect: disconnect, repo: function () { return cfg && cfg.repo; } };
};

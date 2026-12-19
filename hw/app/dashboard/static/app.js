"use strict";
var $ = function (id) { return document.getElementById(id); };
var state = null, fetchedAt = 0, fetchFailed = 0, lastKey = {};
function esc(s) { return String(s == null ? "-" : s).replace(/[&<>"]/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]; }); }
function p2(n) { return n < 10 ? "0" + n : "" + n; }
function dur(s) {
  if (s == null || !isFinite(s) || s < 0) return "-";
  s = Math.floor(s); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return h ? h + "h " + p2(m) + "m " + p2(s % 60) + "s" : m + "m " + p2(s % 60) + "s";
}
function setHTML(id, html) { if (lastKey[id] !== html) { lastKey[id] = html; $(id).innerHTML = html; } }
function utcMs(s) { var t = s ? Date.parse(s) : NaN; return isNaN(t) ? null : t; }

function tickClock() {
  var d = new Date();
  $("clock").textContent = p2(d.getUTCHours()) + ":" + p2(d.getUTCMinutes()) + ":" + p2(d.getUTCSeconds());
  $("date").textContent = d.getUTCFullYear() + "-" + p2(d.getUTCMonth() + 1) + "-" + p2(d.getUTCDate());
  var stale = !state || fetchFailed >= 2 || state.stale || (Date.now() - fetchedAt > 15000) ||
    (state.collected_ts && (Date.now() / 1000 - state.collected_ts > 15));
  var b = $("stale");
  if (stale) {
    var why = !state ? "no state yet" : fetchFailed >= 2 ? "collector unreachable" :
      state.stale ? "probe failing: " + (state.last_error || "?") :
      "last data " + Math.round(Date.now() / 1000 - (state.collected_ts || 0)) + "s old";
    b.textContent = "STALE (>15s) - " + String(why).slice(0, 120);
  }
  b.hidden = !stale;
}

function bar(pct, color) { pct = Math.max(0, Math.min(100, pct || 0)); return '<div class="bar"><i style="width:' + pct + "%;background:" + color + '"></i></div>'; }

function renderHead(s) {
  $("label").textContent = s.label || s.tag || "-";
  $("nonce").textContent = s.nonce || "-";
  var ph = s.phase || "-"; var el = $("phase");
  el.textContent = ph; el.className = "phase p-" + (/^(setup|train|eval|serve|load|failover|teardown)$/.test(ph) ? ph : "none");
  $("sha").textContent = s.evidence_sha || "-";
}

function renderMachine(s) {
  var m = s.machine || {};
  if (!$("p1body").querySelector("img.panelimg") && lastKey.p1 !== "card") { /* keep */ }
  var up = m.uptime_s != null ? dur(m.uptime_s + (Date.now() - fetchedAt) / 1000) : "-";
  var rows = [["App", m.app || m.source], ["Sandbox", m.sandbox_id || m.sandbox], ["Host", m.hostname], ["GPU", m.gpu],
    ["Uptime", up], ["Price / h (est.)", m.price_per_hour_est != null ? "$" + Number(m.price_per_hour_est).toFixed(2) : "-"],
    ["Label", s.label]];
  setHTML("p1card", '<div class="card">' + rows.map(function (r) { return "<div><span>" + esc(r[0]) + "</span><span>" + esc(r[1]) + "</span></div>"; }).join("") + "</div>");
}

function renderGpu(s) {
  var g = s.gpus;
  if (!g || !g.length) { setHTML("p2body", '<div class="wait">waiting for nvidia-smi...</div>'); return; }
  setHTML("p2body", g.map(function (x) {
    var mp = x.mem_total ? 100 * x.mem_used / x.mem_total : 0;
    return '<div class="gpu"><div class="n">GPU ' + esc(x.index) + " &middot; " + esc(x.name) + "</div>" +
      '<div class="row"><span class="k">Util</span>' + bar(x.util, "#22c55e") + '<span class="v">' + esc(x.util) + " %</span></div>" +
      '<div class="row"><span class="k">Mem</span>' + bar(mp, "#38bdf8") + '<span class="v">' + esc(x.mem_used) + " / " + esc(x.mem_total) + " MiB</span></div></div>";
  }).join(""));
}

function renderEval(s) {
  var ev = s.eval || {}, tr = s.train || [], html = "";
  var anyLater = (ev.baseline && ev.baseline.done != null) || (ev.predictions && ev.predictions.done != null);
  if (s.phase === "train" || !anyLater) {
    var last = tr.length ? tr[tr.length - 1] : null, since = utcMs(s.phase_since_utc);
    var shown = s.phase === "train" && since ? dur((Date.now() - since) / 1000) : "-";
    html += '<div class="trainbox"><span>Train: epoch <b>' + (last ? esc(last.epoch) : "-") + "</b> step <b>" + (last ? esc(last.step) : "-") +
      "</b>" + (last ? " loss <b>" + esc(last.train_loss) + "</b>" : "") + "</span><span>elapsed <b>" + shown + "</b></span></div>";
  }
  [["Validation", ev.val], ["Baseline", ev.baseline], ["Trained", ev.predictions]].forEach(function (p) {
    var e = p[1] || {}, tot = e.total || 0, done = e.done, has = done != null;
    var pct = has && tot ? 100 * done / tot : 0;
    var up = e.per_upstream ? Object.keys(e.per_upstream).sort().map(function (k) { return esc(k) + ":" + esc(e.per_upstream[k]); }).join("  ") : "-";
    html += '<div class="ev"><div class="n"><span>' + p[0] + (e.partial ? " (partial)" : "") + "</span><em>" + (has ? done : "-") + " / " + (tot || "-") + (has ? " (" + pct.toFixed(0) + "%)" : "") + "</em></div>" +
      bar(pct, e.partial ? "#fbbf24" : "#a78bfa") +
      '<div class="m">errors <span class="' + (e.errors ? "err" : "ok") + '">' + (has ? e.errors : "-") + "</span> &middot; upstream " + up + "</div></div>";
  });
  setHTML("p4body", html);
}

function drawChart(s) {
  var c = $("chart"), x = c.getContext("2d"), W = c.width, H = c.height;
  x.fillStyle = "#0f151d"; x.fillRect(0, 0, W, H);
  var tr = (s.train || []).filter(function (r) { return r.train_loss != null; }), va = (s.val || []).filter(function (r) { return r.val_loss != null; });
  var L = 54, R = 58, T = 24, B = 26, pw = W - L - R, ph = H - T - B;
  var maxStep = 1;
  tr.concat(va).forEach(function (r) { if (r.step > maxStep) maxStep = r.step; });
  var ys = tr.map(function (r) { return r.train_loss; }).concat(va.map(function (r) { return r.val_loss; }));
  var lo = ys.length ? Math.min.apply(null, ys) : 0, hi = ys.length ? Math.max.apply(null, ys) : 1;
  if (hi - lo < 1e-6) { hi += 1; lo = Math.max(0, lo - 1); } var pad = (hi - lo) * 0.08; lo = Math.max(0, lo - pad); hi += pad;
  var vm = va.filter(function (r) { return r.val_metric != null; }).map(function (r) { return r.val_metric; });
  var mlo = vm.length ? Math.min.apply(null, vm) : 0, mhi = vm.length ? Math.max.apply(null, vm) : 1;
  if (mhi - mlo < 1e-6) { mhi = mlo + 1; } var mp = (mhi - mlo) * 0.1; mlo -= mp; mhi += mp;
  var X = function (st) { return L + pw * st / maxStep; }, Y = function (v) { return T + ph * (1 - (v - lo) / (hi - lo)); }, Y2 = function (v) { return T + ph * (1 - (v - mlo) / (mhi - mlo)); };
  x.font = "12px 'DejaVu Sans',Arial"; x.lineWidth = 1;
  for (var i = 0; i <= 4; i++) {
    var yy = T + ph * i / 4; x.strokeStyle = "#26354a"; x.beginPath(); x.moveTo(L, yy); x.lineTo(L + pw, yy); x.stroke();
    x.fillStyle = "#cbd5e1"; x.textAlign = "right"; x.fillText((hi - (hi - lo) * i / 4).toFixed(2), L - 5, yy + 4);
    if (vm.length) { x.fillStyle = "#4ade80"; x.textAlign = "left"; x.fillText((mhi - (mhi - mlo) * i / 4).toFixed(2), L + pw + 5, yy + 4); }
  }
  x.fillStyle = "#cbd5e1"; x.textAlign = "center";
  for (i = 0; i <= 4; i++) x.fillText(Math.round(maxStep * i / 4), L + pw * i / 4, H - 9);
  function line(pts, col, fx, fy, w) {
    if (!pts.length) return; x.strokeStyle = col; x.lineWidth = w; x.beginPath();
    pts.forEach(function (r, k) { k ? x.lineTo(fx(r), fy(r)) : x.moveTo(fx(r), fy(r)); }); x.stroke();
  }
  line(tr, "#fbbf24", function (r) { return X(r.step); }, function (r) { return Y(r.train_loss); }, 2);
  line(va, "#38bdf8", function (r) { return X(r.step); }, function (r) { return Y(r.val_loss); }, 2.5);
  va.forEach(function (r) { x.fillStyle = "#38bdf8"; x.beginPath(); x.arc(X(r.step), Y(r.val_loss), 4, 0, 6.3); x.fill(); });
  var vmr = va.filter(function (r) { return r.val_metric != null; });
  line(vmr, "#4ade80", function (r) { return X(r.step); }, function (r) { return Y2(r.val_metric); }, 2.5);
  vmr.forEach(function (r) { x.fillStyle = "#4ade80"; x.fillRect(X(r.step) - 3, Y2(r.val_metric) - 3, 6, 6); });
  x.textAlign = "left"; x.font = "bold 13px 'DejaVu Sans',Arial";
  x.fillStyle = "#fbbf24"; x.fillText("train_loss", L + 6, 14);
  x.fillStyle = "#38bdf8"; x.fillText("val_loss", L + 100, 14);
  x.fillStyle = "#4ade80"; x.fillText("val_metric (right)", L + 180, 14);
  x.strokeStyle = "#33465c"; x.strokeRect(L, T, pw, ph);
  if (!tr.length && !va.length) { x.fillStyle = "#a9b8c8"; x.textAlign = "center"; x.font = "18px 'DejaVu Sans',Arial"; x.fillText("waiting for train-log.csv...", L + pw / 2, T + ph / 2); }
  var last = tr.length ? tr[tr.length - 1] : null, lv = va.length ? va[va.length - 1] : null;
  var ep = lv && last ? Math.max(lv.epoch, last.epoch) : (last ? last.epoch : (lv ? lv.epoch : null));
  $("epochTag").textContent = ep != null ? "epoch " + ep + (last ? " \u00b7 step " + last.step : "") : "";
}

function render() {
  var s = state; if (!s) return;
  renderHead(s); renderMachine(s); renderGpu(s); renderEval(s); drawChart(s);
}

function ensureP1() {
  var b = $("p1body");
  if (!$("p1card")) {
    b.innerHTML = '<img id="p1img" class="panelimg" alt="" hidden><div id="p1card"></div>';
    $("p1img").onload = function () { $("p1img").hidden = false; $("p1card").hidden = true; };
    $("p1img").onerror = function () { $("p1img").hidden = true; $("p1card").hidden = false; };
  }
}
var imgN = 0;
function refreshImg() { ensureP1(); $("p1img").src = "/panel1.jpg?n=" + (++imgN); }

function poll() {
  fetch("/state.json", {cache: "no-store"}).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (j) { state = j; fetchedAt = Date.now(); fetchFailed = 0; render(); })
    .catch(function () { fetchFailed++; })
    .then(function () { tickClock(); });
}
ensureP1(); refreshImg(); poll(); tickClock();
setInterval(poll, 2000); setInterval(tickClock, 1000); setInterval(refreshImg, 4000);

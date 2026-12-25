window.__geoById = window.__geoById || {};

"use strict";
var FIELDS = [
  { key: 'class',    label: 'صفي',    max: 5  },
  { key: 'home',     label: 'منزلي',  max: 5  },
  { key: 'assess',   label: 'تقييمات',  max: 10 },
  { key: 'behavior', label: 'سلوك ومواظبة',   max: 5  }
];
var WMAX = 25;
var lastPrep = { w: 0, h: 0, lowRes: false };
var LS_KEY = 'sm.ocr.v1';
var state = { rows: [], edited: {}, week: 0, arabicHint: false, lowRes: false, kp: null, scriptMode: 'auto', handMode: false };
var DIGIT_TH = 0.80;
/* الفورم معروف: صفوف متساوية البُعد. لو الخطوط ما اتلقطتش، نقدّر بُعد الصف من قمم الحبر
   ونركّب متتابعة حسابية، بدل ما نرجّع صف واحد أو ثمانية صفوف عشوائية. */
/* شبكة الصفوف من خطوة واحدة وأصل واحد: ارتفاع الصف بالارتباط الذاتي */
function pitchGrid(dark, h) {
  var y, m = 0;
  for (y = 0; y < h; y++) m += dark[y];
  m /= h;
  if (m <= 0.001) return null;
  var p = new Float64Array(h);
  for (y = 0; y < h; y++) p[y] = dark[y] - m;
  var minLag = 6, maxLag = Math.min(Math.floor(h / 3), 200);
  if (maxLag <= minLag + 4) return null;
  var ac = new Float64Array(maxLag + 2), gmax = 0;
  for (var lag = minLag; lag <= maxLag; lag++) {
    var acc = 0;
    for (y = 0; y + lag < h; y++) acc += p[y] * p[y + lag];
    ac[lag] = acc / (h - lag);
    if (ac[lag] > gmax) gmax = ac[lag];
  }
  if (gmax <= 0) return null;
  var pitch = 0;
  for (lag = minLag + 1; lag < maxLag; lag++) {
    if (ac[lag] > ac[lag - 1] && ac[lag] >= ac[lag + 1] && ac[lag] >= 0.5 * gmax) { pitch = lag; break; }
  }
  if (!pitch || pitch < 8) return null;
  var groups = [], run = [];
  for (y = 0; y < h; y++) {
    if (dark[y] > 0.55) run.push(y);
    else if (run.length) { groups.push(run[Math.floor(run.length / 2)]); run = []; }
  }
  if (run.length) groups.push(run[Math.floor(run.length / 2)]);
  var origin = -1, bottom = -1;
  if (groups.length >= 4) {
    var gaps = [];
    for (var gi = 1; gi < groups.length; gi++) gaps.push(groups[gi] - groups[gi - 1]);
    gaps.sort(function (a, b) { return a - b; });
    var medGap = gaps[Math.floor(gaps.length / 2)];
    if (medGap > 0 && Math.abs(medGap - pitch) > 0.35 * pitch) return null;
    origin = groups[0]; bottom = groups[groups.length - 1];
  } else {
    var thr0 = 0;
    for (y = 0; y < h; y++) if (dark[y] > thr0) thr0 = dark[y];
    for (y = 0; y < h; y++) if (dark[y] > 0.6 * thr0) { origin = y; break; }
    bottom = h - 1;
  }
  if (origin < 0) return null;
  var span = bottom - origin;
  if (span < pitch * 6) return null;
  var n = Math.round(span / pitch);
  if (n < 8 || n > 60) return null;
  if (Math.abs(span / pitch - n) > 0.45) return null;
  var out = [];
  for (var k = 0; k < n; k++) {
    var y0 = Math.round(origin + k * pitch) + 2;
    var y1 = Math.round(origin + (k + 1) * pitch) - 2;
    if (y1 - y0 > 6 && y1 < h) out.push({ y0: y0, y1: y1 });
  }
  return out.length >= 8 ? out : null;
}
function fitRowGrid(dark, h) {
  var y, sm = new Array(h);
  for (y = 0; y < h; y++) {
    var a = dark[Math.max(0, y - 2)], b = dark[y], c = dark[Math.min(h - 1, y + 2)];
    sm[y] = (a + b + c) / 3;
  }
  var cp = sm.slice().sort(function (p, q) { return p - q; });
  var med = cp[Math.floor(cp.length / 2)] || 0, mx = cp[cp.length - 1] || 0;
  if (mx <= 0.02) return null;
  var thr = med + 0.22 * (mx - med);
  var peaks = [];
  for (y = 1; y < h - 1; y++) {
    if (sm[y] >= sm[y - 1] && sm[y] >= sm[y + 1] && sm[y] > thr) {
      if (peaks.length && y - peaks[peaks.length - 1] < 4) {
        if (sm[y] > sm[peaks[peaks.length - 1]]) peaks[peaks.length - 1] = y;
      } else peaks.push(y);
    }
  }
  if (peaks.length < 4) return null;
  var diffs = [];
  for (var i = 1; i < peaks.length; i++) {
    var d = peaks[i] - peaks[i - 1];
    if (d >= 8 && d <= 140) diffs.push(d);
  }
  if (diffs.length < 3) return null;
  diffs.sort(function (p, q) { return p - q; });
  var pitch = diffs[Math.floor(diffs.length / 2)];
  if (!pitch || pitch < 8) return null;
  var top = peaks[0], bot = peaks[peaks.length - 1];
  var span = bot - top, n = Math.round(span / pitch);
  if (n < 4 || n > 90) return null;
  if (Math.abs(span / pitch - n) > 0.35) return null;
  var out = [];
  for (var k = 0; k < n; k++) {
    var y0 = Math.round(top + k * pitch) + 2;
    var y1 = Math.round(top + (k + 1) * pitch) - 2;
    if (y1 - y0 > 6) out.push({ y0: y0, y1: y1 });
  }
  return out.length >= 4 ? out : null;
}
          // حد ثقة موديل الأرقام: أقل من كده الخانة تبقى «؟» (اتعاير على كشف مصوّر: ٠.٩٠ قرا ٣٥/٥٠ فيهم واحد غلط، ٠.٩٣ قرا ٣٠/٥٠ كلهم صح)
var MODE_KEY = 'sm.mode.v1';
var NAMES_KEY = 'sm.names.v1';
function loadNames() {
  try { var raw = localStorage.getItem(NAMES_KEY); var a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function $(s, r) { return (r || document).querySelector(s); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
function toast(msg, ms) {
  var el = $('#err');
  el.hidden = false;
  el.textContent = msg;
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { el.hidden = true; }, ms || 5000);
}
function showNote(msg) {
  var el = $('#err');
  if (!el) return;
  el.className = 'err ok';
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(window.__noteT);
  window.__noteT = setTimeout(function () { el.hidden = true; el.className = 'err'; }, 9000);
}
function showError(msg, cam) {
  var el = $('#err');
  el.className = 'err';
  el.hidden = false;
  el.textContent = msg;
  clearTimeout(window.__noteT);
  if (cam) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'up'; b.style.marginTop = '10px';
    b.textContent = 'صوّري بالكاميرا دلوقتي';
    b.addEventListener('click', function () { el.hidden = true; openCamera(); });
    el.appendChild(b);
  }
}

/* ---------- الكاميرا: المسار الأساسي ---------- */
var MIN_SRC_W = 1900;                 // عرض الكشف المطلوب لـ26 خانة (≈73 بكسل للخانة)
var camStream = null, camWarnAt = 0;
function camMsg(t) {
  clearTimeout(window.__camMsgT);          // رسالة جديدة بتلغي أي مسح مجدول لرسالة قديمة
  var m = $('#cam-msg'); if (!t) { m.hidden = true; return; }
  m.textContent = t; m.hidden = false;
}
function closeCamera() {
  if (camStream) { try { camStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} }
  camStream = null;
  var v = $('#cam-video');
  try { v.pause(); } catch (e) {}
  v.srcObject = null;
  torchHide();                       // الكشاف بيتقفل مع الكاميرا، والرغبة بتفضل محفوظة للجلسة
  $('#cam-view').hidden = true; camMsg(''); camWarnAt = 0;
}
function openCamera() {
  $('#retry-cam').hidden = true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showNote('المتصفح ده مش بيدعم الكاميرا من جوه الصفحة، هفتح كاميرا الموبايل.');
    setTimeout(function () { $('#file-camera').click(); }, 300);
    return;
  }
  $('#cam-view').hidden = false;
  camMsg('بفتح الكاميرا…');
  navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } }
  }).then(function (st) {
    camStream = st;
    var v = $('#cam-video');
    v.srcObject = st;
    var p = v.play(); if (p && p.catch) p.catch(function () {});
    var tr = st.getVideoTracks()[0], set = (tr && tr.getSettings) ? tr.getSettings() : {};
    torchInit(tr);
    camMsg('الكاميرا جاهزة — ' + (set.width || '?') + '×' + (set.height || '?'));
    window.__camMsgT = setTimeout(function () { if (camStream) camMsg(''); }, 2200);
  }).catch(function (e) {
    var nm = (e && e.name) || 'خطأ';
    closeCamera();
    showNote('مش قادر أفتح الكاميرا من المتصفح (' + nm + ')، هفتح كاميرا الموبايل العادية.');
    setTimeout(function () { $('#file-camera').click(); }, 350);
  });
}

/* ---------- الكشاف (الفلاش) وقت تصوير الكشف ---------- */
var torchWanted = false;             // رغبة المستخدم في الجلسة: بتفضل لو قفلت الكاميرا وفتحتها تاني
function torchBtn() { return $('#cam-torch'); }
function torchPaint(on) {
  var b = torchBtn(); if (!b) return;
  b.classList.toggle('on', !!on);
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  var t = $('#cam-torch-txt');
  if (t) t.textContent = on ? 'كشاف شغال' : 'كشاف';
  else b.textContent = on ? 'كشاف شغال' : 'كشاف';
}
function torchHide() {
  var b = torchBtn(); if (!b) return;
  b.hidden = true; b.classList.remove('on'); b.setAttribute('aria-pressed', 'false');
}
function torchSupported(tr) {
  var caps = null;
  try { caps = (tr && tr.getCapabilities) ? tr.getCapabilities() : null; } catch (e) { caps = null; }
  return !!(caps && caps.torch === true);   // منعرضش زرار ميت
}
function torchApply(tr, on) {
  var p;
  try { p = tr.applyConstraints({ advanced: [{ torch: !!on }] }); } catch (e) { return Promise.resolve(false); }
  if (!p || !p.then) return Promise.resolve(true);
  return p.then(function () { return true; }).catch(function () { return false; });
}
function torchSetLabel(txt) {
  var t = $('#cam-torch-txt');
  if (t) t.textContent = txt; else { var b = torchBtn(); if (b) b.textContent = txt; }
}
function torchInit(tr) {
  var b = torchBtn(); if (!b) return;
  b.hidden = false;                                          // الزرار بيظهر دايمًا في شاشة الكاميرا
  if (!tr || !torchSupported(tr)) {                          // مش مدعوم: زرار معطّل ومكتوب عليه السبب
    b.disabled = true;
    b.classList.remove('on');
    b.classList.add('off');
    b.setAttribute('aria-disabled', 'true');
    b.setAttribute('aria-pressed', 'false');
    torchSetLabel('الكشاف مش مدعوم');
    torchWanted = false;
    return;
  }
  b.disabled = false;
  b.classList.remove('off');
  b.removeAttribute('aria-disabled');
  torchPaint(torchWanted);
  if (torchWanted) torchApply(tr, true);                     // نرجّع الحالة اللي كانت قبل ما تقفل الكاميرا
}
function torchToggle() {
  var tr = (camStream && camStream.getVideoTracks) ? camStream.getVideoTracks()[0] : null;
  var b = torchBtn();
  if (!tr || !b || b.hidden || b.disabled) return;
  var want = !torchWanted;
  torchApply(tr, want).then(function (ok) {
    var set = {};
    try { set = tr.getSettings ? tr.getSettings() : {}; } catch (e) { set = {}; }
    var actual = (typeof set.torch === 'boolean') ? set.torch : want;   // بعض المتصفحات مش بترجّع torch في الإعدادات
    torchWanted = actual;
    torchPaint(actual);
    if (!ok || actual !== want) {
      camMsg('الكشاف مش اتغيّر — جرّبي تاني.');
      window.__camMsgT = setTimeout(function () { if (camStream) camMsg(''); }, 4500);
    } else camMsg('');
  });
}
/* نسبة امتلاء إطار الصورة بورقة الكشف (صندوق الحبر) */
function pageFill(cx, W, H) {
  var sw = 640, sh = Math.max(1, Math.round(H * sw / W));
  var c2 = document.createElement('canvas'); c2.width = sw; c2.height = sh;
  var x2 = c2.getContext('2d'); x2.drawImage(cx.canvas, 0, 0, sw, sh);
  var d = x2.getImageData(0, 0, sw, sh).data;
  var minX = sw, maxX = -1, minY = sh, maxY = -1;
  for (var y = 0; y < sh; y++) for (var x = 0; x < sw; x++) {
    var i = (y * sw + x) * 4;
    var g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (g < 165) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (maxX < 0) return 0;
  return ((maxX - minX) * (maxY - minY)) / (sw * sh);
}
function shootPhoto() {
  var v = $('#cam-video');
  if (!camStream || !v.videoWidth) { camMsg('الكاميرا لسه بتفتح… استني لحظة وصوّري تاني.'); return; }
  var W = v.videoWidth, H = v.videoHeight;
  var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  var cx = cv.getContext('2d'); cx.drawImage(v, 0, 0, W, H);
  var fill = pageFill(cx, W, H);
  if (fill < 0.70) {
    var now = Date.now();
    if (now - camWarnAt > 2500) {
      camWarnAt = now;
      camMsg('الورقة صغيرة جوه الإطار (' + Math.round(fill * 100) + '%). قرّبي الموبايل من الورقة لحد ما تملأ الإطار. لو مش ممكن، اضغطي «صوّري» تاني وهقبلها زي ما هي.');
      return;
    }
  }
  camWarnAt = 0;
  closeCamera();
  cv.toBlob(function (b) {
    if (!b) { showError('تعذّر حفظ الصورة من الكاميرا. جرّبي تاني.'); return; }
    showNote('الصورة اتاخدت (' + W + '×' + H + ').');
    handleFile(new File([b], 'capture.jpg', { type: 'image/jpeg' }));
  }, 'image/jpeg', 0.95);
}

/* ---------- الحساب ---------- */
function weekOf(row, w) { return row.weeks[w] || { values: {}, flag: {} }; }
function valOf(row, w, key) {
  var k = row.id + ':' + w + ':' + key;
  if (state.edited[k] != null) return state.edited[k];
  var v = weekOf(row, w).values[key];
  return (typeof v === 'number') ? v : null;
}
function flagged(row, w, key) {
  if (state.edited[row.id + ':' + w + ':' + key] != null) return false;
  return !!weekOf(row, w).flag[key];
}
function weekTotal(row, w) {
  var sum = 0;
  for (var i = 0; i < FIELDS.length; i++) {
    var v = valOf(row, w, FIELDS[i].key);
    if (v == null) return null;
    sum += v;
  }
  return sum;
}
/* متوسط الشهر بس لما كل أسابيع الكشف كاملة (كل خانة فيها رقم). أي أسبوع فاضي أو ناقص = «—». */
function monthAvg(row) {
  var vals = [];
  for (var w = 0; w < row.weeks.length; w++) {
    var t = weekTotal(row, w);
    if (t == null) return null;
    vals.push(t);
  }
  if (!vals.length) return null;
  return vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
}
function weekCount() {
  var n = 1;
  state.rows.forEach(function (r) { if (r.weeks.length > n) n = r.weeks.length; });
  return n;
}
function colAvg(w, key) {
  var vals = [];
  state.rows.forEach(function (r) {
    var v = valOf(r, w, key);
    if (v != null) vals.push(v);
  });
  return vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : null;
}
/* اللي كتبته بإيدها vs اللي التطبيق حسبه: بنعرض الاتنين والفرق بيبان */
function writtenMismatch(r, w) {
  var wr = (r.writtenWeeks || [])[w];
  if (wr == null) return false;
  var c = weekTotal(r, w);
  if (c == null) return false;
  return Math.abs(wr - c) > 0.6;
}
function monthMismatch(r) {
  if (r.writtenMonth == null) return false;
  var c = monthAvg(r);
  if (c == null) return false;
  return Math.abs(r.writtenMonth - c) > 0.6;
}
function weekAvg(w) {
  var vals = [];
  state.rows.forEach(function (r) { var t = weekTotal(r, w); if (t != null) vals.push(t); });
  return vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : null;
}
function classMonthAvg() {
  var vals = [];
  state.rows.forEach(function (r) { var a = monthAvg(r); if (a != null) vals.push(a); });
  return vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : null;
}
function fmt(n) {
  if (n == null || isNaN(n)) return '—';
  /* مفيش كسور: تقريب لأقرب رقم صحيح، ٢٠٫٢٥ ← ٢٠ و٢٠٫٥ ← ٢١ */
  return String(Math.round(n));
}
function anyFlag() {
  return state.rows.some(function (r) {
    return r.weeks.some(function (w) {
      return FIELDS.some(function (f) { return flagged(r, r.weeks.indexOf(w), f.key); });
    });
  });
}

/* ---------- الرسم ---------- */
/* على كشفها: الأسبوع ١ جنب عمود «رقم» في أقصى الشمال، والأسبوع الأخير جنب المتوسط الشهري. */
function weekLabel(i) {
  var n = 1;
  try { n = weekCount(); } catch (e) {}
  return 'الأسبوع ' + (i + 1);
}
function renderChips() {
  var n = weekCount();
  var el = $('#week-chips');
  if (!el) return;
  el.innerHTML = '';
  for (var i = 0; i < n; i++) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (i === state.week ? ' on' : '');
    b.textContent = weekLabel(i);
    b.setAttribute('data-w', String(i));
    el.appendChild(b);
  }
}
function renderReview() {
  var el = $('#review');
  if (!el) return;
  var msgs = [];
  var flaggedCount = 0, missingNames = 0, reviewRows = 0;
  state.rows.forEach(function (r) {
    if (r.nameMissing) missingNames++;
    if (r.review) reviewRows++;
    r.weeks.forEach(function (wk, wi) {
      FIELDS.forEach(function (f) { if (flagged(r, wi, f.key)) flaggedCount++; });
    });
  });
  if (flaggedCount) msgs.push('فيه ' + flaggedCount + ' خانة رقمها مش مفهوم (عليها «؟») — مش داخلة في أي متوسط.');
  if (missingNames) msgs.push('فيه ' + missingNames + ' اسمًا غير مقروء.');
  if (reviewRows) msgs.push('فيه ' + reviewRows + ' صفًا جميع أرقامه متساوية — يلزم مراجعته.');
  var mmRows = 0;
  state.rows.forEach(function (r) {
    if (monthMismatch(r) || (r.writtenWeeks || []).some(function (v, wi) { return writtenMismatch(r, wi); })) mmRows++;
  });
  if (mmRows) msgs.push('فيه ' + mmRows + ' صفًا المجموع المكتوب فيه مش مطابق للحساب — الاتنين معروضين، راجعي الصف.');
  if (state.tplHint) msgs.push('بعض الأرقام قُرئت بمطابقة الشكل — راجعيها.');
  if (state.zeroHint) msgs.push('بعض الخانات كان شكلها غير واضح فتُركت «؟» بدل تخمين الرقم.');
  if (state.arabicHint) msgs.push('الكشف فيه أرقام عربية (٠١٢٣) والتطبيق لم يقرأها بدقة — يلزم مراجعة الأرقام.');
  if (state.handMode && flaggedCount > 0) msgs.push('الأرقام بخط الإيد قُرئت على جهازك — الخانة اللي عليها «؟» مش متأكد منها، اكتبيها بالنقر عليها.');
  if (state.lowRes && flaggedCount > 0) msgs.push('دقة الصورة منخفضة، وقد لا تُقرأ بعض الأرقام. ارفعي صورة أوضح أو صوّري الورقة بالكاميرا.');
  if (msgs.length) { el.hidden = false; el.innerHTML = '⚠️ ' + msgs.join(' '); }
  else el.hidden = true;
}
function flaggedCells() {
  var out = [];
  var nw = weekCount();
  state.rows.forEach(function (r, ri) {
    for (var w = 0; w < nw; w++) {
      FIELDS.forEach(function (f) {
        if (flagged(r, w, f.key)) {
          out.push({ ri: ri, w: w, key: f.key, label: f.label, name: cleanName(r.name) || ('طالب ' + (ri + 1)) });
        }
      });
    }
  });
  return out;
}
/* ===== خطوة التحويل الظاهرة: من خط الإيد لخط كمبيوتر ===== */
function updateConvCard() {
  var card = $('#conv-card'); if (!card) return;
  var rows = state.rows || [];
  if (!rows.length) { card.hidden = true; return; }
  var nw = weekCount(), total = 0, fl = 0, weeks = 0;
  rows.forEach(function (r) {
    for (var w = 0; w < nw; w++) {
      var wk = weekOf(r, w), any = false;
      FIELDS.forEach(function (f) {
        var v = wk && wk.values ? wk.values[f.key] : null;
        if (flagged(r, w, f.key)) { total++; fl++; any = true; }
        else if (v != null) { total++; any = true; }
      });
      if (any && w + 1 > weeks) weeks = w + 1;
    }
  });
  card.hidden = false;
  var inf = $('#conv-info'); if (inf) inf.textContent = total + ' رقم';
  var line = $('#conv-line');
  if (line) {
    line.innerHTML = 'اتحوّل <b>' + (total - fl) + '</b> رقم من خط اليد لخط كمبيوتر' +
      (weeks > 1 ? (' في ' + weeks + ' أسابيع') : '') + '. ' +
      (fl ? ('و<b>' + fl + '</b> محتاجين تأكيدك — دوس على أي خانة تشوف خط الإيد الأصلي وتصلّحها بضغطة.') :
            'مفيش خانة محتاجة تأكيد.') +
      ' <span style="color:#4a6b64">تقدر تطبع النسخة المطبوعة أو تحفظها PDF من الزرار اللي تحت.</span>';
  }
  var rb = $('#conv-review'); if (rb) rb.hidden = !fl;
}
function buildPrintSheet() {
  var box = $('#print-sheet'); if (!box) return;
  var rows = state.rows || [];
  if (!rows.length) { box.innerHTML = ''; return; }
  var tbl = document.querySelector('#tbl'), avg = document.querySelector('#avg-table');
  var monEl = document.querySelector('#mon-label');
  var mon = monEl && monEl.value ? monEl.value.trim() : '';
  var ds = '';
  try { ds = new Date().toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) {}
  var h = '<div class="ps-head"><h1>كشف التقييمات</h1><div class="ps-meta">' +
    (mon ? esc(mon) + ' · ' : '') + weekLabel(state.week) + (ds ? ' · ' + ds : '') + '</div></div>';
  if (tbl) {
    var t = tbl.cloneNode(true);
    var q = t.querySelectorAll('.qcur');
    for (var i = 0; i < q.length; i++) q[i].classList.remove('qcur');
    h += t.outerHTML;
  }
  var avgCard = document.querySelector('#avg-card');
  if (avg && avgCard && !avgCard.hidden) h += '<h2 class="ps-h2">المتوسطات</h2>' + avg.cloneNode(true).outerHTML;
  h += '<div class="ps-foot">الأرقام دي اتحوّلت من خط اليد لخط كمبيوتر جوه التطبيق على الجهاز. الخانات اللي عليها «؟» لسه محتاجة تأكيد، ومش داخلة في المتوسط.</div>';
  box.innerHTML = h;
}
/* ===== الإدخال اليدوي: نفس شكل الكشف (٥ أسابيع × ٤ خانات + مجموع + متوسط) ===== */
function manCellHTML(ri, w, key) {
  var row = state.rows[ri], v = valOf(row, w, key);
  var isQ = v == null && flagged(row, w, key);
  var cls = 'man-cell' + (v == null ? (isQ ? ' q' : ' e') : '');
  var txt = v == null ? (isQ ? '؟' : '—') : String(v);
  return '<span class="' + cls + '" data-ri="' + ri + '" data-w="' + w + '" data-key="' + key + '">' + txt + '</span>';
}
function renderManual() {
  var thead = $('#man-thead'), tbody = $('#man-tbody');
  if (!thead || !tbody) return;
  var rows = state.rows || [];
  if (!rows.length) { thead.innerHTML = ''; tbody.innerHTML = ''; var i0 = $('#man-info'); if (i0) i0.textContent = 'مفيش كشف'; return; }
  var nw = weekCount();
  var h1 = '<tr><th class="num" rowspan="2">#</th><th class="nm" rowspan="2">الاسم</th>';
  var h2 = '<tr>';
  for (var w = 0; w < nw; w++) {
    h1 += '<th colspan="5">' + weekLabel(w) + '</th>';
    FIELDS.forEach(function (f) { h2 += '<th>' + f.label + '<span style="display:block;font-weight:400;font-size:9px">من ' + f.max + '</span></th>'; });
    h2 += '<th>مجموع<span style="display:block;font-weight:400;font-size:9px">من ٢٥</span></th>';
  }
  h1 += '<th rowspan="2">متوسط الشهر<span style="display:block;font-weight:400;font-size:9px">من ٢٥</span></th></tr>';
  h2 += '</tr>';
  thead.innerHTML = h1 + h2;
  tbody.innerHTML = rows.map(function (r, ri) {
    var cells = '';
    for (var w2 = 0; w2 < nw; w2++) {
      FIELDS.forEach(function (f) { cells += '<td>' + manCellHTML(ri, w2, f.key) + '</td>'; });
      var t = weekTotal(r, w2);
      cells += '<td class="tot">' + (t == null ? '—' : fmt(t)) + '</td>';
    }
    return '<tr><td class="num">' + (ri + 1) + '</td>' +
      '<td class="nm" dir="auto"><bdi>' + esc(cleanName(r.name) || ('طالب ' + (ri + 1))) + '</bdi></td>' + cells +
      '<td class="avg">' + fmt(monthAvg(r)) + '</td></tr>';
  }).join('');
  var inf = $('#man-info');
  if (inf) {
    var miss = 0;
    rows.forEach(function (r, ri) { for (var w3 = 0; w3 < nw; w3++) FIELDS.forEach(function (f) { if (valOf(r, w3, f.key) == null) miss++; }); });
    inf.textContent = rows.length + ' طالب · ' + (miss ? (miss + ' خانة محتاجة إدخال') : 'كل الخانات متملية');
  }
}
function openManual() {
  if (!state.rows || !state.rows.length) { toast('ارفعي صورة الكشف الأول'); return; }
  renderManual();
  $('#manual').hidden = false;
}
function closeManual() { var m = $('#manual'); if (m) m.hidden = true; closeMpick(); }
var mpSel = null;
function closeMpick() { var p = $('#mpick'); if (p) p.hidden = true; mpSel = null; }
function mpickOpen(ri, w, key) {
  var row = state.rows[ri]; if (!row) return;
  var f = FIELDS.filter(function (x) { return x.key === key; })[0] || { label: '', max: 10 };
  mpSel = { ri: ri, w: w, key: key, max: f.max };
  var cur = valOf(row, w, key);
  var where = $('#mp-where');
  if (where) where.innerHTML = '<bdi dir="rtl">' + esc(cleanName(row.name) || ('طالب ' + (ri + 1))) + '</bdi> · ' + weekLabel(w) + ' · ' + f.label + ' (من ' + f.max + ')';
  var g = $('#mp-grid');
  if (g) {
    var btns = [];
    for (var v = 0; v <= f.max; v++) btns.push('<button type="button" data-mv="' + v + '"' + (v === cur ? ' class="ok"' : '') + '>' + v + '</button>');
    btns.push('<button type="button" class="clr" data-mv="">مسح الخانة</button>');
    g.innerHTML = btns.join('');
  }
  var mi = $('#mp-input'); if (mi) mi.value = '';
  var p = $('#mpick'); if (p) p.hidden = false;
}
/* الأرقام بالعربي أو الإنجليزي: ٠١٢٣٤٥٦٧٨٩ و ۰۱۲۳۴۵۶۷۸۹ ← 0-9 */
function normDigits(str) {
  var out = '';
  String(str == null ? '' : str).split('').forEach(function (ch) {
    var c = ch.charCodeAt(0);
    if (c >= 0x0660 && c <= 0x0669) out += String(c - 0x0660);
    else if (c >= 0x06F0 && c <= 0x06F9) out += String(c - 0x06F0);
    else if (c >= 48 && c <= 57) out += ch;
  });
  return out;
}
function mpickSet(raw) {
  if (!mpSel) return;
  var sel = mpSel;
  var dg = normDigits(raw);
  var v = (dg === '') ? null : parseInt(dg, 10);
  setCell(sel.ri, sel.w, sel.key, v);
  var row = state.rows[sel.ri], wk = weekOf(row, sel.w);
  if (v == null) { wk.flag[sel.key] = true; delete state.edited[row.id + ':' + sel.w + ':' + sel.key]; }
  closeMpick();
  render();
  renderManual();
}
function renderTyping() {
  var el = $('#todo-card');
  if (!el) return;
  var list = state.rows.length ? flaggedCells() : [];
  if (!list.length) { el.hidden = true; $('#todo-chips').innerHTML = ''; el._list = []; return; }
  el.hidden = false;
  $('#todo-info').textContent = list.length + ' خانة';
  $('#todo-chips').innerHTML = list.map(function (c, idx) {
    return '<button class="tchip" type="button" data-i="' + idx + '">' + esc(c.name) + ' · ' + weekLabel(c.w) + ' · ' + c.label + '</button>';
  }).join('');
  el._list = list;
}
function render() {
  var rows = state.rows;
  var has = rows.length > 0;
  $('#empty-hint').hidden = has;
  $('#avg-card').hidden = !has;
  $('#table-card').hidden = !has;
  $('#note').hidden = !has;
  renderReview();
  renderTyping();
  if (!has) {
    $('#tbody').innerHTML = ''; $('#tfoot').innerHTML = ''; $('#avg-body').innerHTML = '';
    $('#avg-head').innerHTML = ''; $('#avg-foot').innerHTML = '';
    return;
  }
  renderChips();
  var w = Math.min(state.week, weekCount() - 1);
  var nWeeks = weekCount();
  $('#rows-info').textContent = rows.length + ' طالب';
  $('#tbody').innerHTML = rows.map(function (r, i) {
    var cells = FIELDS.map(function (f) {
      var fl = flagged(r, w, f.key);
      var v = valOf(r, w, f.key);
      var shown = fl ? '؟' : (v == null ? '' : String(v));
      return '<td class="v' + (fl ? ' flag' : '') + '" data-row="' + i + '" data-w="' + w + '" data-key="' + f.key + '">' +
        '<span class="cell"><bdi dir="ltr">' + esc(shown) + '</bdi></span></td>';
    }).join('');
    var t = weekTotal(r, w);
    return '<tr><td class="n" dir="rtl"><bdi>' + esc(cleanName(r.name)) + '</bdi>' + (r.nameConflict ? ' <span title="الاسم المطبوع مختلف عن القائمة">⚠</span>' : '') + '</td>' + cells +
      '<td class="' + (t == null ? 'none' : 'avg') + '"><bdi>' + fmt(t) + '</bdi></td></tr>';
  }).join('');
  $('#tfoot').innerHTML = '';

  var months = selectedMonths();
  if (months.length < 2) months = [];
  var head = '<tr><th class="n">الاسم</th><th>متوسط الشهر<span>من ٢٥</span></th>' + (months.length ? '<th>متوسط الشهور المختارة<span>' + months.length + ' شهور</span></th>' : '');
  for (var k = 0; k < nWeeks; k++) head += '<th>مجموع ' + weekLabel(k) + '<span>من ٢٥</span></th>';
  head += '</tr>';
  $('#avg-head').innerHTML = head;
  $('#avg-body').innerHTML = rows.map(function (r) {
    var cells = '';
    for (var k2 = 0; k2 < nWeeks; k2++) {
      var t = weekTotal(r, k2);
      var wm = writtenMismatch(r, k2);
      cells += '<td class="' + (t == null ? 'none' : 'avg') + '"><bdi>' + fmt(t) + '</bdi>' +
        (wm ? ' <span title="المكتوب في الورقة: ' + (r.writtenWeeks || [])[k2] + '" class="mm">⚠</span>' : '') + '</td>';
    }
    var m = monthAvg(r);
    var ov = months.length ? chosenFor(r, months) : null;
    return '<tr><td class="n" dir="rtl"><bdi>' + esc(cleanName(r.name)) + '</bdi>' + (r.nameConflict ? ' <span title="الاسم المطبوع مختلف عن القائمة">⚠</span>' : '') + '</td>' +
      '<td class="' + (m == null ? 'none' : 'avg') + '"><b><bdi>' + fmt(m) + '</bdi></b>' +
        (monthMismatch(r) ? ' <span title="المكتوب في الورقة: ' + r.writtenMonth + '" class="mm">⚠</span>' : '') + '</td>' +
      (months.length ? ('<td class="' + (ov == null ? 'none' : 'avg') + '"><b><bdi>' + fmt(ov) + '</bdi></b></td>') : '') + cells + '</tr>';
  }).join('');
  var foot = '';
  $('#avg-foot').innerHTML = foot;
  $('#avg-info').textContent = rows.length + ' طالب';
  updateConvCard();
  renderMonths();
  /* أثناء العرض التدريجي (صف ورا صف) مش بنحفظ: ده عرض مؤقت مش نتيجة نهائية */
  if (window.__prog) return;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ rows: state.rows, edited: state.edited, week: state.week }));
  } catch (e) {}
  if (window.TQStore) window.TQStore.save();
}

/* ---------- قائمة الخانات التي تحتاج كتابة ---------- */
function bindTypingList() {
  var box = $('#todo-chips');
  if (!box) return;
  box.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.tchip') : null;
    if (!b) return;
    var card = $('#todo-card');
    var list = (card && card._list) || [];
    var c = list[parseInt(b.getAttribute('data-i'), 10)];
    if (!c) return;
    openKeypad(c.ri, c.w, c.key);
  });
}
if (document.readyState !== 'loading') bindTypingList();
else document.addEventListener('DOMContentLoaded', bindTypingList);

/* ---------- لوحة الأرقام ---------- */
/* ---------- تعبئة سريعة للخانات اللي عليها «؟»: صورة الخانة + أزرار أرقام + تنقل ---------- */
var qfixList = [], qfixI = 0, qfixMode = 'flag';
function qfixRowGeo(ri) {
  var st = state.rows[ri];
  if (!st) return null;
  var g = (window.__geoById && st.id) ? window.__geoById[st.id] : null;
  if (g) return g;
  if (st.geo) return st.geo;
  var cm = window.__cellMap;
  if (!cm || !cm.rows || !cm.rows.length) return null;
  /* خريطة الخانات فيها صفوف زيادة (عنوان الجدول وصف فاضي) — بنزاح بالمقدار ده عشان القصّة تطلع لصاحب الصف */
  var off = cm.rows.length - state.rows.length;
  if (off > 0 && cm.rows[ri + off]) return cm.rows[ri + off];
  return cm.rows[ri] || null;
}
function qfixCellIndex(ri, w, key) {
  var st = state.rows[ri];
  var row = qfixRowGeo(ri);
  if (!row) {
    var cm0 = window.__cellMap;
    row = (cm0 && cm0.rows) ? cm0.rows[ri] : null;
  }
  if (!row) return -1;
  if (!row.cells || row.nameIdx == null) return -1;
  var fi = -1;
  for (var i = 0; i < FIELDS.length; i++) if (FIELDS[i].key === key) fi = i;
  if (fi < 0) return -1;
  var idx = row.nameIdx - 1 - (w * 4 + fi);
  if (idx < 0 || idx >= row.cells.length) return -1;
  return idx;
}
function qfixPaint() {
  var it = qfixList[qfixI]; if (!it) return;
  $('#qfix-count').textContent = (qfixI + 1) + ' من ' + qfixList.length;
  $('#qfix-where').innerHTML = '<bdi dir="rtl">' + esc(it.name) + '</bdi> · ' + weekLabel(it.w) + ' · ' + it.label;
  var cv = $('#qfix-cv'), cx = cv.getContext('2d');
  var cm = window.__cellMap, idx = qfixCellIndex(it.ri, it.w, it.key), drawn = false;
  var geo = qfixRowGeo(it.ri);
  if (cm && geo && idx >= 0) {
    var row = geo, cell = row.cells[idx], band = row.band;
    /* قصّة جوه حدود الخانة: خطوط الجدول ما تبانش في الصورة المكبّرة */
    var x0 = Math.max(0, Math.round(cell.x0) + 12), x1 = Math.min(cm.cv.width, Math.round(cell.x1) - 12);
    var y0 = Math.max(0, Math.round(band.y0) + 7), y1 = Math.min(cm.cv.height, Math.round(band.y1) - 7);
    /* قصّ على الحبر نفسه: الرقم/الكلمة تملأ الشاشة */
    try {
      var iw = x1 - x0, ih = y1 - y0;
      if (iw > 6 && ih > 6) {
        var px = cm.cv.getContext('2d').getImageData(x0, y0, iw, ih).data;
        var bx0 = iw, bx1 = -1, by0 = ih, by1 = -1;
        for (var yy = 0; yy < ih; yy++) {
          for (var xx = 0; xx < iw; xx++) {
            var o = (yy * iw + xx) * 4;
            var g = (px[o] * 299 + px[o + 1] * 587 + px[o + 2] * 114) / 1000;
            if (g < 140) { if (xx < bx0) bx0 = xx; if (xx > bx1) bx1 = xx; if (yy < by0) by0 = yy; if (yy > by1) by1 = yy; }
          }
        }
        if (bx1 - bx0 >= 6 && by1 - by0 >= 6) {
          var m = Math.round(Math.max(bx1 - bx0, by1 - by0) * 0.22) + 4;
          var nx0 = x0 + bx0 - m, nx1 = x0 + bx1 + m, ny0 = y0 + by0 - m, ny1 = y0 + by1 + m;
          /* نسبة معقولة: نوسّع الضلع القصير بدل ما الصورة تبقى شرشرة */
          var nw = nx1 - nx0, nh = ny1 - ny0;
          if (nw > nh * 2.2) { var add = Math.round((nw / 2.2 - nh) / 2); ny0 -= add; ny1 += add; }
          else if (nh > nw * 2.2) { var add2 = Math.round((nh / 2.2 - nw) / 2); nx0 -= add2; nx1 += add2; }
          x0 = Math.max(0, nx0); y0 = Math.max(0, ny0);
          x1 = Math.min(cm.cv.width, nx1); y1 = Math.min(cm.cv.height, ny1);
        }
      }
    } catch (e) {}
    var w0 = x1 - x0, h0 = y1 - y0;
    if (w0 > 4 && h0 > 4) {
      var sc = Math.min(4, Math.max(1, 300 / w0));
      cv.width = Math.round(w0 * sc); cv.height = Math.round(h0 * sc);
      cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
      cx.drawImage(cm.cv, x0, y0, w0, h0, 0, 0, cv.width, cv.height);
      /* تنضيف للعرض بس: الرمادي الفاتح (خطوط الجدول) يبيض، الحبر يفضل أسود */
      try {
        var im = cx.getImageData(0, 0, cv.width, cv.height), d = im.data;
        for (var q = 0; q < d.length; q += 4) {
          var g2 = (d[q] * 299 + d[q + 1] * 587 + d[q + 2] * 114) / 1000;
          if (g2 > 165) { d[q] = 255; d[q + 1] = 255; d[q + 2] = 255; }
        }
        cx.putImageData(im, 0, 0);
      } catch (e) {}
      drawn = true;
    }
  }
  if (!drawn) {
    cv.width = 300; cv.height = 90;
    cx.fillStyle = '#f5f7f5'; cx.fillRect(0, 0, 300, 90);
    cx.fillStyle = '#7b8b86'; cx.font = '14px sans-serif'; cx.textAlign = 'center';
    cx.fillText('صورة الخانة مش متاحة', 150, 50);
  }
  var f = FIELDS.filter(function (x) { return x.key === it.key; })[0] || { max: 10 };
  var cur = null;
  try { var wk0 = weekOf(state.rows[it.ri], it.w); cur = wk0 && wk0.values ? wk0.values[it.key] : null; } catch (e) {}
  var keys = [];
  for (var v = 0; v <= f.max; v++) keys.push(v);
  $('#qfix-grid').innerHTML = keys.map(function (k) {
    return '<button type="button" class="' + (k === cur ? 'ok' : '') + '" data-qk="' + k + '">' + k + '</button>';
  }).join('');
  var tds = document.querySelectorAll('#tbody td.v.qcur');
  for (var t = 0; t < tds.length; t++) tds[t].classList.remove('qcur');
  var td = document.querySelector('#tbody td.v[data-row="' + it.ri + '"][data-w="' + it.w + '"][data-key="' + it.key + '"]');
  if (td) { td.classList.add('qcur'); try { td.scrollIntoView({ block: 'center' }); } catch (e) {} }
}
/* كل خانات عمود واحد — عشان تتنقل بينها وتطابقها مع خط الإيد */
function columnCells(w, key) {
  var lbl = (FIELDS.filter(function (f) { return f.key === key; })[0] || {}).label || '';
  var out = [];
  state.rows.forEach(function (r, ri) {
    out.push({ ri: ri, w: w, key: key, label: lbl, name: cleanName(r.name) || ('طالب ' + (ri + 1)) });
  });
  return out;
}
function openQfix(rowIdx, weekIdx, key) {
  var row0 = state.rows[rowIdx];
  if (!row0) return;
  var isFlag = flagged(row0, weekIdx, key);
  qfixMode = isFlag ? 'flag' : 'col';
  qfixList = isFlag ? flaggedCells() : columnCells(weekIdx, key);
  qfixI = 0;
  for (var i = 0; i < qfixList.length; i++) {
    if (qfixList[i].ri === rowIdx && qfixList[i].w === weekIdx && qfixList[i].key === key) { qfixI = i; break; }
  }
  $('#qfix').hidden = false;
  qfixPaint();
}
function qfixStep(d) {
  var n = qfixList.length; if (!n) return;
  qfixI = (qfixI + d + n) % n;
  qfixPaint();
}
function qfixClose() {
  /* العلامة بتفضل على الخانة بعد الإغلاق، عشان تشوف مكانها في الجدول */
  $('#qfix').hidden = true;
}
function qfixSet(v) {
  var it = qfixList[qfixI]; if (!it) return;
  setCell(it.ri, it.w, it.key, v);
  render();
  if (window.TQStore) window.TQStore.save(true);
  var n = qfixList.length;
  if (qfixMode === 'col') { qfixI = (qfixI + 1) % n; qfixPaint(); return; }
  if (!flaggedCells().length) { qfixClose(); toast('خلصت كل الخانات اللي عليها «؟»'); return; }
  if (flagged(state.rows[it.ri], it.w, it.key)) { qfixPaint(); return; }
  for (var k = 1; k <= n; k++) {
    var j = (qfixI + k) % n, it2 = qfixList[j];
    if (it2 && flagged(state.rows[it2.ri], it2.w, it2.key)) { qfixI = j; break; }
  }
  qfixPaint();
}
function openKeypad(rowIdx, weekIdx, key) {
  var row = state.rows[rowIdx];
  if (!row) return;
  state.kp = { row: rowIdx, week: weekIdx, key: key };
  var f = FIELDS.filter(function (x) { return x.key === key; })[0] || { label: '', max: 10 };
  $('#kp-where').innerHTML = '<bdi dir="rtl">' + esc(cleanName(row.name)) + '</bdi> · ' + weekLabel(weekIdx) + ' · ' + f.label;
  /* ضغطة واحدة = الخانة تتملي. أزرار ٠ لحد أقصى العمود، ومفيش كيبورد ولا كتابة. */
  var keys = [];
  for (var v = 0; v <= f.max; v++) keys.push(v);
  var cur = null;
  try { var wk0 = weekOf(row, weekIdx); cur = wk0 && wk0.values ? wk0.values[key] : null; } catch (e) {}
  $('#kp-cur').textContent = 'اضغطي الرقم (من ' + f.max + ')' + (cur != null ? ' — الحالي ' + cur : '');
  $('#kp-grid').innerHTML = keys.map(function (k) {
    return '<button class="kp-key' + (k === f.max ? ' fn' : '') + (k === cur ? ' ok' : '') + '" type="button" data-k="' + k + '">' + k + '</button>';
  }).join('') + '<button class="kp-key fn" type="button" data-k="إلغاء">إلغاء</button>';
  $('#kp').hidden = false;
}
function closeKeypad() { state.kp = null; $('#kp').hidden = true; }
function setCell(rowIdx, weekIdx, key, v) {
  var row = state.rows[rowIdx];
  if (!row) return;
  var wk = weekOf(row, weekIdx);
  if (!wk) return;
  state.edited[row.id + ':' + weekIdx + ':' + key] = (v == null ? null : v);
  wk.values[key] = (v == null ? null : v);
  wk.flag[key] = false;
}
function kpPress(k) {
  if (!state.kp) return;
  if (k === 'إلغاء') { closeKeypad(); return; }
  var f = FIELDS.filter(function (x) { return x.key === state.kp.key; })[0] || { max: 10 };
  var v = parseInt(k, 10);
  if (isNaN(v)) return;
  v = Math.max(0, Math.min(f.max, v));
  setCell(state.kp.row, state.kp.week, state.kp.key, v);
  closeKeypad();
  render();               /* الخانة تخرج من القايمة والمجموع يتحدث فورًا */
  if (window.TQStore) window.TQStore.save(true);
}

/* ---------- مطابقة القوالب للأرقام العربية ---------- */
var __tpl = null;
function bitmapOf(canvas, box) {
  var ctx = canvas.getContext('2d');
  var x0 = box ? box.x0 : 0, y0 = box ? box.y0 : 0;
  var w = box ? box.x1 - box.x0 : canvas.width, h = box ? box.y1 - box.y0 : canvas.height;
  if (w < 2 || h < 2) return null;
  var d = ctx.getImageData(x0, y0, w, h).data;
  var minX = w, minY = h, maxX = 0, maxY = 0, found = false;
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var i = (y * w + x) * 4;
      var g = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (g < 140) { found = true; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
  }
  if (!found) return null;
  var bw = maxX - minX + 1, bh = maxY - minY + 1;
  var W = 12, H = 16, out = new Array(W * H);
  for (var ty = 0; ty < H; ty++) {
    for (var tx = 0; tx < W; tx++) {
      var sx = minX + Math.floor((tx + 0.5) * bw / W);
      var sy = minY + Math.floor((ty + 0.5) * bh / H);
      var idx = (sy * w + sx) * 4;
      var v = (d[idx] + d[idx + 1] + d[idx + 2]) / 3;
      out[ty * W + tx] = v < 150 ? 1 : 0;
    }
  }
  return { bits: out, aspect: bw / bh };
}
function corr(a, b) {
  if (!a || !b) return -1;
  var ma = 0, mb = 0, n = a.length;
  for (var i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  var num = 0, da = 0, db = 0;
  for (var j = 0; j < n; j++) {
    var x = a[j] - ma, y = b[j] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  if (!da || !db) return -1;
  return num / Math.sqrt(da * db);
}
function templates() {
  if (__tpl) return __tpl;
  var cv = document.createElement('canvas');
  cv.width = 64; cv.height = 80;
  var ctx = cv.getContext('2d');
  var chars = ['\u0660', '\u0661', '\u0662', '\u0663', '\u0664', '\u0665', '\u0666', '\u0667', '\u0668', '\u0669'];
  var fonts = ['bold 56px "Noto Naskh Arabic", Tahoma, Arial', '56px "Noto Kufi Arabic", Tahoma, Arial'];
  var out = [];
  fonts.forEach(function (f) {
    chars.forEach(function (ch, idx) {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 64, 80);
      ctx.fillStyle = '#000';
      ctx.font = f;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ch, 32, 42);
      var bm = bitmapOf(cv);
      if (bm) out.push({ digit: idx, bits: bm.bits, aspect: bm.aspect });
    });
  });
  __tpl = out;
  return out;
}
function matchDigit(cellCanvas) {
  var bm = bitmapOf(cellCanvas);
  if (!bm) return null;
  var tpl = templates();
  var scored = tpl.map(function (t) {
    var s = corr(bm.bits, t.bits);
    if (Math.abs(bm.aspect - t.aspect) > 0.45) s -= 0.15;
    return { digit: t.digit, s: s };
  }).sort(function (a, b) { return b.s - a.s; });
  if (!scored.length) return null;
  var best = scored[0], second = scored[1] || { s: -1 };
  if (best.s < 0.88 || (best.s - second.s) < 0.12) return null;
  return { v: best.digit, score: best.s, margin: best.s - second.s };
}

/* ---------- قراءة الصورة ---------- */
function normalizeDigits(s) {
  return String(s || '')
    .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
    .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); })
    .replace(/[^\d]/g, '');
}
function _cv(w, h) {
  var c = document.createElement('canvas');
  c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0);
  return c;
}
function _grayOf(cv) {
  var w = cv.width, h = cv.height;
  var px = cv.getContext('2d').getImageData(0, 0, w, h).data;
  var g = new Float32Array(w * h);
  for (var i = 0, j = 0; i < px.length; i += 4, j++) g[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  return g;
}
function _stretch(g) {
  var hist = new Uint32Array(256), i;
  for (i = 0; i < g.length; i++) hist[Math.max(0, Math.min(255, g[i] | 0))]++;
  var total = g.length, lo = 0, hi = 255, acc = 0;
  for (i = 0; i < 256; i++) { acc += hist[i]; if (acc > total * 0.02) { lo = i; break; } }
  acc = 0;
  for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc > total * 0.02) { hi = i; break; } }
  if (hi <= lo + 4) return;
  var k = 255 / (hi - lo);
  for (i = 0; i < g.length; i++) g[i] = Math.max(0, Math.min(255, (g[i] - lo) * k));
}
function _blur3(g, w, h) {
  var out = new Float32Array(g.length);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var s = 0, n = 0;
      for (var dy = -1; dy <= 1; dy++) {
        var yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (var dx = -1; dx <= 1; dx++) {
          var xx = x + dx; if (xx < 0 || xx >= w) continue;
          s += g[yy * w + xx]; n++;
        }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}
function _otsu(g) {
  var hist = new Uint32Array(256), i;
  for (i = 0; i < g.length; i++) hist[Math.max(0, Math.min(255, g[i] | 0))]++;
  var total = g.length, sum = 0;
  for (i = 0; i < 256; i++) sum += i * hist[i];
  var sumB = 0, wB = 0, best = -1, thr = 128;
  for (i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    var wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    var mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; thr = i; }
  }
  return thr;
}
function _skew(g, w, h) {
  var step = Math.max(1, Math.round(Math.max(w, h) / 700));
  var sw = Math.floor(w / step), sh = Math.floor(h / step);
  if (sw < 40 || sh < 40) return 0;
  var small = new Float32Array(sw * sh), x, y;
  for (y = 0; y < sh; y++) for (x = 0; x < sw; x++) small[y * sw + x] = g[(y * step) * w + (x * step)];
  var thr = _otsu(small);
  var dxs = [], dys = [];
  for (y = 0; y < sh; y++) for (x = 0; x < sw; x++) if (small[y * sw + x] < thr) { dxs.push(x); dys.push(y); }
  if (dxs.length < 400) return 0;
  var pad = Math.ceil(sw * 0.12);
  /* تقدير الميل على مرحلتين: بحث خشن بالدرجة، وبعدين تدقيق بعُشر الدرجة.
     التدقيق مهم: ميل ١٫٥° كان بيتقرأ ١° ويفضل ٠٫٥° ميل متبقّي يبوّظ خانة. */
  var score = function (aDeg) {
    var t = Math.tan(aDeg * Math.PI / 180);
    var bins = new Float32Array(sh + 2 * pad + 2);
    for (var p = 0; p < dxs.length; p++) {
      var b = Math.round(dys[p] - dxs[p] * t) + pad;
      if (b >= 0 && b < bins.length) bins[b]++;
    }
    var mean = dxs.length / bins.length, vv = 0;
    for (var i = 0; i < bins.length; i++) { var dd = bins[i] - mean; vv += dd * dd; }
    return vv;
  };
  var bestA = 0, bestScore = -1, a, vv2;
  for (a = -6; a <= 6; a += 1) {
    vv2 = score(a);
    if (vv2 > bestScore) { bestScore = vv2; bestA = a; }
  }
  var coarse = bestA, fine = coarse, fineScore = bestScore;
  for (a = coarse - 1; a <= coarse + 1 + 1e-9; a += 0.1) {
    vv2 = score(a);
    if (vv2 > fineScore) { fineScore = vv2; fine = a; }
  }
  return Math.round(fine * 10) / 10;
}
function _sauvola(g, w, h, win, k) {
  var W = w + 1;
  var I = new Float64Array(W * (h + 1)), I2 = new Float64Array(W * (h + 1));
  var x, y;
  for (y = 0; y < h; y++) {
    var rs = 0, rs2 = 0;
    for (x = 0; x < w; x++) {
      var v = g[y * w + x];
      rs += v; rs2 += v * v;
      I[(y + 1) * W + (x + 1)] = I[y * W + (x + 1)] + rs;
      I2[(y + 1) * W + (x + 1)] = I2[y * W + (x + 1)] + rs2;
    }
  }
  var out = new Uint8ClampedArray(w * h);
  var r = Math.max(6, Math.round(win / 2));
  for (y = 0; y < h; y++) {
    var y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
    for (x = 0; x < w; x++) {
      var x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
      var area = (x1 - x0 + 1) * (y1 - y0 + 1);
      var s1 = I[(y1 + 1) * W + (x1 + 1)] - I[y0 * W + (x1 + 1)] - I[(y1 + 1) * W + x0] + I[y0 * W + x0];
      var s2 = I2[(y1 + 1) * W + (x1 + 1)] - I2[y0 * W + (x1 + 1)] - I2[(y1 + 1) * W + x0] + I2[y0 * W + x0];
      var mean = s1 / area, vr = Math.max(0, s2 / area - mean * mean);
      var T = mean * (1 + k * (Math.sqrt(vr) / 128 - 1));
      out[y * w + x] = g[y * w + x] > T ? 255 : 0;
    }
  }
  return out;
}
/* معالجة الصورة: تكبير + رمادي + توازن تباين + حدة + تعديل ميل + ثنائي متكيف */
function preprocess(img) {
  var targetLong = 2000, capLong = 2600;
  var w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  var cv0 = _cv(w0, h0);
  cv0.getContext('2d').drawImage(img, 0, 0, w0, h0);
  var box = { x0: 0, y0: 0, x1: w0, y1: h0 };
  try {
    var d0 = cv0.getContext('2d').getImageData(0, 0, w0, h0).data;
    var minX = w0, minY = h0, maxX = 0, maxY = 0, found = false;
    for (var y = 0; y < h0; y += 2) {
      for (var x = 0; x < w0; x += 2) {
        var i = (y * w0 + x) * 4;
        var g = (d0[i] + d0[i + 1] + d0[i + 2]) / 3;
        if (g < 170) {
          found = true;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (found && maxX > minX + 40 && maxY > minY + 40) {
      /* هامش أكبر على الصور الكبيرة: خط الإطار الخارجي للجدول ما يبقاش على حد الصورة */
      var pad = Math.max(12, Math.round(Math.max(maxX - minX, maxY - minY) * 0.012));
      box = { x0: Math.max(0, minX - pad), y0: Math.max(0, minY - pad), x1: Math.min(w0, maxX + pad), y1: Math.min(h0, maxY + pad) };
    }
  } catch (e) {}
  var cw = box.x1 - box.x0, ch = box.y1 - box.y0;
  var longSide = Math.max(cw, ch), sc = 1;
  if (longSide < targetLong) sc = Math.min(2.6, targetLong / longSide);
  else if (longSide > capLong) sc = capLong / longSide;
  if (!isFinite(sc) || sc <= 0) sc = 1;
  var tw = Math.max(8, Math.round(cw * sc)), th = Math.max(8, Math.round(ch * sc));
  var cv = _cv(tw, th), ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, tw, th);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cv0, box.x0, box.y0, cw, ch, 0, 0, tw, th);

  var g1 = _grayOf(cv);
  _stretch(g1);
  var bl = _blur3(g1, tw, th);
  for (var q = 0; q < g1.length; q++) g1[q] = Math.max(0, Math.min(255, g1[q] + 0.7 * (g1[q] - bl[q])));
  var d1 = ctx.createImageData(tw, th), px1 = d1.data;
  for (var i1 = 0, j1 = 0; j1 < g1.length; i1 += 4, j1++) { var v1 = g1[j1]; px1[i1] = px1[i1 + 1] = px1[i1 + 2] = v1; px1[i1 + 3] = 255; }
  ctx.putImageData(d1, 0, 0);

  var ang = _skew(g1, tw, th);
  if (Math.abs(ang) >= 0.35) {
    var cvR = _cv(tw, th), cR = cvR.getContext('2d');
    cR.fillStyle = '#fff'; cR.fillRect(0, 0, tw, th);
    cR.translate(tw / 2, th / 2);
    cR.rotate(ang * Math.PI / 180);
    cR.drawImage(cv, -tw / 2, -th / 2);
    cv = cvR; g1 = _grayOf(cv);
  }
  if (longSide < 1400) {          // للصور الصغيرة فقط: ثنائي متكيف يوضّح الأرقام
    var bin = _sauvola(g1, tw, th, Math.max(21, Math.round(tw / 26)), 0.22);
    var ctxF = cv.getContext('2d');
    var d2 = ctxF.createImageData(tw, th), px2 = d2.data;
    for (var i2 = 0, j2 = 0; j2 < bin.length; i2 += 4, j2++) { var v2 = bin[j2]; px2[i2] = px2[i2 + 1] = px2[i2 + 2] = v2; px2[i2 + 3] = 255; }
    ctxF.putImageData(d2, 0, 0);
  }
  lastPrep = { w: tw, h: th, src: longSide, scale: Math.round(sc * 100) / 100, skew: ang, bin: longSide < 1400, lowRes: longSide < 1000 };
  return cv;
}
function wordsOf(data) {
  var out = [];
  function push(w) {
    if (!w || !w.text) return;
    var t = String(w.text).trim();
    if (!t) return;
    var b = w.bbox || {};
    out.push({ text: t, conf: (w.confidence == null ? 0 : w.confidence),
      x0: b.x0 || 0, x1: b.x1 || 0, y0: b.y0 || 0, y1: b.y1 || 0 });
  }
  if (data.words && data.words.length) data.words.forEach(push);
  else if (data.blocks) {
    data.blocks.forEach(function (b) {
      (b.paragraphs || []).forEach(function (p) {
        (p.lines || []).forEach(function (l) { (l.words || []).forEach(push); });
      });
    });
  } else if (data.lines) {
    data.lines.forEach(function (l) { (l.words || []).forEach(push); });
  }
  return out;
}
function groupRows(words) {
  var sorted = words.slice().sort(function (a, b) { return (a.y0 + a.y1) - (b.y0 + b.y1); });
  var rows = [];
  sorted.forEach(function (w) {
    var yc = (w.y0 + w.y1) / 2;
    var hgt = Math.max(8, w.y1 - w.y0);
    var hit = null;
    for (var i = 0; i < rows.length; i++) {
      if (Math.abs(rows[i].yc - yc) < hgt * 0.7) { hit = rows[i]; break; }
    }
    if (!hit) { hit = { yc: yc, words: [] }; rows.push(hit); }
    hit.words.push(w);
  });
  rows.forEach(function (r) { r.words.sort(function (a, b) { return b.x0 - a.x0; }); });
  return rows;
}
function buildRowsFromOcr(data) {
  var words = wordsOf(data);
  var lineRows = groupRows(words);
  var out = [];
  lineRows.forEach(function (lr) {
    var nameParts = [];
    var nums = [];
    lr.words.forEach(function (w) {
      var digits = normalizeDigits(w.text);
      var letters = w.text.replace(/[^\u0621-\u064A\u0660-\u0669\u06F0-\u06F9\s]/g, '');
      var isNum = digits.length > 0 && digits.length <= 2 && digits.length >= String(w.text).replace(/\s/g, '').length;
      if (isNum) {
        nums.push({ v: parseInt(digits, 10), conf: w.conf });
      } else if (letters.length >= 2) {
        nameParts.push(w.text.replace(/[|_\-–—.]+/g, '').trim());
      }
    });
    if (!nameParts.length && !nums.length) return;
    var values = {}, flag = {};
    FIELDS.forEach(function (f, i) { values[f.key] = null; flag[f.key] = true; });
    nums.slice(0, FIELDS.length).forEach(function (n, i) {
      var f = FIELDS[i];
      if (n.conf >= 60 && n.v <= f.max) { values[f.key] = n.v; flag[f.key] = false; }
      else { values[f.key] = null; flag[f.key] = true; }
    });
    out.push({
      id: 'r' + out.length + '_' + Math.random().toString(36).slice(2, 7),
      name: nameParts.join(' ').trim(),
      values: values,
      flag: flag
    });
  });
  return out.filter(function (r) { return r.name || FIELDS.some(function (f) { return r.values[f.key] != null; }); });
}

var workers = {};
function getWorker(langs, onProgress) {
  if (workers[langs]) return workers[langs];
  workers[langs] = Tesseract.createWorker(langs, 1, {
    logger: function (m) { if (onProgress && m && typeof m.progress === 'number') onProgress(m.progress); }
  });
  return workers[langs];
}
async function ocrCanvas(langs, cv, psm, whitelist) {
  var w = await getWorker(langs);
  var params = { tessedit_pageseg_mode: String(psm) };
  if (whitelist) params.tessedit_char_whitelist = whitelist;
  else params.tessedit_char_whitelist = '';
  await w.setParameters(params);
  var res = await w.recognize(cv, {}, { text: true, blocks: true });
  var d = (res && res.data) || {};
  var ws = [];
  (d.blocks || []).forEach(function (b) {
    (b.paragraphs || []).forEach(function (p) {
      (p.lines || []).forEach(function (l) {
        (l.words || []).forEach(function (x) { ws.push({ text: x.text, conf: x.confidence, bbox: x.bbox }); });
      });
    });
  });
  return { text: (d.text || '').trim(), words: ws, confidence: d.confidence || 0 };
}

/* تقسيم الصورة لصفوف بالخطوط الأفقية */
function findBands(cv) {
  var ctx = cv.getContext('2d');
  var w = cv.width, h = cv.height;
  var d = ctx.getImageData(0, 0, w, h).data;
  var dark = new Array(h);
  for (var y = 0; y < h; y++) {
    var c = 0;
    for (var x = 0; x < w; x += 2) {
      var i = (y * w + x) * 4;
      var g = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (g < 150) c++;
    }
    dark[y] = c / Math.ceil(w / 2);
  }
  var lines = [];
  for (var y2 = 0; y2 < h; y2++) if (dark[y2] > 0.55) lines.push(y2);
  // تجميع الخطوط المتقاربة
  var groups = [];
  lines.forEach(function (yy) {
    if (!groups.length || yy - groups[groups.length - 1][groups[groups.length - 1].length - 1] > 4) groups.push([yy]);
    else groups[groups.length - 1].push(yy);
  });
  var centers = groups.map(function (g) { return g[Math.floor(g.length / 2)]; });
  var bands = [];
  if (centers.length >= 2) {
    for (var k = 0; k + 1 < centers.length; k++) {
      var y0 = centers[k] + 3, y1 = centers[k + 1] - 3;
      if (y1 - y0 > 14) bands.push({ y0: y0, y1: y1 });
    }
  }
  var pg = pitchGrid(dark, h);
  if (bands.length <= 2) {
    /* مفيش خطوط صفوف متلقطة: نستخدم الشبكة من الخطوة والأصل */
    var fit = fitRowGrid(dark, h);
    if (fit && fit.length > bands.length) bands = fit;
    if (pg && pg.length > bands.length) bands = pg;
  } else if (pg && pg.length > bands.length && (bands.length < 3 || (function () {
      /* الشبكة تحل محل الخطوط الحقيقية بس لو معظم الشرائط أطول من المتوسط بوضوح،
         يعني فيه خطوط صفوف ما اتلقطتش. كشف قصير (٦ طلاب) كان بيتلغى لصالح شبكة
         موحّدة وده كان بيزحلق كل الصفوف صف واحد. */
      var hs = bands.map(function (b) { return b.y1 - b.y0; }).sort(function (a, b) { return a - b; });
      var med = hs[Math.floor(hs.length / 2)] || 0;
      if (!med) return false;
      var tall = bands.filter(function (b) { return (b.y1 - b.y0) > 1.6 * med; }).length;
      return tall >= Math.ceil(bands.length / 2);
    })())) {
    bands = pg;
  }
  /* لو الخطوط المتلقطة كتير ومنتظمة، هي الأدق من الشبكة — الخط المطبوع حقيقة */
  if (!bands.length) {
    var n0 = 8, bh0 = Math.floor(h / n0);
    for (var q0 = 0; q0 < n0; q0++) bands.push({ y0: q0 * bh0 + 2, y1: (q0 + 1) * bh0 - 2 });
  }
  return bands;
}
function cropBand(cv, y0, y1, x0, x1, targetH) {
  var w = Math.round(x1 - x0), h = Math.round(y1 - y0);
  var scale = Math.min(4, Math.max(1, (targetH || 72) / Math.max(1, h)));
  var out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(w * scale));
  out.height = Math.max(1, Math.round(h * scale));
  var c = out.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, out.width, out.height);
  c.imageSmoothingEnabled = true;
  c.drawImage(cv, x0, y0, w, h, 0, 0, out.width, out.height);
  return out;
}


/* ---------- حفظ الشهور والمتوسط العام على عدد شهور تختاره ---------- */
var MON_KEY = 'sm.months.v1';
function loadMonths() {
  try { var a = JSON.parse(localStorage.getItem(MON_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function saveMonths(a) { try { localStorage.setItem(MON_KEY, JSON.stringify(a)); } catch (e) {} }
function monthDivisor() {
  var el = $('#mon-n');
  var n = el ? parseInt(el.value, 10) : 1;
  return (n >= 1 && n <= 12) ? n : 1;
}

/* مطابقة الطالب بين الشهور: اسم مطبوع متحقق فقط. ممنوع تشابه الأسماء أو ترتيب الصفوف أو «طالب ١». */
function normName(t) {
  return String(t || '').replace(/[\s\u0640\u064B-\u0652]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
}
function verifiedName(t) {
  var n = String(t || '').trim();
  if (!n) return false;
  if (/^طالب/.test(n)) return false;
  if (n.split(/\s+/).length < 2) return false;
  return true;
}
function findInMonth(m, name) {
  if (!verifiedName(name)) return null;
  var nm = normName(name), rows = (m && m.rows) || [];
  var exact = rows.filter(function (x) { return normName(x.name) === nm; });
  if (exact.length !== 1) return null;
  return exact[0];
}
function overallFor(r, months, N) {
  var vals = [];
  if (!months || months.length < N) return null;
  var seen = 0;
  (months || []).forEach(function (m) {
    var e = findInMonth(m, r.name);
    if (e && e.v != null) { vals.push(e.v); seen++; }
  });
  if (seen < months.length) return null;
  if (!vals.length) return null;
  var sum = vals.reduce(function (a, b) { return a + b; }, 0);
  return sum / N;
}
var SEL_KEY = 'sm.monsel.v1';
function loadSel() { try { var a = JSON.parse(localStorage.getItem(SEL_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function saveSel(a) { try { localStorage.setItem(SEL_KEY, JSON.stringify(a)); } catch (e) {} }
function monthClassAvg(m) {
  var vs = (m.rows || []).map(function (x) { return x.v; }).filter(function (v) { return v != null; });
  return vs.length ? vs.reduce(function (a, b) { return a + b; }, 0) / vs.length : null;
}
function selectedMonths() { var s = loadSel(); return loadMonths().filter(function (m) { return s.indexOf(String(m.at)) >= 0; }); }
function chosenFor(r, months) {
  if (!months || months.length < 2) return null;
  var sum = 0;
  for (var i = 0; i < months.length; i++) {
    var e = findInMonth(months[i], r.name);
    if (!e || e.v == null) return null;
    sum += Math.round(e.v);
  }
  return sum / months.length;
}
function renderMonths() {
  var list = $('#mon-list');
  if (!list) return;
  var months = loadMonths(), sel = loadSel();
  list.innerHTML = months.map(function (m, i) {
    return '<div class="mrow"><label><input type="checkbox" data-ms="' + i + '"' + (sel.indexOf(String(m.at)) >= 0 ? ' checked' : '') + '> ' + esc(m.label || ('شهر ' + (i + 1))) + '</label>' +
      '<button type="button" data-mi="' + i + '" title="حذف">×</button></div>';
  }).join('');
}
function saveCurrentMonth() {
  var labEl = $('#mon-label');
  var months = loadMonths();
  var label = (labEl && labEl.value || '').trim() || ('شهر ' + (months.length + 1));
  var rows = [];
  state.rows.forEach(function (r) {
    var v = monthAvg(r);
    if (v == null) return;
    /* بنحفظ الأسابيع والدرجات نفسها مش المتوسط بس، عشان الشهر يبقى قابل للاسترجاع */
    var weeks = [], cells = [];
    for (var w = 0; w < r.weeks.length; w++) {
      weeks.push(weekTotal(r, w));
      cells.push(FIELDS.map(function (f) { var x = valOf(r, w, f.key); return (x == null ? null : x); }));
    }
    rows.push({ name: cleanName(r.name), v: Math.round(v * 100) / 100, weeks: weeks, cells: cells });
  });
  if (!rows.length) return;
  months.push({ label: label, at: Date.now(), rows: rows });
  saveMonths(months);
  if (labEl) labEl.value = '';
  render();
}
function bindMonths() {
  var b = $('#btn-save-month');
  if (b) b.addEventListener('click', saveCurrentMonth);
  var n = $('#mon-n');
  if (n) n.addEventListener('input', function () { render(); });
  var list = $('#mon-list');
  if (list) list.addEventListener('click', function (e) {
    var el = e.target; if (!el || !el.getAttribute) return;
    var t = el.getAttribute('data-mi');
    if (el.getAttribute('data-ms') != null) {
      var ms0 = loadMonths(), ids = [];
      ms0.forEach(function (m, i) { var cb = list.querySelector('[data-ms="' + i + '"]'); if (cb && cb.checked) ids.push(String(m.at)); });
      saveSel(ids); render(); return;
    }
    if (t == null) return;
    var months = loadMonths(), gone = months[parseInt(t, 10)];
    months.splice(parseInt(t, 10), 1); saveMonths(months);
    if (gone) saveSel(loadSel().filter(function (x) { return x !== String(gone.at); }));
    render();
  });
  var lab = $('#mon-label');
  if (lab) lab.addEventListener('keydown', function (e) { if (e.key === 'Enter') saveCurrentMonth(); });
}
if (document.readyState !== 'loading') bindMonths();
else document.addEventListener('DOMContentLoaded', bindMonths);

"use strict";/* PDF: نرسم كل صفحة في المتصفح بدقة عالية، وبعدها نفس مسار قراءة الصورة */
async function pdfCanvases(file, onProgress) {
  if (!window.pdfjsLib) throw new Error('قارئ PDF مش محمّل');
  try { pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'; } catch (e) {}
  var buf = await file.arrayBuffer();
  var doc = await pdfjsLib.getDocument({ data: buf }).promise;
  var pages = Math.min(doc.numPages, 4);
  var out = [];
  for (var p = 1; p <= pages; p++) {
    var page = await doc.getPage(p);
    var vp0 = page.getViewport({ scale: 1 });
    var target = 3300;                                  // ≈ ٢٠٠ نقطة/بوصة لعرض A4
    var sc = Math.min(4, Math.max(1, target / vp0.width));
    var vp = page.getViewport({ scale: sc });
    var cv = document.createElement('canvas');
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    var cx = cv.getContext('2d');
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: cx, viewport: vp }).promise;
    out.push(cv);
    if (onProgress) onProgress(p / (pages + 1));
  }
  return out;
}

/* الجدول مش مؤكد؟ بنقولها بصراحة بدل ما نعرض شبكة متخمنة */
function structureOk(pr) {
  if (!pr) return false;
  var plan = pr.plan || null;
  var ncols = pr.ncols || 0;
  var nrows = (pr.rows || []).length;
  if (ncols < 12 || ncols > 40) return false;
  if (nrows < 6 || nrows > 80) return false;
  if (!plan) return false;
  var total = (plan.lead || 0) + (plan.monthly || 0) + (plan.per || 0) * (plan.weeks || 0) + 1;
  if (total !== ncols) return false;
  if ((plan.weeks || 0) < 2) return false;
  /* الجدول الناقص أخطر من الرفض: صف ناقص = متوسط ناقص وهي مش هتلاحظ.
     الأرقام مش ثابتة: بتتحسب من الخطة نفسها، فتشتغل على ورقة ٢٧ عمود
     (٤ أسابيع + ٥ متوسط شهري) وورقة ٢٨ عمود (٥ أسابيع + متوسط واحد). */
  /* لازم عدد الخطوط يطابق الخطة بالظبط: خطة "بتركب بالعدّ" على جدول
     ناقص خطين بتطلع شكلها صح وهي غلط، فالمساواة مش الأكبر-من */
  if ((pr.vlines || 0) !== total + 1) return false;
  /* الخطوط لازم تغطي عرض الجدول كله: لو أول/آخر خط بعيد عن الحد يبقى الإطار
     الخارجي اتقص، والخطوط الناقصة بتخلي الخطة "تتركب بالعدّ" وهي غلط */
  if (pr.vspan) {
    var vf = pr.vspan[0], vl = pr.vspan[1], vw = pr.vspan[2] || 0;
    if (vw && (vf > 0.05 * vw || vl < 0.95 * vw)) return false;
  }
  if (nrows < 3) return false;
  /* عدد التلاميذ اللي طلعوا لازم يساوي عدد صفوف الأسماء اللي اتقرت فعلًا */
  var nameRows = (pr.rows || []).filter(function (r) {
    return !isHeaderName(r) && String(r.name || '').trim().length >= 2;
  }).length;
  var pupils = 0;
  try { pupils = rowsToModel(pr.rows || [], plan, null).length; } catch (e) { pupils = 0; }
  /* صف الرأس التاني أحيانًا بيتقرأ كأنه اسم، فيبقى فيه صف زيادة في العدّ:
     نسمح بصف واحد بس فرق، وباقي الفحوص (خطوط الشبكة والخطة والعرض) زي ما هي */
  if (pupils + 1 < nameRows) return false;
  return true;
}

async function handleFile(file, resume) {
  if (!file) return;
  var pdf = isPdf(file);
  if (!pdf && !/^image\//.test(file.type)) { showError('الملف المختار ليس صورة ولا PDF.'); return; }
  $('#err').hidden = true;
  $('#retry-cam').hidden = true;
  window.__enh = null;
  $('#reading').hidden = false;
  $('#pct').textContent = '0%';
  $('#table-card').hidden = true;
  $('#btn-cam-primary').disabled = true;
  var progLast = 0;
  var pct = function (p, done, total, rows) {
    $('#pct').textContent = Math.round(p * 100) + '%';
    var sub = $('#pct-sub'); if (sub) sub.textContent = (total && done != null) ? ('بيقرأ الصف ' + Math.min(done, total) + ' من ' + total) : (window.__phase || '');
    /* حفظ تلقائي وسط المسح: كل ما صف يخلص بيتخزن، فلو خرجت ورجعت الشغل موجود */
    if (rows && rows.length && window.TQStore && window.TQStore.saveProgress) window.TQStore.saveProgress(rows, done, total);
    /* عرض تدريجي: الجدول يظهر صف ورا صف بدل ما الشاشة تفضل فاضية لحد آخر الصفوف.
       العرض ده مؤقت ومش بيتحفظ، والنتيجة النهائية بتحل محله. */
    if (rows && rows.length >= 2 && Date.now() - progLast > 400) {
      progLast = Date.now();
      try {
        var plP = planColumns(rows[0].ncols || 26, null);
        var pvRows = rowsToModel(rows, plP, null);
        if (pvRows && pvRows.length >= 1) {
          var keepWeek = state.week || 0;
          window.__prog = true;
          state.rows = pvRows; state.edited = {}; state.week = keepWeek;
          render();
          window.__prog = false;
        }
      } catch (eP) { window.__prog = false; window.__progErr = String(eP && eP.message || eP); }
    }
  };
  var res0 = resume || null;
  try {
    var parsedList = [];
    if (pdf) {
      var cvs = await pdfCanvases(file, pct);
      for (var pi = 0; pi < cvs.length; pi++) {
        var pr = await analyze(cvs[pi], function (p) { pct(Math.min(0.99, (pi + p) / cvs.length)); });
        parsedList.push(pr);
      }
    } else {
      var img;
      if (window.TQStore) window.TQStore.setPhoto(file);
      try { img = await loadImage(file); }
      catch (e2) {
        $('#reading').hidden = true; $('#btn-cam-primary').disabled = false;
        showError('تعذّر فتح الصورة. جرّبي صورة أخرى من المعرض.');
        return;
      }
      var iw = img.naturalWidth || img.width || 0;
      var img0 = img;                     /* الأصل قبل أي تحسين، لمسار OpenCV */
      /* التحسين مبني وجاهز لكنه مقفول: بيرجّع أرقام غلط على الصور الضعيفة، فمش بيشتغل لحد ما يظبط */
      if (window.__useEnhance !== false && window.TQEnhance && iw) {
        try {
          var enh = window.TQEnhance(img, function (q) { pct(Math.max(0.02, q * 0.3)); });
          if (enh && enh.canvas && enh.canvas.width >= iw) {
            window.__enh = enh.info;
            img = enh.canvas;
            showNote('حسّنت الصورة: ' + (enh.info.warped ? 'قصّيت الورقة وصحّحت الميل، ' : '') +
              'كبّرت ×' + enh.info.scale.toFixed(1) + ' — العرض بقى ' + enh.canvas.width + ' بكسل' +
              (enh.info.angle ? ('، ميل ' + enh.info.angle.toFixed(1) + '°') : '') + '.');
          }
        } catch (e3) { console.warn('enhance failed', e3); }
      }
      /* مسح ضوئي أولًا: معاينة القص (أربع نقط تتحرك) ← قص + تقويم الخطوط ← قراءة. لو ما نفعش نرجع للصورة الأصلية زي ما كان */
      var scanned = null;
      if (window.TQScan && (window.TQScanPreview || res0) && !window.__noScan) {
        try {
          var pv = null;
          /* استكمال مسح: من غير معاينة القص — بنعيد نفس استدعاء المحرك على نفس الصورة */
          if (!res0) {
            $('#reading').hidden = true;
            pv = await window.TQScanPreview(img0);
            $('#reading').hidden = false; $('#pct').textContent = '0%';
          }
          if (pv && pv.cancel) { $('#reading').hidden = true; $('#btn-cam-primary').disabled = false; return; }
          if (res0 || (pv && pv.quad)) {
            window.__phase = 'بنقص الورقة ونعدّل الخطوط…'; $('#pct-sub').textContent = window.__phase;
            await new Promise(function (r) { setTimeout(r, 30); });
            /* نفس استدعاء المحرك بالحرف: TQScan(img) هو اللي بيدي ٨٧/١٠٠.
               لو هي حرّكت النقط بنفسها، بنستخدم زواياها هي. */
            var sres = (pv && pv.moved) ? window.TQScanFromQuad(pv.full, pv.quad, window.__scanOpts || {})
                                : window.TQScan(img0, window.__scanOpts || {});
            if (sres && sres.canvas) {
              window.__phase = 'بنقرا الأرقام…';
              var ps = await analyze(sres.canvas, pct, res0); res0 = null;
              if (structureOk(ps)) { scanned = ps; window.__scanInfo = sres.info; }
              else {
                /* تحسين التباين بيقوّي خطوط الشبكة ففحص البنية بيرفض: نتحقق من البنية على نسخة
                   من غير التحسين، والأرقام تفضل من النسخة المحسّنة (٨٧ صح) */
                try {
                  var qd2 = sres.info && sres.info.quad ? sres.info.quad : pv.quad;
                  var sres2 = window.TQScanFromQuad(pv.full, qd2, { look: false });
                  if (sres2 && sres2.canvas) {
                    var ps2 = await analyze(sres2.canvas, pct);
                    var merged = ps;
                    merged.plan = ps2.plan; merged.vlines = ps2.vlines; merged.vspan = ps2.vspan;
                    merged.ncols = ps2.ncols; merged.header = ps2.header;
                    window.__dbg = { ok1: structureOk(ps), n1: ps && ps.ncols, v1: ps && ps.vlines, rows1: ps && (ps.rows || []).length, plan1: ps && ps.plan && { w: ps.plan.weeks, per: ps.plan.per, lead: ps.plan.lead, mon: ps.plan.monthly },
                      ok2: structureOk(ps2), n2: ps2 && ps2.ncols, v2: ps2 && ps2.vlines, rows2: ps2 && (ps2.rows || []).length, plan2: ps2 && ps2.plan && { w: ps2.plan.weeks, per: ps2.plan.per, lead: ps2.plan.lead, mon: ps2.plan.monthly },
                      okm: structureOk(merged), vm: merged.vlines, nm: merged.ncols, rowsm: (merged.rows || []).length,
                      vspan1: ps && ps.vspan, vspan2: ps2 && ps2.vspan,
                      nameRows2: (ps2.rows || []).filter(function (r) { return !isHeaderName(r) && String(r.name || '').trim().length >= 2; }).length,
                      pupils2: (function () { try { return rowsToModel(ps2.rows || [], ps2.plan, null).length; } catch (e) { return -1; } })() };
                    if (structureOk(merged)) { scanned = merged; window.__scanInfo = sres.info; }
                  }
                } catch (e8) { console.warn('scan structure retry', e8); }
              }
            }
          }
        } catch (e6) { console.warn('scan failed', e6); $('#reading').hidden = false; }
      }
      parsedList.push(scanned || await analyze(img, pct, res0)); res0 = null;
      /* الجدول ما اتقراش: نجرّب قصّ الورقة بأربع زوايا بـ OpenCV مرة واحدة.
         المسح الضوئي والـ PDF ما بيدفعوش التحميل ده لأنهم بيعدّوا من أول مرة. */
      if (!structureOk(parsedList[parsedList.length - 1]) && window.__tqCvEnhance) {
        try {
          showNote('بنجهّز قراءة الصور أول مرة — تحميل حوالي ١٠ ميجا، بيحصل مرة واحدة وبعدها بيتحفظ على الجهاز.');
          var cvOk = window.__tqCvEnsure ? await window.__tqCvEnsure() : false;
          if (cvOk) {
            var enh2 = window.__tqCvEnhance(img0);
            if (enh2 && enh2.canvas) {
              window.__enh = enh2.info;
              parsedList[parsedList.length - 1] = await analyze(enh2.canvas, pct);
            }
            /* محاولة تانية بعد تسوية الإضاءة (الصورة ÷ نسخة مموّهة): الصورة اللي فيها ظل
               بترفض في المحاولة اللي فوق. الشرط نفسه ما اتغيّرش، والقبول مشروط بشبكة كاملة
               وخطة هندسية ومجموعة شهر غير مشكوك فيها. */
            if (!structureOk(parsedList[parsedList.length - 1]) && window.__tqFlat) {
              try {
                var flat = window.__tqFlat(img0);
                var enh3 = flat ? window.__tqCvEnhance(flat) : null;
                if (enh3 && enh3.canvas) {
                  var p3 = await analyze(enh3.canvas, pct);
                  var inf3 = p3 && p3.plan && p3.plan.infer;
                  if (structureOk(p3) && inf3 && !inf3.ambiguous && !inf3.monthMoved) {
                    window.__enh = enh3.info;
                    parsedList[parsedList.length - 1] = p3;
                  }
                }
              } catch (e5) { console.warn('flat path', e5); }
            }
            /* محاولة تانية بعد تسوية الإضاءة: الصورة اللي فيها ظل بتترفض في المحاولة اللي فوق.
               الشرط نفسه ما اتغيّرش — لو لسه مش مقروء، بترفض زي الأول. */
            if (!structureOk(parsedList[parsedList.length - 1]) && window.__tqFlat) {
              try {
                var flat = window.__tqFlat(img0);
                var enh3 = flat ? window.__tqCvEnhance(flat) : null;
                if (enh3 && enh3.canvas) {
                  var p3 = await analyze(enh3.canvas, pct);
                  var inf3 = p3 && p3.plan && p3.plan.infer;
                  /* بنقبل قراية الظل بس لو الشبكة كاملة ومفيش شك في مجموعة الشهر */
                  if (structureOk(p3) && !(inf3 && (inf3.ambiguous || inf3.monthMoved))) {
                    window.__enh = enh3.info;
                    parsedList[parsedList.length - 1] = p3;
                  }
                }
              } catch (e5) { console.warn('flat path', e5); }
            }
          }
        } catch (e4) { console.warn('opencv path', e4); }
      }
    }
    var badOne = null;
    for (var pi2 = 0; pi2 < parsedList.length; pi2++) { if (!structureOk(parsedList[pi2])) { badOne = parsedList[pi2]; break; } }
    if (badOne) {
      $('#reading').hidden = true;
      $('#btn-cam-primary').disabled = false;
      window.__lastRefuse = { ncols: badOne.ncols || 0, rows: (badOne.rows || []).length, plan: badOne.plan || null };
      showError('مش قادر أقرا الجدول من الصورة دي. صوّري الورقة مستقيمة من فوق، أو استخدمي «امسحي الورقة» وحرّكي النقط الأربعة على زوايا الجدول.');
      return;
    }
    applyParsed(parsedList, pdf);
  } catch (e) {
    console.error(e);
    $('#reading').hidden = true;
    $('#btn-cam-primary').disabled = false;
    showError('تعذّرت القراءة: ' + ((e && e.message) || 'غير معروف') + '. جربي تاني.');
  }
}
/* نفس المعالجة بعد القراءة: تجميع الصفحات، فحص الحجم، ثم العرض */
function applyParsed(parsedList, fromPdf) {
  var parsedRows = [], plan = null, header = null, bandH = 0, ncols = 0, nbands = 0;
  parsedList.forEach(function (pr) {
    (pr.rows || []).forEach(function (r) { parsedRows.push(r); });
    if (!plan && pr.plan) plan = pr.plan;
    if (!header && pr.header) header = pr.header;
    if (pr.bandH > bandH) bandH = pr.bandH;
    if (pr.ncols > ncols) ncols = pr.ncols;
    if ((pr.bands || 0) > nbands) nbands = pr.bands || 0;
  });
  var scale = (lastPrep && lastPrep.scale) || 1;
  var enhK = (window.__enh && window.__enh.scale) ? window.__enh.scale : 1;
  var bandSrc = bandH ? (bandH / scale) / enhK : 0;     // ارتفاع الصف بالبكسل في الصورة الأصلية
  $('#reading').hidden = true;
  $('#btn-cam-primary').disabled = false;
  if (bandSrc && bandSrc < 10) {
    state.rows = []; state.edited = {};
    render();
    showError('الصورة صغيرة جدًا للقراءة الآمنة: كل صف حوالي ' + Math.round(bandSrc) + ' بكسل حتى بعد التحسين، والأرقام مش باينة. الكاميرا هي الطريق هنا — اضغطي الزرار اللي تحت، وصوّري الورقة كاملة جوه الإطار.', true);
    return;
  }
  /* عرض الكشف بالبكسل: بناخد الأكبر بين تقدير التحضير وعرض الصورة اللي اتقرأت فعلاً.
     تقدير التحضير بيطلع أقل من الحقيقة لما الورقة تكون مايلة، فكان بيرفض صور سليمة. */
  var scanW = 0;
  parsedList.forEach(function (pr) { if (pr && pr.width > scanW) scanW = pr.width; });
  var srcLong = Math.max(((lastPrep && lastPrep.src) || 0) / enhK, scanW);
  if (ncols >= 6 && srcLong && srcLong < MIN_SRC_W) {
    state.rows = []; state.edited = {};
    render();
    showError('الصورة صغيرة جدًا: عرض الكشف ' + Math.round(srcLong) + ' بكسل بس (حوالي ' + Math.round(srcLong / 26) + ' بكسل للخانة) حتى بعد التحسين، ومحتاجة ' + MIN_SRC_W + ' بكسل. صوّري الورقة بالكاميرا والورقة كاملة جوه الإطار.', true);
    $('#retry-cam').hidden = false;
    return;
  }
  if (nbands <= 1 && ncols >= 8) {
    state.rows = []; state.edited = {};
    render();
    showError('مش لاقي صفوف الكشف: الورقة باينة بس خطوط الصفوف مش واضحة، فمش هعرض صف واحد بدال الخمسين. صوّري تاني والموبايل فوق الورقة مباشرة، وخلي الورقة كاملة جوه الإطار.', true);
    $('#retry-cam').hidden = false;
    return;
  }
  if (ncols >= 3 && !plan) {
    state.rows = []; state.edited = {};
    render();
    showError('مش لاقي مجموعات الأسابيع في الكشف: المفروض أربع مجموعات، كل واحدة خمسة أعمدة (صفي · منزلي · تقييم · سلوك · متوسط الأسبوع)، وبعدهم المتوسط الشهري وأربع خانات. اتأكدي إن الورقة كاملة جوه الصورة من اليمين للشمال وجرّبي تاني.');
    return;
  }
  var savedNames = loadNames();
  var rows = rowsToModel(parsedRows, plan, savedNames);
  if (!rows.length) {
    showError('مش قادر أقرا الجدول من الصورة دي. صوّري الورقة مستقيمة من فوق، أو استخدمي «امسحي الورقة» وحرّكي النقط الأربعة على زوايا الجدول.');
    return;
  }
  /* فحص ذاتي: أي قيمة ظهرت من غير خطة هندسية وراها = الجدول يترفض.
     ده أرخص تأمين ضد جدول شكله سليم وأرقامه متخمنة. */
  var unbacked = 0;
  if (!(plan && plan.infer)) {
    rows.forEach(function (r) {
      (r.weeks || []).forEach(function (w) { FIELDS.forEach(function (f) { if (w.values[f.key] != null) unbacked++; }); });
      if (r.month && r.month.values) FIELDS.forEach(function (f) { if (r.month.values[f.key] != null) unbacked++; });
    });
  }
  window.__tqUnbacked = unbacked;
  if (unbacked > 0) {
    state.rows = []; state.edited = {};
    render();
    showError('الجدول اللي اتقرا مش مبني على خطة أعمدة معروفة، فمش هعرض أرقام مش مضمونة. صوّري الورقة كاملة وجوا الإطار وجرّبي تاني.');
    return;
  }
  var totalCells = 0, unread = 0;
  rows.forEach(function (r) {
    r.weeks.forEach(function (w) { FIELDS.forEach(function (f) { totalCells++; if (w.flag[f.key]) unread++; }); });
  });
  if (rows.length === 1 && (ncols >= 6 || bandSrc === 0)) {
    state.rows = []; state.edited = {};
    render();
    showError('مقدرتش أحدد صفوف الكشف — طلع صف واحد بس، وده مش كشف كامل. ارفعي نسخة أوضح (PDF أو صورة من الكاميرا مباشرة) عشان الأسماء والأرقام تتقري صح.');
    return;
  }
  /* بوابة العدد: عدد الصفوف أو الأسابيع مش مطابق = رفض ورسالة، مش تحذير وجدول ناقص.
     المتوقع من إعدادات «شكل الكشف» (عدد الأسابيع/الطلاب) على الجهاز، أو من عدد خطوط الجدول نفسه. */
  var expW = 5, expR = 0;
  try {
    var wIn = $('#exp-weeks'), rIn = $('#exp-rows');
    var wv = parseInt((wIn && wIn.value) || '', 10), rv = parseInt((rIn && rIn.value) || '', 10);
    expW = (wv >= 1 && wv <= 12) ? wv : 5;
    expR = (rv >= 1 && rv <= 80) ? rv : 0;
  } catch (eExp) {}
  var nNames = (savedNames || []).length;
  var readW = 0;
  rows.forEach(function (r) { if (r.weeks && r.weeks.length > readW) readW = r.weeks.length; });
  var mismatch = '';
  if (plan && plan.weeks && plan.weeks !== expW) {
    mismatch = 'فهمت إن الكشف ' + plan.weeks + ' أسبوع، والمتوقع ' + expW + '.';
  } else if (readW && readW !== expW) {
    mismatch = 'اتقرأ ' + readW + ' أسبوع، والمتوقع ' + expW + '.';
  } else if (nNames && rows.length !== nNames) {
    mismatch = 'اتقرأ ' + rows.length + ' صف، وقائمة الأسماء فيها ' + nNames + ' اسم.';
  } else if (expR && rows.length !== expR) {
    mismatch = 'اتقرأ ' + rows.length + ' صف، والمتوقع ' + expR + '.';
  } else if (!expR && !nNames && rows.length < 10) {
    mismatch = 'اتقرأ ' + rows.length + ' صف بس، وده مش كشف كامل.';
  } else if (!expR && !nNames && nbands && rows.length < nbands - 2) {
    mismatch = 'عدد خطوط الجدول ' + nbands + ' والصفوف اللي اتقرت ' + rows.length + '.';
  }
  if (mismatch) {
    state.rows = []; state.edited = {};
    render();
    showError('مش قادر أقرا الجدول من الصورة دي (' + mismatch + ') صوّري الورقة مستقيمة من فوق، أو استخدمي «امسحي الورقة» وحرّكي النقط الأربعة على زوايا الجدول. ولو كشفك فعلًا عدد أسابيعه أو طلابه مختلف، ظبطي الرقمين في «شكل الكشف».', true);
    $('#retry-cam').hidden = false;
    return;
  }
  state.rows = rows;
  state.edited = {};
  state.week = 0;
  var p0 = parsedList[0] || {};
  state.arabicHint = !!p0.arabicSeen && !p0.modelCells;
  state.handMode = state.scriptMode === 'hand' || !!((p0.handRows) && p0.handRows * 2 >= rows.length);
  state.tplHint = !!p0.tplUsed;
  state.zeroHint = !!p0.zeroDoubt;
  state.lowRes = !!(lastPrep && lastPrep.lowRes);
  render();
  try { updateShapeBar(plan, parsedRows); } catch (e) { console.warn('shape bar', e); }
  var wk = 0;
  rows.forEach(function (r) { if (r.weeks.length > wk) wk = r.weeks.length; });
  var noteTxt = 'اتقرأ ' + rows.length + ' صف' + (wk ? ' و' + wk + ' أسبوع' : '') + (fromPdf ? ' من ملف PDF' : '') + (state.handMode ? ' — الأرقام بخط الإيد اتقرت على جهازك' : '') + '. المتوسطات ظاهرة تحت' + (flaggedCells().length ? '، والخانات التي عليها «؟» تحتاج إلى مراجعة.' : '.');
  showNote(noteTxt);
}
function loadImage(file) {
  return new Promise(function (resolve, reject) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

/* ---------- الربط ---------- */
function bind() {
  /* قائمة الأسماء: تتخزن على الجهاز وتتطبّق على الجدول الحالي */
  function namesInfo(n) { var el = $('#names-info'); if (el) el.textContent = n ? (n + ' اسم محفوظ') : 'مش محفوظة'; }
  function applyNames() {
    var names = loadNames();
    if (!names.length) return;
    state.rows.forEach(function (r, i) { if (names[i]) { r.name = names[i]; r.nameMissing = false; } });
    render();
  }
  (function initNames() {
    var names = loadNames();
    var ta = $('#names-input');
    if (ta) ta.value = names.join('\n');
    namesInfo(names.length);
  })();
  try {
    var wI = $('#exp-weeks'), rI = $('#exp-rows');
    if (wI && rI) {
      var swv = localStorage.getItem('sm-exp-weeks'), srv = localStorage.getItem('sm-exp-rows');
      if (swv) wI.value = swv; if (srv) rI.value = srv;
      /* افتراضي كشفها: 5 أسابيع x 25 طالب — يشتغل من أول مرة من غير أي ظبط */
      if (!wI.value) wI.value = '5';
      if (!rI.value) rI.value = '25';
      var pushShape = function () {
        var wv2 = parseInt(wI.value || '', 10);
        window.__expShape = { weeks: (wv2 >= 2 && wv2 <= 8) ? wv2 : 5 };
      };
      pushShape();
      var saveShape = function () { try { localStorage.setItem('sm-exp-weeks', wI.value || ''); localStorage.setItem('sm-exp-rows', rI.value || ''); } catch (e) {} pushShape(); };
      wI.addEventListener('change', saveShape); rI.addEventListener('change', saveShape);
    }
  } catch (eShp) {}
  $('#names-save').addEventListener('click', function () {
    var ta = $('#names-input');
    var lines = String(ta && ta.value || '').split('\n').map(function (x) { return x.replace(/\s+/g, ' ').trim(); }).filter(function (x) { return x.length > 0; });
    try { localStorage.setItem(NAMES_KEY, JSON.stringify(lines)); } catch (e) {}
    namesInfo(lines.length);
    applyNames();
    showNote(lines.length ? ('حفظت ' + lines.length + ' اسم. الأسماء دي هتظهر مكان أسماء الكشف.') : 'مسحت قائمة الأسماء.');
  });
  $('#btn-cam-primary').addEventListener('click', openCamera);
  var bScan = $('#btn-scan'); if (bScan) bScan.addEventListener('click', openCamera);
  $('#btn-gallery').addEventListener('click', function () { $('#file-gallery').click(); });
  $('#retry-cam').addEventListener('click', function () { $('#retry-cam').hidden = true; openCamera(); });
  $('#cam-shot').addEventListener('click', shootPhoto);
  $('#cam-cancel').addEventListener('click', closeCamera);
  var _tb = $('#cam-torch'); if (_tb) _tb.addEventListener('click', torchToggle);
  $('#file-gallery').addEventListener('change', function (e) {
    var f = e.target.files[0]; e.target.value = '';
    if (!f) { toast('لم يتم اختيار صورة — حاولي مرة أخرى.'); return; }
    handleFile(f);
  });
  $('#file-camera').addEventListener('change', function (e) {
    var f = e.target.files[0]; e.target.value = '';
    if (!f) { toast('لم تُلتقط صورة التقاط بالكاميرا.'); return; }
    handleFile(f);
  });
  $('#btn-fix-all').addEventListener('click', function () {
    if (!state.rows.length) return;
    if (!confirm('هل تريدين مسح القراءة الحالية والبدء من جديد؟')) return;
    state.rows = []; state.edited = {};
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    if (window.TQStore) window.TQStore.clear();
    var rb0 = $('#restore-bar'); if (rb0) rb0.hidden = true;
    render();
    $('#err').hidden = true;
  });
  $('#tbody').addEventListener('click', function (e) {
    var td = e.target.closest('td.v');
    if (!td) return;
    var ri = parseInt(td.getAttribute('data-row'), 10), wi = parseInt(td.getAttribute('data-w'), 10) || 0, ky = td.getAttribute('data-key');
    /* أي خانة بتفتح صورة خط الإيد والأزرار: «؟» بتفتح قائمة المحتاجين للتأكيد، والمقروءة بتفتح عمودها */
    openQfix(ri, wi, ky);
  });
  $('#week-chips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-w]');
    if (!b) return;
    state.week = parseInt(b.getAttribute('data-w'), 10) || 0;
    render();
  });
  $('#kp-grid').addEventListener('click', function (e) {
    var b = e.target.closest('[data-k]');
    if (!b) return;
    kpPress(b.getAttribute('data-k'));
  });
  window.addEventListener('error', function (e) { showError('حدث خطأ: ' + ((e && e.message) || 'غير معروف')); });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    showError('حدث خطأ: ' + ((r && r.message) || r || 'غير معروف'));
  });
  /* مفيش مفتاح نوع أرقام في الشاشة: القارئ بيقرر بنفسه (موديل الأرقام أول، وtesseract بديل).
     فضل وضع محفوظ من نسخة قديمة؟ بنتجاهله. */
  state.scriptMode = 'auto';
  try { localStorage.removeItem(MODE_KEY); } catch (e) {}
  try {
    var raw = localStorage.getItem(LS_KEY);
    if (raw) {
      var p = JSON.parse(raw);
      if (p && Array.isArray(p.rows) && p.rows.every(function (r) { return Array.isArray(r.weeks); })) {
        state.rows = p.rows;
        state.edited = p.edited || {};
        state.week = p.week || 0;
        render();
        showRestore(null);
      } else {
        localStorage.removeItem(LS_KEY);
      }
    }
  } catch (e) {}
  /* نسخة تانية محفوظة في IndexedDB (فيها الصورة كمان): لو localStorage فاضي نرجّع منها، ولو موجود نكمّل بالصورة بس */
  if (window.TQStore && window.TQStore.loadProgress) window.TQStore.loadProgress().then(function (pr) {
    if (!pr || !Array.isArray(pr.rows) || !pr.rows.length || !pr.photo) return;
    if (state.rows.length) return;          /* فيه نتيجة كاملة محفوظة: مش محتاجين استكمال */
    pendingResume = pr;
    var bar = $('#restore-bar'); if (!bar) return;
    var tx = $('#restore-txt');
    if (tx) tx.textContent = 'في مسح وقف في نصه: اتقرأ ' + pr.rows.length + ' صف. تكمّلي من غير ما تصوري تاني؟';
    var im = $('#restore-img');
    if (im && pr.photo) { try { im.src = URL.createObjectURL(pr.photo); im.hidden = false; } catch (e) {} }
    bar.hidden = false;
    var bc = $('#restore-continue'); if (bc) bc.hidden = false;
  });
  if (window.TQStore) window.TQStore.load().then(function (rec) {
    if (!rec || !Array.isArray(rec.rows) || !rec.rows.length) return;
    if (!state.rows.length && rec.rows.every(function (r) { return Array.isArray(r.weeks); })) {
      state.rows = rec.rows; state.edited = rec.edited || {}; state.week = rec.week || 0; render();
    }
    if (state.rows.length) { if (rec.photo) window.TQStore.setPhoto(rec.photo); showRestore(rec.photo); }
  });
  var rc = $('#restore-continue');
  if (rc) rc.addEventListener('click', function () {
    if (!pendingResume) return;
    var pr = pendingResume; pendingResume = null;
    rc.hidden = true;
    var bar = $('#restore-bar'); if (bar) bar.hidden = true;
    handleFile(pr.photo, { rows: pr.rows, startBand: pr.rows.length });
  });
  if ($('#conv-manual')) $('#conv-manual').addEventListener('click', openManual);
  if ($('#manual')) {
    $('#man-close').addEventListener('click', closeManual);
    $('#man-tbody').addEventListener('click', function (e) {
      var c = e.target.closest('.man-cell');
      if (!c) return;
      mpickOpen(parseInt(c.getAttribute('data-ri'), 10) || 0, parseInt(c.getAttribute('data-w'), 10) || 0, c.getAttribute('data-key'));
    });
    $('#mp-grid').addEventListener('click', function (e) {
      var b = e.target.closest('[data-mv]');
      if (!b) return;
      mpickSet(b.getAttribute('data-mv'));
    });
    $('#mp-close').addEventListener('click', closeMpick);
    var mi = $('#mp-input');
    if (mi) {
      mi.addEventListener('input', function () { var n = normDigits(mi.value); if (n !== mi.value) mi.value = n; });
      mi.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); mpickSet(mi.value); } });
    }
    if ($('#mp-ok')) $('#mp-ok').addEventListener('click', function () { mpickSet($('#mp-input').value); });
    $('#mpick').addEventListener('click', function (e) { if (e.target === $('#mpick')) closeMpick(); });
  }
  if ($('#conv-review')) {
    $('#conv-review').addEventListener('click', function () {
      var list = flaggedCells();
      if (!list.length) { toast('مفيش خانة محتاجة تأكيد'); return; }
      openQfix(list[0].ri, list[0].w, list[0].key);
    });
  }
  if ($('#conv-print')) {
    $('#conv-print').addEventListener('click', function () {
      buildPrintSheet();
      setTimeout(function () { window.print(); }, 120);
    });
  }
  window.addEventListener('beforeprint', function () { try { buildPrintSheet(); } catch (e) {} });
  if ($('#qfix')) {
    $('#qfix-close').addEventListener('click', qfixClose);
    $('#qfix-next').addEventListener('click', function () { qfixStep(1); });
    $('#qfix-prev').addEventListener('click', function () { qfixStep(-1); });
    $('#qfix-grid').addEventListener('click', function (e) {
      var b = e.target.closest('[data-qk]');
      if (!b) return;
      qfixSet(parseInt(b.getAttribute('data-qk'), 10) || 0);
    });
  }
  var rn = $('#restore-new');
  if (rn) rn.addEventListener('click', function () { var b = $('#btn-fix-all'); if (b) b.click(); });
}
var pendingResume = null;
function showRestore(photo) {
  var bar = $('#restore-bar'); if (!bar || !state.rows.length) return;
  bar.hidden = false;
  var im = $('#restore-img');
  if (im) { if (photo) { try { im.src = URL.createObjectURL(photo); im.hidden = false; } catch (e) { im.hidden = true; } } else if (!im.src) im.hidden = true; }
}
document.addEventListener('DOMContentLoaded', bind);

/* خطاف للاختبار المحلي */
window.__raw = async function (url) {
  var img = await new Promise(function (res, rej) {
    var i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { rej(new Error('img')); }; i.src = url;
  });
  var data = await readImage(img, function () {});
  return JSON.stringify({
    textLen: (data && data.text || '').length,
    text: (data && data.text || '').slice(0, 500),
    words: data && data.words ? data.words.length : -1,
    blocks: data && data.blocks ? data.blocks.length : -1
  });
};
window.__dump = async function (url) {
  var img = await new Promise(function (res, rej) {
    var i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { rej(new Error('img')); }; i.src = url;
  });
  var cv = preprocess(img);
  window.__cv = cv;
  return JSON.stringify({ w: cv.width, h: cv.height, data: cv.toDataURL('image/png') });
};
window.__raw2 = async function (url) {
  var img = await new Promise(function (res, rej) {
    var i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { rej(new Error('img')); }; i.src = url;
  });
  var cv = preprocess(img);
  var w = await Tesseract.createWorker('eng', 1, {});
  await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '0123456789' });
  var res = await w.recognize(cv, {}, { text: true, blocks: true });
  var d = res.data || {};
  var ws = [];
  (d.blocks||[]).forEach(function(b){(b.paragraphs||[]).forEach(function(p){(p.lines||[]).forEach(function(l){(l.words||[]).forEach(function(x){ws.push(x.text+':'+Math.round(x.confidence)+'@'+Math.round(x.bbox.x0)+','+Math.round(x.bbox.y0));});});});});
  return JSON.stringify({ text: (d.text||'').replace(/\n/g,' | ').slice(0,400), words: ws.slice(0,40) });
};
window.__readUrl = async function (url) {
  var img = await new Promise(function (res, rej) {
    var i = new Image();
    i.onload = function () { res(i); };
    i.onerror = function () { rej(new Error('img')); };
    i.src = url;
  });
  var parsed = await analyze(img, function (p) { $('#pct').textContent = Math.round(p*100) + '%'; });
  var rows = rowsToModel(parsed.rows || []);
  state.rows = rows; state.edited = {}; state.week = 0;
  try { render(); } catch (e) { window.__err2 = e.message + ' @@ ' + String(e.stack || '').split('\n').slice(0, 4).join(' | '); }
  return JSON.stringify(parsed.rows.map(function (r) { return { n: r.name, d: r.nums.map(function (x) { return x.v + '@' + Math.round(x.conf); }) }; }));
};

/* ===== أدوات المعلم (طبقة مستقلة فوق قراءة الكشف) ===== */
(function () {
  'use strict';
  var K = { theme: 'ts_theme', note: 'ts_note', pin: 'ts_pin', log: 'ts_log', hist: 'ts_hist', lastHist: 'ts_hist_sig' };
  function get(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function put(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function el(id) { return document.getElementById(id); }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function applyTheme(t) { document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light'); put(K.theme, t); }
  applyTheme(get(K.theme, 'light'));

  function logIt(m) {
    var a = [];
    try { a = JSON.parse(get(K.log, '[]')); } catch (e) { a = []; }
    a.unshift({ t: Date.now(), m: m });
    put(K.log, JSON.stringify(a.slice(0, 120)));
  }

  function hash(s) { var h = 5381, i; for (i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h); }
  function pinOn() { return !!get(K.pin, ''); }
  function showLock() { if (pinOn()) { el('tl-lock').hidden = false; setTimeout(function () { try { el('tl-lock-in').focus(); } catch (e) {} }, 60); } }

  var ITEMS = [
    { id: 'calc', ic: '\u00F7', label: 'الحاسبة' },
    { id: 'note', ic: '\u25A4', label: 'المفكرة' },
    { id: 'theme', ic: '\uD83C\uDF17', label: 'الوضع الغامق / الفاتح' },
    { id: 'search', ic: '\uD83D\uDD0D', label: 'بحث بالاسم' },
    { id: 'share', ic: '\uD83D\uDCE4', label: 'مشاركة التطبيق' },
    { id: 'pin', ic: '\uD83D\uDD12', label: 'قفل التطبيق (PIN)' },
    { id: 'log', ic: '\uD83D\uDD58', label: 'سجل العمليات' },
    { id: 'xls', ic: '\uD83D\uDCCA', label: 'تصدير Excel' },
    { id: 'manual', ic: '\u2328\uFE0F', label: 'إدخال يدوي (نفس شكل الكشف)' },
    { id: 'print', ic: '\uD83D\uDDA8\uFE0F', label: 'طباعة / PDF بحجم A4' },
    { id: 'hist', ic: '\uD83D\uDDC2\uFE0F', label: 'سجل الكشوف السابقة' },
    { id: 'about', ic: '\u2139\uFE0F', label: 'عن التطبيق' }
  ];
  function buildMenu() {
    var box = el('tl-menu-inner'); box.innerHTML = '';
    ITEMS.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'tl-item'; b.setAttribute('role', 'menuitem');
      b.innerHTML = '<span class="ic">' + it.ic + '</span><span>' + it.label + '</span>';
      b.addEventListener('click', function () { closeMenu(); run(it.id); });
      box.appendChild(b);
    });
  }
  function openMenu() { buildMenu(); el('tl-menu').hidden = false; }
  function closeMenu() { el('tl-menu').hidden = true; }

  function panel(title, html) {
    var box = el('tl-panel-box');
    box.innerHTML = '<h3><span>' + title + '</span><button class="tl-x" type="button" aria-label="إغلاق">\u00D7</button></h3>' + html;
    box.querySelector('.tl-x').addEventListener('click', closePanel);
    el('tl-panel').hidden = false;
    return box;
  }
  function closePanel() { el('tl-panel').hidden = true; }

  function calcEval(expr) {
    var s = String(expr).replace(/\u00D7/g, '*').replace(/\u00F7/g, '/').replace(/\u2212/g, '-').replace(/\u066B/g, '.').replace(/,/g, '.');
    if (!s) return null;
    s = s.replace(/%/g, '/100');
    if (!/^[0-9+\-*/(). ]+$/.test(s)) return null;
    var i = 0;
    function num() { var st = i; while (i < s.length && /[0-9.]/.test(s[i])) i++; var t = s.slice(st, i); if (!t) return null; var v = parseFloat(t); return isNaN(v) ? null : v; }
    function factor() {
      if (s[i] === '(') { i++; var v = add(); if (s[i] === ')') i++; return v; }
      if (s[i] === '-') { i++; var w = factor(); return w == null ? null : -w; }
      if (s[i] === '+') { i++; return factor(); }
      return num();
    }
    function mul() {
      var v = factor(); if (v == null) return null;
      while (s[i] === '*' || s[i] === '/') { var o = s[i++]; var r = factor(); if (r == null) return null; v = o === '*' ? v * r : v / r; }
      return v;
    }
    function add() {
      var v = mul(); if (v == null) return null;
      while (s[i] === '+' || s[i] === '-') { var o = s[i++]; var r = mul(); if (r == null) return null; v = o === '+' ? v + r : v - r; }
      return v;
    }
    var v = add();
    if (v == null || i !== s.length || !isFinite(v)) return null;
    return Math.round(v * 1e10) / 1e10;
  }
  function openCalc() {
    var box = panel('حاسبة دقيقة', '' +
      '<input id="tl-calc-disp" readonly value="" placeholder="0" aria-label="الشاشة">' +
      '<div id="tl-calc-res"></div>' +
      '<div class="tl-calc-grid" id="tl-calc-grid"></div>');
    var disp = box.querySelector('#tl-calc-disp'), res = box.querySelector('#tl-calc-res'), grid = box.querySelector('#tl-calc-grid');
    var keys = [
      ['C', 'fn'], ['\u232B', 'fn'], ['%', 'op'], ['\u00F7', 'op'],
      ['7', ''], ['8', ''], ['9', ''], ['\u00D7', 'op'],
      ['4', ''], ['5', ''], ['6', ''], ['\u2212', 'op'],
      ['1', ''], ['2', ''], ['3', ''], ['+', 'op'],
      ['0', ''], ['.', ''], ['=', 'eq']
    ];
    function upd() { var v = calcEval(disp.value); res.textContent = (disp.value && v != null) ? ('= ' + v) : ''; return v; }
    keys.forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = k[0]; if (k[1]) b.className = k[1];
      b.addEventListener('click', function () {
        var t = k[0];
        if (t === 'C') disp.value = '';
        else if (t === '\u232B') disp.value = disp.value.slice(0, -1);
        else if (t === '=') { var v = calcEval(disp.value); if (v != null) { disp.value = String(v); logIt('حاسبة: ' + v); } }
        else disp.value += t;
        upd();
      });
      grid.appendChild(b);
    });
    disp.addEventListener('input', upd);
    setTimeout(function () { try { disp.focus(); } catch (e) {} }, 60);
  }

  function openNote() {
    var box = panel('المفكرة', '<textarea id="tl-note" placeholder="اكتبي هنا أي ملاحظات على الكشف أو الفصل…"></textarea>' +
      '<div class="tl-row"><button class="tl-btn" id="tl-note-save" type="button">حفظ</button><button class="tl-btn gh" id="tl-note-clear" type="button">مسح</button></div>' +
      '<p class="tl-hint" id="tl-note-hint">الملاحظات بتتحفظ على الجهاز ده وتفضل موجودة لما ترجعي تاني.</p>');
    var ta = box.querySelector('#tl-note'), hint = box.querySelector('#tl-note-hint');
    ta.value = get(K.note, '');
    var t = null;
    ta.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () { put(K.note, ta.value); hint.textContent = 'اتحفظت ' + new Date().toLocaleTimeString('ar-EG'); }, 500);
    });
    box.querySelector('#tl-note-save').addEventListener('click', function () { put(K.note, ta.value); logIt('حفظ المفكرة'); hint.textContent = 'اتحفظت \u2713'; });
    box.querySelector('#tl-note-clear').addEventListener('click', function () { ta.value = ''; put(K.note, ''); logIt('مسح المفكرة'); hint.textContent = 'المفكرة اتفرغت.'; });
  }

  function openSearch() {
    var box = panel('بحث بالاسم', '<input class="tl-input" id="tl-q" placeholder="اكتبي جزء من الاسم">' +
      '<p class="tl-hint" id="tl-q-info">البحث بيشتغل على جدول المتوسطات الظاهر.</p>');
    var inp = box.querySelector('#tl-q'), info = box.querySelector('#tl-q-info');
    function rows() { return Array.prototype.slice.call(document.querySelectorAll('#avg-body tr')); }
    function apply() {
      var q = inp.value.trim();
      var all = rows(), hit = 0;
      all.forEach(function (tr) {
        var n = tr.querySelector('td.n');
        var txt = n ? n.textContent : '';
        var ok = !q || txt.indexOf(q) !== -1;
        tr.style.display = ok ? '' : 'none';
        if (ok && q) hit++;
      });
      info.textContent = !all.length ? 'مفيش جدول لسه — اقرئي كشف الأول.' : (q ? (hit + ' صف ظاهر من ' + all.length) : ('الجدول فيه ' + all.length + ' صف.'));
    }
    inp.addEventListener('input', apply);
    apply();
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 60);
  }

  function openShare() {
    var url = location.href.split('?')[0];
    var box = panel('مشاركة التطبيق', '<p class="tl-hint" style="margin-top:0">ابعتيه لأي حد من هنا:</p>' +
      '<div class="tl-row"><button class="tl-btn" id="tl-sh" type="button">مشاركة</button><button class="tl-btn gh" id="tl-cp" type="button">نسخ الرابط</button></div>' +
      '<p class="tl-hint" id="tl-sh-msg">' + esc(url) + '</p>');
    box.querySelector('#tl-sh').addEventListener('click', function () {
      if (navigator.share) { navigator.share({ title: 'مساعد المعلم', text: 'تطبيق قراءة الكشف وحساب المتوسطات', url: url }).then(function () { logIt('مشاركة التطبيق'); }).catch(function () {}); }
      else box.querySelector('#tl-sh-msg').textContent = 'المشاركة مش متاحة هنا — استخدمي «نسخ الرابط».';
    });
    box.querySelector('#tl-cp').addEventListener('click', function () {
      var done = function () { box.querySelector('#tl-sh-msg').textContent = 'اتنسخ الرابط \u2713'; logIt('نسخ رابط التطبيق'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { box.querySelector('#tl-sh-msg').textContent = url; });
      else { box.querySelector('#tl-sh-msg').textContent = url; }
    });
  }

  function openPin() {
    var on = pinOn();
    var box = panel('قفل التطبيق', on
      ? '<p class="tl-hint" style="margin-top:0">القفل شغال. تقدري تغيّريه أو تشيليه.</p>' +
        '<input class="tl-input" id="tl-pin-a" inputmode="numeric" placeholder="الرمز القديم">' +
        '<div class="tl-row"><button class="tl-btn" id="tl-pin-off" type="button">شيل القفل</button><button class="tl-btn gh" id="tl-pin-new" type="button">رمز جديد</button></div>'
      : '<p class="tl-hint" style="margin-top:0">اختاري رمز من 4 أرقام على الأقل. القفل بيمنع فتح التطبيق على الجهاز ده.</p>' +
        '<input class="tl-input" id="tl-pin-a" inputmode="numeric" placeholder="الرمز الجديد">' +
        '<input class="tl-input" id="tl-pin-b" inputmode="numeric" placeholder="تأكيد الرمز" style="margin-top:8px">' +
        '<div class="tl-row"><button class="tl-btn" id="tl-pin-set" type="button">حفظ الرمز</button></div>');
    var msg = document.createElement('p'); msg.className = 'tl-hint'; box.appendChild(msg);
    function take(id) { var e = box.querySelector('#' + id); return e ? e.value.trim() : ''; }
    var setBtn = box.querySelector('#tl-pin-set');
    if (setBtn) setBtn.addEventListener('click', function () {
      var a = take('tl-pin-a'), b = take('tl-pin-b');
      if (!/^[0-9]{4,8}$/.test(a)) { msg.textContent = 'الرمز لازم يكون من 4 لـ8 أرقام.'; return; }
      if (a !== b) { msg.textContent = 'الرمزين مش زي بعض.'; return; }
      put(K.pin, hash(a)); logIt('تفعيل قفل PIN'); msg.textContent = 'القفل اتفعّل \u2713'; closePanel();
    });
    var offBtn = box.querySelector('#tl-pin-off');
    if (offBtn) offBtn.addEventListener('click', function () {
      if (hash(take('tl-pin-a')) !== get(K.pin, '')) { msg.textContent = 'الرمز غلط.'; return; }
      put(K.pin, ''); logIt('إلغاء قفل PIN'); msg.textContent = 'القفل اتشال \u2713'; closePanel();
    });
    var newBtn = box.querySelector('#tl-pin-new');
    if (newBtn) newBtn.addEventListener('click', function () {
      if (hash(take('tl-pin-a')) !== get(K.pin, '')) { msg.textContent = 'الرمز القديم غلط.'; return; }
      closePanel(); put(K.pin, ''); openPin();
    });
  }

  function openLog() {
    var a = [];
    try { a = JSON.parse(get(K.log, '[]')); } catch (e) { a = []; }
    var html = a.length ? a.map(function (r) {
      var d = new Date(r.t);
      return '<div class="tl-logrow"><b>' + esc(d.toLocaleDateString('ar-EG')) + ' ' + esc(d.toLocaleTimeString('ar-EG')) + '</b> — ' + esc(r.m) + '</div>';
    }).join('') : '<p class="tl-hint">مفيش عمليات مسجّلة لسه.</p>';
    var box = panel('سجل العمليات', html + '<div class="tl-row"><button class="tl-btn gh" id="tl-log-clear" type="button">مسح السجل</button></div>');
    box.querySelector('#tl-log-clear').addEventListener('click', function () { put(K.log, '[]'); closePanel(); });
  }

  function exportXls() {
    var t = document.querySelector('#avg-card table');
    if (!t) { alert('مفيش جدول للتصدير — اقرئي كشف الأول.'); return; }
    var html = '<html dir="rtl"><head><meta charset="utf-8"></head><body>' + t.outerHTML + '</body></html>';
    var blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'كشف-المتوسطات-' + new Date().toISOString().slice(0, 10) + '.xls';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    logIt('تصدير Excel');
  }

  function snapshot() {
    try {
      var rows = window.state && window.state.rows;
      if (!rows || !rows.length) return;
      var sig = rows.length + '|' + (rows[0].name || '') + '|' + (rows[rows.length - 1].name || '') + '|' + JSON.stringify(rows).length;
      if (get(K.lastHist, '') === sig) return;
      put(K.lastHist, sig);
      var h = [];
      try { h = JSON.parse(get(K.hist, '[]')); } catch (e) { h = []; }
      h.unshift({ t: Date.now(), n: rows.length, rows: rows });
      put(K.hist, JSON.stringify(h.slice(0, 8)));
      logIt('قراءة كشف: ' + rows.length + ' صف');
    } catch (e) {}
  }
  function openHist() {
    var h = [];
    try { h = JSON.parse(get(K.hist, '[]')); } catch (e) { h = []; }
    var html = h.length ? h.map(function (r, i) {
      var d = new Date(r.t);
      return '<div class="tl-logrow" style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
        '<span><b>' + esc(d.toLocaleDateString('ar-EG')) + ' ' + esc(d.toLocaleTimeString('ar-EG')) + '</b> — ' + r.n + ' صف</span>' +
        '<button class="tl-btn" type="button" data-h="' + i + '" style="flex:none;padding:7px 12px;font-size:12.5px">استرجاع</button></div>';
    }).join('') : '<p class="tl-hint">مفيش كشوف محفوظة لسه.</p>';
    var box = panel('سجل الكشوف السابقة', html);
    Array.prototype.forEach.call(box.querySelectorAll('[data-h]'), function (b) {
      b.addEventListener('click', function () {
        var i = parseInt(b.getAttribute('data-h'), 10), rec = h[i];
        if (!rec || !window.state) return;
        window.state.rows = rec.rows; window.state.edited = {};
        if (typeof window.render === 'function') window.render();
        logIt('استرجاع كشف قديم (' + rec.n + ' صف)');
        closePanel();
      });
    });
  }

  function openAbout() {
    panel('عن التطبيق', '<p class="tl-hint" style="margin-top:0;font-size:13px;line-height:2">' +
      'تطبيق «مساعد المعلم» لقراءة كشف الدرجات الورقي وحساب المتوسطات الأسبوعية والشهرية تلقائيًا.<br>' +
      'التطبيق من عمل وصاحبة الفكرة: <b>Mervat Samir Dahy</b><br>' +
      'الخانة اللي عليها «؟» معناها إن الرقم مش واضح، ومش بتدخل في أي متوسط لحد ما تراجعيه.' +
      '</p>');
  }

  function run(id) {
    if (id === 'calc') openCalc();
    else if (id === 'note') openNote();
    else if (id === 'theme') { var t = get(K.theme, 'light') === 'dark' ? 'light' : 'dark'; applyTheme(t); logIt('تغيير المظهر: ' + (t === 'dark' ? 'غامق' : 'فاتح')); }
    else if (id === 'search') openSearch();
    else if (id === 'share') openShare();
    else if (id === 'pin') openPin();
    else if (id === 'log') openLog();
    else if (id === 'xls') exportXls();
    else if (id === 'print') { logIt('طباعة / PDF'); buildPrintSheet(); setTimeout(function () { window.print(); }, 120); }
    else if (id === 'manual') { setTimeout(openManual, 60); }
    else if (id === 'hist') openHist();
    else if (id === 'about') openAbout();
  }

  function init() {
    if (!el('tl-fab')) return;
    el('tl-fab').addEventListener('click', openMenu);
    el('tl-menu').addEventListener('click', function (e) { if (e.target === el('tl-menu')) closeMenu(); });
    el('tl-panel').addEventListener('click', function (e) { if (e.target === el('tl-panel')) closePanel(); });
    var li = el('tl-lock-in');
    function tryLock() {
      if (hash(li.value) === get(K.pin, '')) { el('tl-lock').hidden = true; li.value = ''; }
      else { el('tl-lock-msg').textContent = 'الرمز غلط، جرّبي تاني.'; li.value = ''; }
    }
    if (li) {
      li.addEventListener('keydown', function (e) { if (e.key === 'Enter') tryLock(); });
      li.addEventListener('input', function () { if (li.value.length >= 4) tryLock(); });
    }
    showLock();
    if (typeof window.render === 'function') {
      var orig = window.render;
      window.render = function () {
        var out = orig.apply(this, arguments);
        try { snapshot(); } catch (e) {}
        return out;
      };
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

/* ---------- تأكيد شكل الكشف: بيظهر بس لما الشكل مش واضح من الورقة ---------- */
var shapeState = null;
var AR_D = '٠١٢٣٤٥٦٧٨٩';
function arNum(n) { return String(n).split('').map(function (d) { return AR_D[+d] || d; }).join(''); }
function shapeMonLabel(m) { return m === 'none' ? 'مفيش' : (m === 'near' ? 'جنب الاسم' : 'الطرف التاني'); }
function shapeNumLabel(nu) { return nu === 'none' ? 'مفيش' : (nu === 'front' ? 'الشمال' : 'اليمين'); }

function shapeSentence(plan) {
  var inf = plan && plan.infer;
  if (!inf) return '';
  var w = plan.weeks || 0, per = plan.per || 0, mon = plan.monthly > 0;
  var t = 'قرأت الكشف ' + arNum(w) + ' أسابيع × ' + arNum(per) + ' خانات';
  if (mon) t += ' + متوسط الشهر';
  t += '، والاسم على ' + (inf.nameRight ? 'اليمين' : 'الشمال') + '. صح؟';
  return t;
}

function shapePaint() {
  if (!shapeState) return;
  $('#shape-text').textContent = shapeSentence(shapeState.plan);
  $('#sh-w-val').textContent = arNum(shapeState.weeks);
  $('#sh-per').textContent = arNum(shapeState.per);
  $('#sh-mon').textContent = shapeMonLabel(shapeState.monthly);
  $('#sh-num').textContent = shapeNumLabel(shapeState.num);
}

function shapeApply() {
  var st = shapeState;
  if (!st) return;
  var plan = window.__tqRebuildPlan ? window.__tqRebuildPlan(st.plan, {
    per: st.per, weeks: st.weeks, monthly: st.monthly, num: st.num
  }) : null;
  $('#shape-card').hidden = false;
  $('#shape-panel').hidden = false;
  if (!plan) {
    var e = $('#sh-err');
    if (e) { e.hidden = false; e.textContent = 'الأرقام دي مش متوافقة مع عدد الأعمدة في الورقة (' + arNum(st.plan.infer.n) + ' عمود). ظبطي الأسابيع أو الخانات.'; }
    return;
  }
  var rows = rowsToModel(st.rows, plan, loadNames());
  if (!rows.length) {
    var e2 = $('#sh-err');
    if (e2) { e2.hidden = false; e2.textContent = 'الشكل ده ما طلّعش صفوف. رجّعي التعديل أو جرّبي صورة تانية.'; }
    return;
  }
  state.rows = rows;
  state.edited = {};
  state.week = 0;
  shapeState.plan = plan;
  $('#shape-card').hidden = true;
  $('#shape-panel').hidden = true;
  render();
  showNote('ظبطت الشكل: ' + shapeSentence(plan).replace(' صح؟', ''));
}

function updateShapeBar(plan, parsedRows) {
  var card = $('#shape-card');
  if (!card) return;
  var inf = plan && plan.infer;
  /* مش بنسأل غير لما الهندسة نفسها مش حاسمة */
  if (!inf || !inf.ambiguous) { card.hidden = true; shapeState = null; return; }
  shapeState = {
    plan: plan, rows: parsedRows || [],
    weeks: plan.weeks || 0, per: plan.per || 0,
    monthly: (plan.monthly > 0 ? (inf.nameRight ? (inf.monthly === (plan.weeks || 0)) ? 'near' : 'far' : (inf.monthly === 0 ? 'near' : 'far')) : 'none'),
    num: (inf.numIdx < 0 ? 'none' : (inf.numIdx === 0 ? 'front' : 'end'))
  };
  shapePaint();
  $('#shape-panel').hidden = true;
  $('#sh-err').hidden = true;
  card.hidden = false;
}

(function bindShape() {
  function on(id, fn) { var el = $(id); if (el) el.addEventListener('click', fn); }
  on('#shape-ok', function () { var c = $('#shape-card'); if (c) c.hidden = true; });
  on('#shape-edit', function () { var p = $('#shape-panel'); if (p) p.hidden = false; });
  on('#sh-cancel', function () { var p = $('#shape-panel'); if (p) p.hidden = true; });
  on('#sh-w-minus', function () { if (!shapeState) return; shapeState.weeks = Math.max(1, shapeState.weeks - 1); shapePaint(); });
  on('#sh-w-plus', function () { if (!shapeState) return; shapeState.weeks = Math.min(12, shapeState.weeks + 1); shapePaint(); });
  on('#sh-per', function () {
    if (!shapeState) return;
    shapeState.per = shapeState.per === 5 ? 4 : 5;
    shapePaint();
  });
  on('#sh-mon', function () {
    if (!shapeState) return;
    shapeState.monthly = shapeState.monthly === 'none' ? 'near' : (shapeState.monthly === 'near' ? 'far' : 'none');
    shapePaint();
  });
  on('#sh-num', function () {
    if (!shapeState) return;
    shapeState.num = shapeState.num === 'none' ? 'front' : (shapeState.num === 'front' ? 'end' : 'none');
    shapePaint();
  });
  on('#sh-apply', shapeApply);
})();

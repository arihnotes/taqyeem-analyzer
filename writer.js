/* قوالب خط القلم: متوسّطات أشكال الأرقام من كشوف مرمر نفسها (اتبنيت مرة واحدة من كشفها المصحّح).
   بتستخدم كصوت تالت: الموديل العام أول، ولو مش متأكد نشوف قوالب خطها. */
(function () {
  var T = null;
  var ready = fetch('writer-templates.json').then(function (r) { return r.json(); }).then(function (j) {
    T = {}; Object.keys(j.digits || {}).forEach(function (k) { T[k] = Float32Array.from(j.digits[k]); });
    return true;
  }).catch(function () { return false; });
  window.__writerReady = ready;
  function cos(a, b) {
    var s = 0, sa = 0, sb = 0, n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) { sa += a[i] * a[i]; sb += b[i] * b[i]; s += a[i] * b[i]; }
    if (!sa || !sb) return 0;
    return s / Math.sqrt(sa * sb);
  }
  /* بترجّع {v, sim} لو الرقم واضح من خطها، أو null */
  window.TQWriter = {
    ready: ready,
    has: function () { return !!T; },
    classify: function (glyph, modelTop) {
      if (!T || !glyph || !glyph.length) return null;
      var best = -1, bi = -1, second = -1;
      for (var k in T) {
        var s = cos(glyph, T[k]);
        if (s > best) { second = best; best = s; bi = +k; } else if (s > second) second = s;
      }
      if (bi < 0) return null;
      if (best < 0.70 || best - second < 0.03) return null;
      /* لازم إما تشابه عالي جدًا، أو الموديل العام كمان بيقول نفس الرقم */
      if (best < 0.85 && modelTop !== bi) return null;
      return { v: bi, sim: best };
    }
  };
})();

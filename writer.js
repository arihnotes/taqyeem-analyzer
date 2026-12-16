/* قوالب خط القلم: مفيش أي قوالب منشورة على السيرفر.
   أي تخصيص لخط المستخدم بيتبني على جهازه هو من كشفه هو، وبيتخزن في IndexedDB (calib.js)،
   وما بيتنشرش ولا بيتبعت لأي سيرفر. التطبيق لأي حد بيشتغل بالموديل العام بس. */
(function () {
  window.__writerReady = Promise.resolve(false);
  window.TQWriter = {
    ready: window.__writerReady,
    has: function () { return false; },
    classify: function () { return null; }
  };
})();

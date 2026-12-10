(function () {
  try {
    var isTauri = '__TAURI_INTERNALS__' in window;
    var cleanPath = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
    var isAppRoute =
      /(?:^|\/)app$/.test(cleanPath) ||
      /[?&]mode=app(?:&|$)/.test(window.location.search || '');
    var resolved = 'light';
    if (isTauri) {
      var calcSaved = localStorage.getItem('onc-calc-color-scheme');
      resolved =
        calcSaved === 'system'
          ? 'light dark'
          : calcSaved === 'light'
            ? 'light'
            : 'dark';
    } else if (isAppRoute) {
      var pageSaved = localStorage.getItem('onc-page-color-scheme');
      if (pageSaved === 'dark' || pageSaved === 'light') {
        resolved = pageSaved;
      } else {
        var webCalc = localStorage.getItem('onc-calc-color-scheme');
        resolved = webCalc === 'light' ? 'dark' : 'light';
      }
    }
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = resolved;
    var osDark =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var effectiveScheme =
      resolved === 'light dark' ? (osDark ? 'dark' : 'light') : resolved;
    document.documentElement.setAttribute('data-color-scheme', effectiveScheme);
  } catch (_e) {}
})();

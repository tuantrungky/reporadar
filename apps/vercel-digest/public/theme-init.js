(function () {
  var bgMap = {
    paper: '#F6F1E7',
    mist: '#EEF1F4',
    dusk: '#2B2F36',
    night: '#0E1013',
  };
  var pref = 'auto';
  try {
    var saved = localStorage.getItem('radar-theme-pref');
    if (
      saved === 'auto' ||
      saved === 'paper' ||
      saved === 'mist' ||
      saved === 'dusk' ||
      saved === 'night'
    ) {
      pref = saved;
    }
  } catch (e) {}
  var resolved = pref;
  if (pref === 'auto') {
    var isDark =
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    resolved = isDark ? 'night' : 'paper';
  }
  document.documentElement.dataset.theme = resolved;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta && bgMap[resolved]) {
    meta.setAttribute('content', bgMap[resolved]);
  }
  var sizePx = 16;
  try {
    var rawPx = Number(localStorage.getItem('radar-font-size-px'));
    if (Number.isFinite(rawPx) && rawPx >= 13 && rawPx <= 24) {
      sizePx = Math.round(rawPx);
    } else {
      var legacySize = localStorage.getItem('radar-font-size');
      if (legacySize === 'sm') sizePx = 15;
      else if (legacySize === 'md') sizePx = 17;
      else if (legacySize === 'lg') sizePx = 19;
    }
  } catch (e) {}
  document.documentElement.style.setProperty('--reader-font-size', sizePx + 'px');
  var family = 'sans';
  try {
    var rawFam = localStorage.getItem('radar-font-family');
    if (rawFam === 'serif' || rawFam === 'sans') family = rawFam;
  } catch (e) {}
  document.documentElement.dataset.fontFamily = family;
})();

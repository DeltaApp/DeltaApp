// The Linux app starts at tauri://localhost, with no path. Newer WebKitGTK then ignores history.replaceState(), which
// SvelteKit needs as it starts, and the window stays blank.
if (location.href === 'tauri://localhost') history.replaceState(null, '', '/');

// not in a frame: the page around it could lead clicks onto the app. Servers should send `frame-ancestors 'none'` as well
if (window.top !== window.self) location.replace('about:blank');

// in the <head>, so nothing is painted before the colours are known
if (location.hostname === 's.ily.cat') document.documentElement.classList.add('pink');

// apply the saved theme before first paint so the loading skeleton matches it
try {
  var t =
    localStorage.getItem('theme') ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  // there is no <body> yet: this runs as soon as the parser adds it, still before the first paint
  new MutationObserver(function (_, o) {
    if (!document.body) return;
    o.disconnect();
    document.body.classList.add(t);
  }).observe(document.documentElement, { childList: true });
} catch (e) {}

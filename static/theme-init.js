// apply the saved theme before first paint so the loading skeleton matches it
try {
  var t =
    localStorage.getItem('theme') ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.body.classList.add(t);
} catch (e) {}

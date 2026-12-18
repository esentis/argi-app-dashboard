// Apply the saved theme before the first paint, so a dark choice never flashes light.
(function () {
  var t = localStorage.getItem('theme');
  var dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();

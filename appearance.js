'use strict';

function setAppearance(theme) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#111824' : '#f5f7fc';
}
try { setAppearance(localStorage.getItem('mobile-tm-theme')); }
catch { setAppearance('light'); }

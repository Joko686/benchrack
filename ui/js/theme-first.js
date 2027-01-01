// Runs before the page is drawn, so that it does not flash in the wrong colours.
'use strict';
try {
  const theme = localStorage.getItem('theme');
  if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
} catch {
  // Without storage the theme of the system is used.
}

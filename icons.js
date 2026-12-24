'use strict';
const $ = (q, root = document) => root.querySelector(q);
const $$ = (q, root = document) => [...root.querySelectorAll(q)];
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
 profile:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1Z',
 fullscreen:'M9 3H4a1 1 0 0 0-1 1v5m12-6h5a1 1 0 0 1 1 1v5M3 15v5a1 1 0 0 0 1 1h5m6 0h5a1 1 0 0 0 1-1v-5',
 sidebarClose:'M9 3H3v18h18V3H9Zm0 0v18m7-13-4 4 4 4',
 sidebarOpen:'M9 3H3v18h18V3H9Zm0 0v18m4-13 4 4-4 4',
 calendar:'M4 5h16v16H4V5Zm3-3v6m10-6v6M4 10h16M8 14h1m6 0h1M8 17h1',
 book:'M3 4h5c2 0 4 1 4 3v14c0-2-2-3-4-3H3V4Zm18 0h-5c-2 0-4 1-4 3v14c0-2 2-3 4-3h5V4Z',
 file:'M14 2H5v20h14V7l-5-5Zm0 0v6h5M8 12h8M8 16h6',
 reading:'M4 3h16v18H4V3Zm4 5h8M8 12h8M8 16h5',
 layers:'m12 3 10 5-10 5L2 8l10-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
 translate:'M3 5h12M9 2v3M6 5c0 5 3 8 7 10M13 5c-1 5-5 9-10 11m11 5 4-10 4 10m-6-4h4',
 practice:'M12 3H4v18h16v-9M8 8h3m-3 4h1m2 4 1-4 8-8 2 2-8 8-3 2Zm7-10 2 2',
 eraser:'M11 20H7l-5-5 12-12 8 8-9 9H9m-2-10 8 8m-4 2h11',
 undo:'M4 10h11a6 6 0 0 1 0 12h-4M4 10l6-6m-6 6 6 6',
 redo:'M20 10H9a6 6 0 0 0 0 12h4m7-12-6-6m6 6-6 6',
 trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
 marker:'m4 15 5 5 3-3 3-1 7-7-7-7-7 7-1 3-3 3Zm3-3 5 5M3 21h5l-4-4-1 4Z',
 hand:'M7 13V5a1.8 1.8 0 0 1 3.6 0v6-7a1.8 1.8 0 0 1 3.6 0v7-5a1.8 1.8 0 0 1 3.6 0v6-3a1.8 1.8 0 0 1 3.6 0v5a8 8 0 0 1-8 8H12c-3 0-5-2-7-5l-3-5q0-3 3-1l2 2',
 back:'M20 12H4m6-6-6 6 6 6',
 pen:'m16 3 5 5-12 12-6 1 1-6L16 3Zm-2 2 5 5M4 15l5 5',
 bookmark:'M6 3h12v19l-6-4-6 4V3Z',
 star:'m12 3 2.9 5.9 6.5 1-4.7 4.6 1.1 6.5-5.8-3.1L6.2 21l1.1-6.5-4.7-4.6 6.5-1Z',
 eye:'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
 help:'M9.2 8a3 3 0 0 1 5.7 1c0 2-3 2-3 4m.1 3h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
 cursor:'m4 3 15 9-8 1-3 7L4 3Z',
 chevron:'m7 10 5 5 5-5',
 expand:'m8 3-5 5m0-5h5M3 3v5m13 13 5-5m0 5h-5m5 0v-5',
 print:'M6 9V3h12v6M6 18H3V9h18v9h-3M6 15h12v7H6v-7Zm12-3h.01',
 spark:'m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z',
 arrow:'M4 12h16m-6-6 6 6-6 6',
 external:'M14 3h7v7m0-7L10 14M11 3H3v18h18v-8',
 close:'m6 6 12 12M6 18 18 6',
 info:'M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
 bulb:'M9 18h6m-5 3h4M8 14a6 6 0 1 1 8 0c-1 1-1 2-1 4H9c0-2 0-3-1-4Z',
 audio:'M3 9h4l5-5v16l-5-5H3V9Zm13-2a7 7 0 0 1 0 10m3-13a11 11 0 0 1 0 16',
 menu:'M3 6h18M3 12h18M3 18h18',
 check:'m5 12 4 4L19 6',
 structure:'M12 3v5M4 8h16M4 8v5m16-5v5M9 3h6M1 15h6v6H1v-6Zm16 0h6v6h-6v-6Z'
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name] || paths.book}"/></svg>`;
function hydrateIcons(root = document) { $$('[data-icon]',root).forEach(el => {el.innerHTML=icon(el.dataset.icon);}); }

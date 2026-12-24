const colors = [
  ['钢笔蓝','#185ed1'], ['墨黑','#1c2535'], ['朱红','#dc3645'],
  ['松绿','#098264'], ['紫色','#823bcc'], ['金黄','#f8bb19']
];
const modes = [['pen','画笔','pen'],['marker','荧光笔','marker'],['eraser','橡皮擦','eraser'],['move','移动','hand']];
const widths = [2,4,7];
function toolbox() {
  const tool = (name, label, glyph) => '<button type="button" data-tool="' + name + '" title="' + label +
    '" aria-label="' + label + '">' + icon(glyph) + '<span>' + label + '</span></button>';
  return '<button type="button" id="ink-open" aria-controls="ink-panel" aria-expanded="false">' +
    icon('pen') + '<span>笔迹</span></button><div id="ink-panel" role="group" aria-label="笔迹工具" hidden>' +
    '<div class="ink-head"><strong>笔迹</strong>' +
    '<span role="status" id="ink-status"></span>' +
    tool('back','返回','back') + '</div>' +
    '<div class="ink-swatches">' + colors.map(([name,color],i) =>
      '<button type="button" data-color="' + i + '" aria-label="' + name + '" title="' + name +
      '" style="--swatch:' + color + '"></button>').join('') +
    '<div class="ink-width">' + widths.map((size,i) => '<button type="button" data-width="' + size +
      '" aria-label="' + ['细笔','中笔','粗笔'][i] + '" style="--size:' + (size+2) + 'px"></button>').join('') +
    '</div></div><div class="ink-buttons">' + modes.map(row => tool(...row)).join('') +
    tool('undo','撤销','undo') + tool('redo','重做','redo') + tool('clear','清空','trash') + '</div></div>';
}

function pathData(coords) {
  return 'M' + coords.join(' ') + (coords.length === 2 ? 'l0.01 0' : '');
}
function strokePath(color, width) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('stroke', colors[color][1]);
  path.setAttribute('stroke-width', width);
  if (width === 14) path.setAttribute('opacity', '.33');
  return path;
}

function distance(x,y,x1,y1,x2,y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const fraction = ((x-x1)*dx + (y-y1)*dy) / (dx*dx + dy*dy || 1);
  const t = Math.max(0, Math.min(1, fraction));
  return Math.hypot(x-x1-t*dx, y-y1-t*dy);
}
function touches(points, x, y, radius) {
  for (let i=0; i<points.length; i+=2) {
    const j = Math.max(0,i-2);
    if (distance(x,y,points[j],points[j+1],points[i],points[i+1]) <= radius) return true;
  }
  return false;
}

export function createInk(paper, tools, change) {
  const layer = $('.ink-layer', paper);
  const anchors = $$('[data-pin]', paper);
  // Keep paragraph indices for saved ink, but pin new strokes to the words inside them.
  const paragraphs = new Set($$('.exam-passage p[data-pin]', paper).filter(p => p.querySelector('[data-pin]')));
  tools.innerHTML = toolbox();
  const panel = $('#ink-panel', tools), opener = $('#ink-open', tools), message = $('#ink-status', tools);
  let mode = 'pen', penColor = 0, markerColor = 5, width = 2, active;
  let rows = [], undo = [], redo = [], rendered = [], frame;
  const events = new AbortController();
  const options = {signal:events.signal};

  function syncButtons() {
    const paint = !panel.hidden && mode !== 'move';
    layer.classList.toggle('ink-visible', !panel.hidden);
    layer.classList.toggle('inking', paint);
    layer.classList.toggle('erasing', mode === 'eraser');
    opener.classList.toggle('has-notes', rows.length > 0);
    opener.title = rows.length ? '查看本节笔迹' : '打开笔迹';
    for (const el of $$('[data-color]', panel)) {
      el.setAttribute('aria-pressed',String(Number(el.dataset.color) === (mode === 'marker' ? markerColor : penColor)));
    }
    for (const el of $$('[data-width]', panel)) {
      el.setAttribute('aria-pressed',String(Number(el.dataset.width) === width && mode === 'pen'));
    }
    for (const [key] of modes) {
      $('[data-tool=' + key + ']', panel).setAttribute('aria-pressed',String(key === mode));
    }
    $('[data-tool=undo]', panel).disabled = !undo.length;
    $('[data-tool=redo]', panel).disabled = !redo.length;
    $('[data-tool=clear]', panel).disabled = !rows.length;
  }
  // Position each stroke relative to the closest printed word or answer field.
  // Text wraps when the sidebar changes width. A whole-page percentage drifts onto other lines.
  function origin(el, rect) {
    const r = el.getBoundingClientRect();
    const box = el.matches('textarea,img');
    const scale = parseFloat(getComputedStyle(el).fontSize) || 16;
    return {x:r.left - rect.left, y:r.top - rect.top, sx:(box ? r.width : scale)/1000, sy:(box ? r.height : scale)/1000};
  }
  function center(coords) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (let i=0;i<coords.length;i+=2) {
      left = Math.min(left, coords[i]); right = Math.max(right, coords[i]);
      top = Math.min(top, coords[i+1]); bottom = Math.max(bottom, coords[i+1]);
    }
    return [(left+right)/2, (top+bottom)/2];
  }
  function nearest(items, x, y, boxes) {
    let best = Infinity, pin = 0;
    for (let i=0; i<items.length; i++) {
      if (paragraphs.has(items[i])) continue;
      const r = boxes ? boxes[i] : items[i].getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const dist = Math.max(0,r.left-x,x-r.right)**2 + Math.max(0,r.top-y,y-r.bottom)**2;
      if (dist < best) { pin = i; best = dist; }
      if (!best) break;
    }
    return pin;
  }
  function encode(coords, color, size) {
    const rect = layer.getBoundingClientRect();
    const [x,y] = center(coords);
    const pin = nearest(anchors, rect.left+x, rect.top+y);
    const base = origin(anchors[pin],rect);
    const points = coords.map((n,i) => Math.round(i%2 ? (n-base.y)/base.sy : (n-base.x)/base.sx));
    return {pin, color, width:size, points};
  }

  // Older booklets stored paragraph-relative coordinates without the word index.
  // Measure only affected paragraphs in their previous layout, then restore the
  // justified layout before painting. Never rewrite a saved stroke or its pin.
  function legacyOffsets() {
    const offsets = new Map();
    if (!paragraphs.size || !rows.length) return offsets;
    const affected = new Map();
    for (const row of rows) {
      const p = anchors[row.pin];
      if (!paragraphs.has(p)) continue;
      if (!affected.has(p)) affected.set(p, []);
      affected.get(p).push(row);
    }
    if (!affected.size) return offsets;
    for (const p of affected.keys()) p.style.textAlign = 'start';
    try {
      for (const [p, strokes] of affected) {
        const words = $$('[data-pin]', p);
        const boxes = words.map(word => word.getBoundingClientRect());
        const box = p.getBoundingClientRect();
        const scale = parseFloat(getComputedStyle(p).fontSize)/1000;
        for (const row of strokes) {
          const [x,y] = center(row.points);
          const i = nearest(words, box.left+x*scale, box.top+y*scale, boxes);
          offsets.set(row,{p,word:words[i],left:boxes[i].left-box.left,top:boxes[i].top-box.top});
        }
      }
    } finally {
      for (const p of affected.keys()) p.style.removeProperty('text-align');
    }
    for (const offset of offsets.values()) {
      const r = offset.word.getBoundingClientRect();
      const box = offset.p.getBoundingClientRect();
      offset.dx = r.left-box.left-offset.left;
      offset.dy = r.top-box.top-offset.top;
    }
    return offsets;
  }

  function redraw() {
    if (active) return;
    const offsets = legacyOffsets();
    const rect = layer.getBoundingClientRect();
    const homes = new Map();
    const fragment = document.createDocumentFragment();
    rendered = [];
    for (const row of rows) {
      const el = anchors[row.pin];
      if (!el) continue;
      if (!homes.has(el)) homes.set(el, origin(el, rect));
      const base = homes.get(el);
      const {dx=0,dy=0} = offsets.get(row) || {};
      const xy = row.points.map((n,i) => i%2 ? base.y + dy + n*base.sy : base.x + dx + n*base.sx);
      const path = strokePath(row.color, row.width);
      path.setAttribute('d',pathData(xy));
      fragment.append(path);
      rendered.push({row, path, xy});
    }
    layer.replaceChildren(fragment);
    syncButtons();
  }
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(redraw);
  });
  observer.observe(paper);

  function commit(next, appended) {
    if (next.length > 3000 || next.reduce((n,line) => n + line.points.length, 0) > 240000) {
      message.textContent = '本节笔迹已满';
      redraw();
      return;
    }
    undo.push(rows);
    if (undo.length > 40) undo.shift();
    redo = [];
    rows = next;
    // Keep the live SVG path when appending. Rebuild only on layout changes or edits to older ink.
    if (appended) {
      rendered.push({row:rows.at(-1), path:appended.path, xy:appended.coords});
      syncButtons();
    } else redraw();
    change();
  }
  function erase(x, y) {
    for (const {row,path,xy} of rendered) {
      if (active.removed.has(row)) continue;
      if (touches(xy, x, y, 10 + row.width/2)) {
        active.removed.add(row);
        path.remove();
      }
    }
  }
  function addPoint(event) {
    const r = layer.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, event.clientX-r.left));
    const y = Math.max(0, Math.min(r.height, event.clientY-r.top));
    const a = active.coords;
    const dx = x - a.at(-2), dy = y - a.at(-1);
    const length = Math.hypot(dx, dy);
    if (length < .7 || a.length >= 240000) return;
    if (active.removed) {
      // Sample between pointer events so a quick swipe also erases a thin line.
      for (let d=0;d<length;d+=6) erase(x-dx*d/length,y-dy*d/length);
      if (!a.length) erase(x,y);
    }
    a.push(x,y);
  }
  function move(event) {
    if (active?.id !== event.pointerId) return;
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) addPoint(sample);
    if (active.path && !active.frame) {
      const line = active;
      line.frame = requestAnimationFrame(() => {
        line.frame = null;
        if (active === line) line.path.setAttribute('d',pathData(line.coords));
      });
    }
  }
  function finish(event) {
    if (!active || (event && event.pointerId !== active.id)) return;
    if (event?.type === 'pointerup') addPoint(event);
    const line = active;
    active = undefined;
    if (layer.hasPointerCapture(line.id)) layer.releasePointerCapture(line.id);
    if (line.removed) {
      if (line.removed.size) commit(rows.filter(row => !line.removed.has(row)));
      else redraw();
    } else if (line.coords.length) {
      line.path.setAttribute('d',pathData(line.coords));
      commit([...rows, encode(line.coords,line.color,line.width)],line);
    }
  }
  // The first contact may already have drawn a dot or provisionally erased
  // strokes when the second finger lands. Discard only the uncommitted edit.
  function discardStroke() {
    if (!active) return;
    const line = active;
    active = undefined;
    cancelAnimationFrame(line.frame);
    line.path?.remove();
    if (line.removed?.size) redraw();
  }

  // Track touches across the paper, its margins and the floating controls,
  // including Move mode where the drawing surface passes taps through.
  const fingers = new Map();
  const shell = paper.closest('#main-shell');
  let locked = false;
  // A touch device can keep scrolling the document after pointer capture,
  // particularly during Safari's momentum scroll. Keep the physical page
  // fixed and pan only the independently clipped exam while ink is open.
  function lockPaper() {
    if (locked || !shell) return;
    const top = Math.max(0, window.scrollY);
    locked = true;
    document.documentElement.classList.add('ink-locked');
    shell.scrollTop = top;
  }
  function unlockPaper() {
    if (!locked) return;
    const top = shell.scrollTop;
    locked = false;
    document.documentElement.classList.remove('ink-locked');
    shell.scrollTop = 0;
    window.scrollTo({top, behavior:'instant'});
  }
  let pan;
  function midpoint() {
    const [a, b] = fingers.values();
    return (a + b) / 2;
  }
  function resetPan() {
    pan = fingers.size === 2 ? {y:midpoint(), top:shell.scrollTop} : null;
  }
  const capture = {capture:true, signal:events.signal};
  document.addEventListener('pointerdown', e => {
    if (panel.hidden || !['touch','pen'].includes(e.pointerType) ||
        !e.target.closest('#main-shell, .topbar, #ink-tools, #practice-bar')) return;
    lockPaper();
    if (e.pointerType !== 'touch') return;
    if (active && active.type !== 'touch') return;
    // WebKit may promote a different contact to primary while the first
    // finger is still down. Count distinct contacts, not primary flags.
    if (!fingers.size && active?.type === 'touch') discardStroke();
    fingers.set(e.pointerId, e.clientY);
    if (fingers.size > 1) {
      discardStroke();
      // Keep a two-finger gesture from tapping an answer or toolbar button.
      for (const id of fingers.keys()) layer.setPointerCapture(id);
    }
    resetPan();
  }, capture);
  document.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, e.clientY);
    if (pan && fingers.size === 2 && !active) shell.scrollTop = pan.top + pan.y - midpoint();
  }, capture);
  for (const name of ['pointerup','pointercancel']) {
    document.addEventListener(name, e => {
      if (fingers.delete(e.pointerId)) resetPan();
    }, capture);
  }
  // Clear stale contacts if Safari sends touchend without a matching pointerup.
  for (const name of ['touchend','touchcancel']) {
    document.addEventListener(name, e => {
      if (e.touches.length < 2) pan = null;
      if (!e.touches.length) fingers.clear();
    }, capture);
  }
  function resetGesture() {
    fingers.clear();
    pan = null;
    discardStroke();
  }
  // Don't let the browser treat a pen stroke or two-finger pan as a fling
  // and swallow the next tap on a tool. Leave ordinary button taps alone.
  function preventNativeGesture(e) {
    if (!e.cancelable || e.target.closest('dialog, #study-sidebar')) return;
    if (e.type === 'touchmove' || e.target === layer || (e.touches.length > 1 && fingers.size)) e.preventDefault();
  }
  window.addEventListener('blur', resetGesture, options);
  document.addEventListener('visibilitychange', resetGesture, options);

  layer.addEventListener('pointerdown', e => {
    if (active || fingers.size > 1 || !e.isPrimary || (e.button !== 0 && e.button !== 5)) return;
    e.preventDefault();
    layer.setPointerCapture(e.pointerId);
    active = {id:e.pointerId,type:e.pointerType,coords:[]};
    if (mode === 'eraser' || e.button === 5) active.removed = new Set();
    else {
      active.color = mode === 'marker' ? markerColor : penColor;
      active.width = mode === 'marker' ? 14 : width;
      active.path = strokePath(active.color,active.width);
      layer.append(active.path);
    }
    move(e);
  },options);
  layer.addEventListener('pointermove',move,options);
  layer.addEventListener('pointerup',finish,options);
  for (const name of ['pointercancel','lostpointercapture']) layer.addEventListener(name, e => {
    if (active?.id === e.pointerId) discardStroke();
  },options);

  function toggle(open) {
    if (!open && panel.hidden) return;
    finish();
    resetGesture();
    document.body.classList.toggle('ink-open', open);
    if (open && navigator.maxTouchPoints) lockPaper();
    if (!open) unlockPaper();
    for (const type of ['touchstart','touchmove']) {
      if (open) document.addEventListener(type, preventNativeGesture, {...capture, passive:false});
      else document.removeEventListener(type, preventNativeGesture, true);
    }
    panel.hidden = !open;
    opener.hidden = open;
    opener.setAttribute('aria-expanded',String(open));
    if (open) mode = 'pen';
    syncButtons();
  }
  function history(back) {
    finish();
    const source = back ? undo : redo;
    if (!source.length) return;
    (back ? redo : undo).push(rows);
    rows = source.pop();
    redraw();
    change();
  }
  tools.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (button === opener) return toggle(true);
    if (data.tool === 'back') return toggle(false);
    if (data.tool === 'clear') return commit([]);
    if (data.tool === 'undo' || data.tool === 'redo') return history(data.tool === 'undo');
    if (data.tool) mode = data.tool;
    if (data.width) { mode = 'pen'; width = Number(data.width); }
    if (data.color) {
      if (mode === 'marker') markerColor = Number(data.color);
      else { mode = 'pen'; penColor = Number(data.color); }
    }
    syncButtons();
  },options);
  document.addEventListener('keydown', e => {
    if (panel.hidden || $('dialog[open]') || document.body.classList.contains('sidebar-open')) return;
    if (e.key === 'Escape') { toggle(false); opener.focus({preventScroll:true}); }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.target.closest('input,textarea,select')) {
      e.preventDefault();
      history(!e.shiftKey);
    }
  },options);
  return {
    replace(value) {
      resetGesture();
      undo = []; redo = [];
      rows = value;
      redraw();
    },
    status(text) { message.textContent = text; },
    strokes:() => rows,
    close:() => toggle(false),
    destroy() {
      document.body.classList.remove('ink-open');
      unlockPaper();
      resetGesture();
      observer.disconnect();
      cancelAnimationFrame(frame);
      events.abort();
      tools.replaceChildren();
      tools.hidden = true;
    }
  };
}

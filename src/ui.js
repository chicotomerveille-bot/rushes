/* Rushes — DOM rendering and control wiring. */
(function (global) {
  'use strict';

  var R = (global.Rushes = global.Rushes || {});
  var store = R.store;

  var el = {};
  var hooks = {};
  var presets = null;
  var meta = { version: '0.1.0' };
  var rows = new Map();
  var structSig = '';
  var exporting = false;
  var revealPath = null;
  var cached = false;

  function $(id) {
    return document.getElementById(id);
  }

  /* ---------- formatting ---------- */

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  /** 3.42 -> "3,4 s" */
  function seconds(value) {
    var v = Math.max(0, Number(value) || 0);
    return v.toFixed(1).replace('.', ',') + ' s';
  }

  /** 3.42 -> "0:03,4" */
  function timecode(value) {
    var v = Math.max(0, Number(value) || 0);
    var m = Math.floor(v / 60);
    var s = v - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1).replace('.', ',');
  }

  function fileUrl(target) {
    var norm = String(target || '').replace(/\\/g, '/');
    var parts = norm.split('/');
    return (
      'file:///' +
      parts
        .map(function (segment, index) {
          if (index === 0 && /^[a-zA-Z]:$/.test(segment)) return segment;
          return encodeURIComponent(segment);
        })
        .join('/')
    );
  }

  /* ---------- init ---------- */

  function init(options) {
    hooks = options || {};
    cache();
    wire();
    store.subscribe(render);
    render(store.get());
  }

  function cache() {
    [
      'version', 'ffmpeg-chip', 'total-chip', 'clip-count', 'clip-list', 'add-btn', 'total-time',
      'frame', 'preview', 'tc', 'play-btn', 'loop', 'cadrage', 'stage-inner',
      'dup-btn', 'no-selection', 'clip-form', 'clip-name', 'clip-meta',
      'in-range', 'out-range', 'in-val', 'out-val', 'clip-dur', 'reset-trim', 'remove-btn',
      'ratio-group', 'res', 'fps', 'quality',
      'export-btn', 'progress', 'bar', 'status', 'reveal-btn', 'drop-overlay',
    ].forEach(function (id) {
      el[id] = $(id);
    });
    cached = true;
  }

  /* Public setters may be called before init(); keep them safe. */
  function ensure() {
    if (!cached) cache();
    return cached;
  }

  function setMeta(info) {
    ensure();
    meta.version = info.version || meta.version;
    presets = info.presets || null;
    if (el.version) el.version.textContent = 'v' + meta.version;
    if (el['ffmpeg-chip']) {
      if (info.ffmpeg) {
        el['ffmpeg-chip'].textContent = 'ffmpeg ' + (info.ffmpegVersion || 'ok');
        el['ffmpeg-chip'].classList.remove('warn');
      } else {
        el['ffmpeg-chip'].textContent = 'ffmpeg introuvable';
        el['ffmpeg-chip'].classList.add('warn');
      }
    }
  }

  /* ---------- wiring ---------- */

  function wire() {
    el['add-btn'].addEventListener('click', function () { call('onAdd'); });

    el['play-btn'].addEventListener('click', function () { call('onTogglePlay'); });

    el['dup-btn'].addEventListener('click', function () {
      var id = store.get().selectedId;
      if (id) store.duplicate(id);
    });

    el['remove-btn'].addEventListener('click', function () {
      var id = store.get().selectedId;
      if (id) store.remove(id);
    });

    el['reset-trim'].addEventListener('click', function () {
      var id = store.get().selectedId;
      if (id) store.resetTrim(id);
    });

    el['in-range'].addEventListener('input', function (event) {
      var clip = selected();
      if (!clip) return;
      store.setTrim(clip.id, { in: Number(event.target.value) });
    });

    el['out-range'].addEventListener('input', function (event) {
      var clip = selected();
      if (!clip) return;
      store.setTrim(clip.id, { out: Number(event.target.value) });
    });

    el['ratio-group'].addEventListener('click', function (event) {
      var button = event.target.closest('[data-ratio]');
      if (!button) return;
      store.set({ ratio: button.dataset.ratio });
    });

    el.res.addEventListener('change', function (event) { store.set({ res: event.target.value }); });
    el.fps.addEventListener('change', function (event) { store.set({ fps: Number(event.target.value) }); });
    el.quality.addEventListener('change', function (event) { store.set({ quality: event.target.value }); });

    el['export-btn'].addEventListener('click', function () { call('onExport'); });

    el['reveal-btn'].addEventListener('click', function () {
      if (revealPath) call('onReveal', revealPath);
    });

    el['clip-list'].addEventListener('click', function (event) {
      var action = event.target.closest('[data-act]');
      var row = event.target.closest('[data-id]');
      if (!row) return;
      var id = row.dataset.id;
      if (action) {
        event.stopPropagation();
        var act = action.dataset.act;
        if (act === 'del') store.remove(id);
        else if (act === 'up') store.move(id, -1);
        else if (act === 'down') store.move(id, 1);
        return;
      }
      store.select(id);
    });

    wireReordering();

    var observer = new ResizeObserver(function () { fitFrame(); });
    observer.observe(el['stage-inner']);
    global.addEventListener('resize', fitFrame);
  }

  function wireReordering() {
    var list = el['clip-list'];
    var draggingId = null;

    list.addEventListener('dragstart', function (event) {
      var row = event.target.closest('[data-id]');
      if (!row) return;
      draggingId = row.dataset.id;
      row.classList.add('is-dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-rushes-id', draggingId);
    });

    list.addEventListener('dragend', function () {
      draggingId = null;
      rows.forEach(function (row) { row.classList.remove('is-dragging', 'is-over'); });
    });

    list.addEventListener('dragover', function (event) {
      if (!draggingId) return;
      var row = event.target.closest('[data-id]');
      if (!row || row.dataset.id === draggingId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      rows.forEach(function (r) { r.classList.remove('is-over'); });
      row.classList.add('is-over');
    });

    list.addEventListener('drop', function (event) {
      if (!draggingId) return;
      var row = event.target.closest('[data-id]');
      rows.forEach(function (r) { r.classList.remove('is-over'); });
      if (!row) return;
      event.preventDefault();
      event.stopPropagation();
      var clips = store.get().clips;
      var from = clips.findIndex(function (c) { return c.id === draggingId; });
      var target = clips.findIndex(function (c) { return c.id === row.dataset.id; });
      if (from === -1 || target === -1) return;
      // The indicator sits on top of the target row: insert *before* it.
      var insertAt = from < target ? target - 1 : target;
      store.moveTo(draggingId, insertAt);
      draggingId = null;
    });
  }

  function call(name, arg) {
    if (typeof hooks[name] === 'function') hooks[name](arg);
  }

  function selected() {
    var state = store.get();
    return state.selectedId ? store.clip(state.selectedId) : null;
  }

  /* ---------- render ---------- */

  function render(state) {
    ensure();
    el['clip-count'].textContent = String(state.clips.length);
    el['total-chip'].textContent = seconds(store.total());
    el['total-time'].textContent = seconds(store.total());
    renderList(state);
    renderInspector(state);
    renderFormat(state);
    renderExport(state);
    fitFrame();
    if (typeof hooks.onStateChange === 'function') hooks.onStateChange(state);
  }

  function renderList(state) {
    var signature = state.clips.map(function (c) { return c.id; }).join('|');
    if (signature !== structSig) {
      structSig = signature;
      rows.clear();
      el['clip-list'].textContent = '';
      state.clips.forEach(function (clip, index) {
        var row = buildRow(clip, index);
        rows.set(clip.id, row);
        el['clip-list'].appendChild(row);
      });
    }

    state.clips.forEach(function (clip, index) {
      var row = rows.get(clip.id);
      if (!row) return;
      row.classList.toggle('is-selected', clip.id === state.selectedId);
      row.dataset.index = String(index);
      row.querySelector('.idx').textContent = pad(index + 1);
      row.querySelector('.clip-title').textContent = clip.name || 'plan';
      row.querySelector('.clip-sub').textContent =
        timecode(clip.out - clip.in) + ' · ' + (clip.width || '?') + '×' + (clip.height || '?');
      var previous = row.previousElementSibling;
      var next = row.nextElementSibling;
      row.querySelector('[data-act="up"]').disabled = !previous;
      row.querySelector('[data-act="down"]').disabled = !next;
    });
  }

  function buildRow(clip, index) {
    var row = document.createElement('li');
    row.className = 'clip';
    row.dataset.id = clip.id;
    row.draggable = true;

    var idx = document.createElement('span');
    idx.className = 'idx';
    idx.textContent = pad(index + 1);

    var thumb = document.createElement('div');
    thumb.className = 'thumb';
    if (clip.thumb) {
      var img = document.createElement('img');
      img.src = clip.thumb;
      img.alt = '';
      img.addEventListener('error', function () {
        thumb.classList.add('no-shot');
        img.remove();
      });
      thumb.appendChild(img);
    } else {
      thumb.classList.add('no-shot');
    }

    var body = document.createElement('div');
    body.className = 'clip-body';
    var title = document.createElement('p');
    title.className = 'clip-title';
    var sub = document.createElement('p');
    sub.className = 'clip-sub';
    body.appendChild(title);
    body.appendChild(sub);

    var actions = document.createElement('div');
    actions.className = 'clip-actions';
    [
      ['up', '↑', 'Monter'],
      ['down', '↓', 'Descendre'],
      ['del', '✕', 'Retirer'],
    ].forEach(function (def) {
      var button = document.createElement('button');
      button.type = 'button';
      button.dataset.act = def[0];
      button.title = def[2];
      button.textContent = def[1];
      actions.appendChild(button);
    });

    row.appendChild(idx);
    row.appendChild(thumb);
    row.appendChild(body);
    row.appendChild(actions);
    return row;
  }

  function renderInspector(state) {
    var clip = state.selectedId ? store.clip(state.selectedId) : null;
    el['no-selection'].hidden = Boolean(clip);
    el['clip-form'].hidden = !clip;
    el['dup-btn'].disabled = !clip;

    if (!clip) return;

    el['clip-name'].textContent = clip.name || 'plan';
    el['clip-meta'].textContent =
      (clip.path || '') + '\n' +
      [clip.width && clip.height ? clip.width + '×' + clip.height : null,
        clip.fps ? Math.round(clip.fps) + ' i/s' : null,
        clip.hasAudio ? 'audio' : 'muet'].filter(Boolean).join(' · ');

    var duration = Number(clip.duration) || 0;
    var inputRange = el['in-range'];
    var outputRange = el['out-range'];

    inputRange.max = String(duration);
    outputRange.max = String(duration);
    if (document.activeElement !== inputRange) inputRange.value = String(clip.in);
    if (document.activeElement !== outputRange) outputRange.value = String(clip.out);

    el['in-val'].textContent = seconds(clip.in);
    el['out-val'].textContent = seconds(clip.out);
    el['clip-dur'].textContent = seconds(clip.out - clip.in);
  }

  function renderFormat(state) {
    Array.prototype.forEach.call(el['ratio-group'].querySelectorAll('[data-ratio]'), function (button) {
      button.classList.toggle('on', button.dataset.ratio === state.ratio);
    });
    if (el.res.value !== state.res) el.res.value = state.res;
    if (Number(el.fps.value) !== Number(state.fps)) el.fps.value = String(state.fps);
    if (el.quality.value !== state.quality) el.quality.value = state.quality;
  }

  function renderExport(state) {
    var busy = exporting;
    el['export-btn'].disabled = busy || state.clips.length === 0;
    el['export-btn'].textContent = busy ? 'Encodage…' : 'Exporter la vidéo';
    if (!state.clips.length && !busy && !el.status.textContent) {
      el.status.textContent = '';
    }
  }

  /* ---------- frame sizing ---------- */

  function dimsFor(ratio, res) {
    if (presets && presets[ratio]) return presets[ratio][res] || presets[ratio]['1080'];
    var fallback = {
      '9:16': [1080, 1920],
      '4:5': [1080, 1350],
      '1:1': [1080, 1080],
      '16:9': [1920, 1080],
    };
    var dims = fallback[ratio] || fallback['9:16'];
    if (res === '2160') return [dims[0] * 2, dims[1] * 2];
    return dims;
  }

  function fitFrame() {
    if (!el['stage-inner'] || !el.frame) return;
    var state = store.get();
    var dims = dimsFor(state.ratio, state.res);
    var box = el['stage-inner'].getBoundingClientRect();
    var pad = 44;
    var availableW = Math.max(120, box.width - pad);
    var availableH = Math.max(120, box.height - pad);
    var scale = Math.min(availableW / dims[0], availableH / dims[1]);
    el.frame.style.width = Math.round(dims[0] * scale) + 'px';
    el.frame.style.height = Math.round(dims[1] * scale) + 'px';
    el.cadrage.textContent = state.ratio + ' · ' + dims[0] + ' × ' + dims[1];
  }

  /* ---------- public api ---------- */

  function setTimecode(position, length) {
    if (!ensure()) return;
    el.tc.textContent = timecode(position) + ' / ' + timecode(length);
  }

  function setPlaying(playing) {
    if (!ensure()) return;
    el['play-btn'].textContent = playing ? '❚❚' : '▶';
    el['play-btn'].setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  }

  function setExporting(value) {
    if (!ensure()) return;
    exporting = Boolean(value);
    if (!exporting) {
      el.progress.hidden = true;
      el.bar.style.width = '0%';
    }
    renderExport(store.get());
  }

  function setProgress(percent) {
    if (!ensure()) return;
    el.progress.hidden = false;
    el.bar.style.width = Math.max(0, Math.min(100, percent)).toFixed(1) + '%';
    setStatus('Encodage… ' + Math.round(percent) + ' %');
  }

  function setStatus(text, kind) {
    if (!ensure()) return;
    el.status.textContent = text || '';
    el.status.classList.toggle('error', kind === 'error');
    el.status.classList.toggle('ok', kind === 'ok');
  }

  function setReveal(path) {
    if (!ensure()) return;
    revealPath = path || null;
    el['reveal-btn'].hidden = !revealPath;
  }

  function setEmpty(empty) {
    if (!ensure()) return;
    el.frame.classList.toggle('is-empty', Boolean(empty));
  }

  function showDropOverlay(show) {
    if (!ensure()) return;
    el['drop-overlay'].hidden = !show;
  }

  R.ui = {
    init: init,
    setMeta: setMeta,
    render: render,
    fileUrl: fileUrl,
    setTimecode: setTimecode,
    setPlaying: setPlaying,
    setExporting: setExporting,
    setProgress: setProgress,
    setStatus: setStatus,
    setReveal: setReveal,
    setEmpty: setEmpty,
    showDropOverlay: showDropOverlay,
    seconds: seconds,
  };
})(window);

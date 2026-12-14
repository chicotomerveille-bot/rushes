/* Rushes — project state. Plain script: everything hangs off window.Rushes.store. */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'rushes.project.v1';
  var MIN_CLIP = 0.1;

  var DEFAULTS = {
    clips: [],
    selectedId: null,
    ratio: '9:16',
    res: '1080',
    fps: 30,
    quality: 'standard',
  };

  var listeners = [];
  var state = restore();

  function restore() {
    var base = Object.assign({}, DEFAULTS, { clips: [] });
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      var saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return base;
      var clips = Array.isArray(saved.clips)
        ? saved.clips.filter(function (c) {
            return c && typeof c.path === 'string' && Number(c.duration) > 0;
          })
        : [];
      return Object.assign(base, saved, { clips: clips, selectedId: null });
    } catch (err) {
      return base;
    }
  }

  function persist() {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      /* private mode / quota: the project just won't survive a restart */
    }
  }

  function emit() {
    persist();
    for (var i = 0; i < listeners.length; i += 1) listeners[i](state);
  }

  function round(value) {
    return Math.round(value * 100) / 100;
  }

  function get() {
    return state;
  }

  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      listeners = listeners.filter(function (l) { return l !== fn; });
    };
  }

  function findClip(id) {
    for (var i = 0; i < state.clips.length; i += 1) {
      if (state.clips[i].id === id) return state.clips[i];
    }
    return null;
  }

  function set(partial) {
    Object.assign(state, partial);
    emit();
  }

  function total() {
    var sum = 0;
    for (var i = 0; i < state.clips.length; i += 1) {
      sum += Math.max(0, state.clips[i].out - state.clips[i].in);
    }
    return sum;
  }

  function addClips(clips) {
    if (!clips || !clips.length) return;
    var added = clips.map(function (clip) {
      return Object.assign({}, clip, {
        in: 0,
        out: round(Number(clip.duration) || 0),
      });
    });
    state.clips = state.clips.concat(added);
    state.selectedId = added[added.length - 1].id;
    emit();
  }

  function remove(id) {
    var index = state.clips.findIndex(function (c) { return c.id === id; });
    if (index === -1) return;
    state.clips = state.clips.filter(function (c) { return c.id !== id; });
    if (state.selectedId === id) {
      var next = state.clips[index] || state.clips[index - 1] || null;
      state.selectedId = next ? next.id : null;
    }
    emit();
  }

  function duplicate(id) {
    var clip = findClip(id);
    if (!clip) return;
    var copy = Object.assign({}, clip, { id: makeId() });
    var index = state.clips.indexOf(clip);
    state.clips = state.clips.slice(0, index + 1).concat([copy], state.clips.slice(index + 1));
    state.selectedId = copy.id;
    emit();
  }

  function select(id) {
    if (state.selectedId === id) return;
    state.selectedId = id;
    emit();
  }

  function move(id, delta) {
    var index = state.clips.findIndex(function (c) { return c.id === id; });
    if (index === -1) return;
    var target = index + delta;
    if (target < 0 || target >= state.clips.length) return;
    var clips = state.clips.slice();
    var moved = clips.splice(index, 1)[0];
    clips.splice(target, 0, moved);
    state.clips = clips;
    emit();
  }

  function moveTo(id, targetIndex) {
    var index = state.clips.findIndex(function (c) { return c.id === id; });
    if (index === -1) return;
    var clips = state.clips.slice();
    var moved = clips.splice(index, 1)[0];
    var insertAt = Math.max(0, Math.min(targetIndex, clips.length));
    clips.splice(insertAt, 0, moved);
    state.clips = clips;
    emit();
  }

  function setTrim(id, patch) {
    var clip = findClip(id);
    if (!clip) return;
    var duration = Number(clip.duration) || 0;
    var start = patch.in != null ? Number(patch.in) : clip.in;
    var end = patch.out != null ? Number(patch.out) : clip.out;

    start = Math.max(0, Math.min(start, duration));
    end = Math.max(0, Math.min(end, duration));

    if (end - start < MIN_CLIP) {
      if (patch.in != null) start = Math.max(0, end - MIN_CLIP);
      else end = Math.min(duration, start + MIN_CLIP);
    }

    clip.in = round(start);
    clip.out = round(end);
    emit();
  }

  function resetTrim(id) {
    var clip = findClip(id);
    if (!clip) return;
    clip.in = 0;
    clip.out = round(Number(clip.duration) || 0);
    emit();
  }

  function makeId() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  global.Rushes = global.Rushes || {};
  global.Rushes.store = {
    get: get,
    subscribe: subscribe,
    set: set,
    total: total,
    clip: findClip,
    addClips: addClips,
    remove: remove,
    duplicate: duplicate,
    select: select,
    move: move,
    moveTo: moveTo,
    setTrim: setTrim,
    resetTrim: resetTrim,
    makeId: makeId,
    MIN_CLIP: MIN_CLIP,
  };
})(window);

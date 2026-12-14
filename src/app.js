/* Rushes — app bootstrap: media ingest, preview player, export. */
(function (global) {
  'use strict';

  var R = global.Rushes;
  if (!R || !R.store || !R.ui) return;

  var store = R.store;
  var ui = R.ui;
  var api = global.api;

  var preview = document.getElementById('preview');
  var currentId = null;
  var pendingSeek = null;
  var info = null;
  var busy = false;

  function boot() {
    if (!api) {
      document.body.textContent = 'Erreur : API Electron indisponible.';
      return;
    }

    api.info()
      .then(function (payload) {
        info = payload;
        ui.setMeta(payload);
        return dropMissingClips();
      })
      .then(function () {
        wirePreview();
        ui.init({
          onAdd: pickVideos,
          onExport: runExport,
          onTogglePlay: togglePlay,
          onReveal: function (path) { api.reveal(path); },
          onStateChange: syncPreview,
        });
        wireDrop();
        wireKeyboard();
        api.onExportProgress(function (progress) {
          if (busy) ui.setProgress(progress.percent || 0);
        });
        if (!info.ffmpeg) {
          ui.setStatus('ffmpeg est introuvable : impossible d’exporter.', 'error');
        }
      })
      .catch(function (error) {
        ui.setStatus('Démarrage impossible : ' + error.message, 'error');
      });
  }

  async function dropMissingClips() {
    var clips = store.get().clips.slice();
    var missing = [];
    for (var i = 0; i < clips.length; i += 1) {
      var exists = await api.exists(clips[i].path);
      if (!exists) missing.push(clips[i]);
    }
    if (missing.length) {
      missing.forEach(function (clip) { store.remove(clip.id); });
      setTimeout(function () {
        ui.setStatus(missing.length + ' plan(s) retiré(s) : fichier source introuvable.', 'error');
      }, 0);
    }
  }

  /* ---------- preview ---------- */

  function currentClip() {
    var state = store.get();
    return state.selectedId ? store.clip(state.selectedId) : null;
  }

  function syncPreview(state) {
    var clip = state.selectedId ? store.clip(state.selectedId) : null;

    if (!clip) {
      currentId = null;
      ui.setEmpty(true);
      ui.setPlaying(false);
      ui.setTimecode(0, 0);
      preview.pause();
      preview.removeAttribute('src');
      preview.load();
      return;
    }

    ui.setEmpty(false);

    if (clip.id !== currentId) {
      currentId = clip.id;
      pendingSeek = clip.in;
      preview.src = ui.fileUrl(clip.path);
      ui.setPlaying(false);
    } else {
      clampToTrim(clip);
    }

    var position = Math.min(Math.max(preview.currentTime - clip.in, 0), clip.out - clip.in);
    ui.setTimecode(position, clip.out - clip.in);
  }

  function clampToTrim(clip) {
    if (!Number.isFinite(preview.currentTime)) return;
    if (preview.currentTime < clip.in - 0.02 || preview.currentTime > clip.out + 0.02) {
      seek(clip.in);
    }
  }

  function seek(seconds) {
    if (preview.readyState >= 1) {
      try { preview.currentTime = seconds; } catch (err) { pendingSeek = seconds; }
    } else {
      pendingSeek = seconds;
    }
  }

  function wirePreview() {
    preview.addEventListener('loadedmetadata', function () {
      var clip = currentClip();
      if (!clip) return;
      var target = pendingSeek != null ? pendingSeek : clip.in;
      pendingSeek = null;
      var safeMax = Math.max(0, (clip.duration || preview.duration || target) - 0.05);
      try { preview.currentTime = Math.min(Math.max(target, 0), safeMax); } catch (err) { /* ignore */ }
    });

    preview.addEventListener('timeupdate', function () {
      var clip = currentClip();
      if (!clip) return;
      if (preview.currentTime >= clip.out - 0.03) {
        if (document.getElementById('loop').checked) {
          seek(clip.in);
        } else {
          preview.pause();
          seek(Math.max(clip.in, clip.out - 0.05));
        }
      }
      ui.setTimecode(
        Math.min(Math.max(preview.currentTime - clip.in, 0), clip.out - clip.in),
        Math.max(0, clip.out - clip.in),
      );
    });

    preview.addEventListener('play', function () { ui.setPlaying(true); });
    preview.addEventListener('pause', function () { ui.setPlaying(false); });
    preview.addEventListener('error', function () {
      if (!preview.getAttribute('src')) return; /* emptied on purpose */
      ui.setStatus('Lecture impossible pour ce fichier.', 'error');
    });
  }

  function togglePlay() {
    var clip = currentClip();
    if (!clip) return;
    if (preview.paused) {
      if (preview.currentTime < clip.in || preview.currentTime >= clip.out - 0.05) seek(clip.in);
      var promise = preview.play();
      if (promise && promise.catch) promise.catch(function () { /* autoplay blocked */ });
    } else {
      preview.pause();
    }
  }

  /* ---------- ingest ---------- */

  async function pickVideos() {
    try {
      var result = await api.pickVideos();
      applyIngest(result);
    } catch (error) {
      ui.setStatus('Import impossible : ' + error.message, 'error');
    }
  }

  async function ingestPaths(paths) {
    if (!paths.length) return;
    ui.setStatus('Analyse de ' + paths.length + ' fichier(s)…');
    try {
      var result = await api.ingest(paths);
      applyIngest(result);
    } catch (error) {
      ui.setStatus('Import impossible : ' + error.message, 'error');
    }
  }

  function applyIngest(result) {
    if (result && result.cancelled) return;
    var clips = (result && result.clips) || [];
    var errors = (result && result.errors) || [];

    if (clips.length) {
      store.addClips(clips);
      ui.setStatus(clips.length > 1 ? clips.length + ' plans ajoutés' : 'Plan ajouté', 'ok');
    }
    if (errors.length) {
      ui.setStatus(
        errors.map(function (e) { return e.file + ' : ' + e.message; }).join(' · '),
        'error',
      );
    }
    if (!clips.length && !errors.length) {
      ui.setStatus('Aucun fichier lisible.', 'error');
    }
  }

  /* ---------- export ---------- */

  async function runExport() {
    if (busy) return;
    var state = store.get();
    if (!state.clips.length) {
      ui.setStatus('Ajoutez au moins un plan avant d’exporter.', 'error');
      return;
    }
    if (!info || !info.ffmpeg) {
      ui.setStatus('ffmpeg est introuvable : export impossible.', 'error');
      return;
    }

    busy = true;
    ui.setReveal(null);
    ui.setExporting(true);
    ui.setStatus('Préparation…');

    var payload = {
      ratio: state.ratio,
      res: state.res,
      fps: state.fps,
      quality: state.quality,
      clips: state.clips.map(function (clip) {
        return {
          path: clip.path,
          in: clip.in,
          out: clip.out,
          fileDuration: clip.duration,
          hasAudio: clip.hasAudio,
        };
      }),
    };

    try {
      var result = await api.exportRun(payload);
      if (result && result.cancelled) {
        ui.setStatus('Export annulé.');
      } else if (result && result.ok) {
        ui.setStatus('Export terminé · ' + ui.seconds(result.duration), 'ok');
        ui.setReveal(result.outPath);
      } else {
        ui.setStatus('Échec : ' + ((result && result.error) || 'raison inconnue'), 'error');
      }
    } catch (error) {
      ui.setStatus('Échec : ' + error.message, 'error');
    } finally {
      busy = false;
      ui.setExporting(false);
    }
  }

  /* ---------- drag & drop ---------- */

  function wireDrop() {
    var depth = 0;

    function hasFiles(event) {
      var types = event.dataTransfer && event.dataTransfer.types;
      return Boolean(types) && Array.prototype.indexOf.call(types, 'Files') !== -1;
    }

    global.addEventListener('dragenter', function (event) {
      if (!hasFiles(event)) return;
      depth += 1;
      ui.showDropOverlay(true);
    });

    global.addEventListener('dragleave', function (event) {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) ui.showDropOverlay(false);
    });

    global.addEventListener('dragover', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    });

    global.addEventListener('drop', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      ui.showDropOverlay(false);
      var files = Array.prototype.slice.call(event.dataTransfer.files || []);
      var paths = files
        .map(function (file) { return api.pathForFile(file); })
        .filter(Boolean);
      ingestPaths(paths);
    });
  }

  /* ---------- keyboard ---------- */

  function wireKeyboard() {
    document.addEventListener('keydown', function (event) {
      var tag = (event.target && event.target.tagName ? event.target.tagName : '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;

      if (event.code === 'Space') {
        event.preventDefault();
        togglePlay();
      } else if (event.key === 'Delete') {
        var clip = currentClip();
        if (clip) {
          event.preventDefault();
          store.remove(clip.id);
        }
      }
    });
  }

  boot();
})(window);

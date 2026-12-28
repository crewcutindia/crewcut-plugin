/* Pure ES3 After Effects (AEFT) ExtendScript handlers */

function __ccAeftSerializeComp(comp) {
  var dur = Number(comp.duration || 0);
  var ws = Number(comp.workAreaStart || 0);
  var wd = Number(comp.workAreaDuration || 0);
  var we = ws + wd;
  var hasCustom = Boolean(dur > 0 && (ws > 0.01 || Math.abs(wd - dur) > 0.05));
  return {
    kind: "composition",
    id: comp.id ? String(comp.id) : "",
    name: comp.name ? String(comp.name) : "Untitled Comp",
    durationSeconds: Math.round(dur * 100) / 100,
    playheadSeconds: Math.round(Number(comp.time || 0) * 100) / 100,
    hasWorkRange: wd > 0,
    hasCustomWorkRange: hasCustom,
    rangeStartSeconds: Math.round(ws * 100) / 100,
    rangeEndSeconds: Math.round(we * 100) / 100,
    frameRate: Number(comp.frameRate || 0),
    width: Number(comp.width || 0),
    height: Number(comp.height || 0)
  };
}

function __ccAeftDetectActiveComp(proj) {
  var item = proj ? proj.activeItem : null;
  var sel;
  var i;

  if (item && (item instanceof CompItem)) {
    return item;
  }

  try {
    sel = proj ? proj.selection : null;
    if (sel && sel.length) {
      for (i = 0; i < sel.length; i++) {
        if (sel[i] && (sel[i] instanceof CompItem)) {
          return sel[i];
        }
      }
    }
  } catch (eSel) {}

  return null;
}

function __ccAeftListComps(proj) {
  var out = [];
  var i;
  var item;
  if (!proj) {
    return out;
  }
  try {
    for (i = 1; i <= proj.numItems; i++) {
      item = proj.item(i);
      if (item && (item instanceof CompItem)) {
        out.push(item);
      }
    }
  } catch (eList) {}
  return out;
}

function __ccAeftFindComp(targetId) {
  var proj = app && app.project ? app.project : null;
  var wanted = targetId ? String(targetId) : "";
  var comps;
  var i;
  var active;

  if (!proj) {
    return null;
  }

  if (wanted) {
    comps = __ccAeftListComps(proj);
    for (i = 0; i < comps.length; i++) {
      if (String(comps[i].id) === wanted) {
        return comps[i];
      }
    }
  }

  active = __ccAeftDetectActiveComp(proj);
  if (active) {
    return active;
  }

  comps = comps || __ccAeftListComps(proj);
  return comps.length > 0 ? comps[0] : null;
}

function __ccAeftAppPath() {
  try {
    if (typeof Folder !== "undefined" && Folder.appPackage && Folder.appPackage.fsName) {
      return String(Folder.appPackage.fsName);
    }
  } catch (ePkg) {}
  try {
    if (app && app.path) {
      return String(app.path);
    }
  } catch (ePath) {}
  return "";
}

function __ccAeftGetContext() {
  var proj = app && app.project ? app.project : null;
  var projectName = "Untitled Project";
  var appPath = __ccAeftAppPath();
  var comps;
  var items = [];
  var i;
  var activeComp;
  var selectedComp;
  var serializedActive = null;

  if (!proj) {
    return {
      host: "AEFT",
      hostLabel: "After Effects",
      appVersion: app && app.version ? String(app.version) : "",
      appPath: appPath,
      hasProject: false,
      hasActiveItem: false,
      activeItem: null,
      items: []
    };
  }

  try {
    if (proj.file && proj.file.name) {
      projectName = decodeURI(String(proj.file.name));
    } else if (proj.numItems > 0) {
      projectName = "Unsaved Project";
    }
  } catch (eName) {}

  comps = __ccAeftListComps(proj);
  for (i = 0; i < comps.length; i++) {
    items.push(__ccAeftSerializeComp(comps[i]));
  }

  activeComp = __ccAeftDetectActiveComp(proj);
  selectedComp = activeComp || (comps.length > 0 ? comps[0] : null);
  if (selectedComp) {
    serializedActive = __ccAeftSerializeComp(selectedComp);
  }

  return {
    host: "AEFT",
    hostLabel: "After Effects",
    appVersion: app && app.version ? String(app.version) : "",
    appPath: appPath,
    hasProject: true,
    projectName: projectName,
    hasActiveItem: Boolean(serializedActive),
    activeItem: serializedActive,
    items: items
  };
}

function __ccAeftRequireActiveComp(targetId) {
  var comp = __ccAeftFindComp(targetId);
  if (!comp) {
    throw new Error("Open or create a composition in After Effects first.");
  }
  return comp;
}

function __ccAeftDefaultLosslessExt() {
  var osStr = "";
  try {
    if (typeof $ !== "undefined" && $.os) {
      osStr = String($.os).toLowerCase();
    }
  } catch (eOs) {}
  if (osStr.indexOf("mac") !== -1 || osStr.indexOf("darwin") !== -1) {
    return ".mov";
  }
  return ".avi";
}

function __ccAeftPickOutputTemplate(templates) {
  var list = templates || [];
  var i;
  var name;
  var lower;
  var customCrewCut = "";
  var custom25 = "";
  var h264Forty = "";
  var h264Fifteen = "";
  var h264Candidate = "";
  var proresCandidate = "";
  var losslessCandidate = "";

  for (i = 0; i < list.length; i++) {
    name = String(list[i] || "");
    lower = name.toLowerCase();
    if (!customCrewCut && lower.indexOf("crewcut") !== -1) {
      customCrewCut = name;
    }
    if (!custom25 && (lower.indexOf("h.264") !== -1 || lower.indexOf("h264") !== -1) && lower.indexOf("25") !== -1) {
      custom25 = name;
    }
    if (!h264Forty && lower === "h.264 - match render settings - 40 mbps") {
      h264Forty = name;
    }
    if (!h264Fifteen && lower === "h.264 - match render settings - 15 mbps") {
      h264Fifteen = name;
    }
    if (!h264Candidate && (lower.indexOf("h.264") === 0 || lower.indexOf("h264") !== -1 || lower.indexOf("mp4") !== -1)) {
      h264Candidate = name;
    }
    if (!proresCandidate && (lower.indexOf("prores 422") !== -1 || lower.indexOf("quicktime") !== -1)) {
      proresCandidate = name;
    }
    if (!losslessCandidate && lower === "lossless") {
      losslessCandidate = name;
    }
  }

  if (customCrewCut) {
    return { template: customCrewCut, ext: ".mp4", codec: "h264", isCustom: true };
  }
  if (custom25) {
    return { template: custom25, ext: ".mp4", codec: "h264", isCustom: true };
  }
  if (h264Forty) {
    return { template: h264Forty, ext: ".mp4", codec: "h264", isCustom: false };
  }
  if (h264Fifteen) {
    return { template: h264Fifteen, ext: ".mp4", codec: "h264", isCustom: false };
  }
  if (h264Candidate) {
    return { template: h264Candidate, ext: ".mp4", codec: "h264", isCustom: false };
  }
  if (proresCandidate) {
    return { template: proresCandidate, ext: ".mov", codec: "prores", isCustom: false };
  }
  if (losslessCandidate) {
    return { template: losslessCandidate, ext: __ccAeftDefaultLosslessExt(), codec: "lossless", isCustom: false };
  }
  return { template: "", ext: __ccAeftDefaultLosslessExt(), codec: "default", isCustom: false };
}

function __ccAeftSwapExt(filePath, newExt) {
  if (!newExt) {
    return filePath;
  }
  return String(filePath).replace(/\.[a-z0-9]{2,5}$/i, "") + newExt;
}

function __ccAeftExistingExt(fileObj) {
  try {
    var candidate = fileObj ? (fileObj.name || fileObj.fsName || "") : "";
    if (candidate) {
      var m = String(candidate).match(/(\.[a-z0-9]{2,5})$/i);
      if (m && m[1]) {
        return m[1].toLowerCase();
      }
    }
  } catch (eExt) {}
  return "";
}

function __ccAeftRenderComp(outputPath, workAreaOnly, targetId, renderSettingsMode, renderEngine) {
  var comp = __ccAeftRequireActiveComp(targetId);
  var rq = app.project.renderQueue;
  var useUserSettings = String(renderSettingsMode || "crewcut") === "user";
  var useAme = String(renderEngine || "ae") === "ame";
  var pausedExisting = [];
  var i;
  var existingItem;
  var rqItem;
  var om;
  var picked;
  var targetPath;
  var outFile;
  var finalFile;
  var queuedInAme = false;

  if (rq.rendering) {
    throw new Error("Wait for After Effects Render Queue to finish its active render first.");
  }
  if (useAme && (typeof rq.queueInAME !== "function" || !rq.canQueueInAME)) {
    throw new Error("Adobe Media Encoder is not available in this After Effects session. Select After Effects (built-in) instead.");
  }

  rqItem = null;

  try {
    for (i = 1; i <= rq.numItems; i++) {
      existingItem = rq.item(i);
      var isQueued = false;
      try {
        var statusVal = existingItem && existingItem.status;
        if (typeof RQItemStatus !== "undefined") {
          isQueued = statusVal === RQItemStatus.QUEUED;
        } else {
          /* AE RQItemStatus.QUEUED = 3015. */
          isQueued = (typeof statusVal === "number" && statusVal === 3015);
        }
      } catch (eSt) {}
      if (existingItem && isQueued) {
        try {
          existingItem.render = false;
          pausedExisting.push(existingItem);
        } catch (ePause) {}
      }
    }

    rqItem = rq.items.add(comp);
    if (!useUserSettings) {
      try {
        rqItem.applyTemplate("Best Settings");
      } catch (eBest) {}
    }

    try {
      if (workAreaOnly) {
        rqItem.timeSpanStart = comp.workAreaStart;
        rqItem.timeSpanDuration = comp.workAreaDuration;
      } else {
        rqItem.timeSpanStart = 0;
        rqItem.timeSpanDuration = comp.duration;
      }
    } catch (eSpan) {}

    om = rqItem.outputModule(1);
    if (useUserSettings) {
      var existingExt = __ccAeftExistingExt(om.file);
      picked = { template: "user-default", ext: existingExt || __ccAeftDefaultLosslessExt(), codec: "user", isCustom: true };
      targetPath = __ccAeftSwapExt(outputPath, picked.ext);
      outFile = new File(targetPath);
    } else {
      /* om.templates may be null/undefined on older AE (CS6, CC2014) */
      var omTemplateList;
      try {
        omTemplateList = om.templates;
      } catch (eOmT) {}
      picked = __ccAeftPickOutputTemplate(omTemplateList || []);
      targetPath = __ccAeftSwapExt(outputPath, picked.ext || __ccAeftDefaultLosslessExt());
      outFile = new File(targetPath);
      if (picked.template) {
        try {
          om.applyTemplate(picked.template);
        } catch (eTmpl) {
          throw new Error("Could not apply Output Module template '" + picked.template + "'.");
        }
      }
    }
    if (outFile.parent && !outFile.parent.exists) {
      outFile.parent.create();
    }
    om.file = outFile;

    if (useAme) {
      rq.queueInAME(true);
      queuedInAme = true;
      finalFile = om.file;
    } else {
      /* Default to native After Effects Render Queue; rq.canQueueInAME can report
         true even when Adobe Media Encoder is not installed (error 5027 :: 12). */
      rq.render();
      finalFile = om.file;
    }
  } finally {
    if (rqItem) {
      try {
        rqItem.remove();
      } catch (eRm) {}
    }
    for (i = 0; i < pausedExisting.length; i++) {
      try {
        pausedExisting[i].render = true;
      } catch (eRestore) {}
    }
  }

  if (queuedInAme) {
    return {
      jobId: "ae-ame-" + String(new Date().getTime()),
      status: "rendering",
      mode: "ame",
      outputPath: finalFile ? finalFile.fsName : outFile.fsName,
      template: picked.template || "default",
      usedCustomPreset: Boolean(picked.isCustom)
    };
  }

  if (!finalFile || !finalFile.exists || Number(finalFile.length || 0) <= 0) {
    throw new Error("After Effects render finished without producing an output file.");
  }

  return {
    jobId: "ae-" + String(new Date().getTime()),
    status: "complete",
    outputPath: finalFile.fsName,
    template: picked.template || "default",
    usedCustomPreset: Boolean(picked.isCustom)
  };
}

function __ccAeftSeek(seconds, targetId) {
  var comp = __ccAeftRequireActiveComp(targetId);
  var reqS = Number(seconds);
  var durS = Number(comp.duration || 0);
  var clampedS;

  if (isNaN(reqS) || reqS < 0) {
    reqS = 0;
  }
  clampedS = durS > 0 ? Math.min(reqS, durS) : reqS;
  comp.time = clampedS;
  try {
    comp.openInViewer();
  } catch (eViewer) {}

  return { seekSeconds: Math.round(clampedS * 1000) / 1000 };
}

function __ccAeftWriteMarker(mp, targetTime, entryText, chapter, id) {
  var existingIdx;
  var existingKeyTime;
  var existingVal;
  var existingComment = "";
  var existingChapter = "";
  var tag = "[cc:" + id + "]";
  var writeTime = targetTime;
  var mv;

  if (
    typeof mp.nearestKeyIndex === "function" &&
    typeof mp.keyTime === "function" &&
    typeof mp.keyValue === "function" &&
    mp.numKeys > 0
  ) {
    existingIdx = mp.nearestKeyIndex(targetTime);
    if (existingIdx >= 1 && existingIdx <= mp.numKeys) {
      existingKeyTime = mp.keyTime(existingIdx);
      if (Math.abs(existingKeyTime - targetTime) < 0.001) {
        writeTime = existingKeyTime;
        existingVal = mp.keyValue(existingIdx);
        if (existingVal) {
          existingComment = existingVal.comment ? String(existingVal.comment) : "";
          existingChapter = existingVal.chapter ? String(existingVal.chapter) : "";
        }
        if (existingComment.indexOf(tag) !== -1) {
          return false;
        }
        mv = new MarkerValue(existingComment ? (existingComment + "\n\n" + entryText) : entryText);
        try {
          mv.chapter = existingChapter || chapter;
        } catch (eMergeChap) {}
        mp.setValueAtTime(writeTime, mv);
        return true;
      }
    }
  }

  mv = new MarkerValue(entryText);
  try {
    mv.chapter = chapter;
  } catch (eChap) {}
  mp.setValueAtTime(writeTime, mv);
  return true;
}

function __ccAeftSyncMarkers(comments, targetId) {
  var comp = __ccAeftRequireActiveComp(targetId);
  var list = comments instanceof Array ? comments : [];
  var existing = {};
  var k;
  var keyVal;
  var durS = Number(comp.duration || 0);
  var i;
  var item;
  var id;
  var t;
  var added = 0;
  var skipped = 0;
  var skippedGeneral = 0;
  var syncedIds = [];
  var syncedMap = {};
  var mp = comp.markerProperty;

  if (!mp) {
    throw new Error("Composition marker property is unavailable.");
  }
  for (k = 1; k <= mp.numKeys; k++) {
    try {
      keyVal = mp.keyValue(k);
      if (keyVal && keyVal.comment) {
        __ccExtractCommentIds(keyVal.comment, existing);
      }
    } catch (eK) {}
  }

  app.beginUndoGroup("CrewCut Sync Markers");
  try {
    for (i = 0; i < list.length; i++) {
      item = list[i];
      if (!item) {
        continue;
      }
      id = item.id ? String(item.id) : "";
      if (!id) {
        continue;
      }
      if (existing[id] === true) {
        skipped++;
        if (syncedMap[id] !== true) {
          syncedMap[id] = true;
          syncedIds.push(id);
        }
        continue;
      }

      t = __ccParseTimecodeSeconds(item.timecodeSeconds);
      if (t === null) {
        skippedGeneral++;
        continue;
      }
      if (durS > 0 && t > durS) {
        t = durS;
      }

      var hasVoice = Boolean(item.voiceNoteUrl || item.voice_note_url);
      var bodyText = String(item.text || item.body || "");
      if (hasVoice) {
        bodyText = (bodyText ? bodyText + "\n" : "") + "[Voice Note in Review]";
      }
      if (item.imageUrls && item.imageUrls.length > 0) {
        bodyText = (bodyText ? bodyText + "\n" : "") + "[" + item.imageUrls.length + (item.imageUrls.length === 1 ? " image" : " images") + " attached in Review]";
      }

      var entryText = bodyText + "\n[cc:" + id + "]";
      var chapter = String(item.author || item.authorName || "Client") + (hasVoice ? " [Voice]" : "");

      var placed = false;
      try {
        placed = __ccAeftWriteMarker(mp, t, entryText, chapter, id);
      } catch (eSet) {
        /* Some older AE builds throw if the time is exactly comp.duration;
           clamp to one frame before the end and retry. */
        try {
          var fps = Number(comp.frameRate || 24);
          var safet = Math.max(0, t - (1 / fps));
          placed = __ccAeftWriteMarker(mp, safet, entryText, chapter, id);
        } catch (eRetry) {}
      }
      if (placed) {
        existing[id] = true;
        if (syncedMap[id] !== true) {
          syncedMap[id] = true;
          syncedIds.push(id);
        }
        added++;
      }
    }
  } finally {
    app.endUndoGroup();
  }

  return { added: added, skipped: skipped, skippedGeneral: skippedGeneral, syncedIds: syncedIds };
}

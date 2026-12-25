/* Pure ES3 Premiere Pro (PPRO) ExtendScript handlers */

var __CC_PPRO_TICKS_PER_SEC = 254016000000;

function __ccPproTicksToSeconds(ticksVal) {
  var num = parseFloat(ticksVal);
  if (isNaN(num)) {
    return 0;
  }
  return num / __CC_PPRO_TICKS_PER_SEC;
}

function __ccPproSerializeSequence(seq) {
  var durationS = 0;
  var zeroS = 0;
  var endS = 0;
  var hasInOut = false;
  var inS = 0;
  var outS = 0;
  var playheadS = 0;

  try {
    zeroS = __ccPproTicksToSeconds(seq.zeroPoint);
    endS = __ccPproTicksToSeconds(seq.end);
    durationS = endS - zeroS;
    if (durationS < 0) {
      durationS = 0;
    }
  } catch (eDur) {}

  try {
    var pos = seq.getPlayerPosition();
    /* PPRO CC 2017–2018: pos is a tick-count string (like zeroPoint).
       PPRO CC 2019+:     pos is an object { seconds: Number, ticks: String }.
       Handle both. */
    if (pos) {
      if (typeof pos === "object" && typeof pos.seconds === "number") {
        playheadS = Math.max(0, pos.seconds - zeroS);
      } else if (typeof pos === "string" || typeof pos === "number") {
        playheadS = Math.max(0, __ccPproTicksToSeconds(pos) - zeroS);
      }
    }
  } catch (ePos) {}

  try {
    var inPt = null;
    var outPt = null;
    if (typeof seq.getInPointAsTime === "function" && typeof seq.getOutPointAsTime === "function") {
      var inTime = seq.getInPointAsTime();
      var outTime = seq.getOutPointAsTime();
      if (inTime && typeof inTime.seconds === "number") {
        inPt = inTime.seconds;
      }
      if (outTime && typeof outTime.seconds === "number") {
        outPt = outTime.seconds;
      }
    }
    if (inPt === null || outPt === null) {
      var rawIn = seq.getInPoint();
      var rawOut = seq.getOutPoint();
      if (rawIn !== null && typeof rawIn !== "undefined" && typeof rawIn !== "boolean" && String(rawIn).replace(/^\s+|\s+$/g, "") !== "") {
        inPt = Number(rawIn);
      }
      if (rawOut !== null && typeof rawOut !== "undefined" && typeof rawOut !== "boolean" && String(rawOut).replace(/^\s+|\s+$/g, "") !== "") {
        outPt = Number(rawOut);
      }
    }
    if (
      inPt !== null && outPt !== null &&
      typeof inPt === "number" && typeof outPt === "number" &&
      isFinite(inPt) && isFinite(outPt) &&
      inPt >= 0 && outPt > inPt && outPt <= durationS + 1
    ) {
      hasInOut = true;
      inS = inPt;
      outS = outPt;
    }
  } catch (eIo) {}

  return {
    kind: "sequence",
    id: seq.sequenceID ? String(seq.sequenceID) : "",
    name: seq.name ? String(seq.name) : "Untitled Sequence",
    durationSeconds: Math.round(durationS * 100) / 100,
    playheadSeconds: Math.round(playheadS * 100) / 100,
    hasWorkRange: hasInOut,
    hasCustomWorkRange: hasInOut,
    rangeStartSeconds: Math.round(inS * 100) / 100,
    rangeEndSeconds: Math.round(outS * 100) / 100
  };
}

function __ccPproFindSequence(targetId) {
  var proj = app && app.project ? app.project : null;
  var wanted = targetId ? String(targetId) : "";
  var seqs;
  var i;

  if (!proj) {
    return null;
  }

  if (wanted && proj.sequences) {
    seqs = proj.sequences;
    for (i = 0; i < seqs.numSequences; i++) {
      if (seqs[i] && String(seqs[i].sequenceID) === wanted) {
        return seqs[i];
      }
    }
  }

  if (proj.activeSequence) {
    return proj.activeSequence;
  }

  if (proj.sequences && proj.sequences.numSequences > 0) {
    return proj.sequences[0];
  }

  return null;
}

function __ccPproGetContext() {
  var proj = app && app.project ? app.project : null;
  var seq = proj && proj.activeSequence ? proj.activeSequence : null;
  var seqs;
  var items = [];
  var i;
  var picked;

  if (!proj) {
    return {
      host: "PPRO",
      hostLabel: "Premiere Pro",
      appVersion: app && app.version ? String(app.version) : "",
      hasProject: false,
      hasActiveItem: false,
      activeItem: null,
      items: []
    };
  }

  try {
    seqs = proj.sequences;
    if (seqs && seqs.numSequences) {
      for (i = 0; i < seqs.numSequences; i++) {
        if (seqs[i]) {
          items.push(__ccPproSerializeSequence(seqs[i]));
        }
      }
    }
  } catch (eList) {}

  picked = seq || (seqs && seqs.numSequences > 0 ? seqs[0] : null);
  if (!picked) {
    return {
      host: "PPRO",
      hostLabel: "Premiere Pro",
      appVersion: app && app.version ? String(app.version) : "",
      hasProject: true,
      projectName: proj.name ? String(proj.name) : "Untitled Project",
      hasActiveItem: false,
      activeItem: null,
      items: items
    };
  }

  return {
    host: "PPRO",
    hostLabel: "Premiere Pro",
    appVersion: app && app.version ? String(app.version) : "",
    appPath: app && app.path ? String(app.path) : "",
    hasProject: true,
    projectName: proj.name ? String(proj.name) : "Untitled Project",
    hasActiveItem: true,
    activeItem: __ccPproSerializeSequence(picked),
    items: items
  };
}

var __ccPproJobs = __ccPproJobs || {};
var __ccPproJobOrder = __ccPproJobOrder || [];
var __ccPproCompleteBound = __ccPproCompleteBound || false;
var __ccPproErrorBound = __ccPproErrorBound || false;
var __ccPproEncoderBound = __ccPproEncoderBound || false;

function __ccPproNormalizePath(p) {
  return String(p || "").replace(/\\/g, "/").toLowerCase();
}

function __ccPproBindEncoderEvents() {
  /* app.encoder.bind() was added in PPRO CC 2020 (v14). On older versions
     (CC2019 / v13) the method does not exist; we skip binding and rely
     entirely on file-existence polling in __ccPproGetRenderStatus. */
  if (__ccPproEncoderBound) {
    return;
  }
  if (!app || !app.encoder || typeof app.encoder.bind !== "function") {
    return;
  }

  if (!__ccPproCompleteBound) {
    try {
      app.encoder.bind("onEncoderJobComplete", function (jobID, outputFilePath) {
        var key = String(jobID || "");
        var normOut = __ccPproNormalizePath(outputFilePath);
        var i;
        var jKey;
        var job;

        if (__ccPproJobs[key]) {
          __ccPproJobs[key].status = "complete";
          if (outputFilePath) {
            __ccPproJobs[key].outputPath = String(outputFilePath);
          }
          return;
        }

        if (normOut) {
          for (i = 0; i < __ccPproJobOrder.length; i++) {
            jKey = __ccPproJobOrder[i];
            job = __ccPproJobs[jKey];
            if (job && job.status === "rendering" && __ccPproNormalizePath(job.outputPath) === normOut) {
              job.status = "complete";
              return;
            }
          }
        }
      });
      __ccPproCompleteBound = true;
    } catch (eBind1) {}
  }

  if (!__ccPproErrorBound) {
    try {
      app.encoder.bind("onEncoderJobError", function (jobID, errorMessage) {
        var key = String(jobID || "");
        if (__ccPproJobs[key] && __ccPproJobs[key].status !== "cancelled") {
          __ccPproJobs[key].status = "error";
          __ccPproJobs[key].error = String(errorMessage || "Adobe Media Encoder failed.");
        }
      });
      __ccPproErrorBound = true;
    } catch (eBind2) {}
  }

  __ccPproEncoderBound = __ccPproCompleteBound && __ccPproErrorBound;
}

function __ccPproStartRender(outputPath, workAreaOnly, targetId, presetPathArg) {
  var proj = app && app.project ? app.project : null;
  var seq = __ccPproFindSequence(targetId);
  var presetPath;
  var outFile;
  var workAreaType;
  var jobId;
  var key;

  if (!proj || !seq) {
    throw new Error("Open an active sequence in Premiere Pro before rendering.");
  }
  if (!app.encoder) {
    throw new Error("Adobe Media Encoder bridge is unavailable in this Premiere Pro session.");
  }

  presetPath = typeof presetPathArg === "string"
    ? presetPathArg.replace(/^\s+|\s+$/g, "")
    : "";
  if (!presetPath) {
    throw new Error("Could not locate an Adobe H.264 (.epr) preset path. Pass a valid preset from CrewCutCep.findH264PresetAsync or use Browse/Drop to upload an exported file.");
  }

  outFile = new File(outputPath);
  if (outFile.parent && !outFile.parent.exists) {
    outFile.parent.create();
  }

  __ccPproBindEncoderEvents();
  try {
    app.encoder.launchEncoder();
  } catch (eLaunch) {}

  workAreaType = workAreaOnly
    ? (typeof app.encoder.ENCODE_IN_TO_OUT === "number" ? app.encoder.ENCODE_IN_TO_OUT : 1)
    : (typeof app.encoder.ENCODE_ENTIRE === "number" ? app.encoder.ENCODE_ENTIRE : 0);

  jobId = app.encoder.encodeSequence(seq, outFile.fsName, presetPath, workAreaType, 1);
  if (!jobId) {
    throw new Error("Premiere Pro failed to queue the sequence in Adobe Media Encoder.");
  }

  key = String(jobId);
  __ccPproJobs[key] = {
    jobId: key,
    status: "rendering",
    outputPath: outFile.fsName,
    presetPath: presetPath,
    error: "",
    lastFileSize: -1,
    stablePolls: 0
  };
  __ccPproJobOrder.push(key);

  app.encoder.startBatch();

  return {
    jobId: key,
    status: "rendering",
    outputPath: outFile.fsName,
    presetPath: presetPath
  };
}

function __ccPproGetRenderStatus(jobId) {
  var key = String(jobId || "");
  var job = __ccPproJobs[key];
  var outFile;
  var fileExists = false;
  var fileSize = 0;

  if (!job) {
    throw new Error("Unknown Premiere Pro render job: " + key);
  }

  if (!__ccPproEncoderBound) {
    outFile = new File(job.outputPath);
    if (outFile && outFile.exists) {
      fileExists = true;
      try {
        fileSize = Number(outFile.length || 0);
      } catch (eLen) {}
      if (job.status === "rendering" && fileSize > 0) {
        if (fileSize === job.lastFileSize) {
          job.stablePolls = (job.stablePolls || 0) + 1;
          if (job.stablePolls >= 12) {
            job.status = "complete";
          }
        } else {
          job.lastFileSize = fileSize;
          job.stablePolls = 1;
        }
      }
    }
  }

  return {
    jobId: job.jobId,
    status: job.status,
    outputPath: job.outputPath,
    error: job.error || "",
    fileExists: fileExists,
    fileSize: fileSize
  };
}

/* ExtendScript cannot halt an already-queued Adobe Media Encoder job; this
   only marks CrewCut's tracked record as cancelled so polling stops. */
function __ccPproCancelRender(jobId) {
  var key = String(jobId || "");
  if (__ccPproJobs[key]) {
    __ccPproJobs[key].status = "cancelled";
  }
  return {
    jobId: key,
    status: "cancelled",
    ameStopSupported: false,
    message: "ExtendScript cannot stop an already-queued Adobe Media Encoder job. Cancel it manually in Adobe Media Encoder."
  };
}

function __ccPproGetSeqTiming(seq) {
  var zeroS = 0;
  var endS = 0;
  var durS = 0;
  try {
    zeroS = __ccPproTicksToSeconds(seq.zeroPoint);
    endS = __ccPproTicksToSeconds(seq.end);
    durS = Math.max(0, endS - zeroS);
  } catch (eTiming) {}
  return { zeroSeconds: zeroS, durationSeconds: durS };
}

function __ccPproSeek(seconds, targetId) {
  var proj = app && app.project ? app.project : null;
  var seq = __ccPproFindSequence(targetId);
  var timing;
  var reqS = Number(seconds);
  var clampedS;
  var targetTicks;

  if (!proj || !seq) {
    throw new Error("Open an active sequence in Premiere Pro to seek.");
  }
  if (isNaN(reqS) || reqS < 0) {
    reqS = 0;
  }

  timing = __ccPproGetSeqTiming(seq);
  clampedS = timing.durationSeconds > 0 ? Math.min(reqS, timing.durationSeconds) : reqS;
  targetTicks = Math.round((timing.zeroSeconds + clampedS) * __CC_PPRO_TICKS_PER_SEC);
  seq.setPlayerPosition(String(targetTicks));

  return { seekSeconds: Math.round(clampedS * 1000) / 1000 };
}

function __ccPproSyncMarkers(comments, targetId) {
  var proj = app && app.project ? app.project : null;
  var seq = __ccPproFindSequence(targetId);
  var list = comments instanceof Array ? comments : [];
  var existing = {};
  var markers;
  var m;
  var timing;
  var i;
  var item;
  var id;
  var t;
  var mk;
  var added = 0;
  var skipped = 0;
  var skippedGeneral = 0;
  var syncedIds = [];
  var syncedMap = {};

  if (!proj || !seq) {
    throw new Error("Open an active sequence in Premiere Pro to sync markers.");
  }

  markers = seq.markers;
  if (!markers) {
    throw new Error("Sequence markers collection is unavailable.");
  }

  m = markers.getFirstMarker();
  while (m) {
    __ccExtractCommentIds(m.comments, existing);
    m = markers.getNextMarker(m);
  }

  timing = __ccPproGetSeqTiming(seq);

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
    if (timing.durationSeconds > 0 && t > timing.durationSeconds) {
      t = timing.durationSeconds;
    }

    var hasVoice = Boolean(item.voiceNoteUrl || item.voice_note_url);
    var bodyText = String(item.text || item.body || "");
    if (hasVoice) {
      bodyText = (bodyText ? bodyText + "\n" : "") + "[Voice Note in Review]";
    }
    if (item.imageUrls && item.imageUrls.length > 0) {
      bodyText = (bodyText ? bodyText + "\n" : "") + "[" + item.imageUrls.length + (item.imageUrls.length === 1 ? " image" : " images") + " attached in Review]";
    }

    mk = markers.createMarker(timing.zeroSeconds + t);
    if (!mk) {
      continue;
    }
    mk.name = "CrewCut: " + String(item.author || item.authorName || "Client") + (hasVoice ? " [Voice]" : "");
    mk.comments = bodyText + "\n[cc:" + id + "]";
    existing[id] = true;
    if (syncedMap[id] !== true) {
      syncedMap[id] = true;
      syncedIds.push(id);
    }
    added++;
  }

  return { added: added, skipped: skipped, skippedGeneral: skippedGeneral, syncedIds: syncedIds };
}

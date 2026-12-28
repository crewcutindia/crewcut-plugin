'use strict';

function sanitizeFilename(title) {
  var cleaned = String(title || 'crewcut-export')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 72) || 'crewcut-export';
}

function parseFrameRate(rawRate) {
  var match = String(rawRate || '').match(/^\s*(\d+(?:\.\d+)?)/);
  if (match) {
    var rate = parseFloat(match[1]);
    if (Number.isFinite(rate) && rate > 0) return rate;
  }
  return 24;
}

function nominalRate(rate) {
  if (Math.abs(rate - 29.97) < 0.1) return { nominal: 30, dropFrames: 2 };
  if (Math.abs(rate - 59.94) < 0.1) return { nominal: 60, dropFrames: 4 };
  return { nominal: Math.max(1, Math.round(rate)), dropFrames: 0 };
}

function timecodeToFrames(timecode, nominal, dropFrames) {
  var text = String(timecode || '00:00:00:00');
  var isDrop = text.indexOf(';') !== -1 && dropFrames > 0;
  var parts = text.replace(/;/g, ':').split(':');
  if (parts.length !== 4) return { frames: 0, useDrop: false };
  var hours = parseInt(parts[0], 10);
  var minutes = parseInt(parts[1], 10);
  var seconds = parseInt(parts[2], 10);
  var frame = parseInt(parts[3], 10);
  if ([hours, minutes, seconds, frame].some(function (n) { return !Number.isFinite(n); })) {
    return { frames: 0, useDrop: false };
  }
  var total = ((hours * 3600 + minutes * 60 + seconds) * nominal) + frame;
  if (isDrop) {
    var totalMinutes = hours * 60 + minutes;
    total -= dropFrames * (totalMinutes - Math.floor(totalMinutes / 10));
  }
  return { frames: Math.max(0, total), useDrop: isDrop };
}

function framesToTimecode(frameNumber, nominal, dropFrames, useDrop) {
  var total = Math.max(0, Math.round(Number(frameNumber) || 0));
  if (useDrop && dropFrames > 0) {
    var framesPerTenMinutes = nominal * 600 - dropFrames * 9;
    var framesPerMinute = nominal * 60 - dropFrames;
    var tens = Math.floor(total / framesPerTenMinutes);
    var remainder = total % framesPerTenMinutes;
    total += dropFrames * 9 * tens;
    if (remainder >= dropFrames) {
      total += dropFrames * Math.floor((remainder - dropFrames) / framesPerMinute);
    }
  }
  var framesPerHour = nominal * 3600;
  var hours = Math.floor(total / framesPerHour);
  var rem = total % framesPerHour;
  var minutes = Math.floor(rem / (nominal * 60));
  rem = rem % (nominal * 60);
  var seconds = Math.floor(rem / nominal);
  var frame = rem % nominal;
  var sep = useDrop ? ';' : ':';
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  return pad(hours) + ':' + pad(minutes) + ':' + pad(seconds) + sep + pad(frame);
}

function parseTimecodeSeconds(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  var num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return num === 0 ? 0 : num;
}

function isSafeHttpUrl(url, allowLoopbackHttp) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    var parsed = new URL(url.trim());
    var host = String(parsed.hostname || '').toLowerCase();
    if (parsed.protocol === 'https:' && host) return true;
    if (parsed.protocol === 'http:' && host) {
      if (!allowLoopbackHttp) return true;
      return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    }
    return false;
  } catch (_) {
    return false;
  }
}

function pickResolveFormatKey(formats, wantedExt) {
  if (!formats || typeof formats !== 'object') return null;
  var keys = Object.keys(formats);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var ext = String(formats[k] || '').toLowerCase().replace(/^\./, '');
    if (ext === wantedExt) return { key: k, ext: '.' + wantedExt };
  }
  return null;
}

function pickResolveCodecValue(codecs) {
  if (!codecs || typeof codecs !== 'object') return '';
  var values = [];
  var keys = Object.keys(codecs);
  for (var i = 0; i < keys.length; i++) {
    var label = String(keys[i] || '');
    var code = String(codecs[keys[i]] || '');
    if (code) values.push({ label: label.toLowerCase(), code: code, codeLower: code.toLowerCase() });
  }
  var preferredCodes = ['h264', 'h264_nvidia', 'h264_amd', 'h264_intel'];
  for (var p = 0; p < preferredCodes.length; p++) {
    for (var j = 0; j < values.length; j++) {
      if (values[j].codeLower === preferredCodes[p]) return values[j].code;
    }
  }
  for (var m = 0; m < values.length; m++) {
    if (values[m].codeLower.indexOf('h264') !== -1 || values[m].label.indexOf('h.264') !== -1) {
      return values[m].code;
    }
  }
  for (var q = 0; q < values.length; q++) {
    if (values[q].codeLower.indexOf('h265') !== -1 || values[q].label.indexOf('h.265') !== -1) {
      return values[q].code;
    }
  }
  return values.length > 0 ? values[0].code : '';
}

function normalizeMarkInOut(markObj, startFrame, endFrame) {
  if (!markObj || typeof markObj !== 'object') {
    return { hasWorkRange: false, hasCustomWorkRange: false, markInFrame: null, markOutFrame: null };
  }
  var src = (markObj.video && typeof markObj.video === 'object') ? markObj.video : markObj;
  var rawIn = src.in;
  var rawOut = src.out;
  if (typeof rawIn !== 'number' || typeof rawOut !== 'number' || !Number.isFinite(rawIn) || !Number.isFinite(rawOut)) {
    return { hasWorkRange: false, hasCustomWorkRange: false, markInFrame: null, markOutFrame: null };
  }
  var sFrame = Number.isFinite(startFrame) ? startFrame : 0;
  var eFrame = Number.isFinite(endFrame) ? endFrame : sFrame;
  var durFrames = Math.max(0, eFrame - sFrame);
  // Resolve GetMarkInOut returns offsets relative to timeline startFrame in v18-21.
  var absIn = rawIn >= sFrame ? rawIn : sFrame + rawIn;
  var absOut = rawOut >= sFrame ? rawOut : sFrame + rawOut;
  if (absOut <= absIn) {
    return { hasWorkRange: false, hasCustomWorkRange: false, markInFrame: null, markOutFrame: null };
  }
  if (eFrame > sFrame) {
    absIn = Math.max(sFrame, Math.min(absIn, eFrame));
    absOut = Math.max(absIn, Math.min(absOut, eFrame));
  }
  if (absOut <= absIn) {
    return { hasWorkRange: false, hasCustomWorkRange: false, markInFrame: null, markOutFrame: null };
  }
  var custom = durFrames <= 0 || absIn > sFrame + 1 || absOut < eFrame - 1;
  return {
    hasWorkRange: true,
    hasCustomWorkRange: custom,
    markInFrame: Math.round(absIn),
    markOutFrame: Math.round(absOut),
  };
}

function findRenderedFile(fs, path, dirPath, baseName, preferredExt) {
  if (!dirPath || !baseName) return '';
  if (preferredExt) {
    var exact = path.join(dirPath, baseName + preferredExt);
    try {
      if (fs.existsSync(exact) && fs.statSync(exact).isFile()) return exact;
    } catch (_) {}
  }
  var names = [];
  try {
    names = fs.readdirSync(dirPath);
  } catch (_) {
    return '';
  }
  var lowerBase = baseName.toLowerCase();
  var best = '';
  var bestMtime = -1;
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    if (name.toLowerCase().indexOf(lowerBase) !== 0) continue;
    var full = path.join(dirPath, name);
    try {
      var st = fs.statSync(full);
      if (st.isFile() && st.mtimeMs >= bestMtime) {
        best = full;
        bestMtime = st.mtimeMs;
      }
    } catch (_) {}
  }
  return best;
}

module.exports = {
  sanitizeFilename: sanitizeFilename,
  parseFrameRate: parseFrameRate,
  nominalRate: nominalRate,
  timecodeToFrames: timecodeToFrames,
  framesToTimecode: framesToTimecode,
  parseTimecodeSeconds: parseTimecodeSeconds,
  isSafeHttpUrl: isSafeHttpUrl,
  pickResolveFormatKey: pickResolveFormatKey,
  pickResolveCodecValue: pickResolveCodecValue,
  normalizeMarkInOut: normalizeMarkInOut,
  findRenderedFile: findRenderedFile,
};

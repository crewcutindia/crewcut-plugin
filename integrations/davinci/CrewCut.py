"""CrewCut workflow integration script for DaVinci Resolve Studio.

Install this file in Resolve's Workflow Integration Plugins folder. Resolve
provides the `resolve`, `fusion`, and `bmd` globals when it launches the script.
This is a workflow script, not an Electron plug-in.
"""

import base64
import datetime
import http.client
import json
import math
import mimetypes
import os
import queue
import re
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser


API_BASE_URL = "https://sobbjbnalljbqifzcqcf.supabase.co/functions/v1"
CHUNK_SIZE = 5 * 1024 * 1024
_TUS_RETRY_DELAYS = (0, 1, 3, 5, 10, 20)
PLUGIN_LABEL = "CrewCut for DaVinci Resolve Studio"
PLUGIN_VERSION = "0.2.2"
FEEDBACK_FORM_URL = "https://tally.so/r/0VQBBB"
_CONFIG_LOCK = threading.Lock()


class CrewCutError(Exception):
    pass


def _config_path():
    if sys_platform().startswith("win"):
        root = os.environ.get("APPDATA") or os.path.expanduser("~")
        return os.path.join(root, "CrewCut", "resolve.json")
    if sys_platform() == "darwin":
        return os.path.expanduser("~/Library/Application Support/CrewCut/resolve.json")
    root = os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
    return os.path.join(root, "CrewCut", "resolve.json")


def sys_platform():
    import sys
    return sys.platform


def _format_bytes(num_bytes):
    value = float(max(0, num_bytes or 0))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024 or unit == "TB":
            return ("%d %s" % (int(value), unit)) if unit == "B" else ("%.1f %s" % (value, unit))
        value /= 1024.0
    return "0 B"


def _detect_mime_type(file_name):
    lower = str(file_name or "").lower()
    if lower.endswith(".mov"):
        return "video/quicktime"
    if lower.endswith(".mkv"):
        return "video/x-matroska"
    if lower.endswith(".webm"):
        return "video/webm"
    if lower.endswith(".avi"):
        return "video/x-msvideo"
    guessed, _enc = mimetypes.guess_type(lower)
    if guessed and guessed.startswith("video/"):
        return guessed
    return "video/mp4"


def _migrate_app_url(value):
    if not isinstance(value, str) or not value:
        return value
    parsed = urllib.parse.urlparse(value)
    if parsed.scheme == "https" and parsed.netloc == "beta.crewcut.in":
        return urllib.parse.urlunparse(parsed._replace(netloc="app.crewcut.in"))
    return value


def _open_http_url(url):
    if not isinstance(url, str):
        return False
    text = url.strip()
    if not text:
        return False
    try:
        parsed = urllib.parse.urlparse(text)
    except ValueError:
        return False
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return False
    return bool(webbrowser.open(text, new=2))


def _folder_path_label(folder, by_id):
    parts = [str(folder.get("name") or "Untitled Folder")]
    seen = {folder.get("id")}
    parent_id = folder.get("parent_id")
    while parent_id and parent_id in by_id and parent_id not in seen:
        seen.add(parent_id)
        parent = by_id[parent_id]
        parts.insert(0, str(parent.get("name") or "Folder"))
        parent_id = parent.get("parent_id")
    return " / ".join(parts)


def _root_project_id(folder_id, folders):
    if not folder_id:
        return ""
    by_id = {f.get("id"): f for f in folders if f.get("id")}
    curr = by_id.get(folder_id)
    seen = set()
    while curr and curr.get("parent_id") in by_id and curr.get("id") not in seen:
        seen.add(curr.get("id"))
        curr = by_id[curr.get("parent_id")]
    return str(curr.get("id") if curr else folder_id)


def _group_comments(comments):
    items = list(comments or [])
    replies_by_parent = {}
    top_level = []
    for comment in items:
        parent_id = comment.get("parentId")
        if parent_id:
            replies_by_parent.setdefault(parent_id, []).append(comment)
        else:
            top_level.append(comment)
    ordered = []
    seen_obj_ids = set()
    for comment in top_level:
        seen_obj_ids.add(id(comment))
        ordered.append(comment)
        cid = comment.get("id")
        if cid:
            for reply in replies_by_parent.get(cid, []):
                seen_obj_ids.add(id(reply))
                item = dict(reply)
                item["isReply"] = True
                ordered.append(item)
    for comment in items:
        if id(comment) not in seen_obj_ids:
            ordered.append(comment)
    return ordered


def load_config():
    try:
        with open(_config_path(), "r", encoding="utf-8") as config_file:
            data = json.load(config_file)
        return {
            "apiKey": str(data.get("apiKey") or ""),
            "betaNoticeSeen": data.get("betaNoticeSeen") is True,
        }
    except (OSError, ValueError, TypeError):
        return {"apiKey": "", "betaNoticeSeen": False}


def save_config(api_key=None, beta_notice_seen=None):
    path = _config_path()
    with _CONFIG_LOCK:
        existing = load_config()
        next_key = existing["apiKey"] if api_key is None else api_key
        next_seen = existing["betaNoticeSeen"] if beta_notice_seen is None else bool(beta_notice_seen)
        config_dir = os.path.dirname(path)
        os.makedirs(config_dir, exist_ok=True)
        fd, temp_path = tempfile.mkstemp(prefix="resolve-", suffix=".tmp", dir=config_dir)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as config_file:
                json.dump({"apiKey": next_key, "betaNoticeSeen": next_seen}, config_file)
            try:
                os.chmod(temp_path, 0o600)
            except OSError:
                pass
            os.replace(temp_path, path)
        except Exception:
            try:
                os.unlink(temp_path)
            except OSError:
                pass
            raise


def _decode_response(response):
    raw = response.read()
    if not raw:
        return {}
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return {"error": raw.decode("utf-8", "replace")[:500]}


def _validate_upload_url(url, label="Upload URL"):
    if not isinstance(url, str) or not url.strip():
        raise CrewCutError(label + " is empty.")
    cleaned = url.strip()
    try:
        parsed = urllib.parse.urlparse(cleaned)
    except ValueError as exc:
        raise CrewCutError("Invalid " + label.lower() + ".") from exc
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    if scheme == "https" and host:
        return cleaned
    if scheme == "http" and host in ("localhost", "127.0.0.1", "::1"):
        return cleaned
    raise CrewCutError(label + " must use https:// (or http:// for localhost).")


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved = urllib.parse.urljoin(req.full_url, newurl)
        _validate_upload_url(resolved, "Redirect URL")
        new_req = super().redirect_request(req, fp, code, msg, headers, resolved)
        if new_req is None:
            return None
        old_p = urllib.parse.urlparse(req.full_url)
        new_p = urllib.parse.urlparse(resolved)
        old_origin = (old_p.scheme.lower(), (old_p.hostname or "").lower(), old_p.port or (443 if old_p.scheme.lower() == "https" else 80))
        new_origin = (new_p.scheme.lower(), (new_p.hostname or "").lower(), new_p.port or (443 if new_p.scheme.lower() == "https" else 80))
        if new_origin != old_origin:
            for key in list(new_req.headers.keys()):
                if key.lower() in ("x-crewcut-api-key", "authorization", "accesskey", "cookie"):
                    del new_req.headers[key]
            for key in list(new_req.unredirected_hdrs.keys()):
                if key.lower() in ("x-crewcut-api-key", "authorization", "accesskey", "cookie"):
                    del new_req.unredirected_hdrs[key]
        return new_req


_SAFE_OPENER = urllib.request.build_opener(_SafeRedirectHandler())


def _urlopen_safe(req, timeout):
    return _SAFE_OPENER.open(req, timeout=timeout)


def _request_json(url, method="POST", payload=None, api_key=None):
    headers = {"Accept": "application/json"}
    data = None
    if api_key:
        headers["x-crewcut-api-key"] = api_key
    if method != "GET":
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload or {}).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with _urlopen_safe(req, timeout=45) as response:
            body = _decode_response(response)
    except urllib.error.HTTPError as exc:
        body = _decode_response(exc)
        detail = body.get("error") if isinstance(body, dict) else None
        raise CrewCutError(detail or "CrewCut returned HTTP " + str(exc.code))
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise CrewCutError("Could not reach CrewCut: " + str(exc))
    if isinstance(body, dict) and body.get("error"):
        raise CrewCutError(str(body["error"]))
    return body


def call_nle(api_key, payload):
    return _request_json(API_BASE_URL + "/nle-plugin", "POST", payload, api_key)


def call_upload_sign(api_key, payload):
    return _request_json(API_BASE_URL + "/upload-sign", "POST", payload, api_key)


def call_video_delete(api_key, video_id):
    return _request_json(API_BASE_URL + "/video-delete", "POST", {"videoId": video_id}, api_key)


def call_encoding_progress(api_key, video_ids):
    return _request_json(API_BASE_URL + "/video-encoding-progress", "POST", {"videoIds": video_ids}, api_key)




def call_list_files(api_key, project_id, folder_id=None):
    qs = "action=list&projectId=" + urllib.parse.quote(str(project_id), safe="")
    if folder_id and folder_id != project_id:
        qs += "&folderId=" + urllib.parse.quote(str(folder_id), safe="")
    return _request_json(API_BASE_URL + "/file-storage?" + qs, "GET", None, api_key)


def call_file_download_url(api_key, file_id):
    qs = "action=signed-url&json=true&fileId=" + urllib.parse.quote(str(file_id), safe="")
    return _request_json(API_BASE_URL + "/file-storage?" + qs, "GET", None, api_key)


def upload_project_file(api_key, project_id, file_path, folder_id=None, remaining_bytes=None):
    path = os.path.abspath(os.path.expanduser(file_path.strip()))
    if not os.path.isfile(path):
        raise CrewCutError("Choose an existing companion file first.")
    size_bytes = os.path.getsize(path)
    if size_bytes <= 0:
        raise CrewCutError("The selected file is empty.")
    if remaining_bytes is not None and size_bytes > remaining_bytes:
        raise CrewCutError("File (%s) exceeds remaining storage quota (%s)." % (
            _format_bytes(size_bytes), _format_bytes(remaining_bytes)
        ))
    file_name = os.path.basename(path)
    content_type = "application/octet-stream"
    signed = _request_json(
        API_BASE_URL + "/file-storage?action=upload-sign",
        "POST",
        {
            "projectId": str(project_id),
            "folderId": str(folder_id) if folder_id and folder_id != project_id else None,
            "filename": file_name,
            "sizeBytes": size_bytes,
            "contentType": content_type,
        },
        api_key,
    )
    upload_url = signed.get("uploadUrl") if isinstance(signed, dict) else None
    if not upload_url:
        raise CrewCutError("File upload sign failed.")
    upload_url = _validate_upload_url(upload_url, "Upload URL")
    is_direct = signed.get("mode") == "direct"
    headers = {
        "Content-Type": signed.get("contentType") or content_type,
        "Content-Length": str(size_bytes),
    }
    # Never forward the CrewCut API key to the external Bunny upload gateway.
    if not is_direct:
        headers["x-crewcut-api-key"] = api_key
    with open(path, "rb") as stream:
        req = urllib.request.Request(
            upload_url,
            data=stream,
            headers=headers,
            method=signed.get("method") or ("PUT" if is_direct else "POST"),
        )
        try:
            with _urlopen_safe(req, timeout=1800) as response:
                result = _decode_response(response)
        except urllib.error.HTTPError as exc:
            body = _decode_response(exc)
            detail = body.get("error") if isinstance(body, dict) else None
            raise CrewCutError(detail or "File upload failed (HTTP " + str(exc.code) + ")")
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise CrewCutError("File upload failed: " + str(exc))
    if not is_direct:
        return result
    return _request_json(
        API_BASE_URL + "/file-storage?action=upload-complete",
        "POST",
        {"uploadToken": signed.get("uploadToken")},
        api_key,
    )


def _is_retryable_tus_error(exc):
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code in (409, 423, 429) or 500 <= exc.code <= 599
    if isinstance(exc, (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException)):
        return True
    return bool(getattr(exc, "retryable", False))


def _tus_request(url, method, headers, data=None):
    safe_url = _validate_upload_url(url, "Upload URL")
    req = urllib.request.Request(safe_url, data=data, headers=headers, method=method)
    try:
        return _urlopen_safe(req, timeout=120)
    except urllib.error.HTTPError as exc:
        try:
            detail = exc.read().decode("utf-8", "replace")[:500]
        finally:
            exc.close()
        err = CrewCutError("Video upload failed (HTTP " + str(exc.code) + "): " + detail)
        err.status_code = exc.code
        err.retryable = exc.code in (409, 423, 429) or 500 <= exc.code <= 599
        raise err
    except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
        err = CrewCutError("Video upload failed: " + str(exc))
        err.retryable = True
        raise err


def upload_export(
    api_key,
    file_path,
    on_progress=None,
    title=None,
    folder_id=None,
    instant_playback=True,
    allow_download=False,
    remaining_bytes=None,
):
    path = os.path.abspath(os.path.expanduser(file_path.strip()))
    if not os.path.isfile(path):
        raise CrewCutError("Choose an existing exported video file first.")
    size_bytes = os.path.getsize(path)
    if size_bytes <= 0:
        raise CrewCutError("The selected video file is empty.")
    if remaining_bytes is not None and size_bytes > remaining_bytes:
        raise CrewCutError(
            "File (%s) exceeds remaining storage quota (%s)."
            % (_format_bytes(size_bytes), _format_bytes(remaining_bytes))
        )
    file_name = os.path.basename(path)
    resolved_title = str(title or "").strip() or os.path.splitext(file_name)[0] or "Untitled Cut"
    mime_type = _detect_mime_type(file_name)
    modified_iso = datetime.datetime.fromtimestamp(
        os.path.getmtime(path), tz=datetime.timezone.utc
    ).isoformat().replace("+00:00", "Z")

    signed = call_upload_sign(api_key, {
        "title": resolved_title,
        "sizeBytes": size_bytes,
        "folderId": folder_id or None,
        "instantPlayback": bool(instant_playback),
        "allowDownload": bool(allow_download),
        "estimatedDurationSeconds": 0,
        "originalMetadata": {
            "filename": file_name,
            "mimeType": mime_type,
            "modifiedAt": modified_iso,
            "tracks": [],
        },
    })
    endpoint = signed.get("tusEndpoint") or signed.get("uploadUrl")
    auth_headers = signed.get("authHeaders") or {}
    if not endpoint or not signed.get("videoId"):
        raise CrewCutError("CrewCut did not return an upload session.")

    endpoint = _validate_upload_url(endpoint, "Upload URL")
    metadata = "filename " + base64.b64encode(file_name.encode("utf-8")).decode("ascii")
    metadata += ",filetype " + base64.b64encode(mime_type.encode("ascii")).decode("ascii")
    headers = dict(auth_headers)
    headers.update({
        "Tus-Resumable": "1.0.0",
        "Upload-Length": str(size_bytes),
        "Upload-Metadata": metadata,
    })
    location = None
    for attempt, delay in enumerate(_TUS_RETRY_DELAYS):
        if delay:
            time.sleep(delay)
        try:
            with _tus_request(endpoint, "POST", headers) as response:
                location = response.headers.get("Location")
            break
        except (CrewCutError, urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
            if not _is_retryable_tus_error(exc) or attempt + 1 >= len(_TUS_RETRY_DELAYS):
                if isinstance(exc, CrewCutError):
                    raise
                if isinstance(exc, urllib.error.HTTPError):
                    try:
                        detail = exc.read().decode("utf-8", "replace")[:500]
                    finally:
                        exc.close()
                    raise CrewCutError("Video upload failed (HTTP " + str(exc.code) + "): " + detail) from exc
                raise CrewCutError("Video upload failed: " + str(exc)) from exc
    if not location:
        raise CrewCutError("The upload service did not return an upload location.")
    upload_url = _validate_upload_url(urllib.parse.urljoin(endpoint, location), "Upload Location URL")

    offset = 0
    with open(path, "rb") as video_file:
        while offset < size_bytes:
            video_file.seek(offset)
            chunk = video_file.read(min(CHUNK_SIZE, size_bytes - offset))
            if not chunk:
                raise CrewCutError("The video file ended before its reported size.")
            patch_headers = dict(auth_headers)
            patch_headers.update({
                "Tus-Resumable": "1.0.0",
                "Upload-Offset": str(offset),
                "Content-Type": "application/offset+octet-stream",
            })
            next_offset = None
            head_synced_offset = None
            for attempt, delay in enumerate(_TUS_RETRY_DELAYS):
                if delay:
                    time.sleep(delay)
                if attempt > 0:
                    raw_head_off = None
                    head_headers = dict(auth_headers)
                    head_headers["Tus-Resumable"] = "1.0.0"
                    try:
                        with _tus_request(upload_url, "HEAD", head_headers) as head_resp:
                            raw_head_off = head_resp.headers.get("Upload-Offset")
                    except CrewCutError:
                        raw_head_off = None
                    if raw_head_off is not None:
                        try:
                            synced = int(raw_head_off)
                        except ValueError as exc:
                            raise CrewCutError("Upload server returned an invalid offset.") from exc
                        if synced < 0 or synced > size_bytes:
                            raise CrewCutError("Upload server returned an invalid offset.")
                        if synced > offset:
                            offset = synced
                            head_synced_offset = synced
                            break
                        offset = synced
                    video_file.seek(offset)
                    chunk = video_file.read(min(CHUNK_SIZE, size_bytes - offset))
                    if not chunk:
                        raise CrewCutError("The video file ended before its reported size.")
                    patch_headers["Upload-Offset"] = str(offset)
                try:
                    with _tus_request(upload_url, "PATCH", patch_headers, chunk) as response:
                        next_offset = response.headers.get("Upload-Offset")
                    break
                except (CrewCutError, urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
                    if not _is_retryable_tus_error(exc) or attempt + 1 >= len(_TUS_RETRY_DELAYS):
                        if isinstance(exc, CrewCutError):
                            raise
                        if isinstance(exc, urllib.error.HTTPError):
                            try:
                                detail = exc.read().decode("utf-8", "replace")[:500]
                            finally:
                                exc.close()
                            raise CrewCutError("Video upload failed (HTTP " + str(exc.code) + "): " + detail) from exc
                        raise CrewCutError("Video upload failed: " + str(exc)) from exc
                    video_file.seek(offset)
            if head_synced_offset is not None:
                if on_progress:
                    on_progress(min(100, int((offset * 100) / size_bytes)))
                continue
            if next_offset is None:
                new_offset = offset + len(chunk)
            else:
                try:
                    new_offset = int(next_offset)
                except ValueError as exc:
                    raise CrewCutError("Upload server returned an invalid offset.") from exc
            if new_offset <= offset or new_offset > offset + len(chunk) or new_offset > size_bytes:
                raise CrewCutError("Upload server returned an invalid offset.")
            offset = new_offset
            if on_progress:
                on_progress(min(100, int((offset * 100) / size_bytes)))

    call_nle(api_key, {
        "action": "mark-uploaded",
        "videoId": signed["videoId"],
        "sizeBytes": size_bytes,
    })
    return {
        "title": resolved_title,
        "reviewUrl": _migrate_app_url(signed.get("reviewUrl") or ""),
        "videoId": signed["videoId"],
    }


def _frame_rate(timeline):
    try:
        raw_rate = timeline.GetSetting("timelineFrameRate")
        match = re.match(r"^\s*(\d+(?:\.\d+)?)", str(raw_rate or ""))
        if match:
            rate = float(match.group(1))
            if rate > 0 and math.isfinite(rate):
                return rate
    except (AttributeError, TypeError, ValueError):
        pass
    return 24.0


def _nominal_rate(rate):
    if abs(rate - 29.97) < 0.1:
        return 30, 2
    if abs(rate - 59.94) < 0.1:
        return 60, 4
    return max(1, int(round(rate))), 0


def _timecode_to_frames(timecode, nominal, drop_frames):
    text = str(timecode or "00:00:00:00")
    sep = ";" if ";" in text else ":"
    parts = text.replace(";", ":").split(":")
    if len(parts) != 4:
        return 0, False
    try:
        hours, minutes, seconds, frame = [int(part) for part in parts]
    except ValueError:
        return 0, False
    total = ((hours * 3600 + minutes * 60 + seconds) * nominal) + frame
    is_drop = sep == ";" and drop_frames > 0
    if is_drop:
        total -= drop_frames * (hours * 60 + minutes - (hours * 60 + minutes) // 10)
    return max(0, total), is_drop


def _frames_to_timecode(frame_number, nominal, drop_frames, use_drop):
    total = max(0, int(frame_number))
    if use_drop and drop_frames:
        frames_per_ten_minutes = nominal * 600 - drop_frames * 9
        frames_per_minute = nominal * 60 - drop_frames
        tens = total // frames_per_ten_minutes
        remainder = total % frames_per_ten_minutes
        total += drop_frames * 9 * tens
        if remainder >= drop_frames:
            total += drop_frames * ((remainder - drop_frames) // frames_per_minute)
    frames_per_hour = nominal * 3600
    hours, rem = divmod(total, frames_per_hour)
    minutes, rem = divmod(rem, nominal * 60)
    seconds, frame = divmod(rem, nominal)
    separator = ";" if use_drop else ":"
    return "%02d:%02d:%02d%s%02d" % (hours, minutes, seconds, separator, frame)


def _parse_timecode_seconds(raw_tc):
    if raw_tc is None or isinstance(raw_tc, bool):
        return None
    if isinstance(raw_tc, str) and not raw_tc.strip():
        return None
    try:
        seconds = float(raw_tc)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(seconds) or seconds < 0:
        return None
    return 0.0 if seconds == 0 else seconds


def seek_comment(timeline, comment):
    seconds = _parse_timecode_seconds(comment.get("timecodeSeconds"))
    if seconds is None:
        raise CrewCutError("This is a general comment with no valid timestamp.")
    rate = _frame_rate(timeline)
    nominal, drop_frames = _nominal_rate(rate)
    start_frames, use_drop = _timecode_to_frames(timeline.GetStartTimecode(), nominal, drop_frames)
    offset_frames = int(round(seconds * rate))
    target = _frames_to_timecode(start_frames + offset_frames, nominal, drop_frames, use_drop)
    if not timeline.SetCurrentTimecode(target):
        raise CrewCutError("Resolve could not move the playhead to that comment.")
    return target


def sync_markers(timeline, comments):
    rate = _frame_rate(timeline)
    try:
        current_markers = timeline.GetMarkers() or {}
    except AttributeError:
        current_markers = {}
    existing_ids = set()
    marker_items = current_markers.values() if isinstance(current_markers, dict) else []
    for marker in marker_items:
        if isinstance(marker, dict):
            custom_data = str(marker.get("customData") or "")
            if custom_data.startswith("crewcut:"):
                existing_ids.add(custom_data)

    added = 0
    skipped = 0
    failed = 0
    skipped_general = 0
    for comment in comments:
        comment_id = str(comment.get("id") or "").strip()
        if not comment_id:
            continue
        custom_data = "crewcut:" + comment_id
        if custom_data in existing_ids:
            skipped += 1
            continue
        seconds = _parse_timecode_seconds(comment.get("timecodeSeconds"))
        if seconds is None:
            skipped_general += 1
            continue
        frame_id = int(round(seconds * rate))
        author = str(comment.get("author") or "Client").strip()
        body = str(comment.get("text") or "").strip()
        has_voice = bool(comment.get("voiceNoteUrl") or comment.get("voice_note_url"))
        image_urls = comment.get("imageUrls") or []
        if has_voice:
            body = (body + "\n" if body else "") + "[Voice Note in Review]"
        if image_urls:
            body = (body + "\n" if body else "") + "[%d %s attached in Review]" % (
                len(image_urls), "image" if len(image_urls) == 1 else "images"
            )
        note = body[:1500] + ("\n" if body else "") + "CrewCut comment " + comment_id
        label = ("CrewCut - " + author + (" [Voice]" if has_voice else ""))[:80]
        if timeline.AddMarker(frame_id, "Cyan", label, note, 1, custom_data):
            added += 1
            existing_ids.add(custom_data)
        else:
            failed += 1
    return added, skipped, failed, skipped_general


def _active_timeline(resolve_app):
    manager = resolve_app.GetProjectManager()
    project = manager.GetCurrentProject() if manager else None
    timeline = project.GetCurrentTimeline() if project else None
    if timeline is None:
        raise CrewCutError("Open a Resolve project with an active timeline first.")
    return timeline


def _run_workflow():
    if "resolve" not in globals() or "fusion" not in globals() or "bmd" not in globals():
        raise CrewCutError("Open CrewCut from Workspace > Workflow Integrations in Resolve Studio.")

    config = load_config()
    state = {
        "apiKey": config.get("apiKey", ""),
        "betaNoticeSeen": config.get("betaNoticeSeen", False),
        "settingsOpen": False,
        "cuts": [],
        "folders": [],
        "files": [],
        "comments": [],
        "commentsVideoId": "",
        "encodingProgress": {},
        "hasMoreVideos": False,
        "nextOffset": None,
        "remainingBytes": None,
        "busy": False,
        "armedDeleteCut": "",
        "armedDeleteComment": "",
    }
    events = queue.Queue()
    ui = fusion.UIManager
    dispatcher = bmd.UIDispatcher(ui)

    action_button_ids = (
        "link", "loadMoreCuts", "openReviewLink", "deleteCut",
        "loadComments", "replySend", "deleteComment", "openCommentImage",
        "upload", "loadFiles", "uploadFile", "openFile",
    )

    beta_widget_ids = ("betaTitle", "betaBody", "dismissBetaNotice")
    settings_widget_ids = ("giveFeedback", "versionLabel", "closeSettings")

    win = dispatcher.AddWindow(
        {"ID": "CrewCutWindow", "WindowTitle": PLUGIN_LABEL, "Geometry": [80, 40, 520, 780]},
        [ui.VGroup({"Spacing": 5}, [
            ui.HGroup({"Weight": 0}, [
                ui.Label({"Text": PLUGIN_LABEL, "Weight": 1}),
                ui.Button({"ID": "settings", "Text": "Settings", "ToolTip": "CrewCut settings", "Weight": 0}),
            ]),
            ui.Label({"ID": "betaTitle", "Text": "CrewCut is in beta", "Hidden": state["betaNoticeSeen"], "Weight": 0}),
            ui.Label({"ID": "betaBody", "Text": "The DaVinci Resolve plugin is in beta. You may run into bugs or rough edges while we improve it. Use Settings -> Give feedback to report issues.", "WordWrap": True, "MinimumSize": [0, 38], "Hidden": state["betaNoticeSeen"], "Weight": 0}),
            ui.Button({"ID": "dismissBetaNotice", "Text": "Continue", "Hidden": state["betaNoticeSeen"], "Weight": 0}),
            ui.Button({"ID": "giveFeedback", "Text": "Give feedback", "Hidden": True, "Weight": 0}),
            ui.Label({"ID": "versionLabel", "Text": "Version " + PLUGIN_VERSION, "Hidden": True, "Weight": 0}),
            ui.Button({"ID": "closeSettings", "Text": "Close", "Hidden": True, "Weight": 0}),
            ui.LineEdit({"ID": "apiKey", "Text": state["apiKey"], "EchoMode": "Password", "PlaceholderText": "CrewCut API key (cc_live_...)"}),
            ui.HGroup({}, [
                ui.Button({"ID": "link", "Text": "Link / refresh workspace"}),
                ui.Label({"ID": "account", "Text": "Not linked", "WordWrap": True}),
            ]),
            ui.Label({"ID": "storage", "Text": "Storage: —"}),
            ui.Label({"Text": "Recent cuts"}),
            ui.ComboBox({"ID": "cuts", "Editable": False}),
            ui.HGroup({}, [
                ui.Button({"ID": "loadMoreCuts", "Text": "Load more cuts", "Hidden": True}),
                ui.Button({"ID": "openReviewLink", "Text": "Open review link"}),
                ui.Button({"ID": "deleteCut", "Text": "Delete cut"}),
            ]),
            ui.Button({"ID": "loadComments", "Text": "Load comments"}),
            ui.ComboBox({"ID": "comments", "Editable": False}),
            ui.HGroup({}, [
                ui.Button({"ID": "jump", "Text": "Jump to comment"}),
                ui.Button({"ID": "sync", "Text": "Sync markers"}),
                ui.Button({"ID": "openCommentImage", "Text": "Open image"}),
                ui.Button({"ID": "deleteComment", "Text": "Delete comment"}),
            ]),
            ui.HGroup({}, [
                ui.LineEdit({"ID": "replyText", "PlaceholderText": "Reply to selected comment..."}),
                ui.Button({"ID": "replySend", "Text": "Reply"}),
            ]),
            ui.Label({"Text": "Upload exported video (.mp4, .mov, .mkv, .webm, .avi)"}),
            ui.LineEdit({"ID": "uploadTitle", "PlaceholderText": "Optional cut title"}),
            ui.ComboBox({"ID": "folders", "Editable": False}),
            ui.HGroup({}, [
                ui.CheckBox({"ID": "instantPlayback", "Text": "Instant playback", "Checked": True}),
                ui.CheckBox({"ID": "allowDownload", "Text": "Allow client downloads", "Checked": False}),
            ]),
            ui.LineEdit({"ID": "filePath", "PlaceholderText": "Full path to your Resolve export"}),
            ui.Button({"ID": "upload", "Text": "Upload export to CrewCut"}),
            ui.Label({"Text": "Companion project files (uses selected folder above)"}),
            ui.HGroup({}, [
                ui.Button({"ID": "loadFiles", "Text": "List files"}),
                ui.ComboBox({"ID": "files", "Editable": False}),
                ui.Button({"ID": "openFile", "Text": "Open file"}),
            ]),
            ui.HGroup({}, [
                ui.LineEdit({"ID": "companionPath", "PlaceholderText": "Full path to project file"}),
                ui.Button({"ID": "uploadFile", "Text": "Upload file"}),
            ]),
            ui.Label({"ID": "status", "Text": "Ready", "WordWrap": True}),
            ui.Button({"ID": "workerSignal", "Text": "", "Hidden": True}),
        ])],
    )

    def set_status(text):
        win.Find("status").Text = str(text)

    def set_busy(is_busy):
        state["busy"] = is_busy
        for button_id in action_button_ids:
            win.Find(button_id).Enabled = not is_busy

    def set_folders(folders):
        state["folders"] = list(folders or [])
        by_id = {f.get("id"): f for f in state["folders"] if f.get("id")}
        combo = win.Find("folders")
        combo.Clear()
        combo.AddItem("All Videos (Root)")
        ordered = sorted(
            ((f, _folder_path_label(f, by_id)) for f in state["folders"]),
            key=lambda pair: pair[1].lower(),
        )
        state["folders"] = [pair[0] for pair in ordered]
        for _folder, label in ordered:
            combo.AddItem(label)
        combo.CurrentIndex = 0

    def selected_folder_id():
        idx = int(win.Find("folders").CurrentIndex)
        if idx <= 0 or idx - 1 >= len(state["folders"]):
            return None
        return state["folders"][idx - 1].get("id")

    def disarm_delete_cut():
        state["armedDeleteCut"] = ""
        win.Find("deleteCut").Text = "Delete cut"

    def disarm_delete_comment():
        state["armedDeleteComment"] = ""
        win.Find("deleteComment").Text = "Delete comment"

    def current_cut_id():
        idx = int(win.Find("cuts").CurrentIndex)
        if 0 <= idx < len(state["cuts"]):
            return str(state["cuts"][idx].get("id") or "")
        return ""

    def render_cuts(selected_id=None):
        combo = win.Find("cuts")
        target_id = current_cut_id() if selected_id is None else str(selected_id or "")
        combo.Clear()
        for video in state["cuts"]:
            title = str(video.get("title") or "Untitled cut")
            status = str(video.get("status") or "")
            pct = state["encodingProgress"].get(video.get("id"))
            if status == "processing" and pct is not None:
                status = "processing %d%%" % int(round(pct))
            link_status = video.get("reviewLinkStatus")
            extra = " · link " + link_status if link_status in ("disabled", "expired") else ""
            combo.AddItem(title + (" — " + status if status else "") + extra)
        if state["cuts"]:
            next_index = 0
            if target_id:
                for idx, video in enumerate(state["cuts"]):
                    if str(video.get("id") or "") == target_id:
                        next_index = idx
                        break
            combo.CurrentIndex = next_index
        else:
            combo.CurrentIndex = -1
        win.Find("loadMoreCuts").Hidden = not state["hasMoreVideos"]

    def render_comments():
        combo = win.Find("comments")
        combo.Clear()
        for comment in state["comments"]:
            seconds = _parse_timecode_seconds(comment.get("timecodeSeconds"))
            tc_label = "General" if seconds is None else _display_time(seconds)
            author = str(comment.get("author") or "Client")
            prefix = "↳ " if comment.get("isReply") else ""
            tags = []
            if comment.get("voiceNoteUrl"):
                tags.append("[Voice]")
            imgs = comment.get("imageUrls") or []
            if imgs:
                tags.append("[%d %s]" % (len(imgs), "image" if len(imgs) == 1 else "images"))
            body = str(comment.get("text") or "").replace("\n", " ")
            tag_text = (" " + " ".join(tags)) if tags else ""
            combo.AddItem("%s%s · %s%s · %s" % (prefix, tc_label, author, tag_text, body[:96]))
        if state["comments"]:
            combo.CurrentIndex = 0

    def selected_cut():
        index = int(win.Find("cuts").CurrentIndex)
        if index < 0 or index >= len(state["cuts"]):
            raise CrewCutError("Choose a cut first.")
        return state["cuts"][index]

    def selected_comment():
        index = int(win.Find("comments").CurrentIndex)
        if index < 0 or index >= len(state["comments"]):
            raise CrewCutError("Load comments and select one first.")
        return state["comments"][index]

    worker_signal = win.Find("workerSignal")

    def start_worker(work):
        if state["busy"]:
            return
        api_key = str(win.Find("apiKey").Text or "").strip()
        if not api_key:
            set_status("Paste a workspace API key from app.crewcut.in/workspace#integrations, then link it.")
            return
        set_busy(True)

        def post_event(kind, value):
            events.put((kind, value))
            try:
                ui.QueueEvent(worker_signal, "Clicked", {})
            except Exception:
                pass

        def worker():
            try:
                result = work(api_key, post_event)
                post_event("done", result)
            except Exception as exc:
                post_event("error", str(exc))

        threading.Thread(target=worker, daemon=True).start()

    def apply_storage(value):
        user = value.get("user") or {}
        workspace = value.get("workspace") or {}
        ws_name = str(workspace.get("name") or "").strip()
        ws_limit = workspace.get("storageLimitBytes")
        user_limit = user.get("storageLimitBytes")
        if isinstance(ws_limit, (int, float)) and not isinstance(ws_limit, bool) and ws_limit > 0:
            storage_src = workspace
        elif isinstance(user_limit, (int, float)) and not isinstance(user_limit, bool) and user_limit > 0:
            storage_src = user
        else:
            storage_src = workspace if ws_limit is not None else user
        used = max(0, int(storage_src.get("storageUsedBytes") or 0))
        limit = max(0, int(storage_src.get("storageLimitBytes") or 0))
        state["remainingBytes"] = max(0, limit - used) if limit > 0 else None
        storage_prefix = "Workspace storage" if ws_name else "Storage"
        if limit > 0:
            win.Find("storage").Text = "%s: %s / %s (%s free)" % (
                storage_prefix, _format_bytes(used), _format_bytes(limit), _format_bytes(max(0, limit - used))
            )
        else:
            win.Find("storage").Text = "%s: %s used" % (storage_prefix, _format_bytes(used))

    def apply_context(value, append=False):
        user = value.get("user") or {}
        workspace = value.get("workspace") or {}
        if value.get("apiKey"):
            state["apiKey"] = value["apiKey"]
        ws_name = str(workspace.get("name") or "").strip()
        ws_role = str(workspace.get("role") or "").strip()
        if not append or user or workspace:
            apply_storage(value)
        if append:
            previous_id = current_cut_id()
            seen = {v.get("id") for v in state["cuts"]}
            for video in value.get("videos") or []:
                if video.get("id") not in seen:
                    state["cuts"].append(video)
        else:
            previous_id = ""
            disarm_delete_cut()
            disarm_delete_comment()
            state["cuts"] = list(value.get("videos") or [])
            state["comments"] = []
            state["commentsVideoId"] = ""
            state["files"] = []
            state["encodingProgress"] = {}
            render_comments()
            win.Find("files").Clear()
            win.Find("files").CurrentIndex = -1
            set_folders(value.get("folders") or [])
        state["hasMoreVideos"] = bool(value.get("hasMoreVideos"))
        state["nextOffset"] = value.get("nextOffset")
        if value.get("progress"):
            state["encodingProgress"].update(value["progress"])
        render_cuts(previous_id)
        if not append or user or workspace:
            plan = str(workspace.get("plan") or user.get("plan") or "").title()
            identity = str(user.get("name") or user.get("email") or "Linked")
            parts = [identity]
            if ws_name:
                parts.append(ws_name + (" (" + ws_role.title() + ")" if ws_role else ""))
            if plan:
                parts.append(plan)
            win.Find("account").Text = " · ".join(parts)

    def on_worker_signal(_event):
        while True:
            try:
                kind, value = events.get_nowait()
            except queue.Empty:
                break
            if kind == "status":
                set_status(value)
                continue
            if kind == "reply-sent":
                win.Find("replyText").Text = ""
                continue
            try:
                if kind == "error":
                    set_status(value)
                    continue
                if isinstance(value, dict):
                    vkind = value.get("kind")
                    if vkind == "context":
                        apply_context(value, append=False)
                        ws_name = str((value.get("workspace") or {}).get("name") or "").strip()
                        set_status(("Linked to " + ws_name + ". Select a cut to load its comments.") if ws_name else "Workspace linked. Select a cut to load its comments.")
                    elif vkind == "more-cuts":
                        apply_context(value, append=True)
                        set_status("Loaded %d cuts." % len(state["cuts"]))
                    elif vkind == "comments":
                        state["commentsVideoId"] = str(value.get("videoId") or "")
                        state["comments"] = _group_comments(value.get("comments") or [])
                        disarm_delete_comment()
                        render_comments()
                        set_status("Loaded %d comments." % len(state["comments"]))
                    elif vkind == "upload":
                        if value.get("context"):
                            apply_context(value["context"], append=False)
                        review_url = value.get("reviewUrl") or ""
                        set_status("Upload complete: " + review_url if review_url else "Upload complete.")
                    elif vkind == "review-link":
                        url = _migrate_app_url(value.get("reviewUrl") or "")
                        if url:
                            if _open_http_url(url):
                                set_status("Opened " + url)
                            else:
                                set_status("Could not open review link: invalid or blocked URL.")
                    elif vkind == "deleted-cut":
                        deleted_id = value.get("videoId")
                        previous_count = len(state["cuts"])
                        previous_id = current_cut_id()
                        state["cuts"] = [c for c in state["cuts"] if c.get("id") != deleted_id]
                        removed = previous_count - len(state["cuts"])
                        next_offset = state.get("nextOffset")
                        if removed > 0 and isinstance(next_offset, int) and not isinstance(next_offset, bool) and next_offset > 0:
                            state["nextOffset"] = max(0, next_offset - removed)
                        if deleted_id and str(deleted_id) == str(state.get("commentsVideoId") or ""):
                            state["comments"] = []
                            state["commentsVideoId"] = ""
                            disarm_delete_comment()
                            render_comments()
                        render_cuts(previous_id)
                        if value.get("context"):
                            apply_storage(value["context"])
                        set_status("Cut deleted.")
                    elif vkind == "files":
                        state["files"] = list(value.get("files") or [])
                        combo = win.Find("files")
                        combo.Clear()
                        for item in state["files"]:
                            combo.AddItem("%s (%s)" % (item.get("name") or "file", _format_bytes(item.get("size_bytes") or 0)))
                        if state["files"]:
                            combo.CurrentIndex = 0
                        else:
                            combo.CurrentIndex = -1
                        if value.get("context"):
                            apply_storage(value["context"])
                        set_status("Loaded %d project files." % len(state["files"]))
                    elif vkind == "open-file":
                        url = value.get("downloadUrl") or ""
                        if url:
                            if _open_http_url(url):
                                set_status("Opened project file download.")
                            else:
                                set_status("Could not open project file download: invalid or blocked URL.")
                    else:
                        set_status(str(value.get("message") or value))
                else:
                    set_status(str(value))
            except Exception as exc:
                set_status(str(exc))
            finally:
                set_busy(False)

    def fetch_context(api_key, offset=0):
        data = call_nle(api_key, {"action": "get-context", "limit": 50, "offset": offset})
        videos = data.get("recentVideos") or []
        processing_ids = [v["id"] for v in videos if v.get("status") == "processing" and v.get("id")]
        progress = {}
        if processing_ids:
            try:
                progress = call_encoding_progress(api_key, processing_ids[:100]).get("progress") or {}
            except Exception:
                progress = {}
        return {
            "user": data.get("user") or {},
            "workspace": data.get("workspace") or {},
            "folders": data.get("folders") or [],
            "videos": videos,
            "hasMoreVideos": bool(data.get("hasMoreVideos")),
            "nextOffset": data.get("nextOffset"),
            "progress": progress,
        }

    def link_account(_event):
        def work(api_key, _post):
            ctx = fetch_context(api_key, 0)
            save_config(api_key)
            ctx["kind"] = "context"
            ctx["apiKey"] = api_key
            return ctx
        start_worker(work)

    def load_more_cuts(_event):
        offset = state.get("nextOffset")
        if offset is None:
            return
        start_worker(lambda api_key, _post: dict(fetch_context(api_key, offset), kind="more-cuts"))

    def open_review_link(_event):
        try:
            cut = selected_cut()
        except CrewCutError as exc:
            set_status(str(exc))
            return
        link_status = cut.get("reviewLinkStatus")
        if link_status == "disabled":
            set_status("This review link is disabled. Re-enable it on the CrewCut web app.")
            return
        if link_status == "expired":
            set_status("This review link has expired.")
            return
        existing = _migrate_app_url(cut.get("reviewUrl") or "")
        if existing:
            if _open_http_url(existing):
                set_status("Opened " + existing)
            else:
                set_status("Could not open review link: invalid or blocked URL.")
            return
        video_id = cut.get("id")
        start_worker(lambda api_key, _post: {
            "kind": "review-link",
            "reviewUrl": call_nle(api_key, {"action": "get-or-create-review-link", "videoId": video_id}).get("reviewUrl") or "",
        })

    def delete_cut(_event):
        try:
            cut = selected_cut()
        except CrewCutError as exc:
            disarm_delete_cut()
            set_status(str(exc))
            return
        video_id = str(cut.get("id") or "")
        if not video_id:
            disarm_delete_cut()
            set_status("The selected cut does not have a valid ID.")
            return
        if state["armedDeleteCut"] != video_id:
            state["armedDeleteCut"] = video_id
            win.Find("deleteCut").Text = "Confirm delete"
            set_status("Click 'Confirm delete' again to permanently delete '%s'." % (cut.get("title") or "cut"))
            return
        disarm_delete_cut()

        def work(api_key, _post):
            result = call_video_delete(api_key, video_id)
            if isinstance(result, dict) and result.get("success") is False:
                raise CrewCutError(result.get("message") or "You do not have permission to delete this cut, or it could not be deleted.")
            payload = {"kind": "deleted-cut", "videoId": video_id}
            try:
                payload["context"] = fetch_context(api_key, 0)
            except Exception:
                pass
            return payload
        start_worker(work)

    def set_widgets_visible(widget_ids, visible):
        # Resolve Studio's UIManager does not propagate Hidden from VGroup layouts to child widgets.
        for widget_id in widget_ids:
            win.Find(widget_id).Hidden = not visible
        recalc = getattr(win, "RecalcLayout", None)
        if callable(recalc):
            recalc()

    def dismiss_beta_notice(_event):
        state["betaNoticeSeen"] = True
        try:
            save_config(None, True)
        except OSError:
            set_status("Could not save this preference; the beta notice may show again next time.")
        set_widgets_visible(beta_widget_ids, False)

    def set_settings_open(is_open):
        state["settingsOpen"] = bool(is_open)
        set_widgets_visible(settings_widget_ids, state["settingsOpen"])

    def toggle_settings(_event):
        set_settings_open(not state["settingsOpen"])

    def open_feedback(_event):
        try:
            if not _open_http_url(FEEDBACK_FORM_URL):
                set_status("Could not open the feedback form in your browser.")
            else:
                set_settings_open(False)
        except Exception as exc:
            set_status("Could not open the feedback form: " + str(exc))

    def load_comments(_event):
        try:
            video = selected_cut()
        except CrewCutError as exc:
            set_status(str(exc))
            return
        video_id = str(video.get("id") or "")
        if not video_id:
            set_status("The selected cut does not have a valid ID.")
            return
        start_worker(lambda api_key, _post: {
            "kind": "comments",
            "videoId": video_id,
            "comments": call_nle(api_key, {"action": "get-comments", "videoId": video_id}).get("comments") or [],
        })

    def send_reply(_event):
        try:
            comment = selected_comment()
            video_id = str(state.get("commentsVideoId") or "")
            if not video_id:
                raise CrewCutError("Load comments for a cut before replying.")
        except CrewCutError as exc:
            set_status(str(exc))
            return
        text = str(win.Find("replyText").Text or "").strip()
        if not text:
            set_status("Type a reply first.")
            return
        parent_id = comment.get("parentId") or comment.get("id")

        def work(api_key, post_event):
            call_nle(api_key, {"action": "reply-comment", "commentId": parent_id, "replyText": text})
            post_event("reply-sent", None)
            return {
                "kind": "comments",
                "videoId": video_id,
                "comments": call_nle(api_key, {"action": "get-comments", "videoId": video_id}).get("comments") or [],
            }
        start_worker(work)

    def delete_comment(_event):
        try:
            comment = selected_comment()
            video_id = str(state.get("commentsVideoId") or "")
            if not video_id:
                raise CrewCutError("Load comments for a cut before deleting a comment.")
        except CrewCutError as exc:
            disarm_delete_comment()
            set_status(str(exc))
            return
        comment_id = str(comment.get("id") or "")
        if not comment_id:
            disarm_delete_comment()
            set_status("The selected comment does not have a valid ID.")
            return
        if state["armedDeleteComment"] != comment_id:
            state["armedDeleteComment"] = comment_id
            win.Find("deleteComment").Text = "Confirm"
            set_status("Click 'Confirm' again to delete the selected comment.")
            return
        disarm_delete_comment()

        def work(api_key, _post):
            call_nle(api_key, {"action": "delete-comment", "commentId": comment_id})
            return {
                "kind": "comments",
                "videoId": video_id,
                "comments": call_nle(api_key, {"action": "get-comments", "videoId": video_id}).get("comments") or [],
            }
        start_worker(work)

    def open_comment_image(_event):
        try:
            comment = selected_comment()
        except CrewCutError as exc:
            set_status(str(exc))
            return
        urls = comment.get("imageUrls") or []
        if not urls:
            set_status("No images attached to the selected comment.")
            return
        if _open_http_url(urls[0]):
            set_status("Opened attached image (%d total)." % len(urls))
        else:
            set_status("Could not open attached image: invalid or blocked URL.")

    def jump_to_comment(_event):
        try:
            comment = selected_comment()
            target = seek_comment(_active_timeline(resolve), comment)
            set_status("Playhead moved to " + target + ".")
        except Exception as exc:
            set_status(str(exc))

    def sync_timeline_markers(_event):
        if not state["comments"]:
            set_status("Load comments before syncing markers.")
            return
        try:
            added, skipped, failed, skipped_general = sync_markers(_active_timeline(resolve), state["comments"])
            msg = "Added %d markers; skipped %d already synced" % (added, skipped)
            if skipped_general:
                msg += "; %d general skipped" % skipped_general
            if failed:
                msg += "; %d failed (same frame?)" % failed
            set_status(msg + ".")
        except Exception as exc:
            set_status(str(exc))

    def upload_video(_event):
        path = str(win.Find("filePath").Text or "").strip()
        if not path:
            set_status("Paste the full path to an exported video file.")
            return
        custom_title = str(win.Find("uploadTitle").Text or "").strip() or None
        folder_id = selected_folder_id()
        instant_pb = bool(win.Find("instantPlayback").Checked)
        allow_dl = bool(win.Find("allowDownload").Checked)

        def work(api_key, post_event):
            result = upload_export(
                api_key,
                path,
                lambda percent: post_event("status", "Uploading %d%%" % percent),
                title=custom_title,
                folder_id=folder_id,
                instant_playback=instant_pb,
                allow_download=allow_dl,
                remaining_bytes=state["remainingBytes"],
            )
            result["kind"] = "upload"
            try:
                result["context"] = fetch_context(api_key, 0)
            except Exception:
                pass
            return result
        start_worker(work)

    def load_files(_event):
        folder_id = selected_folder_id()
        if not folder_id:
            set_status("Select a folder in the upload dropdown first.")
            return
        project_id = _root_project_id(folder_id, state["folders"])
        start_worker(lambda api_key, _post: {
            "kind": "files",
            "files": call_list_files(api_key, project_id, folder_id).get("files") or [],
        })

    def open_file(_event):
        index = int(win.Find("files").CurrentIndex)
        if index < 0 or index >= len(state["files"]):
            set_status("List and select a project file first.")
            return
        file_id = state["files"][index].get("id")
        start_worker(lambda api_key, _post: {
            "kind": "open-file",
            "downloadUrl": call_file_download_url(api_key, file_id).get("downloadUrl") or "",
        })

    def upload_file(_event):
        folder_id = selected_folder_id()
        if not folder_id:
            set_status("Select a folder in the upload dropdown first.")
            return
        path = str(win.Find("companionPath").Text or "").strip()
        if not path:
            set_status("Paste the full path to a companion project file.")
            return
        project_id = _root_project_id(folder_id, state["folders"])

        def work(api_key, _post):
            upload_project_file(api_key, project_id, path, folder_id, state["remainingBytes"])
            payload = {
                "kind": "files",
                "files": call_list_files(api_key, project_id, folder_id).get("files") or [],
            }
            try:
                payload["context"] = fetch_context(api_key, 0)
            except Exception:
                pass
            return payload
        start_worker(work)

    def on_cut_changed(_event):
        disarm_delete_cut()
        disarm_delete_comment()

    def on_comment_changed(_event):
        disarm_delete_comment()

    running = [True]

    def close_window(_event):
        running[0] = False
        dispatcher.ExitLoop()

    win.On.workerSignal.Clicked = on_worker_signal
    win.On.settings.Clicked = toggle_settings
    win.On.dismissBetaNotice.Clicked = dismiss_beta_notice
    win.On.giveFeedback.Clicked = open_feedback
    win.On.closeSettings.Clicked = lambda _event: set_settings_open(False)
    win.On.link.Clicked = link_account
    win.On.cuts.CurrentIndexChanged = on_cut_changed
    win.On.comments.CurrentIndexChanged = on_comment_changed
    win.On.loadMoreCuts.Clicked = load_more_cuts
    win.On.openReviewLink.Clicked = open_review_link
    win.On.deleteCut.Clicked = delete_cut
    win.On.loadComments.Clicked = load_comments
    win.On.replySend.Clicked = send_reply
    win.On.deleteComment.Clicked = delete_comment
    win.On.openCommentImage.Clicked = open_comment_image
    win.On.jump.Clicked = jump_to_comment
    win.On.sync.Clicked = sync_timeline_markers
    win.On.upload.Clicked = upload_video
    win.On.loadFiles.Clicked = load_files
    win.On.openFile.Clicked = open_file
    win.On.uploadFile.Clicked = upload_file
    win.On.CrewCutWindow.Close = close_window
    win.Show()
    # Resolve Studio 21's RunLoop() starves Python worker threads; poll StepLoop() when available.
    if callable(getattr(dispatcher, "StepLoop", None)):
        while running[0]:
            if dispatcher.StepLoop():
                break
            if not events.empty():
                on_worker_signal(None)
            time.sleep(0.03)
    else:
        dispatcher.RunLoop()


def _display_time(seconds):
    whole = int(max(0, seconds))
    hours, remainder = divmod(whole, 3600)
    minutes, secs = divmod(remainder, 60)
    if hours:
        return "%d:%02d:%02d" % (hours, minutes, secs)
    return "%d:%02d" % (minutes, secs)


try:
    _run_workflow()
except Exception as _crewcut_error:
    if "fusion" in globals() and "bmd" in globals():
        _ui = fusion.UIManager
        _dispatcher = bmd.UIDispatcher(_ui)
        _dialog = _dispatcher.AddWindow(
            {"ID": "CrewCutError", "WindowTitle": "CrewCut", "Geometry": [100, 100, 460, 160]},
            [
                _ui.VGroup({}, [
                    _ui.Label({"Text": str(_crewcut_error), "WordWrap": True}),
                    _ui.Button({"ID": "close", "Text": "Close"}),
                ])
            ],
        )
        _dialog.On.close.Clicked = lambda _event: _dispatcher.ExitLoop()
        _dialog.On.CrewCutError.Close = lambda _event: _dispatcher.ExitLoop()
        _dialog.Show()
        _dispatcher.RunLoop()

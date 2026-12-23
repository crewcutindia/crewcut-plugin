"""CrewCut workflow integration script for DaVinci Resolve Studio.

Install this file in Resolve's Workflow Integration Plugins folder. Resolve
provides the `resolve`, `fusion`, and `bmd` globals when it launches the script.
This is a workflow script, not an Electron plug-in.
"""

import base64
import json
import math
import os
import queue
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import webbrowser


API_BASE_URL = "https://sobbjbnalljbqifzcqcf.supabase.co/functions/v1"
CHUNK_SIZE = 5 * 1024 * 1024
PLUGIN_LABEL = "CrewCut for DaVinci Resolve Studio"
PLUGIN_VERSION = "0.1.1"
FEEDBACK_FORM_URL = "https://tally.so/r/0VQBBB"


class CrewCutError(Exception):
    pass


def _config_path():
    if sys.platform.startswith("win"):
        root = os.environ.get("APPDATA") or os.path.expanduser("~")
        return os.path.join(root, "CrewCut", "resolve.json")
    if sys.platform == "darwin":
        return os.path.expanduser("~/Library/Application Support/CrewCut/resolve.json")
    root = os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
    return os.path.join(root, "CrewCut", "resolve.json")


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


def save_config(api_key, beta_notice_seen=None):
    path = _config_path()
    if beta_notice_seen is None:
        beta_notice_seen = load_config().get("betaNoticeSeen", False)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temp_path = path + ".tmp"
    with open(temp_path, "w", encoding="utf-8") as config_file:
        json.dump({"apiKey": api_key, "betaNoticeSeen": bool(beta_notice_seen)}, config_file)
    try:
        os.chmod(temp_path, 0o600)
    except OSError:
        pass
    os.replace(temp_path, path)


def _decode_response(response):
    raw = response.read()
    if not raw:
        return {}
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return {"error": raw.decode("utf-8", "replace")[:500]}


def _post_json(url, payload, api_key=None):
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if api_key:
        headers["x-crewcut-api-key"] = api_key
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as response:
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
    return _post_json(API_BASE_URL + "/nle-plugin", payload, api_key)


def call_upload_sign(api_key, payload):
    return _post_json(API_BASE_URL + "/upload-sign", payload, api_key)


def _tus_request(url, method, headers, data=None):
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        return urllib.request.urlopen(req, timeout=120)
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:500]
        raise CrewCutError("Video upload failed (HTTP " + str(exc.code) + "): " + detail)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise CrewCutError("Video upload failed: " + str(exc))


def upload_export(api_key, file_path, on_progress=None):
    path = os.path.abspath(os.path.expanduser(file_path.strip()))
    if not os.path.isfile(path):
        raise CrewCutError("Choose an existing exported video file first.")
    size_bytes = os.path.getsize(path)
    if size_bytes <= 0:
        raise CrewCutError("The selected video file is empty.")
    file_name = os.path.basename(path)
    title = os.path.splitext(file_name)[0] or "Untitled Cut"

    signed = call_upload_sign(api_key, {
        "title": title,
        "sizeBytes": size_bytes,
        "folderId": None,
        "isPremium": False,
        "instantPlayback": False,
        "estimatedDurationSeconds": 0,
    })
    endpoint = signed.get("tusEndpoint") or signed.get("uploadUrl")
    auth_headers = signed.get("authHeaders") or {}
    if not endpoint or not signed.get("videoId"):
        raise CrewCutError("CrewCut did not return an upload session.")

    metadata = "filename " + base64.b64encode(file_name.encode("utf-8")).decode("ascii")
    mime_type = "video/quicktime" if file_name.lower().endswith(".mov") else "video/mp4"
    metadata += ",filetype " + base64.b64encode(mime_type.encode("ascii")).decode("ascii")
    headers = dict(auth_headers)
    headers.update({
        "Tus-Resumable": "1.0.0",
        "Upload-Length": str(size_bytes),
        "Upload-Metadata": metadata,
    })
    with _tus_request(endpoint, "POST", headers) as response:
        location = response.headers.get("Location")
    if not location:
        raise CrewCutError("The upload service did not return an upload location.")
    upload_url = urllib.parse.urljoin(endpoint, location)

    offset = 0
    with open(path, "rb") as video_file:
        while offset < size_bytes:
            chunk = video_file.read(min(CHUNK_SIZE, size_bytes - offset))
            if not chunk:
                raise CrewCutError("The video file ended before its reported size.")
            patch_headers = dict(auth_headers)
            patch_headers.update({
                "Tus-Resumable": "1.0.0",
                "Upload-Offset": str(offset),
                "Content-Type": "application/offset+octet-stream",
            })
            with _tus_request(upload_url, "PATCH", patch_headers, chunk) as response:
                next_offset = response.headers.get("Upload-Offset")
            offset = int(next_offset) if next_offset is not None else offset + len(chunk)
            if on_progress:
                on_progress(min(100, int((offset * 100) / size_bytes)))

    call_nle(api_key, {
        "action": "mark-uploaded",
        "videoId": signed["videoId"],
        "sizeBytes": size_bytes,
    })
    return {
        "title": title,
        "reviewUrl": signed.get("reviewUrl") or "",
        "videoId": signed["videoId"],
    }


def _frame_rate(timeline):
    try:
        raw_rate = timeline.GetSetting("timelineFrameRate")
        return float(raw_rate)
    except (AttributeError, TypeError, ValueError):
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
    hours, minutes, seconds, frame = [int(part) for part in parts]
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


def seek_comment(timeline, comment):
    seconds = max(0.0, float(comment.get("timecodeSeconds") or 0))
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
    for comment in comments:
        comment_id = str(comment.get("id") or "").strip()
        if not comment_id:
            continue
        custom_data = "crewcut:" + comment_id
        if custom_data in existing_ids:
            skipped += 1
            continue
        seconds = max(0.0, float(comment.get("timecodeSeconds") or 0))
        frame_id = int(round(seconds * rate))
        author = str(comment.get("author") or "Client").strip()
        body = str(comment.get("text") or "").strip()
        note = body[:1500] + ("\n" if body else "") + "CrewCut comment " + comment_id
        if timeline.AddMarker(frame_id, "Cyan", ("CrewCut - " + author)[:80], note, 1, custom_data):
            added += 1
            existing_ids.add(custom_data)
    return added, skipped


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
        "cuts": [],
        "comments": [],
        "busy": False,
    }
    events = queue.Queue()
    ui = fusion.UIManager
    dispatcher = bmd.UIDispatcher(ui)

    win = dispatcher.AddWindow(
        {"ID": "CrewCutWindow", "WindowTitle": PLUGIN_LABEL, "Geometry": [100, 100, 440, 720]},
        [ui.VGroup({"Spacing": 8}, [
            ui.HGroup({}, [
                ui.Label({"Text": "CrewCut for DaVinci Resolve Studio", "Weight": 0.2}),
                ui.Button({"ID": "settings", "Text": "Settings", "ToolTip": "CrewCut settings"}),
            ]),
            ui.VGroup({"ID": "betaNotice", "Hidden": state["betaNoticeSeen"], "Spacing": 4}, [
                ui.Label({"Text": "CrewCut is in beta", "Weight": 0.2}),
                ui.Label({"Text": "The DaVinci Resolve integration is in beta. We’re still building it, so some parts may be incomplete or change over time. Use Settings, then Give feedback, to tell us what you need.", "WordWrap": True}),
                ui.Button({"ID": "dismissBetaNotice", "Text": "Continue"}),
            ]),
            ui.VGroup({"ID": "settingsPanel", "Hidden": True, "Spacing": 4}, [
                ui.Label({"Text": "Settings", "Weight": 0.2}),
                ui.Button({"ID": "giveFeedback", "Text": "Give feedback"}),
                ui.Label({"Text": "Version " + PLUGIN_VERSION}),
                ui.Button({"ID": "closeSettings", "Text": "Close"}),
            ]),
            ui.Label({"Text": "Connect your paid CrewCut account. Export a video from Deliver before uploading it here.", "WordWrap": True}),
            ui.LineEdit({"ID": "apiKey", "Text": state["apiKey"], "PlaceholderText": "CrewCut API key"}),
            ui.HGroup({}, [
                ui.Button({"ID": "link", "Text": "Link / refresh account"}),
                ui.Label({"ID": "account", "Text": "Not linked", "WordWrap": True}),
            ]),
            ui.Label({"Text": "Recent cuts"}),
            ui.ComboBox({"ID": "cuts", "Editable": False}),
            ui.Button({"ID": "loadComments", "Text": "Load comments"}),
            ui.Label({"Text": "Comments"}),
            ui.ComboBox({"ID": "comments", "Editable": False}),
            ui.HGroup({}, [
                ui.Button({"ID": "jump", "Text": "Jump to comment"}),
                ui.Button({"ID": "sync", "Text": "Sync timeline markers"}),
            ]),
            ui.Label({"Text": "Exported video path (.mp4 or .mov)"}),
            ui.LineEdit({"ID": "filePath", "PlaceholderText": "Paste the full path to your Resolve export"}),
            ui.Button({"ID": "upload", "Text": "Upload export to CrewCut"}),
            ui.Label({"ID": "status", "Text": "Ready", "WordWrap": True}),
            ui.Button({"ID": "workerSignal", "Text": "", "Hidden": True}),
        ])],
    )

    def set_status(text):
        win.Find("status").Text = str(text)

    def set_cuts(videos):
        state["cuts"] = list(videos or [])
        combo = win.Find("cuts")
        combo.Clear()
        for video in state["cuts"]:
            title = str(video.get("title") or "Untitled cut")
            status = str(video.get("status") or "")
            combo.AddItem(title + (" — " + status if status else ""))
        if state["cuts"]:
            combo.CurrentIndex = 0

    def selected_cut():
        index = int(win.Find("cuts").CurrentIndex)
        if index < 0 or index >= len(state["cuts"]):
            raise CrewCutError("Choose a cut first.")
        return state["cuts"][index]

    def start_worker(work):
        if state["busy"]:
            return
        api_key = str(win.Find("apiKey").Text or "").strip()
        if not api_key:
            set_status("Paste the CrewCut API key from Account, then link it.")
            return
        state["busy"] = True
        for button_id in ("link", "loadComments", "upload"):
            win.Find(button_id).Enabled = False

        def post_event(kind, value):
            events.put((kind, value))
            try:
                ui.QueueEvent(win.Find("workerSignal"), "Clicked", {})
            except Exception:
                pass

        def worker():
            try:
                result = work(api_key, post_event)
                post_event("done", result)
            except Exception as exc:
                post_event("error", str(exc))

        threading.Thread(target=worker, daemon=True).start()

    def on_worker_signal(_event):
        while True:
            try:
                kind, value = events.get_nowait()
            except queue.Empty:
                break
            if kind == "status":
                set_status(value)
            elif kind == "error":
                set_status(value)
            elif kind == "done":
                if isinstance(value, dict) and value.get("kind") == "context":
                    user = value.get("user") or {}
                    set_cuts(value.get("videos") or [])
                    plan = str(user.get("plan") or "").title()
                    win.Find("account").Text = str(user.get("email") or "Linked") + (" · " + plan if plan else "")
                    set_status("Account linked. Select a cut to load its comments.")
                elif isinstance(value, dict) and value.get("kind") == "comments":
                    state["comments"] = list(value.get("comments") or [])
                    combo = win.Find("comments")
                    combo.Clear()
                    for comment in state["comments"]:
                        seconds = max(0.0, float(comment.get("timecodeSeconds") or 0))
                        author = str(comment.get("author") or "Client")
                        body = str(comment.get("text") or "").replace("\n", " ")
                        combo.AddItem("%s · %s · %s" % (_display_time(seconds), author, body[:96]))
                    if state["comments"]:
                        combo.CurrentIndex = 0
                    set_status("Loaded %d comments." % len(state["comments"]))
                elif isinstance(value, dict) and value.get("kind") == "upload":
                    review_url = value.get("reviewUrl") or ""
                    set_status("Upload complete: " + review_url if review_url else "Upload complete.")
                else:
                    set_status(str(value))
                state["busy"] = False
                for button_id in ("link", "loadComments", "upload"):
                    win.Find(button_id).Enabled = True

    def link_account(_event):
        def work(api_key, post_event):
            data = call_nle(api_key, {"action": "get-context"})
            save_config(api_key, state["betaNoticeSeen"])
            user = data.get("user") or {}
            return {"kind": "context", "user": user, "videos": data.get("recentVideos") or []}
        start_worker(work)

    def dismiss_beta_notice(_event):
        state["betaNoticeSeen"] = True
        try:
            save_config(state["apiKey"], True)
        except OSError:
            set_status("Could not save this preference; the beta notice may show again next time.")
        win.Find("betaNotice").Hidden = True

    def toggle_settings(_event):
        settings_panel = win.Find("settingsPanel")
        settings_panel.Hidden = not settings_panel.Hidden

    def open_feedback(_event):
        try:
            if not webbrowser.open(FEEDBACK_FORM_URL, new=2):
                set_status("Could not open the feedback form in your browser.")
            else:
                win.Find("settingsPanel").Hidden = True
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
            "comments": call_nle(api_key, {"action": "get-comments", "videoId": video_id}).get("comments") or [],
        })

    def jump_to_comment(_event):
        index = int(win.Find("comments").CurrentIndex)
        if index < 0 or index >= len(state["comments"]):
            set_status("Load comments and select one first.")
            return
        try:
            timeline = _active_timeline(resolve)
            target = seek_comment(timeline, state["comments"][index])
            set_status("Playhead moved to " + target + ".")
        except Exception as exc:
            set_status(str(exc))

    def sync_timeline_markers(_event):
        if not state["comments"]:
            set_status("Load comments before syncing markers.")
            return
        try:
            added, skipped = sync_markers(_active_timeline(resolve), state["comments"])
            set_status("Added %d markers; skipped %d already synced." % (added, skipped))
        except Exception as exc:
            set_status(str(exc))

    def upload_video(_event):
        path = str(win.Find("filePath").Text or "").strip()
        if not path:
            set_status("Paste the full path to an exported .mp4 or .mov file.")
            return

        def work(api_key, post_event):
            result = upload_export(api_key, path, lambda percent: post_event("status", "Uploading %d%%" % percent))
            result["kind"] = "upload"
            return result
        start_worker(work)

    def close_window(_event):
        dispatcher.ExitLoop()

    win.On.workerSignal.Clicked = on_worker_signal
    win.On.settings.Clicked = toggle_settings
    win.On.dismissBetaNotice.Clicked = dismiss_beta_notice
    win.On.giveFeedback.Clicked = open_feedback
    win.On.closeSettings.Clicked = lambda _event: setattr(win.Find("settingsPanel"), "Hidden", True)
    win.On.link.Clicked = link_account
    win.On.loadComments.Clicked = load_comments
    win.On.jump.Clicked = jump_to_comment
    win.On.sync.Clicked = sync_timeline_markers
    win.On.upload.Clicked = upload_video
    win.On.CrewCutWindow.Close = close_window
    win.Show()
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

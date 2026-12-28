import http.client
import importlib.util
import io
import json
import os
import sys
import tempfile
import types
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

SCRIPT_PATH = Path(__file__).resolve().parent.parent / "integrations" / "davinci" / "CrewCut.py"


def load_module():
    spec = importlib.util.spec_from_file_location("crewcut_resolve", SCRIPT_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class FakeWidget:
    def __init__(self, props=None):
        props = props or {}
        self.Text = props.get("Text", "")
        self.Enabled = True
        self.Hidden = props.get("Hidden", False)
        self.CurrentIndex = -1
        self.items = []

    def Clear(self):
        self.items = []

    def AddItem(self, item):
        self.items.append(item)


class FakeOnProxy:
    def __init__(self):
        self._widgets = {}

    def __getattr__(self, name):
        if name not in self._widgets:
            self._widgets[name] = types.SimpleNamespace(Clicked=None, Close=None)
        return self._widgets[name]


class FakeWindow:
    def __init__(self):
        self.widgets = {}
        self.On = FakeOnProxy()

    def register(self, widget_id, widget):
        self.widgets[widget_id] = widget

    def Find(self, widget_id):
        if widget_id not in self.widgets:
            self.widgets[widget_id] = FakeWidget()
        return self.widgets[widget_id]

    def Show(self):
        pass


class FakeUI:
    def __init__(self, win):
        self.win = win
        self.queued = []

    def _make(self, props):
        widget = FakeWidget(props)
        if isinstance(props, dict) and "ID" in props:
            self.win.register(props["ID"], widget)
        return widget

    def VGroup(self, props, children=None):
        return self._make(props)

    def HGroup(self, props, children=None):
        return self._make(props)

    def Label(self, props):
        return self._make(props)

    def Button(self, props):
        return self._make(props)

    def LineEdit(self, props):
        w = self._make(props)
        w.EchoMode = props.get("EchoMode", "Normal")
        return w

    def ComboBox(self, props):
        return self._make(props)

    def CheckBox(self, props):
        w = self._make(props)
        w.Checked = props.get("Checked", False)
        return w

    def QueueEvent(self, widget, event_name, payload):
        self.queued.append((widget, event_name, payload))


class FakeThread:
    def __init__(self, target, daemon=True):
        self.target = target

    def start(self):
        self.target()


class FakeResponse:
    def __init__(self, status=200, headers=None, body=b"{}"):
        self.status = status
        self.headers = headers or {}
        self._body = body

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class ResolveScriptTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.mod = load_module()
        self.config_path = os.path.join(self.tmpdir.name, "resolve.json")
        self.cfg_patch = mock.patch.object(self.mod, "_config_path", return_value=self.config_path)
        self.cfg_patch.start()

    def tearDown(self):
        self.cfg_patch.stop()
        self.tmpdir.cleanup()

    def _launch_ui(self):
        win = FakeWindow()
        ui = FakeUI(win)
        fake_fusion = types.SimpleNamespace(UIManager=ui)

        class FakeDispatcher:
            def __init__(self, _ui):
                pass

            def AddWindow(self, _props, _layout):
                return win

            def RunLoop(self):
                pass

            def ExitLoop(self):
                pass

        fake_bmd = types.SimpleNamespace(UIDispatcher=FakeDispatcher)
        self.mod.__dict__["resolve"] = object()
        self.mod.__dict__["fusion"] = fake_fusion
        self.mod.__dict__["bmd"] = fake_bmd
        with mock.patch.object(self.mod.threading, "Thread", FakeThread):
            self.mod._run_workflow()
        return win, ui

    def test_error_reenables_buttons_and_clears_busy(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        with mock.patch.object(self.mod, "call_nle", side_effect=self.mod.CrewCutError("Bad API key")):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)

        self.assertIn("Bad API key", win.Find("status").Text)
        self.assertTrue(win.Find("link").Enabled)
        self.assertTrue(win.Find("loadComments").Enabled)
        self.assertTrue(win.Find("upload").Enabled)

    def test_dismissing_beta_notice_after_link_keeps_saved_api_key(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        fake_ctx = {"user": {"email": "ed@crewcut.in", "plan": "studio"}, "recentVideos": []}
        with mock.patch.object(self.mod, "call_nle", return_value=fake_ctx):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)

        win.On.dismissBetaNotice.Clicked(None)
        saved = json.loads(Path(self.config_path).read_text(encoding="utf-8"))
        self.assertEqual(saved["apiKey"], "cc_live_0123456789abcdef")
        self.assertTrue(saved["betaNoticeSeen"])

    def test_upload_seeks_on_partial_offset_and_rejects_stalled_offset(self):
        payload = b"0123456789ABCDEF"
        video_path = os.path.join(self.tmpdir.name, "cut.mp4")
        Path(video_path).write_bytes(payload)

        received = bytearray()
        patch_calls = []

        def fake_tus_partial(url, method, headers, data=None):
            if method == "POST":
                return FakeResponse(headers={"Location": "/uploads/u1"})
            patch_calls.append((int(headers["Upload-Offset"]), data))
            if len(patch_calls) == 1:
                # Simulate server accepting only the first 6 bytes
                received.extend(data[:6])
                return FakeResponse(headers={"Upload-Offset": "6"})
            received.extend(data)
            return FakeResponse(headers={"Upload-Offset": str(len(payload))})

        with (
            mock.patch.object(self.mod, "CHUNK_SIZE", 10),
            mock.patch.object(
                self.mod,
                "call_upload_sign",
                return_value={"tusEndpoint": "https://up.example/tus", "videoId": "v1", "reviewUrl": "https://app.crewcut.in/r/1"},
            ),
            mock.patch.object(self.mod, "call_nle", return_value={"ok": True}),
            mock.patch.object(self.mod, "_tus_request", side_effect=fake_tus_partial),
        ):
            self.mod.upload_export("cc_live_0123456789abcdef", video_path)

        self.assertEqual(bytes(received), payload)

        # Stalled offset must raise instead of looping forever
        def fake_tus_stalled(url, method, headers, data=None):
            if method == "POST":
                return FakeResponse(headers={"Location": "/uploads/u1"})
            return FakeResponse(headers={"Upload-Offset": headers["Upload-Offset"]})

        with (
            mock.patch.object(self.mod, "CHUNK_SIZE", 10),
            mock.patch.object(
                self.mod,
                "call_upload_sign",
                return_value={"tusEndpoint": "https://up.example/tus", "videoId": "v1"},
            ),
            mock.patch.object(self.mod, "_tus_request", side_effect=fake_tus_stalled),
        ):
            with self.assertRaises(self.mod.CrewCutError):
                self.mod.upload_export("cc_live_0123456789abcdef", video_path)

    def test_sync_markers_reports_failed_same_frame_and_tags_voice_note(self):
        class FakeTimeline:
            def __init__(self):
                self.markers = {}

            def GetSetting(self, name):
                return "24"

            def GetMarkers(self):
                return self.markers

            def AddMarker(self, frame_id, color, name, note, duration, custom_data):
                if frame_id in self.markers:
                    return False
                self.markers[frame_id] = {"name": name, "note": note, "customData": custom_data}
                return True

        tl = FakeTimeline()
        comments = [
            {"id": "c1", "timecodeSeconds": 1.0, "author": "Ava", "text": "First", "voice_note_url": "https://x/v.mp3", "imageUrls": ["https://x/1.jpg"]},
            {"id": "c2", "timecodeSeconds": 1.0, "author": "Ben", "text": "Same frame"},
            {"id": "c3", "timecodeSeconds": None, "author": "Cam", "text": "General note"},
        ]
        result = self.mod.sync_markers(tl, comments)
        self.assertEqual(result, (1, 0, 1, 1))
        self.assertIn("[Voice]", tl.markers[24]["name"])
        self.assertIn("[Voice Note in Review]", tl.markers[24]["note"])
        self.assertIn("1 image attached", tl.markers[24]["note"])

    def test_resolve_helpers_mime_folders_and_general_seek(self):
        self.assertEqual(self.mod._detect_mime_type("cut.mkv"), "video/x-matroska")
        self.assertEqual(self.mod._detect_mime_type("cut.webm"), "video/webm")
        self.assertEqual(self.mod._detect_mime_type("cut.avi"), "video/x-msvideo")
        folders = [{"id": "root", "name": "Client", "parent_id": None}, {"id": "sub", "name": "Round 2", "parent_id": "root"}]
        by_id = {f["id"]: f for f in folders}
        self.assertEqual(self.mod._folder_path_label(folders[1], by_id), "Client / Round 2")
        self.assertEqual(self.mod._root_project_id("sub", folders), "root")
        with self.assertRaises(self.mod.CrewCutError):
            self.mod.seek_comment(None, {"id": "g1", "timecodeSeconds": None, "text": "No timestamp"})

    def test_upload_project_file_direct_mode_omits_api_key(self):
        tmp_file = os.path.join(self.tmpdir.name, "notes.txt")
        with open(tmp_file, "wb") as f:
            f.write(b"hello")
        seen = []

        def fake_urlopen(req, timeout=None):
            seen.append((req.full_url, req.get_method(), {k.lower(): v for k, v in req.headers.items()}))
            if "action=upload-sign" in req.full_url:
                return FakeResponse(body=json.dumps({
                    "mode": "direct",
                    "method": "PUT",
                    "uploadUrl": "https://drive-upload.crewcut.in/?token=tok123",
                    "uploadToken": "tok123",
                    "contentType": "application/octet-stream",
                }).encode("utf-8"))
            if "drive-upload.crewcut.in" in req.full_url:
                return FakeResponse(body=b'{"success":true}')
            return FakeResponse(body=b'{"success":true,"file":{"id":"f1"}}')

        with mock.patch.object(self.mod, "_urlopen_safe", side_effect=fake_urlopen):
            res = self.mod.upload_project_file("cc_live_secret", "proj1", tmp_file, remaining_bytes=100)
        self.assertEqual(res["file"]["id"], "f1")
        self.assertEqual(len(seen), 3)
        self.assertIn("action=upload-sign", seen[0][0])
        self.assertIn("drive-upload.crewcut.in", seen[1][0])
        self.assertEqual(seen[1][1], "PUT")
        self.assertNotIn("x-crewcut-api-key", seen[1][2])
        self.assertIn("action=upload-complete", seen[2][0])

    def test_workspace_context_display_fallback_and_delete_cut_permission_error(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"

        ws_ctx = {
            "user": {"name": "Aarav", "email": "aarav@crewcut.in", "plan": "free", "storageUsedBytes": 0, "storageLimitBytes": 0},
            "workspace": {
                "id": "ws-1",
                "name": "Pixel Forge",
                "role": "member",
                "plan": "studio",
                "storageUsedBytes": 1024,
                "storageLimitBytes": 1024 * 1024,
            },
            "recentVideos": [{"id": "v-other", "title": "Other cut", "status": "ready"}],
        }
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", return_value=ws_ctx),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)

        self.assertEqual(win.Find("account").Text, "Aarav · Pixel Forge (Member) · Studio")
        self.assertTrue(win.Find("storage").Text.startswith("Workspace storage:"))
        self.assertIn("Linked to Pixel Forge", win.Find("status").Text)

        # Member deleting another user's video gets success=False and keeps the cut listed
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(
                self.mod,
                "call_video_delete",
                return_value={"success": False, "deletedCount": 0, "message": "No matching videos found"},
            ),
        ):
            win.On.deleteCut.Clicked(None)
            win.On.deleteCut.Clicked(None)
            win.On.workerSignal.Clicked(None)
        self.assertEqual(len(win.Find("cuts").items), 1)
        self.assertIn("No matching videos found", win.Find("status").Text)

        # Legacy payload omitting workspace falls back cleanly to user info
        legacy_ctx = {
            "user": {"email": "ed@crewcut.in", "plan": "plus", "storageUsedBytes": 512, "storageLimitBytes": 2048},
            "recentVideos": [],
        }
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", return_value=legacy_ctx),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)
        self.assertEqual(win.Find("account").Text, "ed@crewcut.in · Plus")
        self.assertTrue(win.Find("storage").Text.startswith("Storage:"))
        self.assertIn("Workspace linked.", win.Find("status").Text)

    def test_delete_arming_tracks_ids_and_resets_on_change_and_relink(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        ctx = {
            "user": {"email": "ed@crewcut.in", "plan": "studio"},
            "recentVideos": [
                {"id": "v1", "title": "Cut 1", "status": "ready"},
                {"id": "v2", "title": "Cut 2", "status": "ready"},
            ],
        }
        deleted_videos = []
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", return_value=ctx),
            mock.patch.object(
                self.mod,
                "call_video_delete",
                side_effect=lambda _key, vid: (deleted_videos.append(vid) or {"success": True}),
            ),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)

            # Arm v1, switch to v2 without emitting CurrentIndexChanged: must re-arm v2, not delete.
            win.On.deleteCut.Clicked(None)
            self.assertEqual(win.Find("deleteCut").Text, "Confirm delete")
            win.Find("cuts").CurrentIndex = 1
            win.On.deleteCut.Clicked(None)
            self.assertEqual(deleted_videos, [])
            self.assertEqual(win.Find("deleteCut").Text, "Confirm delete")

            # Cut selection change event resets armed state.
            win.On.cuts.CurrentIndexChanged(None)
            self.assertEqual(win.Find("deleteCut").Text, "Delete cut")

            # Re-link resets armed state and stale comments/files.
            win.On.deleteCut.Clicked(None)
            self.assertEqual(win.Find("deleteCut").Text, "Confirm delete")
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertEqual(win.Find("deleteCut").Text, "Delete cut")
            self.assertEqual(win.Find("comments").items, [])
            self.assertEqual(win.Find("files").items, [])

            # Armed delete comment must also match selected comment ID.
            comments_payload = {
                "comments": [
                    {"id": "c1", "timecodeSeconds": 1.0, "author": "A", "text": "One"},
                    {"id": "c2", "timecodeSeconds": 2.0, "author": "B", "text": "Two"},
                ]
            }
            calls = []

            def fake_nle(_key, payload):
                calls.append(payload)
                return comments_payload

            with mock.patch.object(self.mod, "call_nle", side_effect=fake_nle):
                win.On.loadComments.Clicked(None)
                win.On.workerSignal.Clicked(None)
                win.On.deleteComment.Clicked(None)
                self.assertEqual(win.Find("deleteComment").Text, "Confirm")
                win.Find("comments").CurrentIndex = 1
                win.On.deleteComment.Clicked(None)
                self.assertFalse(any(c["action"] == "delete-comment" for c in calls))
                win.On.deleteComment.Clicked(None)
                del_calls = [c for c in calls if c["action"] == "delete-comment"]
                self.assertEqual(len(del_calls), 1)
                self.assertEqual(del_calls[0]["commentId"], "c2")

    def test_reply_and_delete_comment_target_loaded_comments_video_id(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        ctx = {
            "user": {"email": "ed@crewcut.in", "plan": "studio"},
            "recentVideos": [
                {"id": "v1", "title": "Cut 1", "status": "ready"},
                {"id": "v2", "title": "Cut 2", "status": "ready"},
            ],
        }
        calls = []

        def fake_nle(_key, payload):
            calls.append(payload)
            if payload["action"] == "get-context":
                return ctx
            return {"comments": [{"id": "c1", "timecodeSeconds": 1.0, "author": "A", "text": "Hi"}]}

        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", side_effect=fake_nle),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)
            win.On.loadComments.Clicked(None)
            win.On.workerSignal.Clicked(None)

            # Switch dropdown to v2 and even invalidate index; reply/delete must still target v1.
            win.Find("cuts").CurrentIndex = 1
            win.Find("replyText").Text = "On it"
            win.On.replySend.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertEqual(calls[-1], {"action": "get-comments", "videoId": "v1"})

            win.Find("cuts").CurrentIndex = -1
            win.On.deleteComment.Clicked(None)
            win.On.deleteComment.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertEqual(calls[-2], {"action": "delete-comment", "commentId": "c1"})
            self.assertEqual(calls[-1], {"action": "get-comments", "videoId": "v1"})

    def test_upload_retries_transient_patch_errors_and_stops_on_400(self):
        payload = b"0123456789ABCDEF"
        video_path = os.path.join(self.tmpdir.name, "retry.mp4")
        Path(video_path).write_bytes(payload)

        transient_errors = [
            urllib.error.URLError("reset"),
            OSError("broken pipe"),
            TimeoutError("timed out"),
            http.client.RemoteDisconnected("closed"),
            urllib.error.HTTPError("https://up.example/tus/u1", 503, "Unavailable", {}, io.BytesIO(b"busy")),
        ]
        attempts = []
        sleeps = []

        def fake_urlopen(req, timeout=None):
            if req.get_method() == "POST":
                return FakeResponse(headers={"Location": "/uploads/u1"})
            if req.get_method() == "HEAD":
                return FakeResponse(headers={"Upload-Offset": "0"})
            attempts.append((req.headers.get("Upload-offset") or req.headers.get("Upload-Offset"), req.data))
            if len(attempts) <= len(transient_errors):
                raise transient_errors[len(attempts) - 1]
            return FakeResponse(headers={"Upload-Offset": str(len(payload))})

        with (
            mock.patch.object(self.mod, "CHUNK_SIZE", 20),
            mock.patch.object(
                self.mod,
                "call_upload_sign",
                return_value={"tusEndpoint": "https://up.example/tus", "videoId": "v1"},
            ),
            mock.patch.object(self.mod, "call_nle", return_value={"ok": True}),
            mock.patch.object(self.mod, "_urlopen_safe", side_effect=fake_urlopen),
            mock.patch.object(self.mod.time, "sleep", side_effect=lambda s: sleeps.append(s)),
        ):
            self.mod.upload_export("cc_live_0123456789abcdef", video_path)

        self.assertEqual(len(attempts), 6)
        self.assertTrue(all(off == "0" and data == payload for off, data in attempts))
        self.assertEqual(sleeps, [1, 3, 5, 10, 20])

        # HTTP 429 retries, whereas HTTP 400 fails immediately without sleeping.
        sleeps.clear()
        calls_429 = []

        def fake_429(req, timeout=None):
            if req.get_method() == "POST":
                return FakeResponse(headers={"Location": "/uploads/u1"})
            if req.get_method() == "HEAD":
                return FakeResponse(headers={"Upload-Offset": "0"})
            calls_429.append(1)
            if len(calls_429) == 1:
                raise urllib.error.HTTPError("https://up.example/tus/u1", 429, "Too Many Requests", {}, io.BytesIO(b"slow"))
            return FakeResponse(headers={"Upload-Offset": str(len(payload))})

        with (
            mock.patch.object(self.mod, "CHUNK_SIZE", 20),
            mock.patch.object(
                self.mod,
                "call_upload_sign",
                return_value={"tusEndpoint": "https://up.example/tus", "videoId": "v1"},
            ),
            mock.patch.object(self.mod, "call_nle", return_value={"ok": True}),
            mock.patch.object(self.mod, "_urlopen_safe", side_effect=fake_429),
            mock.patch.object(self.mod.time, "sleep", side_effect=lambda s: sleeps.append(s)),
        ):
            self.mod.upload_export("cc_live_0123456789abcdef", video_path)
        self.assertEqual(len(calls_429), 2)
        self.assertEqual(sleeps, [1])

        sleeps.clear()
        calls_400 = []

        def fake_400(req, timeout=None):
            if req.get_method() == "POST":
                return FakeResponse(headers={"Location": "/uploads/u1"})
            calls_400.append(1)
            raise urllib.error.HTTPError("https://up.example/tus/u1", 400, "Bad Request", {}, io.BytesIO(b"bad"))

        with (
            mock.patch.object(self.mod, "CHUNK_SIZE", 20),
            mock.patch.object(
                self.mod,
                "call_upload_sign",
                return_value={"tusEndpoint": "https://up.example/tus", "videoId": "v1"},
            ),
            mock.patch.object(self.mod, "_urlopen_safe", side_effect=fake_400),
            mock.patch.object(self.mod.time, "sleep", side_effect=lambda s: sleeps.append(s)),
        ):
            with self.assertRaises(self.mod.CrewCutError):
                self.mod.upload_export("cc_live_0123456789abcdef", video_path)
        self.assertEqual(len(calls_400), 1)
        self.assertEqual(sleeps, [])

    def test_sync_markers_and_seek_skip_invalid_negative_nonfinite_bool_timestamps(self):
        class FakeTimeline:
            def __init__(self):
                self.markers = {}

            def GetSetting(self, _name):
                return "24"

            def GetMarkers(self):
                return self.markers

            def AddMarker(self, frame_id, _color, name, note, _duration, custom_data):
                self.markers[frame_id] = {"name": name, "note": note, "customData": custom_data}
                return True

        tl = FakeTimeline()
        bad_values = [None, "", "   ", "abc", -1.5, float("nan"), float("inf"), float("-inf"), True, False]
        comments = [{"id": "b%d" % i, "timecodeSeconds": val, "text": "Bad"} for i, val in enumerate(bad_values)]
        comments.append({"id": "ok", "timecodeSeconds": 2.0, "text": "Valid"})

        result = self.mod.sync_markers(tl, comments)
        self.assertEqual(result, (1, 0, 0, len(bad_values)))
        self.assertEqual(list(tl.markers.keys()), [48])

        for val in bad_values:
            with self.assertRaises(self.mod.CrewCutError):
                self.mod.seek_comment(tl, {"id": "x", "timecodeSeconds": val})

        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(
                self.mod,
                "call_nle",
                side_effect=[
                    {"user": {"email": "ed@crewcut.in"}, "recentVideos": [{"id": "v1", "title": "Cut 1"}]},
                    {"comments": comments},
                ],
            ),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)
            win.On.loadComments.Clicked(None)
            win.On.workerSignal.Clicked(None)
        self.assertEqual(len(win.Find("comments").items), len(bad_values) + 1)
        self.assertTrue(all(item.startswith("General") for item in win.Find("comments").items[:-1]))

    def test_load_more_cuts_preserves_selection_and_delete_decrements_next_offset(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        page1 = {
            "user": {"email": "ed@crewcut.in"},
            "recentVideos": [
                {"id": "v1", "title": "Cut 1", "status": "ready"},
                {"id": "v2", "title": "Cut 2", "status": "ready"},
            ],
            "hasMoreVideos": True,
            "nextOffset": 2,
        }
        page2 = {
            "user": {"email": "ed@crewcut.in"},
            "recentVideos": [
                {"id": "v3", "title": "Cut 3", "status": "ready"},
            ],
            "hasMoreVideos": True,
            "nextOffset": 3,
        }
        offsets = []

        def fake_nle(_key, payload):
            if payload["action"] == "get-context":
                offsets.append(payload["offset"])
                return page1 if payload["offset"] == 0 else page2
            return {}

        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", side_effect=fake_nle),
            mock.patch.object(self.mod, "call_video_delete", return_value={"success": True}),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)
            win.Find("cuts").CurrentIndex = 1  # v2

            win.On.loadMoreCuts.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertEqual(win.Find("cuts").CurrentIndex, 1)
            self.assertEqual(len(win.Find("cuts").items), 3)

            # Delete v2 -> nextOffset decrements from 3 to 2
            win.On.deleteCut.Clicked(None)
            win.On.deleteCut.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertEqual(len(win.Find("cuts").items), 2)

            win.On.loadMoreCuts.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertEqual(offsets, [0, 2, 0, 2])

    def test_open_http_url_rejects_non_http_schemes_at_all_call_sites(self):
        with mock.patch.object(self.mod.webbrowser, "open", return_value=True) as mock_open:
            self.assertFalse(self.mod._open_http_url("javascript:alert(1)"))
            self.assertFalse(self.mod._open_http_url("file:///etc/passwd"))
            self.assertFalse(self.mod._open_http_url("data:text/html,hi"))
            self.assertFalse(self.mod._open_http_url("https://"))
            self.assertFalse(self.mod._open_http_url("//example.com/a"))
            self.assertFalse(self.mod._open_http_url(""))
            mock_open.assert_not_called()

            self.assertTrue(self.mod._open_http_url("https://app.crewcut.in/r/1"))
            self.assertTrue(self.mod._open_http_url("http://localhost:3000/file"))
            self.assertEqual(mock_open.call_count, 2)

        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        ctx = {
            "user": {"email": "ed@crewcut.in"},
            "folders": [{"id": "f1", "name": "Client", "parent_id": None}],
            "recentVideos": [{"id": "v1", "title": "Cut 1", "reviewUrl": "javascript:alert(1)"}],
        }
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", side_effect=[
                ctx,
                {"comments": [{"id": "c1", "timecodeSeconds": 1, "imageUrls": ["file:///tmp/x.png"]}]},
            ]),
            mock.patch.object(self.mod, "call_list_files", return_value={"files": [{"id": "file1", "name": "a.zip", "size_bytes": 10}]}),
            mock.patch.object(self.mod, "call_file_download_url", return_value={"downloadUrl": "data:text/plain,evil"}),
            mock.patch.object(self.mod.webbrowser, "open", return_value=True) as mock_open,
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)
            win.On.openReviewLink.Clicked(None)
            self.assertIn("blocked", win.Find("status").Text)

            win.On.loadComments.Clicked(None)
            win.On.workerSignal.Clicked(None)
            win.On.openCommentImage.Clicked(None)
            self.assertIn("blocked", win.Find("status").Text)

            win.Find("folders").CurrentIndex = 1
            win.On.loadFiles.Clicked(None)
            win.On.workerSignal.Clicked(None)
            win.On.openFile.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertIn("blocked", win.Find("status").Text)
            mock_open.assert_not_called()

    def test_workspace_zero_storage_limit_falls_back_to_user_quota(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        ctx = {
            "user": {"email": "ed@crewcut.in", "storageUsedBytes": 512, "storageLimitBytes": 4096},
            "workspace": {"id": "ws1", "name": "Team", "storageUsedBytes": 0, "storageLimitBytes": 0},
            "recentVideos": [],
        }
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", return_value=ctx),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)
        self.assertIn("512 B / 4.0 KB", win.Find("storage").Text)

    def test_upload_url_validation_rejects_non_loopback_http_and_file_urls(self):
        tmp_file = os.path.join(self.tmpdir.name, "clip.mp4")
        Path(tmp_file).write_bytes(b"data")

        # _tus_request rejects non-loopback http:// and file://
        with mock.patch.object(self.mod, "_urlopen_safe") as mock_urlopen:
            for bad in ("http://evil.example/tus", "file:///etc/passwd", "ftp://example.com/a", ""):
                with self.assertRaises(self.mod.CrewCutError):
                    self.mod._tus_request(bad, "POST", {})
            mock_urlopen.assert_not_called()

        # upload_project_file rejects insecure uploadUrl from upload-sign
        with (
            mock.patch.object(self.mod, "_request_json", return_value={"uploadUrl": "http://evil.example/up", "mode": "direct"}),
            mock.patch.object(self.mod, "_urlopen_safe") as mock_urlopen,
        ):
            with self.assertRaises(self.mod.CrewCutError):
                self.mod.upload_project_file("cc_live_secret", "p1", tmp_file)
            mock_urlopen.assert_not_called()

        # upload_export rejects insecure endpoint and insecure resolved Location header
        with (
            mock.patch.object(self.mod, "call_upload_sign", return_value={"tusEndpoint": "http://evil.example/tus", "videoId": "v1"}),
            mock.patch.object(self.mod, "_urlopen_safe") as mock_urlopen,
        ):
            with self.assertRaises(self.mod.CrewCutError):
                self.mod.upload_export("cc_live_secret", tmp_file)
            mock_urlopen.assert_not_called()

        with (
            mock.patch.object(self.mod, "call_upload_sign", return_value={"tusEndpoint": "https://up.example/tus", "videoId": "v1"}),
            mock.patch.object(self.mod, "_tus_request", return_value=FakeResponse(headers={"Location": "http://evil.example/u1"})),
        ):
            with self.assertRaises(self.mod.CrewCutError):
                self.mod.upload_export("cc_live_secret", tmp_file)

        # Loopback http URLs are allowed
        self.assertEqual(self.mod._validate_upload_url("http://127.0.0.1:8080/tus"), "http://127.0.0.1:8080/tus")
        self.assertEqual(self.mod._validate_upload_url("http://localhost:8080/tus"), "http://localhost:8080/tus")
        self.assertEqual(self.mod._validate_upload_url("http://[::1]:8080/tus"), "http://[::1]:8080/tus")

    def test_tus_409_423_head_recovery_post_retry_and_offset_upper_bound(self):
        payload = b"0123456789ABCDEF"
        video_path = os.path.join(self.tmpdir.name, "conflict.mp4")
        Path(video_path).write_bytes(payload)

        calls = []

        def fake_conflict(req, timeout=None):
            method = req.get_method()
            calls.append(method)
            if method == "POST":
                if calls.count("POST") == 1:
                    raise urllib.error.HTTPError("https://up.example/tus", 503, "Unavailable", {}, io.BytesIO(b"retry"))
                return FakeResponse(headers={"Location": "/uploads/u1"})
            if method == "PATCH":
                if calls.count("PATCH") == 1:
                    raise urllib.error.HTTPError("https://up.example/tus/u1", 409, "Conflict", {}, io.BytesIO(b"conflict"))
                if calls.count("PATCH") == 2:
                    raise urllib.error.HTTPError("https://up.example/tus/u1", 423, "Locked", {}, io.BytesIO(b"locked"))
                return FakeResponse(headers={"Upload-Offset": str(len(payload))})
            if method == "HEAD":
                # First HEAD syncs to 6 (server already wrote 6 bytes), second HEAD advances to 16 (done)
                if calls.count("HEAD") == 1:
                    return FakeResponse(headers={"Upload-Offset": "6"})
                return FakeResponse(headers={"Upload-Offset": str(len(payload))})
            raise AssertionError("Unexpected method: " + method)

        progress = []
        with (
            mock.patch.object(self.mod, "CHUNK_SIZE", 20),
            mock.patch.object(self.mod, "call_upload_sign", return_value={"tusEndpoint": "https://up.example/tus", "videoId": "v1"}),
            mock.patch.object(self.mod, "call_nle", return_value={"ok": True}),
            mock.patch.object(self.mod, "_urlopen_safe", side_effect=fake_conflict),
            mock.patch.object(self.mod.time, "sleep"),
        ):
            self.mod.upload_export("cc_live_0123456789abcdef", video_path, on_progress=progress.append)
        self.assertEqual(calls, ["POST", "POST", "PATCH", "HEAD", "PATCH", "HEAD"])
        self.assertEqual(progress[-1], 100)

        # Reject server offset exceeding offset + len(chunk)
        def fake_jump(req, timeout=None):
            if req.get_method() == "POST":
                return FakeResponse(headers={"Location": "/uploads/u1"})
            return FakeResponse(headers={"Upload-Offset": "12"})

        with (
            mock.patch.object(self.mod, "CHUNK_SIZE", 5),
            mock.patch.object(self.mod, "call_upload_sign", return_value={"tusEndpoint": "https://up.example/tus", "videoId": "v1"}),
            mock.patch.object(self.mod, "_urlopen_safe", side_effect=fake_jump),
        ):
            with self.assertRaises(self.mod.CrewCutError):
                self.mod.upload_export("cc_live_0123456789abcdef", video_path)

    def test_on_worker_signal_exception_unlocks_buttons_and_caches_worker_signal(self):
        win, ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        find_calls = []
        orig_find = win.Find
        win.Find = lambda wid: (find_calls.append(wid), orig_find(wid))[1]

        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", return_value={"user": {"storageLimitBytes": "not-a-number"}, "recentVideos": []}),
        ):
            win.On.link.Clicked(None)
            # workerSignal must have been cached on UI thread before calling start_worker
            self.assertNotIn("workerSignal", find_calls)
            win.On.workerSignal.Clicked(None)

        self.assertTrue(win.Find("link").Enabled)
        self.assertTrue(win.Find("upload").Enabled)
        self.assertTrue(len(win.Find("status").Text) > 0)
        self.assertEqual(ui.queued[0][0], orig_find("workerSignal"))

    def test_send_reply_preserves_text_on_failure_and_clears_on_success(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", side_effect=[
                {"user": {"email": "ed@crewcut.in"}, "recentVideos": [{"id": "v1", "title": "Cut 1"}]},
                {"comments": [{"id": "c1", "timecodeSeconds": 1.0, "text": "Hi"}]},
            ]),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)
            win.On.loadComments.Clicked(None)
            win.On.workerSignal.Clicked(None)

        win.Find("replyText").Text = "Keep me"
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", side_effect=self.mod.CrewCutError("Reply failed")),
        ):
            win.On.replySend.Clicked(None)
            win.On.workerSignal.Clicked(None)
        self.assertEqual(win.Find("replyText").Text, "Keep me")
        self.assertIn("Reply failed", win.Find("status").Text)

        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", side_effect=[
                {"ok": True},
                {"comments": [{"id": "c1", "timecodeSeconds": 1.0, "text": "Hi"}]},
            ]),
        ):
            win.On.replySend.Clicked(None)
            win.On.workerSignal.Clicked(None)
        self.assertEqual(win.Find("replyText").Text, "")

    def test_frame_rate_regex_timecode_valueerror_group_comments_and_quote_safe(self):
        class FakeTimeline:
            def __init__(self, raw):
                self.raw = raw

            def GetSetting(self, _name):
                return self.raw

        self.assertAlmostEqual(self.mod._frame_rate(FakeTimeline("23.976 DF")), 23.976)
        self.assertAlmostEqual(self.mod._frame_rate(FakeTimeline("59.94 fps")), 59.94)
        self.assertEqual(self.mod._frame_rate(FakeTimeline("invalid")), 24.0)
        self.assertEqual(self.mod._timecode_to_frames("xx:yy:zz:00", 24, 0), (0, False))

        grouped = self.mod._group_comments([
            {"text": "no id 1"},
            {"text": "no id 2"},
            {"id": "c1", "text": "top"},
            {"id": "r1", "parentId": "c1", "text": "reply"},
        ])
        self.assertEqual(len(grouped), 4)
        self.assertTrue(grouped[-1].get("isReply"))

        seen_urls = []
        with mock.patch.object(self.mod, "_request_json", side_effect=lambda url, *args: seen_urls.append(url) or {}):
            self.mod.call_list_files("k", "a/b&c=1", "d/e&f=2")
            self.mod.call_file_download_url("k", "x/y&z=3")
        self.assertIn("projectId=a%2Fb%26c%3D1", seen_urls[0])
        self.assertIn("folderId=d%2Fe%26f%3D2", seen_urls[0])
        self.assertIn("fileId=x%2Fy%26z%3D3", seen_urls[1])

    def test_upload_and_upload_file_refresh_context_storage(self):
        win, _ui = self._launch_ui()
        win.Find("apiKey").Text = "cc_live_0123456789abcdef"
        initial_ctx = {
            "user": {"email": "ed@crewcut.in", "storageUsedBytes": 0, "storageLimitBytes": 10000},
            "folders": [{"id": "f1", "name": "Client"}],
            "recentVideos": [],
        }
        after_upload_ctx = {
            "user": {"email": "ed@crewcut.in", "storageUsedBytes": 2048, "storageLimitBytes": 10000},
            "folders": [{"id": "f1", "name": "Client"}],
            "recentVideos": [{"id": "v1", "title": "New Cut", "status": "processing"}],
        }
        after_file_ctx = {
            "user": {"email": "ed@crewcut.in", "storageUsedBytes": 4096, "storageLimitBytes": 10000},
            "folders": [{"id": "f1", "name": "Client"}],
            "recentVideos": [{"id": "v1", "title": "New Cut", "status": "processing"}],
        }
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", side_effect=[initial_ctx, after_upload_ctx, after_file_ctx]),
            mock.patch.object(self.mod, "upload_export", return_value={"videoId": "v1", "reviewUrl": "https://app.crewcut.in/r/1"}),
            mock.patch.object(self.mod, "upload_project_file", return_value={"success": True}),
            mock.patch.object(self.mod, "call_list_files", return_value={"files": [{"id": "file1", "name": "proj.drp", "size_bytes": 2048}]}),
        ):
            win.On.link.Clicked(None)
            win.On.workerSignal.Clicked(None)

            win.Find("filePath").Text = "C:/tmp/out.mp4"
            win.On.upload.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertIn("2.0 KB", win.Find("storage").Text)
            self.assertEqual(len(win.Find("cuts").items), 1)

            win.Find("folders").CurrentIndex = 1
            win.Find("companionPath").Text = "C:/tmp/proj.drp"
            win.On.uploadFile.Clicked(None)
            win.On.workerSignal.Clicked(None)
            self.assertIn("4.0 KB", win.Find("storage").Text)
            self.assertEqual(len(win.Find("files").items), 1)

    def test_safe_redirect_handler_blocks_downgrade_and_strips_api_key_cross_origin(self):
        handler = self.mod._SafeRedirectHandler()
        orig_req = self.mod.urllib.request.Request(
            "https://sobbjbnalljbqifzcqcf.supabase.co/functions/v1/file-storage",
            headers={"x-crewcut-api-key": "cc_live_secret", "Authorization": "Bearer tok", "Cookie": "sid=secret"},
            method="GET",
        )
        with self.assertRaises(self.mod.CrewCutError):
            handler.redirect_request(orig_req, None, 302, "Found", {}, "http://evil.example/steal")
        with self.assertRaises(self.mod.CrewCutError):
            handler.redirect_request(orig_req, None, 302, "Found", {}, "file:///C:/Windows/System32/drivers/etc/hosts")
        redirected = handler.redirect_request(orig_req, None, 302, "Found", {}, "https://other.example/upload")
        self.assertIsNotNone(redirected)
        hdrs = {k.lower(): v for k, v in dict(redirected.header_items()).items()}
        self.assertNotIn("x-crewcut-api-key", hdrs)
        self.assertNotIn("authorization", hdrs)
        self.assertNotIn("cookie", hdrs)

    def test_api_key_masked_and_child_widgets_toggle_hidden(self):
        win, _ui = self._launch_ui()
        self.assertEqual(win.Find("apiKey").EchoMode, "Password")

        for wid in ("betaTitle", "betaBody", "dismissBetaNotice"):
            self.assertFalse(win.Find(wid).Hidden)
        for wid in ("giveFeedback", "versionLabel", "closeSettings"):
            self.assertTrue(win.Find(wid).Hidden)

        win.On.dismissBetaNotice.Clicked(None)
        for wid in ("betaTitle", "betaBody", "dismissBetaNotice"):
            self.assertTrue(win.Find(wid).Hidden)

        win.On.settings.Clicked(None)
        for wid in ("giveFeedback", "versionLabel", "closeSettings"):
            self.assertFalse(win.Find(wid).Hidden)

        win.On.closeSettings.Clicked(None)
        for wid in ("giveFeedback", "versionLabel", "closeSettings"):
            self.assertTrue(win.Find(wid).Hidden)

    def test_steploop_drains_worker_events_without_runloop(self):
        win = FakeWindow()
        ui = FakeUI(win)
        fake_fusion = types.SimpleNamespace(UIManager=ui)
        state_box = {"steps": 0, "run_loop_called": False}

        class StepDispatcher:
            def __init__(self, _ui):
                pass

            def AddWindow(self, _props, _layout):
                return win

            def StepLoop(self):
                state_box["steps"] += 1
                if state_box["steps"] == 1:
                    win.Find("apiKey").Text = "cc_live_0123456789abcdef"
                    win.On.link.Clicked(None)
                    return False
                return True

            def RunLoop(self):
                state_box["run_loop_called"] = True

            def ExitLoop(self):
                pass

        self.mod.__dict__["resolve"] = object()
        self.mod.__dict__["fusion"] = fake_fusion
        self.mod.__dict__["bmd"] = types.SimpleNamespace(UIDispatcher=StepDispatcher)
        fake_ctx = {"user": {"email": "ed@crewcut.in", "plan": "studio"}, "recentVideos": []}
        with (
            mock.patch.object(self.mod.threading, "Thread", FakeThread),
            mock.patch.object(self.mod, "call_nle", return_value=fake_ctx),
            mock.patch.object(self.mod.time, "sleep"),
        ):
            self.mod._run_workflow()

        self.assertFalse(state_box["run_loop_called"])
        self.assertTrue(win.Find("link").Enabled)
        self.assertIn("ed@crewcut.in", win.Find("account").Text)


if __name__ == "__main__":
    unittest.main()

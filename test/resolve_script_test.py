import importlib.util
import io
import json
import os
import sys
import tempfile
import types
import unittest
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
        return self._make(props)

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

        with mock.patch.object(self.mod.urllib.request, "urlopen", side_effect=fake_urlopen):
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


if __name__ == "__main__":
    unittest.main()

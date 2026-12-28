# CrewCut for DaVinci Resolve Studio (Beta)

CrewCut ships an Electron **Workflow Integration Plugin** (`in.crewcut.resolve`) for DaVinci Resolve Studio that shares the exact same dark monochrome **Measured Edit Shelf** UI as Adobe Premiere Pro and After Effects.

## What it does

- Links a CrewCut workspace using a workspace-scoped `cc_live_` API key (shared with Adobe CEP in `%APPDATA%\CrewCut\config.json` / `~/Library/Application Support/CrewCut/config.json`).
- Lists project timelines, detects resolution/frame rate/In-Out marks, and **renders the active timeline directly** to H.264 MP4/MOV via Resolve's Deliver API with live percentage progress, cancel (`StopRendering`), and automatic temp cleanup.
- Uploads directly via resumable TUS (with pause/resume/cancel) and displays shareable client review links.
- Lists recent cuts, loads timestamped comments with images and inline voice note playback, supports threaded replies and deletion, moves the Resolve playhead to a clicked timecode, and syncs comments as idempotent cyan timeline markers.
- Manages companion project files per CrewCut folder.

## Compatibility

- **DaVinci Resolve Studio 19.0.2–21.x (Windows / macOS):** Primary target (sandboxed Electron `WorkflowIntegration.node` with `contextIsolation: true`).
- **DaVinci Resolve Studio 17–19.0.1:** Best-effort; `main.js` awaits both synchronous and Promise-based `WorkflowIntegration` APIs, though older Resolve versions ship older Electron builds and have not been tested locally.
- **DaVinci Resolve Free edition:** **Not supported** by Blackmagic Design. Both Workflow Integration Plugins and the external Scripting API are Studio-only features. Free-edition users can export from Deliver and upload at [app.crewcut.in](https://app.crewcut.in).
- **Legacy Python script (`CrewCut.py`):** Kept in this directory as a fallback reference only; `Install-CrewCutResolve.ps1` removes it from Resolve's plugin folder so only one **CrewCut** menu entry appears.

## Install on Windows

1. Close DaVinci Resolve Studio.
2. Run `Install-CrewCutResolve.ps1` from PowerShell (may require Administrator permission to write under `C:\ProgramData\Blackmagic Design\...`).
   - It copies `in.crewcut.resolve`, the shared `client/` UI, `node_modules/` (for `tus-js-client`), and your local Resolve installation's `WorkflowIntegration.node`.
3. Start Resolve Studio and open **Workspace → Workflow Integrations → CrewCut**.
4. Generate a workspace API key at [app.crewcut.in/workspace#integrations](https://app.crewcut.in/workspace#integrations) and link it.

To remove it, close Resolve Studio and run `Uninstall-CrewCutResolve.ps1`.

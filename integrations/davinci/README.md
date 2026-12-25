# CrewCut for DaVinci Resolve (Beta)

This package is a Python workflow integration script for DaVinci Resolve. Blackmagic documents Python workflow scripts as an in-editor integration path. CrewCut for DaVinci Resolve is in beta — you may run into bugs or rough edges while we improve it. Use **Settings -> Give feedback** to report issues.

## What it does

- Links a CrewCut workspace using a workspace-scoped API key.
- Lists recent cuts and loads their timestamped comments.
- Moves the Resolve playhead to a selected comment.
- Adds CrewCut comments as timeline markers and skips markers already synced.
- Uploads an existing `.mp4` or `.mov` export to CrewCut and displays the review URL.
- Shows a one-time beta notice and a Settings panel with the feedback form and plugin version.

The script does not render the timeline. Export the video from Resolve’s Deliver page first, then paste the full file path into the CrewCut panel.

## Install on Windows

1. Close DaVinci Resolve Studio.
2. Extract this ZIP.
3. Run `Install-CrewCutResolve.ps1` from PowerShell. Creating the shared Blackmagic folder may require administrator permission.
4. Start Resolve Studio and choose **Workspace → Workflow Integrations → CrewCut**.
5. Generate a workspace API key at [app.crewcut.in/workspace#integrations](https://app.crewcut.in/workspace#integrations) (personal Account settings live at `/account`), paste it into the panel, and link it.

To remove it, close Resolve and run `Uninstall-CrewCutResolve.ps1`.

## Install manually on macOS

Copy `CrewCut.py` to:

`/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/`

Restart Resolve Studio and choose **Workspace → Workflow Integrations → CrewCut**.

## Beta status

CrewCut for DaVinci Resolve is in beta — you may run into bugs or rough edges while we improve it. Use **Settings -> Give feedback** inside the panel to report issues.

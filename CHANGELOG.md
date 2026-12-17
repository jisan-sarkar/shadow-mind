# Changelog

## Unreleased

- Consolidated the companion into Workspace, Context, History, Usage, and Settings with a shared light and dark palette.
- Made Context the home for editing profiles, documents, and instructions while keeping quick profile selection in the extension.
- Simplified extension Settings navigation, moved pricing and limits to Usage, and grouped admin maintenance under Advanced provider settings.
- Changed live answer feeds to chronological order and simplified history filters, usage detail, and popup navigation.

- Added a separate interview practice workspace with guided and simulation rounds, voice transcription drafts, and qualitative feedback in opt-in history.
- Added local voice playback to generated answers in the companion, popup, and overlay. Live playback responds to session audio controls.
- Added transcript-backed meeting reviews, editable action items, and summary and action exports. Deleting retained transcripts removes meeting reviews and transcript-derived tasks.
- Added a practice filter to the existing encrypted archive. Archive records use optional new fields.
- Hardened the private Compose deployment with persistent storage, health checks, and a read-only backend root. The backend image carries locked production dependencies and compiled source.
- Added dependency and Chrome package checks to CI. Version 0.1.0 remains the development version while stable release gates are verified.

See the [release guide](docs/release.md) for deployment, rollback, and compatibility details.

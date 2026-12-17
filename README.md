# Voice Journal

A private journal you can write in or talk to. It's an installable web app (PWA): one set of files runs on
Mac, Windows, Linux, Android and iPhone/iPad. Entries and recordings are stored on the device only.

## Features

- **Voice notes:** records real audio, shows a live level meter, and supports pause/resume. An entry can hold several notes.
- **Transcription:** your words appear as you speak, saved alongside the audio (where the browser supports it, see below).
- **Dictate:** speak straight into an entry's text without saving any audio.
- **Organising:** title, text, mood (Rough → Great), and tags for each entry.
- **Calendar:** each day you wrote is filled in and coloured by mood, with a streak counter. Tap a day to filter the list.
- **Past entries:** tap a past day on the calendar, and Record and Write create entries dated that day. Any entry's date and
  time can be changed by tapping the date at the top of the entry (never into the future).
- **Search:** covers titles, text, tags and transcripts.
- **Undo:** deleting an entry or a voice note can be undone.
- **Backup and restore:** export everything, audio included, to a single `.json` file, and import it on another device.
- **Offline:** works with no connection once it has loaded or been installed.

## Run it on this Mac

```bash
python3 -m http.server 8765 --directory voice-journal
```

Then open http://localhost:8765. The microphone works on `localhost` without HTTPS.

## Put it online (needed to install on phones)

Browsers only allow microphone access and app installation over **HTTPS**. Any static host works, and these are free:

- **GitHub Pages:** push this folder to a repository, then go to Settings → Pages → Deploy from branch.
- **Netlify / Cloudflare Pages:** drag and drop the folder in their dashboard.

There's no server code and no build step. Upload the files as they are.

**When you change a file and redeploy**, bump `VERSION` in `sw.js` (for example `vj-v3` → `vj-v4`). Installed
copies then pick up the update the next time they're opened.

## Install it

| Platform | Browser | How |
|---|---|---|
| iPhone / iPad | Safari | Share → **Add to Home Screen** |
| Android | Chrome | ⋮ menu → **Install app** (or the Install button in the app's settings) |
| Mac | Chrome / Edge | Install icon in the address bar |
| Mac | Safari 17+ | File → **Add to Dock** |
| Windows | Edge / Chrome | Install icon in the address bar |
| Linux | Chrome / Chromium / Edge | Install icon in the address bar |

## Platform notes

- **Recording** works in every current browser. Safari saves `.m4a` files; Chrome, Edge and Firefox save `.webm`.
- **Live transcription** uses the browser's speech recognition:
  - Supported in Chrome, Edge and Safari. Not supported in Firefox or Brave (Brave blocks the service); there the
    transcribe and Dictate controls are hidden, the recorder says why, and audio still records.
  - If a browser refuses speech-to-text partway through, the app says why and stops offering it until the page is reloaded.
  - Chrome and Edge send the audio to Google/Microsoft to transcribe it, and Safari may use Apple's servers.
  - On phones, the mic often can't record and transcribe at the same time, so "Transcribe while recording" starts **off** on mobile. Record first, then use **Dictate** for text.
- **Storage:** the app asks the browser to keep its data permanently. On iPhone, data in a website that *isn't* installed
  can be cleared after weeks without use. Installing to the Home Screen prevents that. Use **Export** now and then.

## Files

```
index.html            page structure and icons
styles.css            layout, light and dark themes, phone layout
app.js                entries, editor, calendar, search, playback, backup
recorder.js           audio capture, level meter, speech-to-text
db.js                 on-device storage (IndexedDB)
sw.js                 offline cache
manifest.webmanifest  install details (name, icons, colours)
icons/                app icons
```

## Moving to Flutter later

The data model maps directly to a Flutter app: an entry holds `id, createdAt, updatedAt, title, body, mood, tags[], clips[]`,
and each clip holds `id, duration, peaks[], transcript, mime`. A Flutter version can read the same **Export** backup file, so
journals carry over.

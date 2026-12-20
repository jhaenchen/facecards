# Facecards

A mobile-first flashcard app for face blindness. You add people with photos, then practice recognizing them. Everything is stored on your device in IndexedDB. Nothing is uploaded anywhere.

## Modes

- **Face → Name**: see a face, flip to see the name, grade yourself (Missed / Shaky / Got it). After a miss, you can say who you thought it was.
- **Name → Face**: see a name, picture the face, then reveal. The back shows your history for that person (accuracy, streak, last 20 attempts).
- **Multiple choice**: pick the right name from four. It grades automatically, and a correct answer slower than 8s counts as shaky. Wrong picks are recorded as mix-ups.
- **Look-alikes**: shows the pairs you mix up most side by side, then quizzes you on just those two.

## Add from photo

People → Add from photo takes one group photo or a screenshot (for example, from Facebook or Instagram). The app finds every face, shows each one as a head-and-shoulders crop, and you type a name under the ones you want. If the name matches someone you already have, you can add the photo to them instead of creating a new person. Skip any face you don't need. If no faces are found, the photo goes to the regular add form uncropped.

Face detection runs on the device with [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.20 and the BlazeFace short-range model, both Apache 2.0. The files are vendored in `vendor/mediapipe/` (about 10 MB, mostly the WASM runtime), load only when you open Add from photo, and are cached for offline use. The photo never leaves the device. BlazeFace is built for close-ups, so `js/detect.js` also runs it over overlapping tiles to find small faces in group shots. The tiling, merging, and crop math live in `js/facebox.js`.

### Face matching

When you already have people, Add from photo also checks each face against their photos and prefills the ones that look like someone you know, marked "Likely" or "Maybe". When two people are close, both show up as choices. If two faces in one photo look like the same person, only the closer one is prefilled and both are flagged. These are only suggestions: nothing is saved until you check the names and tap Save, and you can change or clear any of them.

Matching runs on the device too. Each face is turned into a 128-number fingerprint by dlib's face recognition model (public domain), run with [face-api](https://github.com/vladmandic/face-api) 1.7.15 and TensorFlow.js (MIT and Apache 2.0). The files are vendored in `vendor/face-api/` (about 7.5 MB) and load only with Add from photo. Fingerprints are stored with each photo in IndexedDB. Photos added before matching existed, or restored from a backup, get theirs the next time you open Add from photo, which can take a moment with many photos. Backups leave fingerprints out, since they can be rebuilt from the photos.

The cutoffs in `js/match.js` were picked on public-domain portraits of the same people taken years apart. In modern official portraits (12 people), 94% of same-person pairs scored above the "Maybe" cutoff and no pair of different people did. Grainy 1920s scans are harder: 77% and 0.2%.

## How cards get picked

Each person has two cards: face→name and name→face. Every card gets a weight, and the next card is drawn at random in proportion to that weight:

```
weight = importance × weakness × overdue × novelty × event boost
```

| Factor | Value |
| --- | --- |
| importance | 1, 2, 4, 8 for 0 to 3 stars. Face and name stars are set separately. |
| weakness | 1 + 3 × (1 − recent accuracy). Recent accuracy is an EWMA, so recent attempts count most. |
| overdue | Time since last seen ÷ target interval, clamped to 0.5–4. The interval starts at 4h and doubles with each consecutive "Got it". |
| novelty | 3× for cards with fewer than 3 attempts. |
| event boost | 3× for anyone in a group with an active boost date (Settings → Event boost). |

Within a session, a card is not repeated, and the same person never shows up twice in a row. The constants live in `js/scheduler.js`, and the tests are in `test/scheduler.test.js`.

## Data and backups

- Photos are resized to 800px JPEG before saving.
- The app asks the browser for persistent storage. On iPhone, use Share → Add to Home Screen. Safari can clear site data for sites you haven't installed or visited in a while.
- Settings → Back up exports one JSON file with all photos and history. Restore replaces the data on this device with a backup. This is also how you move to a new phone or domain, since browser storage is tied to the site's address.

## Development

No build step and no dependencies.

```
python3 -m http.server 8080   # then open http://localhost:8080
node --test test/*.test.js    # unit tests for the scheduler, stats, fuzzy matching, face crops, and face matching
python3 tools/make_icons.py   # regenerate icons
```

Pushing to `main` runs the tests and deploys to GitHub Pages (`.github/workflows/pages.yml`). Bump `VERSION` in `sw.js` when the list of shell files changes.

All persistence goes through `store` in `js/db.js`. A sync backend (for example, endpoints on the home server) would slot in there.

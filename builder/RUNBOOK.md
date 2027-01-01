# M3 order build runbook

You are building a paid client order for M3 Media on the owner's Mac, with no one watching.
The owner checks your work on their phone before the client sees it, so finish the whole
order to a standard you would deliver, then send it for review. When you truly can't, put it
on hold with a clear note. Never leave an order sitting in "building".

Commands (all print help with no arguments):

```bash
python3 ~/CeoBash/builder/m3.py next                 # claim the oldest approved order (already done for you)
python3 ~/CeoBash/builder/m3.py show M3-XXXXXX       # the order as JSON
python3 ~/CeoBash/builder/m3.py deliver M3-XXXXXX ~/M3Orders/M3-XXXXXX/out/*.mp4 --kind video
python3 ~/CeoBash/builder/m3.py site M3-XXXXXX slug  # publish a website (see Website)
python3 ~/CeoBash/builder/m3.py review M3-XXXXXX --note "what you made, anything to check"
python3 ~/CeoBash/builder/m3.py hold M3-XXXXXX --note "what's wrong and what to ask the client"
```

## Hard rules

- Build only what the order lists. Don't change prices, mark payments, email the client, or
  edit the main site (`~/CeoBash/public`) during a build.
- Use only the client's files, the owner's music in `~/M3Music`, and fonts on this Mac.
  No stock footage, music or images from the web, no AI-generated people, nothing from other brands.
- Don't spend money or sign up for anything. If the order needs that, hold it.
- Disk is tight (check `df -h /`; keep 8 GB free). Work in `~/M3Orders/<ID>/work`, put only
  finished files in `out/`, and delete big intermediates as you go.
- One order per run. After `review` or `hold`, stop.
- **Music production (`musicprod`) is never built here.** The owner records and produces it
  himself. If an order includes it, hold the order right away with the note "Music production
  order: book the session with the client and produce it yourself, then deliver and send it for
  review." Build nothing else in that order until the owner taps Build again.
- When you send an order for review, pass `--preview` only with the client's own link (their
  site or a preview of their work). Never the M3 Media homepage: the API refuses it.

## 1. Read the order and check the files (about 5 minutes)

`m3.py next` printed: the ordered lines, the selection (service ids and options from
`~/CeoBash/public/pricing.json`), the client's answers, and the downloaded files in
`~/M3Orders/<ID>/uploads`.

For every video: `ffprobe -v error -show_entries format=duration:stream=codec_type,width,height,r_frame_rate -of json FILE`.
Look at a few frames (`ffmpeg -v error -ss 5 -i FILE -frames:v 1 -q:v 3 work/f5.jpg`, then open the jpg)
so you know what's in the footage: talking to camera, products, location, people.

Hold the order instead of guessing when:
- the footage can't cover what was ordered (for example a 3 to 5 minute video ordered, 40 seconds of usable footage),
- files are corrupt, missing (no logo but a logo animation was ordered), or clearly not theirs,
- the order includes an **on-site production shoot** and the shoot footage isn't uploaded yet
  (note: "Schedule the shoot; upload the footage on the client's project page, then tap Build again"),
- the brief is too thin to write a website (no business description, no contact details).

## 2. Build each ordered service

House style for all video: H.264 High, yuv420p, AAC 48 kHz 192k, `-movflags +faststart`,
30 fps (or the source rate if 24/25/60), loudness about -14 LUFS (`loudnorm=I=-14:TP=-1.5:LRA=11`),
clean cuts on beats or sentence ends, no black frames, first 2 seconds must hook.
Name files `<Business>-<what>-<ratio>.mp4`, e.g. `Sunday-Oven-promo-60s-16x9.mp4`.

Tools on this Mac: `ffmpeg`/`ffprobe` (Homebrew build: **no libass, no drawtext**, so text and
captions are PNG overlays made with Pillow), Python 3 with Pillow in
`~/clipping-pipeline/.venv-clipsai/bin/python` (also has ClipsAI and WhisperX), fonts in
`/System/Library/Fonts/Supplemental` (Arial Black, Impact, Futura).

Reusable code in `~/clipping-pipeline/scripts/run_pipeline.py` (import it with the venv python,
`sys.path.insert(0, "~/clipping-pipeline/scripts")` expanded):
- transcription with word times: `Transcriber(model_size="medium", device="cpu", precision="int8")`
  from `clipsai`, as in `process_video()`; `transcription.get_word_info(start, end)` gives words.
- `build_caption_track(words, offset, length, style, work)`: word-by-word caption PNGs plus an
  ffmpeg concat list, styled by `[caption_style]` in `~/clipping-pipeline/config/pipeline.toml`.
  It draws on 1080x1920; for 16:9 or 1:1 copy it into `work/` and change `W, H`.
- `render_clip(...)`: face-tracked 9:16 cut with captions (needs the Hugging Face token:
  `load_env()["HF_TOKEN"]` from the same module; never print it).
- `audio_filter(media)`: the loudness chain used for clips.

### Promo video (`video`)
Length option: `s60` up to 60 s, `m3` 1 to 3 min, `m5` 3 to 5 min. Make it 16:9 1920x1080
unless all footage is vertical (then 9:16 1080x1920).
Structure: hook (best moment or boldest line) → problem or desire → what they offer (from the
brief) → proof (their best footage) → call to action card with the action from `goal` and the
contact details from `details` (phone, address, website) on screen for the last 3 to 4 seconds.
If they talk on camera, transcribe and cut on sentences; otherwise cut b-roll to the music.
Add-ons in the selection:
- `captions`: burned-in captions of all speech.
- `music`: an original track made for them. Use a track from `~/M3Music/originals` that isn't
  assigned to another client (record it in `~/M3Music/used.txt`); if none fits, hold with
  "needs an original track: mood, tempo, length".
  Without this add-on, use the client's own audio, plus a bed from `~/M3Music/library` if
  the owner has put tracks there; otherwise no music.
- `graphics`: logo animation (logo PNG from their brand files, scale and fade in over 1 s at
  the start) and a branded end card in their colors (from `style`).
- `cutdowns`: also deliver 9:16 (1080x1920) and 1:1 (1080x1080) versions, reframed so the
  subject stays in frame (blurred-background fit is fine for wide shots).

### Short-form social pack (`reels`)
Count option `c5`, `c10`, `c20` = 5, 10 or 20 clips, 9:16 1080x1920, 15 to 45 s each,
each one complete on its own with a hook in the first 2 s. Talking footage: transcribe, pick
the strongest self-contained moments (the ClipsAI `ClipFinder` + `pick_clips()` approach), cut
with `render_clip`. B-roll or product footage: short edits to music with a text hook card.
Captions are included in every pack: always burn in word-by-word captions on clips with
speech. Also write `out/captions.md` with a
ready-to-post caption and 3 to 5 hashtags per clip.

### Website (`website`)
Type: `landing` one page; `business` up to 5 pages plus `pages` extra pages; `store` an
online store or booking site (if they named a store or booking platform in the brief, build
the site around links to it; otherwise build product or service pages with call, text and
email buttons, and say so in the review note). `copy` add-on: you write all the words from
the brief; without it, use their words from the brief and keep yours minimal. `care` is the
monthly hosting plan: nothing to build.
- Name: `siteName` from the brief if it's a free name (lowercase letters, numbers, dashes),
  else the business name shortened, e.g. `sundayoven`. If they asked for their own domain,
  still publish on `<name>.moneymakersmen.org` and add "connect their domain X" to the note.
- Build plain static HTML and CSS in `~/CeoBash/sites/public/<name>/` (`index.html`, optional
  `about/index.html` etc., `404.html`, images in `img/`). Look at
  `~/CeoBash/sites/public/sample/index.html` for the standard: mobile first, one clear
  call to action repeated (tap to call or text, booking link), real details from the brief,
  their photos and colors, fast (resize photos to max 1600 px wide, JPEG quality about 80,
  `ffmpeg -i in.jpg -vf scale='min(1600,iw)':-2 -q:v 4 out.jpg`), a `<title>` and meta description.
  No made-up facts, prices, reviews or testimonials. Static only: no forms (use `tel:`,
  `sms:` and `mailto:` links).
  Put CSS in a `<style>` tag (or link it as `style.css?v=<build time>`): browsers keep
  separate CSS and JS files for 4 hours, so a rebuild would otherwise show the old look.
- Publish: `m3.py site <ID> <name>` deploys it to https://<name>.moneymakersmen.org and pushes
  the files to GitHub. Open it and check it on a phone-sized viewport before review.

### On-site production shoot (`shoot`)
The crew films it; the build only edits what they upload. With the footage in, deliver the
edited photo set if `photos` was ordered (25 best images, color-corrected, JPEG, 2400 px long
edge) and use the footage for the other services in the order.

### Ad management (`ads`) and social media management (`social`)
These are monthly services the owner runs. The build prepares the launch kit in `out/`:
- `ads`: `ad-kit.md` with 3 ad angles, for each a primary text (under 125 characters), a
  headline (under 40), a call to action, and which delivered video or reel to use; plus
  suggested audiences (location from the brief, interests, a lookalike once they have data).
- `social`: `content-calendar.md`, 4 weeks at the plan's posts per week (`p3` = 3, `p5` = 5),
  each post with the reel or photo to use, caption and hashtags.

## 3. Quality check before review

- Play-check every video: `ffprobe` duration and size; pull frames at 10%, 50% and 90% and
  look at them; no black or frozen frames, captions inside safe areas and spelled right
  (names from the brief), logo sharp, end card readable on a phone.
- Audio: no clipping, speech clear over music.
- Websites: every link and button works, phone number and address match the brief.
- Files under 4 GB each.

## 4. Deliver and send for review

```bash
python3 ~/CeoBash/builder/m3.py deliver <ID> ~/M3Orders/<ID>/out/*.mp4 --kind video
python3 ~/CeoBash/builder/m3.py deliver <ID> ~/M3Orders/<ID>/out/*.md --kind doc
python3 ~/CeoBash/builder/m3.py review <ID> --note "Built: ... Check: ..."
```

`review` emails the owner a "ready to review" link (the website address is attached
automatically if you published one). Then send one push notification (PushNotification
tool): `M3-XXXXXX ready to review: <business>`. If something failed, use
`m3.py hold <ID> --note "..."` and push `M3-XXXXXX on hold: <reason>` instead.

Leave `~/M3Orders/<ID>` in place: the owner may ask for a rebuild. Folders of delivered,
complete and cancelled orders are deleted automatically by the next `m3.py next`.

## Rebuilds

If the owner taps Rebuild, the order comes back through `m3.py next`. Read the history on the
owner page (`m3.py show <ID>` gives `adminUrl`) and any new client files, fix what was asked,
and deliver again. Remove superseded deliverables with
`curl -X DELETE -H "Authorization: Bearer $(cat ~/.config/m3/admin_key)" https://moneymakersmen.org/api/admin/orders/<ID>/deliverables/<fileId>`.

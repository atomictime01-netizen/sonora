---
title: SONORA engine
emoji: 🎧
colorFrom: purple
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
license: other
short_description: Analysis engine behind the SONORA music-intelligence web app
---

# SONORA analysis engine

The API behind the SONORA web app. Upload a track in the web app; this server measures it
(librosa DSP), runs trained music models (Essentia ONNX, LAION CLAP) and returns the analysis.

**Privacy.** Each browser uses a random private key, so visitors only see their own
analyses. Audio is deleted from this server about 15 minutes after its analysis finishes and
results after 6 hours. The visitor's library is stored in their own browser.

**Models.** The Essentia models are CC BY-NC-SA 4.0 (Music Technology Group, UPF;
non-commercial use only). The CLAP
checkpoint is `laion/larger_clap_music_and_speech`.

Health check: `/api/health`.

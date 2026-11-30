# Building a music-driven Geometry Dash level generator: the full timeline

**22 November to 1 December 2026.** Ten days, one developer working with an AI coding agent (Claude Code), one Windows laptop without a graphics card.

This is the long record of how the "Geometry Dash level" tab of SONORA came to be: what was tried, in what order, what failed, and why each decision was taken. A shorter illustrated version is on the site under *Build notes*.

The generator itself lives in a separate project called `gd-maker`. SONORA analyses the song; gd-maker turns the analysis into a level file the game can import.

## How to read this

- **Numbers** are copied from gd-maker's own research log, roadmap, design documents and playtest notes. Where two of those disagree, this document says so.
- **"Playable"** always means a specific test: the physics simulator found a way through the level *and* every required tap has a timing window a person can hit. It never means "a person has finished it" unless a playtest is named.
- **Quotes** are the developer's own words from the playtest notes, unedited.
- **Bars** are pass marks that were written down *before* the experiment was run. A missed bar means the idea was dropped or changed, not that the bar was moved, with one exception that is called out.

## Contents

1. [The short version](#1-the-short-version)
2. [What we had to work with](#2-what-we-had-to-work-with)
3. [The pipeline as it stands](#3-the-pipeline-as-it-stands)
4. [Timeline, day by day](#4-timeline-day-by-day)
5. [Every decision, in order](#5-every-decision-in-order)
6. [Every failed attempt, in one table](#6-every-failed-attempt-in-one-table)
7. [What we learned](#7-what-we-learned)
8. [What is still unproven](#8-what-is-still-unproven)
9. [Glossary](#9-glossary)

---

## 1. The short version

1. **Research first (22 Nov).** We reused an open-source level codec and physics simulator instead of writing our own, and found a public dataset of 344,220 levels. The dataset we were first pointed to did not exist.
2. **The simulator lies in a useful way.** The first hand-made test level passed the simulator and was "downright impossible" for a person: two of its taps had windows of 12 ms and 21 ms. From then on a level also had to pass human timing limits.
3. **A rule-based generator worked on day two.** Obstacles on beats, a ship section at the drop. It was playable and in time, and the developer's verdict was "too simple".
4. **Learning music sync from real levels failed.** We paired 289 songs with their levels. Real levels follow their songs only weakly at object level: the measured lift was 0.007 against a bar of 0.10.
5. **Four ways of building richer gameplay failed in one day (26 Nov):** a library of real level pieces, a small model that invented pieces, a purpose-filtered library, and "terrain" made of longer real runs. Each was playable. None looked like a real level.
6. **A learned section generator failed its stop rule (29 Nov).** After two days of data building and two days stuck in a GPU queue, 11.5% of its sections were usable against a bar of 30%.
7. **Copying won.** Sections of rated levels are pasted onto the song, one source level per piece, each stretch checked by the simulator. Seven rounds took it from 3 of 5 songs playable to all bars passed.
8. **Then a person played it and died at 6%.** All six bars had passed. Three playtests in one day found a hidden trap, floors you fall through, and obstacles too thin to see. The answer to the last one was to copy the source levels' own objects and colours as well.
9. **Our own decoration failed twice.** The first had no colour. The second had vivid colour in every picture and came out all black in the game. That cause is still unknown.
10. **The site shows the copied path first,** names every source level, and keeps the copied option off any public server because the pieces are other creators' work.

---

## 2. What we had to work with

| | |
|---|---|
| **Machine** | Windows 11 laptop, 15.5 GB RAM, integrated graphics, Python 3.12 |
| **Game** | Geometry Dash 2.209x on Steam, no mods |
| **Music analysis** | SONORA (this repository): beats, sections, loudness and events from an audio file |
| **Level data** | `yusp48/geometry-dash-levels` on Hugging Face: 330,925 mixed levels and 53,183 rated levels, 344,220 unique, about 62.8 GB. No licence is stated, so it is used for research only and never redistributed |
| **Physics** | gd-levelgen's simulator (MIT licence), built for game version 2.2081, 240 steps per second |
| **Training** | Free Kaggle GPU sessions |

Two facts about the machine shaped everything:

- **Windows Smart App Control blocks PyTorch.** `import torch` fails with "An Application Control policy has blocked this file". We never changed that setting. All model training went to Kaggle, and all local code stayed on plain Python and NumPy.
- **Smart App Control also blocks compiled libraries unpredictably.** The simulator's fast core only loads if the compiler wrote it outside the OneDrive folder, and a copy of the same file is refused. More than once a library that had loaded for days was suddenly blocked.

---

## 3. The pipeline as it stands

```text
audio file
  -> SONORA deep analysis            beats, sections, loudness, events
  -> music step in gd-maker          finer onsets, downbeats, drops
  -> plan                            which stretch is cube, ship, wave ... and how busy
  -> copy generator                  rated sections pasted onto the plan, one source level per piece
  -> simulator + timing limits       every stretch must be passable with fair taps
  -> sync check                      do the aimed presses land on the beat
  -> full copy                       the source levels' own objects and colours
  -> files                           level.gdlvl, pictures, report with credits
```

The two repositories share only a command line, progress lines printed by the generator, and the files in the output folder. Neither imports the other's code.

---

## 4. Timeline, day by day

### 22 November: research, a level format, and the first lesson

**Milestone M0: look before building.** The first day's rule was to reuse before rebuilding, and to label every claim as verified, reported or assumed.

What we examined:

| Thing | Verdict | Why |
|---|---|---|
| gd-levelgen (MIT) | Reuse the level codec and object tables; wrap the simulator | 72-line codec, a table of 4,092 objects, and a working physics search |
| gd-levelgen's tokenizer | Do not reuse | Its 63,146-word vocabulary is shaped by decoration and triggers, not gameplay |
| gdforge (MIT) | Reference only | No simulator, only cube and wave |
| GDShare, GMD-API | Reference only | No licence file, and built for the previous game version |
| The dataset we were first pointed to | Does not exist | The name led nowhere; the real one was found by search |
| Other level datasets | Rejected | Redundant, lossy, or bundled with unlicensed song audio |

**Surprises on day one:**

- **The simulator's README says it handles dual mode. Its code skips it.** Dual portals are in 29% of rated levels, so those are out of reach.
- **"Pass" only means "alive at the end".** In our probes one ship flew over the portal that should have turned it back into a cube, and one cube fell into the sky and still "passed". Every pass is now replayed and its route checked.
- **The default search is too small.** At its default limit of 256 states, two passable layouts were reported as failing. We use 4,000, and a search that runs out of room or time is reported as *unknown*, never as *fail*.
- **"No compiler on this PC" was wrong.** Microsoft's build tools were installed but not on the path. Built with them, the simulator's C++ core passed 182 of 202 tests and ran 9 to 43 times faster than the Python version.
- **SONORA's beats are about 18 ms late** against the true onsets, and only 61% fall within 20 ms. A small extra step in gd-maker (finer onset detection, then snapping) brought that to 98%. SONORA itself was not changed.
- **Three quarters of the objects in rated levels are decoration** (76.2% in the probe).

**Reading the literature** gave three rules we kept: place things from the music explicitly, let any learned model choose among options rather than write the level, and get guarantees from a checker, never from the model. One paper's rhythm-game model (about 219 million parameters, about 5,700 GPU-hours) was filed under "what not to attempt".

**Milestone M1: can we write a level the game loads?** Yes. The codec round-tripped 1,000 real levels (29.1 million objects) without a single difference, and a hand-written test level imported through the game's own import button.

![The first hand-made test level: five game modes, with the path the simulator found drawn through it](../frontend/public/notes/gd-levels/01-m1-test-level.png)

*The second version of the test level, with the simulator's path drawn in. The first version looked much the same and could not be played.*

**The first failed attempt.** The developer played the first version and called it "downright impossible". The simulator had found a path, but two of its taps had to land within 12 ms and 21 ms. The search works at a precision of 4.2 ms and happily uses frame-perfect tricks. The cause was ordinary level design: a run of four spikes straight after a jump pad.

> **Decision (D-010):** a level counts as playable only if the simulator passes it *and* every required tap has a window of at least 100 ms, with limits on spike runs, speeds and mode changes.

The second version had every tap between 142 ms and 925 ms. The developer finished it in about ten attempts.

**Milestone M2: does the checker agree with the game?** We measured single obstacles and built eight small test levels for the developer to play.

![A triple spike test level](../frontend/public/notes/gd-levels/02-triple-spike.png)

*One of the eight validator levels. A triple spike on the normal grid leaves a 46 ms window at normal speed; a quadruple is impossible.*

- The checker agreed with the game on possible versus impossible for 8 of 8 levels, and on the difficulty band for 6 of 8. The ship limit was loosened from 2.5 to 2.0 blocks of clearance as a result.
- **A second failed idea:** checking timing by only allowing input on a coarse grid. It passed everything, including the 46 ms triple spike, because holding the button makes the cube jump again the moment it lands. Rejected the same day.
- **Flying modes** (ship, UFO, wave) cannot be judged tap by tap, because single presses look optional. They are judged by the tightest gap instead.
- **The time limit is wall-clock time.** One verdict flipped from pass to unknown because the PC was busy. The limit went from 120 s to 900 s.

### 23 November: the first level made from a song

**Milestone M3.** The first generator was rule-based on purpose: a plan from the song's sections, simple obstacle templates placed so the tap lands on a beat, a ship corridor for the loud parts, then the simulator, then repair of anything that failed.

![The first level generated from a song](../frontend/public/notes/gd-levels/03-first-song-level.png)

*RAIZHELL, first version: 43 of 43 required taps on a beat, median offset 2.8 ms. Correct, and plain.*

Five songs came out playable and in time. One took 17 minutes to generate, nearly all of it the simulator searching ship sections.

Getting the song into the game took its own decision: a level file carries only a song ID, never audio, so the developer copies the song into the game's folder under an unused custom ID (D-008).

The developer's first verdict:

> "During the climax it does transition to the rocket"
>
> "The level is too simple and the spikes might have been random"

### 25 November: making it musical

**A silent failure first.** Smart App Control started blocking the simulator's library two days after it was built. The generator quietly fell back to the slow Python engine, one run took 2,790 seconds, and ship sections came back "unknown". Rebuilding the library fixed it at once. The generator now refuses to run without the fast core unless told otherwise.

**Is the audio offset right?** We built five copies of a level with the obstacles shifted by −60 to +60 ms and asked the developer to pick the one that felt on the beat, without saying which was which.

> "they all feel the same... the song has a constant beat so the bouncers seem to be at the same area at a regular pace."

A second round on a real song gave "B I guess, though they all feel the same" (B was the unshifted one). No correction was applied.

**Why "random"?** In version 1 only 19 of 43 taps (44%) fell on a hit the music actually has; the rest were on the plain beat grid. Version 2 placed obstacles on detected accents: 29 of 29.

> "it feels more musical, except that the first transition to the rocket was done at the start of the first buildup instead of the drop"

Version 3 added a rule to tell a build-up from a drop, which moved the first ship from 0:16.4 to 0:24.1.

> "yup, seems good"

M3 passed. One note was carried forward: on another song there were two stretches of 20.4 seconds with nothing to do.

**A warning from the data.** In the first dataset build, only 53 of 4,113 rated levels (1.3%) had gameplay that stays still. Nearly every rated level moves its blocks with triggers, which the simulator cannot follow.

### 26 November: the long day

Version 4 of the baseline filled the empty stretches overnight (20.4 s down to 3.9 s). Then the day tried, in order, to make the gameplay richer.

#### Attempt 1: learn the music from real levels (failed)

The dataset has song IDs but no audio. With the developer's approval we ran a capped pilot: 300 song lookups, 289 songs fetched slowly, analysed and deleted again, keeping only beat and onset features.

- **Bar:** how much more often do a level's objects sit on a musical onset than chance? At least 0.10.
- **Result:** median 0.007 for rated levels and 0.000 for older ones.
- **One odd finding:** objects match the music best about 80 ms *before* the player reaches them.

No more songs were downloaded. Sync would have to come from our own placement.

> "Richer gameplay, continue with M5"

#### Attempt 2: a library of real pieces (playable, but as sparse as before)

We wrote the pass marks down first: playable, in time, no long empty stretch, three times the variety, and closer to real levels in how many objects there are and how high they sit.

We cut short "chunks" out of real static levels at places where the player stands on flat floor: 5,750 distinct ones, 2,829 of them playable alone. Because these are other players' work, the first rule was to use only shapes that at least three different creators had built (234 pieces).

![The most common press patterns in the first library](../frontend/public/notes/gd-levels/04-library-pieces.png)

*The pieces at least three creators had built independently. Mostly single spikes.*

- Variety rose 4 to 16 times.
- **Density did not move:** 31.6 objects per 100 blocks against 31.9 for the baseline. Real levels have 382.

More varied, not more built.

#### Attempt 3: a small model that invents pieces (rejected on sight)

A 2-million-weight model trained for 11.5 minutes on a free GPU, on the library's chunks. 31.4% of what it wrote was playable (the real chunks: 49%).

![A level with pieces invented by the model](../frontend/public/notes/gd-levels/05-model-invented-pieces.png)

*Playable, 40 of 40 taps in time, and rejected: floating blocks and spikes in mid-air.*

The developer's review, shortened in the notes:

> "far too many unconventional structures and geometric arrangements that do not resemble authentic Geometry Dash level design"
>
> "seemingly arbitrary blocks, floating platforms, elevated structures, and disconnected geometry that serve absolutely no purpose"

Two rules came out of it and still hold:

- **Fidelity before novelty.** "You are explicitly allowed to reproduce existing dataset structures and patterns".
- **Every object needs a purpose.** "If removing an object would have absolutely no impact on gameplay or intentional level design, it should generally not be generated."

#### Attempt 4: only pieces where every object matters (clean, and sparse again)

We built the test the rule describes: remove a group of objects, replay, and if presses, timing and landing do not change, the group goes. 697 of 1,377 real patterns carried such groups. The cut by columns had been taking bits of neighbouring structures along.

The level made from the cleaned library had 20.4 objects per 100 blocks. Tidy, and no fuller than the baseline.

#### Attempt 5: longer runs of one real level (denser, still not right)

> "Yes, allow stretches"

"Terrain mode" replays runs of consecutive real pieces at their real relative heights.

![Terrain mode](../frontend/public/notes/gd-levels/06-terrain-mode.png)

*Terrain mode: platforms instead of bare ground. 87.7 objects per 100 blocks, nearly three times the baseline.*

Density passed its bar for the first time. Three other measures failed, and the reason was in the data: 84% of pieces are followed by no height change, and only 235 of 1,655 usable runs have three or more different pieces.

#### A change of sources

Terrain mode had drawn on 45 real levels, 43 of them unrated.

> "you must use rated levels ... The dataset should not include anyone and everyone's levels, but actually verified and popular levels."
>
> "everything in Stereo Madness is fair game"

From here only levels with at least one star and 10,000 downloads are sources, and the difficulty bar is the first official level rather than our own "easy" band. A pilot showed the cost: what survives our filters in a rated level is its simplest part. The biggest reason a piece was dropped was a moving object (5,807 times).

#### The redesign, with decision points

By the afternoon it was clear that each restriction multiplied with the others, and loosening them one at a time had made the day feel circular. We wrote a new plan with fixed decision points: a model that writes whole sections of rated levels, with the simulator as the filter. **A failed decision point stops the plan.**

> "Approve, start step 1"

- **Step 1 (failed as asked):** run the simulator over whole rated levels. It reached a median of 10% of a level and stopped, in 194 of 240 levels, inside something we exclude anyway.
- **Step 1b (half passed):** simulate each section alone, starting at its own entry height. The simulator handled 84% of them. But redrawing sections on a half-block grid kept the required presses in only 38% to 47% of cases. Thin outline blocks vanished and gameplay got easier.
- **Step 1c (passed, narrowly):** keep real edges. Touching solids are merged into rectangles on a half-*unit* grid. 90.7% of sections keep their press count, against a bar of 90%.
- **Step 2 (our own measure was wrong):** we measured Stereo Madness with our timing check, and it failed its own level. 34 of its 77 taps measured under 45 ms, many at 17 ms, because the search lands on the very edge of a platform and presses for one tick. A new "comfortable" measure presses the way a person does: tightest tap 71 ms, median 392 ms. The limit became 70 ms.
- **Step 3:** start cutting every rated, popular level into sections: 45,711 levels, on four processor cores.

That evening the first training run was pushed to Kaggle.

### 27 November: waiting, and running out of memory

Nothing learned on this day came from a model.

- **The GPU queue.** The run sat queued all night. A second push did not replace the first; both held the only two session slots, and a third was refused. That week's allowance turned out to be 6 hours, not the 30 we had assumed.
- **Memory.** The PC had been up for a week. A Windows background service was holding 12.1 GB, and later a media player left looping a video to keep the PC awake held 35.8 GB. The section build lost about 140 levels to out-of-memory errors, and the coding agent itself crashed. We rebooted, wrote a small keep-awake script, and added a way to redo the lost levels.
- **A stopgap on the CPU.** At the developer's request a reduced run trained on Kaggle's CPU for 7.4 hours. Only 9 of its 48 samples were even well-formed, and none was a section that needs a press.

The developer looked at the pictures and judged them nowhere near real sections. We agreed on **one bounded retry** with a stop rule fixed in advance: at least 30% of samples beatable with fair timing and needing a press, at least 25% of those pressing where the song asks, and the developer's verdict on twelve pictures picked beforehand. Any miss would drop the learned generator.

Preparing the retry turned up a data fault: **one endless level, 759,352 blocks long, was about a quarter of the training data**, almost all of it empty sections. Empty layouts were dropped and each level capped at 200 sections.

### 28 November: the data finishes

The first run finally got a GPU after about 21.5 hours in the queue and trained in ten minutes. The retry was pushed and queued in turn.

Late that evening the section build finished, after about 205 core-hours:

| | |
|---|---|
| Levels cut | 45,647 |
| Sections | 2,127,276 |
| Eligible for our object set | 817,240 |
| Simulated | 209,294 (150,156 pass, 26,241 fail, 32,897 unknown) |
| Cube sections that need presses | 47,618, or 46 hours of play and 179,659 presses |

### 29 November: the model fails, copying begins

**The retry ran** after about 31 hours in the queue: two models of 6.6 million weights, 60 GPU-minutes each, 20.2 million training words.

| Stop rule | Bar | Result |
|---|---|---|
| Beatable with fair timing and needing a press | 30% | **11.5%** |
| Of those, pressing where asked | 25% | **9.1%** |

All 192 samples were well-formed and none was a copy. They were simply too busy (a median of 46 rectangles against 18 in real sections), and a model trained on half the data did just as well, so more data of the same kind was not what was missing. **The learned generator was dropped.**

> "Go ahead with the copying of level portions instead of generating them."
>
> "at important beats, u may structure presses to match them, but for those song areas which do not have important beats, they should still have something (a copied section from a level based on the data at its present), it should not be barebones."
>
> "mix and mash a lot such that no 2 sections are from the same level yet still being playable."

**Copy mode.** The section dataset we had built for training became the source. An index of 2,898 sections from 1,544 levels was built in three minutes. Sections are scored by how well their presses fit the song's important beats, moved to the player's height, and each stretch is checked by the simulator. A piece that breaks its stretch is banned and another is tried.

Six bars were fixed first: all five songs playable, aimed presses on the beat, enough important beats pressed, no long empty stretch, most of the song covered, and no source level used twice.

| Round | What changed | Result |
|---|---|---|
| c1 | First run | 3 of 5 playable; one empty stretch of 14.9 s |
| c2 | Copy only what is within 2.5 blocks of the played path. 42% of items were out of reach, such as a name written in spikes | 3 of 5; taps of 42 ms and 4 ms |
| c3 | Judge tap timing per stretch; join neighbouring cube segments | 4 of 5; one song ran out of retries |

The change in c3 altered a measure after seeing results. That is recorded as such: timing windows depend on the path the search finds, and the whole-level path differs from the stretch's own.

### 30 November: all bars pass, and then someone plays it

**c4** fixed a rule that had misfired on spike pits under platforms. All five songs were playable; two bars missed narrowly (245 of 248 presses on the beat, and an empty stretch 0.09 s too long). The developer reset them: "For C2 make it at least 80%, for C4 make it at most 4secs".

**Ship sections.** Until now only cube stretches were copied; ships flew through our own generated corridors.

> "why is the rocket portion just generic go up and go down to avoid the top and bottom blocks? Surely the levels copied have more depth to that"

Copying ship sections needed a faster search. A *narrower* search turned out to be the better one: 1,000 states with input allowed every fourth step passed 20 of 20 real ship sections in about 3 seconds each. The careful search, 4,000 states at every step, passed none of them in 10 seconds. **c5 passed all six bars**, about twice as fast.

> "Add all other modes"

**c6 and c7** added UFO, wave, ball and robot sections (spider was left out: 10 of its 12 sections need no press at all). c7 passed all six bars.

![A stretch of a copy-mode level, with the source level of each piece marked](../frontend/public/notes/gd-levels/07-copy-mode-stretch.png)

*The first 24 seconds of a copy-mode level: eleven pieces from eleven rated levels. Each blue line marks where a new source level starts, with its ID and stars.*

**Then the first playtest.** The developer died at 5 to 6% on every attempt.

> "The long rectangular block appears at the bottom after I land on the ground, so I die here after I jump over the jump pad."

It was a jump pad under hanging spikes. The simulator's path jumps *over* the pad; a person runs onto it. Every bar had passed. From the project notes: "The bars measure what the simulator can do in fair time; they do not measure whether a player can see what to do." Sections where the path jumps over a pad were removed (**c8**).

**The second playtest.**

> "in WERQ C7 I died at this platform, because I suddenly went through the ground I was standing on as if there was an invisible hole. Fix this"

Our rectangles were drawn as single blocks stretched up to 79 blocks wide. The simulator treats them as solid; the game did not. Rectangles became grids of ordinary blocks (**c9**). The cause inside the game is an assumption; the fix is not. A calibration level for exactly this had been built and never played, and the lesson was written down: an in-game check that is skipped costs more than it saves.

**The third playtest.**

> "why are there obstacles like in the image, so thin it's almost invisible? Isn't the level just sections taken from other levels? Why does it seem generated instead of a simple mix and match?"

29% of the solid blocks in that level were thinner than 6 units: outlines and slivers that read fine inside their original decoration and are invisible without it.

> "just do full copy"

**Full copy.** The exported level now holds the source levels' own objects, decoration and colours. The plain rectangle version is still what the simulator checks; the export is then replayed, and if the checked presses die on it, the simulator looks for another way through. One song's level went to 9,460 objects, 5,365 of them decoration, in 39 colours.

![A copied level drawn with the game's own sprites](../frontend/public/notes/gd-levels/10-copied-level.jpg)

*A 30-second copied level built from nine rated levels, drawn with the game's sprites and read row by row.*

**The web tab** was built the same day inside SONORA: difficulty, a checklist of modes, how busy, how many variations, and three kinds of decoration (copied, bare, designed).

**Our own decoration, twice.** For the "designed" option a language model picks a design from the song's moods: a kit, colours, motifs, amounts. It answers in a small fixed format and never names an object, a key or a position; code does the placing, and may only add decoration objects and colour triggers.

![Decoration, first version](../frontend/public/notes/gd-levels/08-decoration-d1.jpg)

*Decoration d1 at the game's size. Dark fills on a dark background.*

> "idk theres no colour and the deco isnt really pleasing to the eye"

The model had done what it was asked: the background was `#080b19` and the block fill `#090d1c`. We looked at 400 rated levels and wrote a colour rule from them: contrast between blocks and background of at least 3, one of the two vivid, hues at least 25 degrees apart.

![Decoration, second version, as rendered](../frontend/public/notes/gd-levels/09-decoration-d2.jpg)

*Decoration d2 as our renderer draws it. In the game it was black.*

> "played it, is it supposed to be all black instead of red, orange, yellow the other bright colors etc.?"

The design file has vivid colours. The game showed none of them. The cause is unknown; something we write into colour or pulse triggers does not act in play the way the renderer assumes. The developer set decoration aside:

> "carry on building the site, prioritising the 'copied decorations' option over the bare and bare with new decorations options. We can modify the latter later"

**The site, second pass.** Copied became the first and default choice. A result shows the level as the game draws it, a strip of the song showing each copied piece, and a table of the source levels by name, ID and stars. Levels are kept across reloads and restarts. Two short levels were made through the page and passed the simulator.

![The result panel of the web tab](../frontend/public/notes/gd-levels/11-web-tab.jpg)

*The result of a copied level in the tab: the picture, how it was checked, and where each piece comes from.*

### 1 December: writing it down

The site was run locally, this document was written, and the build notes were added to the site. The public site gets the notes. The level generator itself runs only where gd-maker and its data are installed, and the copied option is refused on a public server.

---

## 5. Every decision, in order

| # | Date | Decision | Why |
|---|---|---|---|
| D-001 | 22 Nov | Train on free Kaggle sessions; keep local code on NumPy | No graphics card, and PyTorch is blocked on the PC |
| D-002 | 22 Nov | Target the game version the developer plays; treat the older simulator physics as provisional | No physics changes are listed between the versions; check mechanics in the game as they are used |
| D-003 | 22 Nov | Export through the game's own import | The other routes need mods that do not run on the current version |
| D-004 | 22 Nov | Add a finer onset step in gd-maker instead of changing SONORA | Beats within 20 ms rose from 61% to 98% |
| D-005 | 22 Nov | Wrap the existing simulator; three verdicts; replay every pass | 182 of 202 tests pass; a "pass" had found shortcuts around portals |
| D-006 | 22 Nov | Reuse the codec and object tables | MIT licence, and they round-trip real levels |
| D-007 | 22 Nov | Do not reuse the tokenizer | Built around decoration and triggers |
| D-008 | 22 Nov | Song as a local file under an unused custom ID | The only route that works without mods |
| D-009 | 22 Nov | Rules place, search chooses, the simulator validates; any model must beat that baseline | The end-to-end model we looked at gave sparse levels |
| D-010 | 22 Nov | "Playable" needs every tap at 100 ms or more | The first test level passed the simulator and could not be played |
| D-011 | 22 Nov | Judge flying modes by their tightest gap | Per-tap timing cannot judge them |
| D-012 | 23 Nov | "In time" means every tap window contains its beat, median offset within 50 ms | A stated tolerance was needed |
| D-013 | 25–26 Nov | Pilot on 300 songs, then stop | Lift 0.007 against a bar of 0.10 |
| D-014 | 26 Nov | Only shapes at least three creators built | Avoid surfacing one person's work. Replaced the same day by the fidelity and purpose rules |
| D-015 | 26 Nov | Allow longer stretches of one real level | Single pieces left levels as sparse as the baseline |
| D-016 | 26 Nov | Only rated, popular levels as sources; judge against Stereo Madness | Unrated sources gave gameplay simpler than the first official level |
| D-017 | 26 Nov | Measure timing the way a person presses; limit 70 ms | The old measure failed Stereo Madness on its own level |
| D-018 | 29 Nov | Copy real sections instead of generating them | The learned generator missed its stop rule |
| D-019 | 30 Nov | Build the web part as a tab in SONORA that starts gd-maker as a separate process | A model writing level objects directly would invent IDs and keys |
| D-020 | 30 Nov | New decoration must have colour, by a measured rule | The first version was rejected in the game |
| D-021 | 30 Nov | The site puts copied decoration first, with credits, and keeps it off public servers | The designed decoration came out black; copied pieces are other creators' work |

---

## 6. Every failed attempt, in one table

| Date | Attempt | What we expected | What happened | What it changed |
|---|---|---|---|---|
| 22 Nov | The dataset named in the brief | A ready dataset | It does not exist | Found another by search |
| 22 Nov | Trusting the simulator's "pass" | Pass means playable | 12 ms and 21 ms taps; shortcuts around portals | Human timing limits; route replay |
| 22 Nov | Coarse input grid as a timing check | Rough input shows fair timing | Passed a 46 ms triple spike | Dropped; measure windows directly |
| 22 Nov | Default search size | Reliable fails | Passable levels reported as failing | Larger search; "unknown" verdict |
| 23 Nov | Obstacles on the beat grid | Feels musical | "the spikes might have been random" (44% on real hits) | Place on detected accents |
| 25 Nov | Ship at the first loud section | Ship at the drop | Ship started at the build-up | A rule to tell build-up from drop |
| 25 Nov | Rated levels as simulator material | Plenty of static levels | 1.3% are static | Work per section, track moved objects |
| 26 Nov | Learn sync from level and song pairs | Objects sit on onsets | Lift 0.007 (bar 0.10) | Sync comes from placement |
| 26 Nov | Library of real pieces | Richer levels | Variety up, density unchanged | Look at longer structures |
| 26 Nov | Model that invents pieces | New, valid shapes | 31% playable; rejected as random geometry | Fidelity and purpose rules |
| 26 Nov | Purpose-filtered pieces | Clean and full | Clean and sparse | Allow runs of pieces |
| 26 Nov | Terrain from real runs | Looks built | Denser, but 84% of real runs are flat | Rated sources; redesign |
| 26 Nov | Simulating whole rated levels | Labels for every section | Reaches 10% of a level | Simulate section by section |
| 26 Nov | Half-block grid drawing | A simple model input | Presses kept in 38–47% | Rectangles with real edges |
| 26 Nov | Our timing measure on Stereo Madness | It passes its own band | 34 of 77 taps "under 45 ms" | The comfortable measure |
| 27 Nov | Reduced CPU training run | A first look at samples | 9 of 48 well-formed, none usable | One bounded retry |
| 27 Nov | A looping video to keep the PC awake | Harmless | 35.8 GB of memory | A small keep-awake script |
| 29 Nov | The learned section generator | 30% usable sections | 11.5% | Dropped; copy mode |
| 29 Nov | Copying whole sections as they are | Clean gameplay | 42% of items are out of the player's reach | Copy only near the path |
| 30 Nov | A careful, wide search for ship sections | The most reliable | 0 of 20 in 10 s (narrow: 20 of 20) | Narrow search first |
| 30 Nov | Six passed bars | A playable level | Died at 6% at a hidden trap | A rule from each playtest |
| 30 Nov | One stretched block per rectangle | Solid floors | Fell through the floor in the game | Grids of ordinary blocks |
| 30 Nov | Gameplay objects only, no decoration | A clean copy | "so thin it's almost invisible" | Full copy |
| 30 Nov | Decoration d1 | A designed look | "theres no colour" | A colour rule |
| 30 Nov | Decoration d2 | Vivid colour | All black in the game | Set aside; copied first |

---

## 7. What we learned

1. **A physics pass is not a playable level, and a playable level is not a readable one.** Each time, the gap was found by a person in the first minute.
2. **Write the pass mark down first.** Again and again an experiment was stopped by a bar set before its result was known. The alternative on 26 November was a circle of loosened rules.
3. **Check the measure on a known answer.** Our timing check failed the game's first level. The measure was wrong, not the level.
4. **Look at the data before trusting counts.** One level was a quarter of a training set. Three quarters of real objects are decoration. Two thirds of the "pieces" we cut carried objects that do nothing.
5. **A picture from a renderer is not the game.** It showed stretched blocks as solid and a black level as vivid.
6. **The small in-game test you skip is the one that bites.** The calibration level existed before the levels that fell through the floor.
7. **A narrow search can beat a careful one.** Fewer states and coarser input found ship paths the wide search never reached in time.
8. **Real levels follow the music loosely.** Sync is something to place, not something to learn from them.
9. **Reuse first.** The codec, the simulator and the dataset were other people's work, and so, in the end, was the gameplay. That is why every result lists its sources.
10. **A model's answer is data.** The decoration designer may choose among options; it never writes level objects.
11. **The free tier is paid for in waiting.** About 52 hours in a GPU queue for about 70 minutes of training that mattered.

---

## 8. What is still unproven

- **Nobody has played a level made through the web tab,** and nobody has played a full-copy level to the end.
- **Whether a copied level looks in play like its picture.** The picture comes from the same renderer that was wrong about our own decoration.
- **Why decoration d2 is black.** Not investigated yet; the tests to run first are written down.
- **The calibration level** for stretched blocks and ground spikes has never been played.
- **Object classes in the other game modes** (ship, UFO, wave, ball, robot) include many that were never checked in the game. Each level's report lists the ones it uses.
- **Simulator against game physics** has only been checked on a handful of objects.
- **Difficulty settings** on the tab are first values; no playtest has judged them.
- **A whole song through the tab** has not been run since the last changes; only 30-second levels.
- **Public hosting of the generator.** Copied levels cannot be offered on a public server, and the generator needs the dataset and a simulator build on the machine. What a public site may offer is undecided.

---

## 9. Glossary

| Term | Meaning |
|---|---|
| **Cube, ship, ball, UFO, wave, robot, spider** | The game's modes. A portal switches between them |
| **Rated level** | A level the game's moderators gave stars, from 1 (auto) to 10 (demon) |
| **Stereo Madness** | The game's first official level; our bar for "a beginner can play this" |
| **Simulator** | A program that steps the game's physics and searches for inputs that survive the level |
| **Timing window** | How long a tap can be early or late and still work |
| **Section** | A stretch of a level between two mode or speed changes |
| **Piece** | A section, or part of one, pasted into a new level |
| **Band** | A set of limits a level must meet to be called playable at some difficulty |
| **Bar, stop rule** | A pass mark written down before the experiment |
| **Lift** | How much more often something happens than chance would give |
| **Full copy** | Exporting the source levels' own objects and colours, not just redrawn gameplay |
| **Deep analysis** | SONORA's slower mode, the only one that returns sections and events |

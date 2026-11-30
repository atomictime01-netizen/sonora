import type { Note } from "./types";

// The short, illustrated version of docs/GD_LEVEL_GENERATOR_TIMELINE.md. Numbers and quotes come from
// the gd-maker project's research log and playtest notes; change them there first.

const IMG = "/notes/gd-levels";

export const GD_LEVELS: Note = {
  slug: "geometry-dash-levels",
  title: "Ten days, ten dead ends: teaching a song to build a Geometry Dash level",
  summary:
    "How the Geometry Dash level tab was made: a rule-based start, a model that failed its own pass mark, and why the version that works copies real levels and names them.",
  date: "2026-12-01",
  minutes: 14,
  intro: [
    "The “Geometry Dash level” tab takes a track SONORA has analysed and makes a level file the game can import, with jumps on the beats and a ship at the drop. It took ten days, one developer working with an AI coding agent, and a laptop with no graphics card.",
    "Most of what we tried did not work. This is the record of those attempts in order, with the numbers that ended each one, because the failures taught more than the version that shipped.",
  ],
  chapters: [
    {
      id: "simulator",
      title: "A physics pass is not a playable level",
      when: "22 November",
      blocks: [
        {
          kind: "p",
          text: "Day one was reading, not building. We reused an open-source level codec and physics simulator (gd-levelgen, MIT licence) and found a public dataset of 344,220 levels. The dataset we had first been pointed to did not exist.",
        },
        {
          kind: "p",
          text: "The simulator steps the game's physics 240 times a second and searches for button presses that survive the level. We wrote a small test level by hand, the simulator found a way through, and the game imported the file.",
        },
        {
          kind: "figure",
          figure: {
            src: `${IMG}/01-m1-test-level.png`,
            alt: "A hand-made test level with five game modes and the simulator's path drawn through it",
            caption: "The hand-made test level, second version, with the simulator's path drawn in. The first version looked much the same.",
            width: 1600,
            height: 366,
            wide: true,
          },
        },
        { kind: "quote", text: "downright impossible", by: "The developer, after playing the first version" },
        {
          kind: "p",
          text: "The simulator was right that a path existed. Two of its presses had to land within **12 ms** and **21 ms**. The search works to 4.2 ms and will happily use a frame-perfect trick. The cause was ordinary level design: four spikes straight after a jump pad.",
        },
        {
          kind: "result",
          outcome: "failed",
          text: "Simulator pass as the definition of playable. From here a level must also give every required press a window a person can hit: 100 ms at first, later 70 ms.",
        },
        {
          kind: "figure",
          figure: {
            src: `${IMG}/02-triple-spike.png`,
            alt: "A short test level with a triple spike",
            caption: "One of eight small levels the developer played to check the checker. A triple spike on the normal grid leaves 46 ms; a quadruple is impossible.",
            width: 693,
            height: 176,
          },
        },
        {
          kind: "p",
          text: "Two more things from that day stayed true to the end. The simulator's “pass” only means alive at the finish: in our probes a ship flew over the portal meant to end its section, and a cube fell into the sky and still passed, so every pass is replayed and its route checked. And a search that runs out of time is reported as **unknown**, never as a fail.",
        },
      ],
    },
    {
      id: "musical",
      title: "On the beat is not the same as musical",
      when: "23 to 25 November",
      blocks: [
        {
          kind: "p",
          text: "The first generator was rule-based on purpose. A plan from the song's sections, simple obstacles placed so the press lands on a beat, a ship corridor for the loud parts, then the simulator, then repair of whatever failed.",
        },
        {
          kind: "figure",
          figure: {
            src: `${IMG}/03-first-song-level.png`,
            alt: "The first level generated from a song: single spikes on flat ground and two ship corridors",
            caption: "The first level made from a song. 43 of 43 required presses on a beat, 2.8 ms median offset. Correct, and plain.",
            width: 1600,
            height: 222,
            wide: true,
          },
        },
        { kind: "quote", text: "The level is too simple and the spikes might have been random", by: "First playtest" },
        {
          kind: "p",
          text: "“Random” had a measurable cause. Only 19 of 43 presses (44%) fell on a hit the music actually has; the rest sat on the plain beat grid. Placing obstacles on detected accents brought that to 29 of 29, and a rule to tell a build-up from a drop moved the first ship section from 0:16 to 0:24.",
        },
        { kind: "quote", text: "yup, seems good", by: "Third version" },
        {
          kind: "p",
          text: "We also built five copies of one level with the obstacles shifted between −60 and +60 ms and asked which felt on the beat, without saying which was which. The answer was “they all feel the same”. No correction was applied, and we stopped worrying about single milliseconds.",
        },
        { kind: "result", outcome: "passed", text: "A level that is playable and in time. It became the baseline every later idea had to beat." },
      ],
    },
    {
      id: "pairs",
      title: "Real levels follow their songs only loosely",
      when: "26 November",
      blocks: [
        {
          kind: "p",
          text: "The obvious next step was to learn music sync from real levels and their songs. The dataset has song IDs but no audio, so we ran a capped pilot: 289 songs, fetched slowly, analysed, and deleted again.",
        },
        {
          kind: "p",
          text: "The pass mark was written down first. How much more often do a level's objects sit on a musical onset than chance would give? At least 0.10.",
        },
        {
          kind: "result",
          outcome: "failed",
          text: "Median 0.007 for rated levels, 0.000 for older ones. No more songs were downloaded. Sync comes from our own placement, not from the data.",
        },
        {
          kind: "p",
          text: "One finding survived: in real levels, orbs, pads and portals match the music best about 80 ms before the player reaches them. Where an object sits is not when it is pressed.",
        },
      ],
    },
    {
      id: "four-ways",
      title: "Four ways to not look like a real level",
      when: "26 November, the long day",
      blocks: [
        {
          kind: "p",
          text: "The baseline had 31.9 objects per 100 blocks. Real levels have 382. All of the next four attempts were playable and in time. None of them looked built by a person.",
        },
        {
          kind: "p",
          text: "**A library of real pieces.** We cut short pieces out of real levels at spots where the player stands on flat floor, and kept the shapes at least three different creators had built.",
        },
        {
          kind: "figure",
          figure: {
            src: `${IMG}/04-library-pieces.png`,
            alt: "A strip of the most common pieces in the first library, mostly single spikes",
            caption: "What three or more creators agree on is mostly a single spike.",
            width: 1600,
            height: 330,
            wide: true,
          },
        },
        { kind: "result", outcome: "failed", text: "Variety rose 4 to 16 times. Density went from 31.9 to 31.6. More varied, not more built." },
        {
          kind: "p",
          text: "**A small model that invents pieces.** Two million weights, eleven minutes on a free GPU. 31% of what it wrote was playable.",
        },
        {
          kind: "figure",
          figure: {
            src: `${IMG}/05-model-invented-pieces.png`,
            alt: "A level with model-invented pieces: floating blocks and spikes in mid-air",
            caption: "Playable, 40 of 40 presses in time, and rejected on sight.",
            width: 1600,
            height: 222,
            wide: true,
          },
        },
        {
          kind: "quote",
          text: "seemingly arbitrary blocks, floating platforms, elevated structures, and disconnected geometry that serve absolutely no purpose",
          by: "The developer's review",
        },
        {
          kind: "p",
          text: "Two rules came out of that review and still hold. **Fidelity before novelty:** reproducing real structures is allowed, inventing shapes is not. **Every object needs a purpose:** remove a group of objects, replay, and if nothing about the presses changes, the group goes.",
        },
        {
          kind: "p",
          text: "**Only pieces where everything matters.** Applying that test to our own library was humbling: 697 of 1,377 pieces carried objects that do nothing. Cutting by columns had taken bits of neighbouring structures along.",
        },
        { kind: "result", outcome: "failed", text: "Clean, and at 20.4 objects per 100 blocks no fuller than the baseline." },
        { kind: "p", text: "**Longer runs of one real level,** replayed at their real heights." },
        {
          kind: "figure",
          figure: {
            src: `${IMG}/06-terrain-mode.png`,
            alt: "Terrain mode: platforms and steps instead of bare ground",
            caption: "Terrain mode. 87.7 objects per 100 blocks, nearly three times the baseline.",
            width: 1600,
            height: 222,
            wide: true,
          },
        },
        {
          kind: "result",
          outcome: "partly",
          text: "Density passed for the first time; three other measures failed. The reason was in the data: 84% of real pieces are followed by no height change.",
        },
        {
          kind: "p",
          text: "By the afternoon each restriction was multiplying with the others, and loosening them one at a time had made the day circular. We stopped and wrote a plan with fixed decision points, where a failed point ends the plan.",
        },
      ],
    },
    {
      id: "ruler",
      title: "Check the ruler on something you know",
      when: "26 November",
      blocks: [
        {
          kind: "p",
          text: "The developer set a new bar that day: only rated, popular levels as sources, and “everything in Stereo Madness is fair game”. So we measured Stereo Madness, the game's first level, with our own timing check.",
        },
        {
          kind: "p",
          text: "It failed. 34 of its 77 presses measured under 45 ms, many at 17 ms. The level was fine; the ruler was wrong. The search lands on the very edge of a platform and presses for one tick, which makes every jump in a chain look frame-perfect.",
        },
        {
          kind: "result",
          outcome: "passed",
          text: "A “comfortable” measure that presses the way a person does: the tightest press in Stereo Madness is 71 ms, the median 392 ms. The limit became 70 ms.",
        },
        {
          kind: "p",
          text: "The same hour produced the representation everything later used. Redrawing levels on a half-block grid kept the required presses in only 38 to 47% of sections, because thin outline blocks vanish. Merging touching blocks into rectangles with their real edges kept 90.7%, against a pass mark of 90.",
        },
      ],
    },
    {
      id: "model",
      title: "Fifty-two hours in a queue for seventy minutes of training",
      when: "26 to 29 November",
      blocks: [
        {
          kind: "p",
          text: "The plan was a model that writes whole sections of rated levels, told the mode, the speed, the difficulty and where the song wants presses, with the simulator as the filter. The data took two days to cut: 45,647 levels, 2.1 million sections, about 205 core-hours on four cores.",
        },
        {
          kind: "list",
          items: [
            "**The GPU queue.** Two runs waited about 21 and 31 hours for a free session. A second push does not replace a queued one; both held the only two slots.",
            "**Memory.** A Windows service was holding 12 GB after a week of uptime, and a video left looping to keep the laptop awake held 36 GB. The build lost about 140 levels before we noticed.",
            "**The data.** One endless level, 759,352 blocks long, was about a quarter of the training set, nearly all of it empty sections.",
          ],
        },
        {
          kind: "p",
          text: "A first reduced run produced samples the developer judged nowhere near real sections. We agreed on one retry with a stop rule fixed in advance.",
        },
        {
          kind: "table",
          head: ["Stop rule", "Pass mark", "Result", ""],
          rows: [
            ["Sections that are beatable with fair timing and need a press", "30%", "11.5%", "failed"],
            ["Of those, pressing where the song asked", "25%", "9.1%", "failed"],
          ],
          outcomeColumn: 3,
        },
        {
          kind: "p",
          text: "All 192 samples were well-formed and none was a copy. They were just too busy, and a model trained on half the data did equally well, so more of the same data was not the missing piece.",
        },
        { kind: "result", outcome: "failed", text: "The learned generator was dropped the same morning." },
      ],
    },
    {
      id: "copying",
      title: "Copying, in seven rounds",
      when: "29 and 30 November",
      blocks: [
        { kind: "quote", text: "Go ahead with the copying of level portions instead of generating them.", by: "The developer" },
        { kind: "quote", text: "mix and mash a lot such that no 2 sections are from the same level yet still being playable." },
        {
          kind: "p",
          text: "The data we had built for training became the source. Sections of rated levels are scored by how well their presses fit the song's important beats, moved to the player's height, and pasted back to back, never two from the same level. Each stretch is checked by the simulator; a piece that breaks it is banned and another is tried.",
        },
        {
          kind: "figure",
          figure: {
            src: `${IMG}/07-copy-mode-stretch.png`,
            alt: "The first 24 seconds of a copy-mode level, with vertical lines marking where each source level starts",
            caption: "The first 24 seconds of one level: eleven pieces from eleven rated levels. Each blue line starts a new source, labelled with its level ID and stars.",
            width: 1600,
            height: 525,
            wide: true,
          },
        },
        {
          kind: "table",
          head: ["Round", "What changed", "Songs playable"],
          rows: [
            ["1", "First run. One empty stretch of 14.9 s", "3 of 5"],
            ["2", "Copy only what is near the played path: 42% of items were out of reach, such as a name written in spikes", "3 of 5"],
            ["3", "Judge timing per stretch; join neighbouring segments", "4 of 5"],
            ["4", "A spike-pit rule that misfired is fixed", "5 of 5"],
            ["5", "Real ship sections instead of our own corridors", "5 of 5, all six pass marks"],
            ["6–7", "UFO, wave, ball and robot sections; the mode order follows the song", "5 of 5, all six pass marks"],
          ],
        },
        {
          kind: "p",
          text: "Round 5 held a surprise about search. For ship sections, 1,000 states with input every fourth step passed 20 of 20 real sections in about three seconds each. The careful version, 4,000 states at every step, passed none in ten seconds. Narrow and fast reached the end; wide and thorough ran out of time.",
        },
      ],
    },
    {
      id: "playtest",
      title: "All pass marks met. Died at 6%.",
      when: "30 November",
      blocks: [
        { kind: "p", text: "Then a person played it. Three reports came back in one day." },
        {
          kind: "quote",
          text: "The long rectangular block appears at the bottom after I land on the ground, so I die here after I jump over the jump pad.",
        },
        {
          kind: "p",
          text: "A jump pad under hanging spikes. The simulator's path jumps over the pad; a person runs onto it. Nothing we measured could see that, because the pass marks measure what the simulator can do in fair time, not whether a player can see what to do. Sections like it were removed.",
        },
        { kind: "quote", text: "I suddenly went through the ground I was standing on as if there was an invisible hole." },
        {
          kind: "p",
          text: "Our rectangles were drawn as one block stretched up to 79 blocks wide. The simulator calls that solid. The game let the player fall through. Rectangles became grids of ordinary blocks. A calibration level for exactly this had been built days earlier and never played.",
        },
        {
          kind: "quote",
          text: "why are there obstacles like in the image, so thin it's almost invisible? Isn't the level just sections taken from other levels? Why does it seem generated instead of a simple mix and match?",
        },
        {
          kind: "p",
          text: "29% of the solid blocks were thinner than a fifth of a block: outlines that read fine inside their original decoration and vanish without it. The answer was two words, “just do full copy”. The exported level now carries the source levels' own objects, decoration and colours. The plain version is still what the simulator checks.",
        },
        {
          kind: "figure",
          figure: {
            src: `${IMG}/10-copied-level.jpg`,
            alt: "A copied level drawn with the game's sprites in four rows, each in the colours of a different source level",
            caption: "A 30-second copied level built from nine rated levels, drawn with the game's own sprites and read row by row.",
            width: 1200,
            height: 840,
          },
        },
      ],
    },
    {
      id: "decoration",
      title: "The picture was vivid. The game was black.",
      when: "30 November",
      blocks: [
        {
          kind: "p",
          text: "For levels without copied decoration we wanted a design made from the song's moods. A language model picks it: a kit, colours, motifs, amounts. It answers in a small fixed format and never names an object or a position; code does the placing and may only add decoration and colour changes. A model's answer is data to check, not instructions to follow.",
        },
        {
          kind: "pair",
          figures: [
            {
              src: `${IMG}/08-decoration-d1.jpg`,
              alt: "First decoration: dark blocks with faint blue outlines on a near-black background",
              caption: "First version. Background #080b19, block fill #090d1c.",
              width: 1140,
              height: 840,
            },
            {
              src: `${IMG}/09-decoration-d2.jpg`,
              alt: "Second decoration as rendered: violet and teal blocks on deep blue",
              caption: "Second version, as our renderer draws it.",
              width: 1140,
              height: 840,
            },
          ],
        },
        { kind: "quote", text: "idk theres no colour and the deco isnt really pleasing to the eye", by: "On the first version" },
        {
          kind: "p",
          text: "The model had done what it was asked. So we measured 400 rated levels and wrote a colour rule from them: contrast of at least 3 between blocks and background, one of the two vivid, hues at least 25 degrees apart.",
        },
        {
          kind: "quote",
          text: "played it, is it supposed to be all black instead of red, orange, yellow the other bright colors etc.?",
          by: "On the second version",
        },
        {
          kind: "result",
          outcome: "open",
          text: "The design file holds vivid colours and the game shows none. The cause is not known yet. A picture from a renderer is not the game.",
        },
        { kind: "p", text: "The developer set the designed option aside, and the tab was finished around the path that works." },
      ],
    },
    {
      id: "tab",
      title: "What the tab does now",
      when: "30 November and 1 December",
      blocks: [
        {
          kind: "figure",
          figure: {
            src: `${IMG}/11-web-tab.jpg`,
            alt: "The result panel: the level's picture, a strip of the song divided into copied pieces, and a table of source levels",
            caption: "A copied result: the picture, how it was checked, and where each piece comes from.",
            width: 562,
            height: 540,
          },
        },
        {
          kind: "list",
          items: [
            "**Copied decoration is the default.** The result names every source level by name, ID and stars. The dataset holds no creator names.",
            "**It says how the file was checked:** whether the validated presses also work on the decorated version, or the simulator had to find another way through.",
            "**It stays on your own machine.** The pieces are other creators' work, so the copied option is refused on a public server and the page says the level is not for upload.",
            "**The site and the generator share only a command line and a folder of files.** Neither imports the other's code.",
          ],
        },
        {
          kind: "p",
          text: "The generator needs its section library and a simulator build beside SONORA, and a level takes minutes of processor time, so it runs only where both are installed.",
        },
      ],
    },
    {
      id: "scoreboard",
      title: "The scoreboard",
      blocks: [
        {
          kind: "table",
          head: ["Attempt", "Held to", "Came to", ""],
          rows: [
            ["Simulator pass means playable", "A person can finish it", "12 ms and 21 ms presses", "failed"],
            ["Coarse input grid as a timing check", "Rejects unfair jumps", "Passed a 46 ms triple spike", "failed"],
            ["Rule-based baseline", "Playable, in time, played by a person", "5 of 5 songs; “seems good”", "passed"],
            ["Learn sync from level and song pairs", "Lift of 0.10", "0.007", "failed"],
            ["Library of real pieces", "Closer to real density (382)", "31.6, baseline 31.9", "failed"],
            ["Model that invents pieces", "The developer's eye", "Rejected as random geometry", "failed"],
            ["Purpose-filtered pieces", "Closer to real density", "20.4", "failed"],
            ["Terrain from real runs", "Six measures", "Three passed", "partly"],
            ["Whole-level simulation of rated levels", "Labels for every section", "Reaches 10% of a level", "failed"],
            ["Half-block grid drawing", "90% keep their presses", "38 to 47%", "failed"],
            ["Rectangles with real edges", "90% keep their presses", "90.7%", "passed"],
            ["Learned section generator", "30% usable", "11.5%", "failed"],
            ["Copy mode", "Six pass marks on five songs", "All six", "passed"],
            ["Copy mode in the game", "A person can play it", "Three faults in three playtests, each fixed; not yet finished by anyone", "open"],
            ["Designed decoration, first version", "The developer's eye", "“no colour”", "failed"],
            ["Designed decoration, second version", "Colour in the game", "All black, cause unknown", "open"],
          ],
          outcomeColumn: 3,
        },
      ],
    },
    {
      id: "lessons",
      title: "What we would tell ourselves on day one",
      blocks: [
        {
          kind: "list",
          items: [
            "**Passing physics, being fair and being readable are three different tests.** Each gap was found by a person inside a minute.",
            "**Write the pass mark down before the run.** The day we did not was the day that went in circles.",
            "**Check a new measure on something whose answer you know.** Ours failed the game's first level.",
            "**Look inside the data.** One level was a quarter of a training set. Three quarters of real objects are decoration.",
            "**A rendered picture is not the game.** It showed stretched blocks as solid and a black level as vivid.",
            "**The small in-game test you skip is the one that costs a day.**",
            "**Reuse first, and say so.** The codec, the simulator, the dataset and in the end the gameplay are other people's work. That is why every result lists its sources.",
          ],
        },
      ],
    },
    {
      id: "open",
      title: "Still unproven",
      blocks: [
        {
          kind: "list",
          items: [
            "Nobody has finished a full-copy level in the game, and nobody has played one made through the tab.",
            "Whether a copied level looks in play like its picture.",
            "Why the second decoration is black.",
            "Many object types in ship, UFO, wave, ball and robot sections were never checked in the game. Each level's report lists the ones it uses.",
            "What a public site may offer, since copied levels cannot be one of the options.",
          ],
        },
      ],
    },
  ],
};

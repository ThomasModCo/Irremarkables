# Irremarkables

A third-person, open-world, **simulated-multiplayer** superhero betting game, playable as a PWA on desktop and mobile.

Pick a superpower, place your bet, and drop into a continuous lobby battle royale (think agar.io / slither.io, but 3D and third-person). Grow your total by eliminating other "players" and hoovering up idle tokens — and try to stay alive while the lobby hunts each other around you.

## The lobby

`src/menu.js`. The main menu is the hero you are about to play, alone in a studio, on film. The city, the other heroes and the coins are all put away (and paused) while the lobby is up, so nothing competes with who you are choosing.

- **The backdrop** is a blue comic-book panel drawn behind everything: bright behind the hero, deep at the corners, a slow sunburst and print dots toward the edges, always centred on what the shot is aimed at. The floor is a disc under the hero that breaks into dots before it reaches a horizon.
- **The hero** idles, and every few seconds shows what they do: the flyer lifts off and hovers, the speedster runs two laps in a blur, the pyro pours flame, the telekinetic floats a bin, the teleporter blinks away and back, x-ray sends out scanning pulses, the shapeshifter folds into the Road Rage car and back, the duplicator is suddenly three, the mesmerist's spiral opens on the floor, the screamer lets a beam of rings go, a clock face lands round the timekeeper and the colour drains out of the room, something beside the heavyweight falls upward, and the hydrant next to the animator gets up, jogs, throws a punch and sits back down. Between those: a fist pump, a bit of shadow-boxing.
- **The camera** cuts between slow cinematic moves (a low hero angle, a portrait, an orbit, over the shoulder, a crane, a tilt up from the boots), shuffled, alternating tight and wide. A power that needs room cuts to a shot that shows it.
- **Changing hero** (the arrows on screen, ← / →, a swipe, the roster strip, D-pad or right stick) swaps them in a burst of their colour, rising out of a landing, with a quick push-in. It never blocks, so you can flip through as fast as you press. Rare heroes outside the current rotation can be looked at but not played.
- **The page** only frames the scene: who they are on the left (name, a caption, their power and their finisher), the stake tiles and DROP IN on the right (under the thumb on a phone). The accent colour follows the hero; the stake and the button stay yellow so the money is always in the same place.
- **DROP IN** brings the city back in a flash with that hero standing in it, and the lens glides down onto their shoulder. It is a deliberate press, never "click anywhere": it places a real stake. Enter or Space on a keyboard; on a controller the highlight starts on it, so ✕ / A (or Options / Menu) drops in.

## How the game works

- **Simulated multiplayer** — the lobby is filled with named bots that roam, fight, fly, blink, and kill each other. A live leaderboard and kill feed keep the lobby feeling occupied. When a "player" dies, another one joins.
- **Rollerz Single Shot math** (`src/rollerz.js`) — every round's money runs on the Rollerz backend through the Rollerz SDK. You pick a stake from the amounts the session offers and DROP IN: the game calls `sdk.play(stake)` on the **Single Shot** engine, and the result's `totalWinAmount` (stake × the shot's multiple) is that round's prize. The balance, the stakes and the currency all come from the platform session; the game never draws or computes a payout itself.
- **Ragency director** (`src/rtp.js`) — the round then plays out freely while the director steers your on-screen total (kills + tokens) onto that predetermined prize: kills and tokens are worth more while you are behind schedule and less while you are well ahead, a survival bonus ticks the total up if you stop playing, and the last pickup lands exactly on the prize. The moment it does, a couple of ordinary-looking hunters close in and end your run, and the round is reported to Ragency and collected (the server pays the prize).
- **Streaming, regenerating world** — the map is generated in chunks around the player. Each chunk samples a slowly drifting biome field, so suburban neighbourhoods blend into metropolitan blocks (and back) at the edges as new terrain generates — always daytime, never a visible map swap.

## Superpowers

Flight, Super Speed, Invisibility, Telekinesis, Pyrokinesis (rare), Cryokinesis (rare), Teleportation, X-Ray Vision, Shapeshifting, Duplication, Hypnosis, Acoustikinesis, Chronokinesis, Gravitokinesis (rare), Animation. You can switch powers a limited number of times per game (3 by default).

Each power has two uses. The **power** button is the utility use (fly, sprint, vanish, lift one thing, a flame jet, a freezing wave, a blink, see through walls, hide as a prop, two copies; the five newer ones are in the second table). The **finisher** button is the fatal one, on its own longer cooldown (`src/supers.js`):

| Power | Finisher | What it does |
|---|---|---|
| Flight | Sky Slam | grabs whoever is in reach, carries them up 15 m, dives and slams them into the ground |
| Super Speed | Lightning Dash | a dash of up to 17 m straight through everyone in the lane |
| Telekinesis | Maelstrom | lifts every enemy and prop nearby into a vortex overhead, then flings it all outward |
| Pyrokinesis | Ring of Fire | a ring of flame races out 9.5 m from you |
| Cryokinesis | Glacier | spires of ice burst from the ground in an arc around you, impaling whoever stands there, and stay for 7.5 s as cover (they block movement and shots) |
| Duplication | The Mob | seven copies for 12 s; each picks its own enemy near the crowd, and falls in around you when there is nobody to fight. A copy takes two blows |
| Teleportation | Rift | tears a hole in space ahead of you that drags enemies in, then implodes |
| X-Ray Vision | Gamma Gaze | a 1.5 s eye beam down your line of sight (turn to sweep it) |
| Invisibility | Phantom Strike | vanish and cut down the nearest five, one after another, unseen |
| Shapeshifting | Road Rage | folds into a car in your hero's colours that you drive for 6 s with the usual stick or keys (it drifts through corners, bounces off walls, brakes and reverses on back). Anyone the bumper meets at speed goes over the hood; props in the way are flattened. Press the finisher again to climb out early |

The second wave (`src/powers2.js`, and `src/living.js` for Animation). These put enemies into states the ordinary bot brain doesn't have (turned, dazed, lofted, stopped, following a script), so the game asks `botOverride()` about every bot before it thinks for itself.

| Power | Power button | Finisher | What the finisher does |
|---|---|---|---|
| Hypnosis | **Turn an enemy**: the one in reach (or the nearest you face, out to 10 m) is yours for 10 s. It goes for whoever is after you first, hits harder than it did for itself, its kills are paid to you, and your own blows pass over it. When the trance ends it is dazed for a moment | Mass Hypnosis | everyone within 13 m is turned for 9 s, and frenzied: faster, and hitting much harder |
| Acoustikinesis | **Sonic beam**: 1.7 s of sound from the mouth, wherever you point it (turn to sweep it), 17 m long. It does no damage: whoever it touches is dazed for 3.6 s, rooted, guard down, and every blow on them is a counter | Banshee | a breath in, then a scream: kills within 6.5 m, dazes for 5 s out to 15 m, and breaks every pane of glass within 26 m |
| Chronokinesis | **Foresight**: time runs on without you for a second and the enemy goes through their next four moves at speed; a strip over their head lists them (SWING, GUARD, OPEN) with the answer under each (BLOCK, WAIT, STRIKE). Then it happens for real, on the clock. A guard you were shown turns your blow if you swing into it; the last move is always a mistake that leaves them open | Time Stop | 5 s in which nothing but you moves |
| Gravitokinesis (rare) | **Flip their gravity**: one enemy falls upward to about 8.5 m, hangs, and is dropped: 70 damage on landing, and dazed if they live | Sidewinder | for two seconds down is the way you are facing |
| Animation | **Wake a sidekick**: the nearest prop (or one conjured, on a bare street) gets up for 10 s. It runs to whoever is after you and wraps its arms round them: held, they can't swing and are open to your counter. It softens them up but never takes the kill | Street Party | every prop within 17 m wakes (at least four: more come up through the pavement on a quiet street) and mobs the enemies near you for 11 s |

- **Broken glass.** The tower facades are one tiling texture, so a broken window can't be painted into it. The facade shader (`glassPatch` in `src/world.js`) works out which window each pixel is in, whether a blast has reached it yet (the break travels outward with the sound), and draws that window's own break from a hash of the window: where it was hit, how many shards are left in the frame, how far the cracks run, whether a ring crack formed. Close to the scream the panes are blown out; further off they are only cracked; no two are alike, and they stay broken for the rest of the round. Parked cars get crazed panes over the cabin (one of six generated sheets, each face reading a different part of it), and glass comes down off every face that was looking at you.
- **Time Stop.** Bots are not updated; each has its own clock, at zero. Hitting one runs its clock for a moment, eased up and eased back down, so it reels, slides with the blow, and stops again where it ended up. An enemy you kill turns translucent and stays standing. When time starts again everyone's clock eases back to one and the dead all fall together, paid at that moment. Their swings already in the air, their shots and falling bodies wait too.
- **Sidewinder.** Enemies near you lift off the ground and accelerate the way you are facing until something stops them: a wall, a tower, a parked car. A hard landing kills, a soft one hurts. The dead are held to the wall they hit, lying on it as if it were the floor; bins, benches and hydrants slide the same way and break against it. The camera goes side-on and rolls so the fall runs downhill across the frame, the hero slides a few steps and braces on one hand, leaning into the new floor. Then gravity is put back and everything on the walls comes down at once.
- **Living props** are the ordinary prop meshes with limbs hung on them: rubber-hose legs in red sneakers, arms in white gloves, eyes with a scowl. The limbs are rigid pieces on pivots posed in code (a sprout with overshoot, an idle bounce, a run cycle, a punch, a grab, a flinch, a fold-away). Where they attach is measured on the mesh when it wakes, so a reshaped prop still gets them in the right place. Long props (cars, benches of that shape) get a pair of legs at each end and gallop. A living prop takes a few blows before it goes back to sleep; when its time is up it is furniture again, wherever it stopped.

## Hand-to-hand combat

`src/combat.js`. The aim is a fight that flows: fast, readable, forgiving of sloppy aim.

- **Combos**: an attack pressed during a swing is remembered and chained the moment the blow lands, so mashing gives a continuous string. Every third connecting blow is a heavier finisher.
- **Target assist**: an attack picks the enemy you are steering at (or facing), turns the hero onto them and slides in to striking distance, so blows connect without lining up by hand. Anyone right next to you counts from any side; someone behind you and out of arm's reach does not.
- **Weight**: a blow knocks the enemy back in a slide, staggers them out of their own attack, and freezes the frame for a few hundredths of a second.
- **Power in the fists**: flyers rise into their big punch and come down on it, pyro blows burst into flame (the finisher scorches everyone close), cryo blows chill and the finisher freezes, a telekinetic finisher shoves the crowd back, teleporters blink to their target instead of lunging, and so on.
- **Bodies fall**: anyone killed in the air drops under gravity, tumbling, and lands with dust; they slide and settle rather than hanging where they died.
- **Animation** (`src/anim.js`): every change of clip is a crossfade. Walk and run blend in step (the incoming stride starts on the same foot), a repeated move blends into a second copy of itself instead of snapping back to its first frame, and a strike settles out a little slower than it starts.

## Blocking and parrying

`src/block.js`. Two buttons for a fight: attack and block.

- **Hold block** and the guard comes up in about a tenth of a second: blows from the front are stopped, you move at a walk and square up to whoever is coming at you from in front. Blows from behind still land.
- **Parry**: press block just before a blow lands (a 0.2 s window). The attacker is thrown off balance and left wide open, and your next hits on them land as **COUNTER**s for 1.6x damage. Holding block early is only a block, and mashing doesn't work: after letting go, a fresh press needs a moment before it can parry again.
- **Getting through a guard**: the heavy third blow of a combo breaks it (GUARD BREAK, and they're open). Finishers, powers, thrown things and blasts ignore guards, an invisible attacker can't be blocked, and a teleporter blinks round behind a raised guard.
- **Bots play by the same rules.** They raise a guard when they see your swing coming, hold it while you press them and drop it to hit back. Each bot has its own skill: the tougher ones guard more often, and some leave it late enough to parry you, which leaves you stunned for half a second while they come straight back at you. They block each other too.
- **The round still ends on time.** The hunters who end a round never block, and their blows break through your guard.
- **Readable at a glance**: a guarding hero raises their fists and shows a curved shield of print dots in their power's colour, which flashes when it takes a blow (gold for a parry).
- **The pose** is procedural for now: the boxing high guard the jab clips start from, laid over the upper body while the legs keep walking (`src/anim.js`). Dedicated Mixamo block clips can replace it later.

## Things to use your powers on

`src/props.js`. Street props (bins, benches, hydrants, parked cars) take damage from blows and powers, break, and pay a few coins. A car explodes and takes anyone beside it; a broken hydrant sprays. Props thrown with telekinesis pay when they smash.

Some finds need a particular power:

| Find | Where | How to get it |
|---|---|---|
| Frozen hoard | coins locked in a block of ice | melt it with fire (the flame jet, Ring of Fire, an explosion, Gamma Gaze) |
| Burning wreck | a parked car on fire | put it out with ice (the freezing wave or Glacier) for a reward; break it instead and it explodes for half the usual coins |
| Rooftop hoard | a ring of coins on a downtown roof, marked by a gold beacon | fly up to it |
| Buried cache | invisible | turn on x-ray to see it, then walk over it |
| Vault | a steel safe on the street | too tough for fists and flame: it takes a finisher that hits the ground it stands on (Ring of Fire, Lightning Dash, Glacier, Rift, Gamma Gaze, the Road Rage car, Sky Slam), a fireball, a superhero landing, thrown cars or a giant |

All of these payouts go through the round director like kills and tokens do, so they only pace the on-screen total toward the prize the server already fixed.

## Collectibles

- **Pills** — Power Absorption (45%), Two Powers (30%), Extra Switch (25%)
- **Potions** — Enlarge (40%), Fireball (40%), Superhero Landing (20%)
- **Idle tokens** — low-value coins spawning constantly across the map

## Controls

| | Move | Turn | Attack | Block (hold) | Use power | Finisher | Switch power | Camera |
|---|---|---|---|---|---|---|---|---|
| **Mobile** | dynamic joystick (touch anywhere) | joystick | ATTACK button | shield button above ATTACK | power button (hold for telekinesis) | gold button above the power button | SWITCH button | second finger drag |
| **Desktop** | W / S | A / D | M | K (or right Shift) | Space (hold for telekinesis) | F (or E, N) | Tab | mouse drag |
| **Controller** | left stick (tilt to walk, push to run) | right stick | □ / X or R1 / RB | L1 / LB | R2 / RT or ✕ / A (hold for telekinesis) | ○ / B | △ / Y | right stick; L2 / LT or R3 snaps it behind you |

Any PlayStation or Xbox controller works over USB or Bluetooth in a current browser; press a button once so the browser notices it. Button names in the hints switch to match the controller. On the main menu the D-pad (left / right) or the right stick flips through the heroes, L1 / R1 (LB / RB) change the stake, the left stick moves the highlight (it starts on DROP IN), ✕ / A presses it and Options / Menu drops in from anywhere. On a keyboard: ← / → hero, ↑ / ↓ stake, Enter or Space to drop in. In the other menus, the D-pad or left stick moves, ✕ / A chooses and ○ / B goes back. Hits, landings and damage rumble the controller where the browser supports it.

Telekinesis is a channelled power: hold the power input to seize the nearest enemy or liftable prop (cars, benches, bins, hydrants), reel it in, and hurl it the way your hero is facing (steer while holding to aim). Release early and it drops on the spot.

## Development

```bash
npm install
npm run dev       # local dev server
npm run build     # generates PWA icons + font + production build in dist/
npm run preview   # serve the production build
npm run check     # verify dist/ contains only host-safe file types
npm run catalog   # re-render the asset catalog (see below)
```

## Rollerz platform (SDK + Ragency)

The game runs on the [Rollerz](https://rollerz.dev) platform. All of its round math comes from the Rollerz backend through the SDK; the client only plays rounds out.

**How a round works** (`src/rollerz.js` is the only file that talks to the platform):

1. **Boot.** `index.html` loads the SDK and then Ragency with `<script>` tags. The game calls `sdk.init({ engineId: SINGLE_SHOT })` and `sdk.openGame()`, then switches to the `ragency` preset (`CONFIG.ROLLERZ.PRESET`). The stakes, the balance and the currency format come from that session.
2. **Drop in.** `sdk.play(stake)` takes the stake and returns the round. Its `totalWinAmount` is the prize, and the director (`src/rtp.js`) plays the round out until the total on screen lands exactly on it.
3. **While playing.** Every change to the total goes to `ragency.updateWin` as the money shown and its multiple of the stake.
4. **Run over.** `ragency.reportResult`, `sdk.log.score`, then `sdk.collect(roundId)`, which is when the server pays. If collect fails, the results screen offers a retry, which is safe to repeat.
5. **Recovery.** The open round's id is kept in `localStorage` until it is collected. If the page closes mid-round, the next load collects it first and tells the player what it paid.

**Errors** follow the SDK's error codes:
- A retryable problem shows a message in place.
- An unknown outcome (`CLIENT_TIMEOUT`, `RECOVER_REQUIRED`) asks the player to reload, and a play is never resent.
- A session that has ended sends the player back to the platform's lobby.

The platform's mute (`MUTE_CHANGED`) mutes the game without touching the player's own sound setting.

**Amounts** are whole numbers in the platform's minor units (cents) everywhere, and are shown with `formatAmount` from `@rollerz/framework` in the session's currency. The demo session on the testing server uses euros.

**Environments.** `VITE_ROLLERZ_URL` in `.env` picks the SDK environment, and Vite writes it into `index.html` at build time:

```bash
# .env (committed): testing, which is also what the beta platform uses
VITE_ROLLERZ_URL=https://test.rollerz.dev
# production build
VITE_ROLLERZ_URL=https://prod.rollerz.dev npm run build
```

Opened with no launch parameters (as on GitHub Pages or `npm run dev`), the testing server runs the game as a **demo** session with a demo balance. Production only opens games launched from the platform.

**Testing outcomes.** Add `#dev` to the URL, or use `npm run dev`, to get Rollerz's test-outcome panel and the `[RollerzSDK]` / `[Ragency]` console logs. The panel lets you force a band (no win, any band, the top band) for the next round. The server only honours test outcomes on demo sessions of the testing environment.

**Docs:** [Getting started](https://rollerz.dev/sdk/getting-started.html), [Single Shot](https://rollerz.dev/sdk/engines.html), [API reference](https://rollerz.dev/sdk/api-reference.html), [Game building guide](https://rollerz.dev/sdk/game-building-guide.html), [Game design guide](https://rollerz.dev/sdk/game-design-guide.html), [Submit a game](https://rollerz.dev/sdk/game-deployment.html). The Rollerz skill for coding agents is in `.claude/skills/rollerz-sdk`. Your docs token stays in `~/.rollerz/docs-token`, never in the repo.

## Cel-shaded reskin

The game ships with a comic-book reskin: modelled heroes, houses, props and
collectibles in `public/models/*.json` (glTF with embedded WebP textures,
packed as `.json` so hosts accept them), cel shading and ink outlines from
`src/toon.js`, and the loader in `src/authored.js`. Heroes are re-bound to the
game's own Mixamo skeleton, so every animation clip still works.

- Add `#original` to the URL to see the old procedural look, `?toon=0` to turn
  off only the shading, `?models=0` to turn off only the models.
- Add `#stats` to show fps, draw calls and triangles.
- The handoff notes are in `docs/reskin-handoff.md`. The scripts used to build
  the models are in `tools/reskin-pipeline/`. They are authoring tools, not
  part of the build, and still contain the original author's machine paths.

## Cinematic camera and light

The camera (`src/camera.js`) is one unbroken take. It never cuts: each frame
it is placed from a few shot parameters (distance, height angle, orbit,
shoulder offset, lens, roll, framing), each on a critically damped spring.

- **Base shots** follow what you're doing: a tight over-the-shoulder view while
  exploring, a longer, lower lens while running, a wide low tracking shot at
  super speed, a floating chase while flying, a two-shot of you and whoever is
  fighting you, and a slow low-angle hero portrait if you stand still for a few
  seconds.
- **Event shots** blend in on top: a fight framing on each exchange (profile,
  low over-the-shoulder, or a front hero shot), a push-in with a beat of
  hit-stop on a kill, a shot for each power (side-on to the flame, a crane up
  over the frost wave, a worm's-eye take-off, and so on), and a low front shot
  with letterbox bars on the superhero landing.
- Steering always stays relative to the view you chose. Event shots swing the
  lens temporarily and hand it back; moving or looking hands it back sooner.
- The camera keeps clear of walls, and of tree canopies, bushes and hedges
  (cheap cylinder blockers recorded per chunk in `src/world.js`), and picks
  the open side of the hero before it swings round.

The light and lens (`src/atmos.js`) is golden hour: a low warm sun with long
shadows, cool violet fill in the shade, a sky with a real sun and halo, warm
haze the skyline fades into, drifting motes of light, and coloured flashes
from powers and explosions. Heroes get a warm kicker on the edges facing the
sun. A post chain adds soft bloom, a highlight roll-off, a split-tone grade,
and a chromatic fringe on big hits and at super speed. On devices that can't
hold about 38 fps it drops only the bloom, keeping the grade and anti-aliasing.
Add `#nopost` to the URL to turn the chain off, or `#post` to keep everything
on. Add `#stats` to see the frame rate.

The chain is kept lean: the scene is drawn once into a multisampled HDR target
(the canvas itself has no anti-aliasing buffer when the chain runs), the bloom
runs at half resolution and is added inside the grade pass, the composer keeps
no second full-size buffer, the sky is drawn after the scene so its shader only
runs where sky shows, and there is a single flash light.

## Effects

Every effect is built in layers, comic and real at once:

- **Comic shapes** (`src/fx.js`): opaque, ink-outlined particles, ground
  rings, starburst cards and impact words.
- **Energy** (`src/energy.js`): what a camera would see, printed like a comic.
  Glow halos with a white-hot core that blooms and an edge that breaks into
  halftone print dots, pillars of light, drifting embers, 3D blast domes,
  hard-angled lightning bolts, ribbon trails whose tails dissolve into dots,
  and scars left on the ground (cracks that glow and cool, scorch, frost).
- **Screen**: comic focus lines on impacts and at super speed, and a
  split-second three-tone "impact frame" on the biggest hits (the grade pass
  in `src/atmos.js`).

`src/vfx.js` holds one recipe per game event (a hit, a kill, each power, the
superhero landing, and so on), so the game fires each with a single call and
the look of any moment can be tuned in one place. Everything is pooled and
drawn in a handful of calls; idle pools are hidden, and effects far off in the
haze are skipped.

## Asset catalog

A browsable reference of every hero, building, prop, collectible, effect, icon
and animation lives at **`/asset-catalog/`** on the deployed site
(<https://arifialkov.github.io/irremarkables/asset-catalog/>). Each entry has
renders from several angles, measured size, triangle count, materials, colour
palette, variation rules, notes for a reskin and links to the source.

The pictures are rendered by the game's own code, the way the game draws
them: the modelled heroes, props, houses and collectibles from
`public/models/`, through the same cel-shading pass (toon bands and ink
outline) and lighting. Anything without a model yet falls back to its
procedural version, as it does in the game; each hero entry has a **Model**
row saying which it is. The five newest heroes (Hypnosis, Acoustikinesis,
Chronokinesis, Gravitokinesis, Animation) are procedural for now, and their
renders are the reference for reskinning them.
The **Living props** section has the eight props the Animation power wakes,
standing, mid-stride and mid-punch. After changing any asset, regenerate and commit the output:

```bash
npm run catalog           # everything (about 30 s)
npm run catalog -- hero   # only ids containing "hero"
```

`scripts/build-catalog.mjs` starts a Vite server, opens
`scripts/catalog/render.html` in headless Chromium (Playwright), and writes
`public/asset-catalog/catalog.json` plus `img/*.png`. Asset definitions,
descriptions and camera views live in `scripts/catalog/render.js`. Run it from
a clean commit so the source links point at that commit. Playwright is not a
project dependency: install it once with `npm i -g playwright` and
`npx playwright install chromium` if you do not have it.

## Deploying to your own host

`npm run build` writes the complete site to `dist/`. **Upload the *contents* of
`dist/`, not the repository folder** — `index.html` must land at the root of
whatever you serve. Nothing else in this repo (README, `src/`, `scripts/`,
`package.json`, …) belongs on the server.

The build deliberately emits only file types static hosts accept:

```
dist/
├── index.html
├── manifest.json     PWA manifest (named .json, not .webmanifest)
├── sw.js             service worker — offline + installable
├── assets/           game bundle: one .js, one .css (font embedded inline)
├── icons/            icon-192.png, icon-512.png
├── models/           reskin models (glTF packed as .json)
└── asset-catalog/    asset reference pages (optional; safe to leave out)
```

`npm run build` ends by running `scripts/check-dist.mjs`, which fails the build
if anything outside `.html .js .css .json .png` ends up in `dist/`.

The build uses relative paths, so it works from a domain root or any
sub-directory. `sw.js` and `manifest.json` are optional — delete them and the
game still plays, you just lose offline/installable support (which also
requires the site be served over HTTPS).

Tuning knobs (round pacing, spawn probabilities, bot counts, world size, etc.) live in `src/config.js`. Stakes and payouts come from the Rollerz platform, not from here.

## PWA

`public/manifest.webmanifest` + `public/sw.js` make the production build installable and playable offline once cached (service worker registers over HTTPS). Icons are generated at build time by `scripts/gen-icons.mjs` with no image dependencies.

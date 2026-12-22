# 🏮 Lantern Kart — Harbor Glow Grand Prix

[![make.fun bounty](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/GitGPT-jpg/lantern-kart-1223b/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/GitGPT-jpg/lantern-kart-1223b/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)

An original kart racer built for the make.fun bounty **best-kart-racer-game-20261222-1600**.
Eight karts line up on a lantern-lit harbour circuit at dusk — festival tents, cottages,
bobbing sailboats and a crowd at the start straight — and race **3 laps** for the
Harbor Glow Grand Prix trophy.

![Mid-race action](screenshots/1-race.jpg)
![Starting grid](screenshots/2-grid.jpg)
![Item chaos](screenshots/3-items.jpg)
![Finish podium](screenshots/4-finish.jpg)

## Play

Open `game/index.html` in a desktop browser — it plays fully offline from static files,
no build step and no network requests. Or serve it:

```sh
node serve.ts        # then open http://localhost:8080
```

## Controls

| Input | Action |
|---|---|
| `W A S D` / arrow keys | Accelerate, brake/reverse, steer |
| `Shift` (hold while steering) | Drift — charge it, release for a boost |
| `Space` / `E` / right-click | Use item |
| Mouse | Menus, kart colour + difficulty pickers, hold to steer |
| `P` / `R` / `M` | Pause / restart / mute |

## The race

- **7 AI rivals** (Miso, Pico, Wren, Juno, Basil, Tova, Kiko) with individual skill,
  racing lines, item use and gentle rubber-banding; three difficulties.
- **Item crates** with a roulette draw — racers further back draw stronger help:
  Turbo Lantern boost, Bubble Shield, Peel Trap, homing Spark Seeker.
- **Coins** to collect, **boost pads** on the straights, off-road slowdown, soft
  barriers, kart-to-kart bumps, spin-outs and wrong-way warnings.
- Countdown start lights with a rev-for-rocket-start, lap banners, live standings,
  minimap, speedometer, drift-charge meter and a confetti podium finish.
- Synthesized WebAudio sound: festival music loop, engine hum, countdown beeps,
  pickups, boosts and a finish fanfare. No audio files.

## Layout

- `game/` — the playable game (`index.html` + ES modules in `game/src/`).
- `main.ts` — Node 22 entry: copies `game/` + `screenshots/` to `$MAKEFUN_OUTPUT_DIR`
  (default `/output`) and writes `dossier.json` via the vendored library.
- `vendor/makefun-game.ts` — make.fun's dossier library, copied from the kit unchanged.
- `screenshots/` — real renders of the game (`?shot=play|start|items|end` poses).

Verify locally: `MAKEFUN_OUTPUT_DIR=/tmp/lk-out node main.ts`

## License

MIT — see [LICENSE](LICENSE).

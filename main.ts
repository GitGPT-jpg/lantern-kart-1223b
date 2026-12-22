// Lantern Kart — Harbor Glow Grand Prix (make.fun best-kart-racer-game-20261222-1600 entry).
// Node 22, standard library only. Copies game/ and screenshots/ beside this file into the output
// directory ($MAKEFUN_OUTPUT_DIR, default /output) and writes dossier.json there with the vendored
// make.fun library, using the same caps the scorer uses. Nothing is written into this repository.
//
// Local check:  mkdir -p /tmp/lk-out && MAKEFUN_OUTPUT_DIR=/tmp/lk-out node main.ts
// Play locally: node serve.ts   then open http://localhost:8080

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// Caps mirror the scorer's gate for this bounty (kit.json: 3-4 screenshots, 256 KiB each).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log(`Lantern Kart dossier.json written to ${join(out, 'dossier.json')} (game/ + screenshots/ copied alongside)`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}

# Scarlet Cinderholm — Three.js Top-Down Dungeon

**Scarlet Cinderholm** is a copyright-safe, Stratholme-inspired gothic plague-city dungeon scene built with **Three.js**, **TypeScript**, **Vite**, and **pnpm**. It presents an original undead-city dungeon layout with warm torchlight, plague-green canals, chapel architecture, collision-aware movement, an angled top-down follow camera, and a free rigged/animated GLB character.

> This project is an original fan-style scene inspired by the broad mood of a gothic undead city. It does **not** use World of Warcraft models, textures, names, logos, maps, audio, layouts, or extracted game data.

## Production URL

Live production deployment: **https://stratholme-inspired-threejs.vercel.app**

GitHub repository: **https://github.com/carlomigueldy/stratholme-inspired-threejs**

## Screenshot

![Final browser screenshot](docs/screenshots/final.png)

## Features

- **Playable angled top-down dungeon scene** rendered with Three.js/WebGL.
- **Original gothic plague-city environment** with burnt streets, chapel arches, plague fountain, barricades, warm torches, fog, bloom, embers, and handcrafted procedural geometry.
- **Smooth player movement** with keyboard controls, delta-time stepping, and collision checks.
- **Angled follow camera** with a cinematic top-down offset and an optional OrbitControls inspection mode.
- **Collision-aware navigation** using walkable rectangles plus circular/rectangular blockers for walls, fountain, barricades, and dungeon boundaries.
- **Rigged animated character** using a free CC0 GLB model with dedicated idle, walk, and run animation clips.
- **Animation state machine** that crossfades between `Idle`, `Walking`, and `Running` so the character rests naturally instead of freezing a walk pose.
- **Runtime debug hooks and overlays** for collision bounds, camera state, model state, and deterministic movement verification.
- **Responsive HUD** with controls, status readouts, asset/animation state, and copyright-safe asset disclosure.

## Controls

| Input | Action |
| --- | --- |
| `WASD` / arrow keys | Walk |
| `Shift` | Run |
| `F` | Toggle follow camera / inspection orbit controls |
| `G` | Toggle debug walkable bounds |
| `R` | Reset player |

## Tech Stack

- [Three.js](https://threejs.org/) for 3D rendering, GLTF loading, animation mixing, camera controls, and postprocessing.
- [TypeScript](https://www.typescriptlang.org/) for typed gameplay and scene code.
- [Vite](https://vite.dev/) for local development and production bundling.
- [pnpm](https://pnpm.io/) as the locked package manager.
- [Vercel](https://vercel.com/) for production hosting.

## Asset Attribution

Player model: **RobotExpressive** by Tomás Laulhé, modified by Don McCurdy, distributed with the Three.js examples and released under **CC0 1.0 Universal (public domain)**.

- Source: <https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf/RobotExpressive>
- License: <https://creativecommons.org/publicdomain/zero/1.0/>
- Local path: `public/assets/models/RobotExpressive.glb`

The GLB contains a full skeletal rig and 14 named animation clips, including `Idle`, `Walking`, and `Running`. Those clips are loaded into a Three.js `AnimationMixer` and crossfaded by the locomotion state machine.

## Local Development

Prerequisites:

- Node.js 22+
- pnpm 11+

Install dependencies:

```bash
pnpm install
```

Run the local dev server:

```bash
pnpm dev
```

Build for production:

```bash
pnpm build
```

Preview the production build locally:

```bash
pnpm preview
```

## Deployment

This repository includes `vercel.json` so Vercel uses the same reproducible commands locally and in production:

```json
{
  "framework": "vite",
  "installCommand": "pnpm install --frozen-lockfile",
  "buildCommand": "pnpm run build",
  "outputDirectory": "dist"
}
```

A production deployment is created from the GitHub-connected Vercel project. After deployment, the stable production URL is recorded in this README and in the GitHub repository homepage/About metadata.

## Implementation Notes

- The dungeon is built from original procedural Three.js geometry, not from copyrighted game assets or extracted map data.
- The camera is a smooth angled top-down follow camera by default, using an offset of roughly `(8.8, 13.2, 10.2)`, with `F` enabling OrbitControls only for inspection.
- Collision is intentionally simple and robust for top-down navigation: walkable areas are rectangular regions, with explicit blocker shapes for dungeon obstacles.
- The character root rotates toward the movement vector each frame so the model faces where it walks.
- The animation system crossfades between `Idle`, `Walking`, and `Running` over a short transition so locomotion feels responsive and readable.
- A fallback procedural avatar exists if the GLB fails to load, but the expected production path uses the bundled RobotExpressive GLB.

## Verification Performed

The project has been verified locally before publishing:

- `pnpm build` completes successfully with `tsc && vite build`.
- Browser runtime loads the Three.js canvas and HUD.
- RobotExpressive loads as a `SkinnedMesh` with skeleton data.
- The animation mixer exposes `Idle`, `Walking`, and `Running` clips.
- Movement changes player position with WASD/arrow input.
- `Shift` switches locomotion to the `Running` clip.
- Releasing movement returns animation to the `Idle` clip.
- Collision blocks dungeon walls/out-of-bounds movement and the plague fountain center.
- The camera follows the player from an angled top-down perspective.
- Runtime error hook reported no application errors during verification.

## Repository Metadata

Suggested GitHub About description:

> Playable copyright-safe Three.js gothic plague-city dungeon inspired by Stratholme, with angled top-down camera, collision, and a CC0 rigged animated character.

Suggested topics:

`threejs`, `vite`, `typescript`, `webgl`, `game`, `dungeon`, `gltf`, `vercel`

## License

No open-source license has been selected for this repository yet. The bundled RobotExpressive character model remains available under its own CC0 1.0 public-domain license as described above.

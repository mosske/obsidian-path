# The Obsidian Path

A 2D top-down retro procedural roguelite built as a Progressive Web App (PWA).

## Stack

- **Next.js 15** — App Router, React server/client components
- **TypeScript** — strict mode
- **Phaser 3.80** — the actual game runtime (canvas)
- **Tailwind CSS 3** — HUD / overlay styling
- **simplex-noise** — procedural terrain & biome generation
- **lucide-react** — HUD iconography

## Getting started

```bash
npm install
npm run dev   # http://localhost:3000
```

Build for production with `npm run build` and serve with `npm start`.

## Project structure

```
src/
├── app/            # Next.js App Router (layout + game page)
│   ├── layout.tsx  # root layout, imports globals.css
│   └── page.tsx    # full-screen Phaser canvas container + HUD overlay
├── engine/         # Phaser scenes & core game modules
│   ├── index.ts    # initGame() bootstrap
│   └── systems/    # noise, biomes, save managers
└── components/ui/  # reusable Tailwind HUD overlays
```

## Commands

| Command        | Description                    |
| -------------- | ------------------------------ |
| `npm run dev`  | Start the Next.js dev server   |
| `npm run build`| Production build               |
| `npm start`    | Serve the production build     |
| `npm run lint` | Run ESLint (Next)              |

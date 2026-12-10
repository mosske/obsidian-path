import * as Phaser from "phaser";
import { GameScene } from "./scenes/game";

/**
 * Engine bootstrap.
 *
 * Creates the top-level Phaser game instance inside a React-provided DOM node
 * (the full-screen canvas container in src/app/page.tsx). The main gameplay scene
 * is mounted: it runs player movement, camera follow, and noise-driven terrain.
 */
export function initGame(container: HTMLElement): void {
  const game = new Phaser.Game({
    parent: container,
    type: Phaser.AUTO,
    width: Math.max(640, container.clientWidth || window.innerWidth),
    height: Math.max(360, container.clientHeight || window.innerHeight),
    backgroundColor: "#0a0a0c",
    // RESIZE fills the container exactly and re-sizes each frame, so on device
    // rotation the playfield (and the viewport-relative touch anchors) follow
    // without letterbox gaps or distortion.
    // RESIZE fills the container exactly and re-sizes each frame. The Scale
    // Manager's Resize plugin auto-listens for window/orientation changes with a
    // default interval, so device rotation re-fills the viewport without letterbox
    // gaps or distortion — no extra flag needed in Phaser 3.80.
    scale: {
      mode: Phaser.Scale.RESIZE,
    },
    // Nearest-neighbor filtering for every texture: crisp, blocky pixels on
    // high-DPI mobile screens. This is a top-level Phaser config flag (not part
    // of ScaleConfig) — Phaser's generateTexture takes no per-texture filter
    // argument, so the game-level pixelArt is the correct mechanism.
    pixelArt: true,
    scene: [GameScene],
  });

  // Keep a reference so later code can reach the running game if needed.
  (container as unknown as { __game?: Phaser.Game }).__game = game;
}

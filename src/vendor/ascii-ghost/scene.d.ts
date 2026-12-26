// Types for the part of ascii-ghost this theme touches. The engine is vendored,
// with a few changes, from https://github.com/Ethan2258/ascii-ghost (see README.md beside
// this file); this declaration is the theme's.
export type Sky = {
  /** Re-reads the boxes the ghosts keep clear of (`[data-sky-avoid]`). */
  measure(): void
  /** [patch] Synchronously resizes the canvas to its CSS box, asks `rightTree` and `graves` again, and paints at once if any of it is new. */
  resize(): void
  /** Draws a frame at once. */
  redraw(): void
  /** Runs the scene on by `sec` seconds in steps of `dt`, then draws it. */
  simulate(sec: number, dt?: number): void
  /** With a duration (ms) the scene blends to the new palette while the ghosts keep moving. */
  setTheme(light: boolean, opts?: { duration?: number }): Promise<void>
  /** Paints a theme's static layers ahead of time, so switching never stalls. */
  warm(light: boolean): void
  /** [patch] `gpu`: whether there is a graphics card to draw with; null until the scene has looked, undefined where it does not. */
  stats(): { gpu: boolean | null | undefined }
  /** Stops the loop, the observers and every listener. */
  destroy(): void
}
export function mount(canvas: HTMLCanvasElement, opts?: {
  theme?: "dark" | "light"
  leftTree?: boolean
  /** [patch] Whether the large tree at the right stands. Asked on every resize. */
  rightTree?: () => boolean
  /** [patch] How large the graves and their fence stand, 1 as upstream draws them and 0 for none, given how far down the horizon is and the shorter side. Asked on every resize. */
  graves?: (horizon: number, side: number) => number
  /** [patch] The most the ground takes at the foot of the canvas, in px; without it a tenth of the height, or 8 % where that is over the width. */
  maxGround?: number
  /** Most frames drawn a second; 0 or absent for every display frame. */
  fps?: number
  /** [patch] What to ask for the next frame instead of requestAnimationFrame, and what cancels it. */
  requestFrame?: (fn: FrameRequestCallback) => number
  cancelFrame?: (id: number) => void
  /** Highest device pixel ratio drawn at (default 2), or a function read on each resize. */
  maxDpr?: number | (() => number)
}): Sky

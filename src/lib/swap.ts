/** The order of things in a change of palette, apart from what is drawn (palette.ts). */

type Classes = { add: (name: string) => void; remove: (name: string) => void }
type Transition = { ready: Promise<unknown>; updateCallbackDone: Promise<unknown>; finished: Promise<unknown> }

/**
 * Runs a change inside a view transition (`start`), with `.palette-swap` on the
 * root holding the page's own transitions of colour until it has `finished`. The class
 * goes on with the change, not before, so that the page's styles, two thousand
 * elements of them, are worked out once. Of two in quick succession, the end of
 * the first does not let go of what the second holds.
 */
export function swapper(classes: Classes, start: (change: () => void) => Transition): (change: () => void) => void {
  let latest = 0
  return (change) => {
    const mine = ++latest
    const { ready, updateCallbackDone, finished } = start(() => {
      classes.add("palette-swap")
      change()
    })
    // Cut short by the next one, a transition rejects these; the change is made all the same.
    ready.catch(() => {})
    updateCallbackDone.catch(() => {})
    finished
      .finally(() => {
        if (mine === latest) classes.remove("palette-swap")
      })
      .catch(() => {})
  }
}

/**
 * Which way a switch was last told to go: asks whether `next` is a change. The
 * page itself answers late, as a view transition makes its change a frame or
 * more after it is asked for, and a second pick made meanwhile was taken for
 * the state the page was still in, and dropped.
 */
export function headed(now: boolean): (next: boolean) => boolean {
  return (next) => {
    if (next === now) return false
    now = next
    return true
  }
}

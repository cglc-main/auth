"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { Desk, EyeMode } from "./desk"

const EVENT = "eye:mode"

/** Lets any form control steer the eye (password focus closes it, submitting makes it scan). */
export function setEyeMode(mode: EyeMode) {
  window.dispatchEvent(new CustomEvent<EyeMode>(EVENT, { detail: mode }))
}

const REDUCED = "(prefers-reduced-motion: reduce)"
/** Set by the gear: the person stopped the animation. Kept across visits. */
const STOPPED = "scene:stopped"
/** Kept for the tab, so later pages don't try again: WebGL is missing, or the device is too slow to animate. */
const OFF = "scene:off"
const SLOW = "scene:slow"

const listeners = new Set<() => void>()

function read(storage: () => Storage, key: string) {
  try {
    return storage().getItem(key) === "1"
  } catch {
    return false
  }
}

function write(storage: () => Storage, key: string, on: boolean) {
  try {
    if (on) storage().setItem(key, "1")
    else storage().removeItem(key)
  } catch {
    // Storage is blocked: the choice lasts for this page only.
  }
  listeners.forEach((l) => l())
}

function subscribe(onChange: () => void) {
  const query = window.matchMedia(REDUCED)
  query.addEventListener("change", onChange)
  listeners.add(onChange)
  return () => {
    query.removeEventListener("change", onChange)
    listeners.delete(onChange)
  }
}

const useStopped = () => useSyncExternalStore(subscribe, () => read(() => localStorage, STOPPED), () => false)
const useStill = () =>
  useSyncExternalStore(subscribe, () => window.matchMedia(REDUCED).matches || read(() => sessionStorage, SLOW), () => false)

/** The picture around the sheet, and the gear that stops it. Everything on the page works without them. */
export function Scene({ initial, stopLabel }: { initial: EyeMode; stopLabel: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const gear = useRef<HTMLButtonElement>(null)
  const desk = useRef<Desk>(null)
  const [live, setLive] = useState(false)
  const [off, setOff] = useState(false)
  const stopped = useStopped()
  const still = useStill()
  const calm = stopped || still
  const calmNow = useRef(calm)

  useEffect(() => {
    calmNow.current = calm
    desk.current?.setCalm(calm)
  }, [calm])

  useEffect(() => {
    if (read(() => sessionStorage, OFF)) return
    const root = canvas.current!.closest<HTMLElement>(".desk")!
    let gone = false
    let own: Desk | undefined
    const turnOff = () => {
      own?.destroy()
      setLive(false)
      setOff(true)
      write(() => sessionStorage, OFF, true)
    }
    const onMode = (event: Event) => own?.setMode((event as CustomEvent<EyeMode>).detail)
    window.addEventListener(EVENT, onMode)
    import("./desk")
      .then(async ({ Desk }) => {
        if (gone) return
        const part = (selector: string) => root.querySelector<HTMLElement>(selector)!
        own = new Desk(
          { root, canvas: canvas.current!, view: part(".view"), tape: part(".tape"), face: part(".face"), gear: gear.current! },
          turnOff,
          () => {
            own?.setCalm(true)
            write(() => sessionStorage, SLOW, true)
          },
        )
        desk.current = own
        own.setMode(initial)
        own.setCalm(calmNow.current)
        await own.start()
        if (!gone) setLive(true)
      })
      .catch((error) => {
        console.warn("scene", error)
        if (!gone) turnOff()
      })
    return () => {
      gone = true
      window.removeEventListener(EVENT, onMode)
      desk.current = null
      own?.destroy()
    }
  }, [initial])

  return (
    <>
      <canvas ref={canvas} className="scene" aria-hidden="true" hidden={off} />
      <button
        ref={gear}
        type="button"
        className="gear"
        hidden={!live || still}
        aria-label={stopLabel}
        title={stopLabel}
        aria-pressed={stopped}
        onClick={() => write(() => localStorage, STOPPED, !stopped)}
      />
    </>
  )
}

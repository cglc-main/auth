import type { CSSProperties, ReactNode } from "react"
import { Scene } from "./visual/Scene"
import type { EyeMode } from "./visual/desk"
import { LOCALES } from "@/lib/i18n"
import { getT } from "@/lib/locale"

/**
 * The frame of every page: a sheet of paper in a typewriter, with the page's content on it. The languages and the
 * link to the main site are keys of the machine. The scene draws everything else around them.
 */
export async function Shell({
  children,
  eye = "idle",
  wide = false,
}: {
  children: ReactNode
  eye?: EyeMode
  /** Admin pages: a wider sheet in one column. */
  wide?: boolean
}) {
  const { locale, t } = await getT()
  const [first, second] = LOCALES.map((code) => (
    <a key={code} className="lang" href={`/lang?l=${code}`} aria-current={code === locale} rel="nofollow">
      {code}
    </a>
  ))
  return (
    <div className="desk" data-mode={eye} data-wide={wide || undefined}>
      <main className="slot">
        <div className="view">
          <div className="tape">
            <div className="ink">{children}</div>
          </div>
        </div>
      </main>
      <nav className="face" aria-label={t("shell.keys")}>
        {first}
        <a className="space" href="https://bulbashenko.com">
          bulbashenko.com
        </a>
        {second}
      </nav>
      <Scene initial={eye} stopLabel={t("shell.stop")} />
    </div>
  )
}

/** What is typed on the sheet: the heading on one side, the form on the other. */
export async function Panel({
  step,
  title,
  desc,
  rd,
  children,
}: {
  step?: string
  title: string
  desc?: string
  /** The app the person goes on to. */
  rd?: string
  children?: ReactNode
}) {
  const { t } = await getT()
  return (
    <>
      <header className="head">
        {step && <p className="step">{step}</p>}
        <h1 className="title" style={{ "--letters": longestWord(title) } as CSSProperties}>
          {title}
        </h1>
        {desc && <p className="desc">{desc}</p>}
        {rd && <p className="next">{t("shell.next", { name: rd })}</p>}
      </header>
      {children && <div className="body">{children}</div>}
    </>
  )
}

/** The heading is set as large as its longest word allows (globals.css). */
const longestWord = (title: string) => Math.max(...title.split(/\s+/).map((word) => word.length))

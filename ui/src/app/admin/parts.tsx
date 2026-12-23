import type { Identity } from "@ory/client-fetch"
import { Panel, Shell } from "@/components/Shell"
import { GROUPS } from "@/lib/groups"
import { getT } from "@/lib/locale"

export function traitsOf(identity: Identity) {
  return identity.traits as { username?: string; email?: string; name?: string }
}

export function TextInput({
  name,
  label,
  type = "text",
  required,
}: {
  name: string
  label: string
  type?: string
  required?: boolean
}) {
  return (
    <div className="field">
      <div className="field-head">
        <label className="label" htmlFor={`a-${name}`}>
          {label}
        </label>
      </div>
      <div className="input">
        <input id={`a-${name}`} name={name} type={type} required={required} autoComplete="off" spellCheck={false} />
      </div>
    </div>
  )
}

export async function GroupChecks({ checked }: { checked: readonly string[] }) {
  const { t } = await getT()
  return (
    <fieldset className="fields">
      <legend className="section-title" style={{ marginBottom: 12 }}>
        {t("admin.groups")}
      </legend>
      {GROUPS.map((g) => (
        <label key={g} className="check">
          <input type="checkbox" name="groups" value={g} defaultChecked={checked.includes(g)} />
          <span>{g}</span>
        </label>
      ))}
    </fieldset>
  )
}

export async function Denied() {
  const { t } = await getT()
  return (
    <Shell eye="error">
      <Panel title={t("error.denied.title")} desc={t("error.denied.desc")} />
    </Shell>
  )
}

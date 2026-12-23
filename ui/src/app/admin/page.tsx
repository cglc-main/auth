import { Panel, Shell } from "@/components/Shell"
import { requireAdmin, Forbidden } from "@/lib/admin"
import { groupsOf } from "@/lib/groups"
import { getT } from "@/lib/locale"
import { identities } from "@/lib/ory"
import { createUser } from "./actions"
import { ActionForm } from "./ActionForm"
import { Denied, GroupChecks, TextInput, traitsOf } from "./parts"

export default async function AdminPage() {
  const { t } = await getT()
  try {
    await requireAdmin()
  } catch (error) {
    if (error instanceof Forbidden) return <Denied />
    throw error
  }
  const people = await identities().listIdentities({ pageSize: 250 })
  const rows = await Promise.all(people.map(async (p) => ({ p, groups: await groupsOf(p.id) })))

  return (
    <Shell wide>
      <Panel title={t("admin.title")} desc={t("admin.desc")}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t("field.username")}</th>
                <th>{t("field.email")}</th>
                <th>{t("admin.groups")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, groups }) => (
                <tr key={p.id}>
                  <td>
                    <a href={`/admin/users/${p.id}`}>{traitsOf(p).username}</a>
                    {p.state !== "active" && <span className="tag off">{t("admin.inactive")}</span>}
                  </td>
                  <td>{traitsOf(p).email}</td>
                  <td>
                    {groups.map((g) => (
                      <span key={g} className="tag">
                        {g}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="section">
          <h2 className="section-title">{t("admin.new")}</h2>
          <ActionForm action={createUser}>
            <div className="fields">
              <TextInput name="username" label={t("field.username")} required />
              <TextInput name="email" label={t("field.email")} type="email" required />
              <TextInput name="name" label={t("field.name")} />
              <GroupChecks checked={["mail-users"]} />
            </div>
            <button type="submit" className="btn btn-primary">
              <span>{t("admin.create")}</span>
            </button>
          </ActionForm>
        </section>
      </Panel>
    </Shell>
  )
}

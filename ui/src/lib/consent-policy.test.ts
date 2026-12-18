import { test } from "node:test"
import assert from "node:assert/strict"
import { decideConsent, type ConsentInput } from "./consent-policy.ts"

const base: ConsentInput = {
  client: { client_id: "thunderbird", audience: ["stalwart"], metadata: { required_group: "mail-users", access_token_identity: true } },
  requestedScopes: ["openid", "profile", "email", "offline_access"],
  amr: ["password", "totp"],
  identity: { id: "id-1", traits: { username: "admin", email: "admin@bulbashenko.com", name: "Admin" }, emailVerified: true },
  groups: ["infra-admins", "mail-users"],
}

test("accepts a member who used a second factor, with mail identity in the access token", () => {
  const decision = decideConsent(base)
  assert.equal(decision.kind, "accept")
  if (decision.kind !== "accept") return
  assert.deepEqual(decision.grantAudience, ["stalwart"])
  assert.deepEqual(decision.accessToken, { preferred_username: "admin", email: "admin@bulbashenko.com", name: "Admin" })
  assert.equal(decision.idToken.preferred_username, "admin")
  assert.equal(decision.idToken.email_verified, true)
  assert.equal(decision.idToken.groups, undefined, "groups only with the groups scope")
})

test("puts only the groups the client names in the access token, and the claim even when empty", () => {
  const client = { ...base.client, metadata: { ...base.client.metadata, access_token_groups: ["infra-admins"] } }
  const admin = decideConsent({ ...base, client })
  assert.equal(admin.kind, "accept")
  if (admin.kind !== "accept") return
  assert.deepEqual(admin.accessToken.groups, ["infra-admins"])

  const member = decideConsent({ ...base, client, groups: ["mail-users"] })
  assert.equal(member.kind, "accept")
  if (member.kind !== "accept") return
  assert.deepEqual(member.accessToken.groups, [])
})

test("puts groups in the ID token only when the groups scope is granted", () => {
  const decision = decideConsent({ ...base, requestedScopes: ["openid", "groups"] })
  assert.equal(decision.kind, "accept")
  if (decision.kind !== "accept") return
  assert.deepEqual(decision.idToken, { groups: ["infra-admins", "mail-users"] })
})

test("leaves the access token empty for clients that do not ask for identity in it", () => {
  const decision = decideConsent({ ...base, client: { audience: [], metadata: { required_group: "mail-users" } } })
  assert.equal(decision.kind, "accept")
  if (decision.kind !== "accept") return
  assert.deepEqual(decision.accessToken, {})
  assert.deepEqual(decision.grantAudience, [])
})

test("rejects a person outside the client's group", () => {
  const decision = decideConsent({ ...base, groups: ["vpn-users"] })
  assert.equal(decision.kind, "reject")
  if (decision.kind === "reject") assert.equal(decision.error, "access_denied")
})

test("rejects a client that declares no group (fails closed)", () => {
  for (const metadata of [
    undefined,
    {},
    { required_group: "" },
    { required_group: 42 },
    { required_groups: [] },
    { required_groups: "infra-admins" },
    { required_groups: [""] },
    { required_groups: ["infra-admins", 42] },
    { required_groups: null },
    { required_group: "infra-admins", required_groups: ["infra-viewers"] },
  ]) {
    const decision = decideConsent({ ...base, client: { ...base.client, metadata } })
    assert.equal(decision.kind, "reject", `metadata ${JSON.stringify(metadata)}`)
    if (decision.kind === "reject") assert.equal(decision.error, "access_denied")
  }
})

const infra = { client_id: "kubectl", metadata: { required_groups: ["infra-admins", "infra-viewers"] } }

test("accepts a member of any one of the client's required groups", () => {
  for (const groups of [["infra-admins"], ["infra-viewers"], ["infra-admins", "infra-viewers"], ["infra-viewers", "vpn-users"]]) {
    const decision = decideConsent({ ...base, client: infra, groups, requestedScopes: ["openid", "email", "groups"] })
    assert.equal(decision.kind, "accept", `groups ${JSON.stringify(groups)}`)
    if (decision.kind !== "accept") return
    // The ID token carries every group under its own name (the cluster's RBAC binds to them) and the email.
    assert.deepEqual(decision.idToken.groups, groups)
    assert.equal(decision.idToken.email, "admin@bulbashenko.com")
    assert.equal(decision.idToken.email_verified, true)
  }
})

test("rejects a person in none of the client's required groups", () => {
  for (const groups of [[], ["vpn-users"], ["mail-users", "site-admins"]]) {
    const decision = decideConsent({ ...base, client: infra, groups })
    assert.equal(decision.kind, "reject", `groups ${JSON.stringify(groups)}`)
    if (decision.kind === "reject") assert.equal(decision.error, "access_denied")
  }
})

test("a list of one group works like the single-group form", () => {
  const one = { metadata: { required_groups: ["mail-users"] } }
  assert.equal(decideConsent({ ...base, client: one }).kind, "accept")
  assert.equal(decideConsent({ ...base, client: one, groups: ["vpn-users"] }).kind, "reject")
})

test("rejects a sign-in without a second factor", () => {
  for (const client of [base.client, infra]) {
    for (const amr of [[], ["password"], ["passkey"], ["code"]]) {
      const decision = decideConsent({ ...base, client, groups: ["infra-viewers", "mail-users"], amr })
      assert.equal(decision.kind, "reject", `${client.client_id} amr ${JSON.stringify(amr)}`)
      if (decision.kind === "reject") assert.equal(decision.error, "login_required")
    }
  }
})

test("accepts passkey plus TOTP and password plus a recovery code", () => {
  assert.equal(decideConsent({ ...base, amr: ["passkey", "totp"] }).kind, "accept")
  assert.equal(decideConsent({ ...base, amr: ["password", "lookup_secret"] }).kind, "accept")
})

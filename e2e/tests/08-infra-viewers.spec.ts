import { createServer, type Server } from "node:http"
import { expect, test } from "@playwright/test"
import { GARAGE, USERS } from "./env"
import { signIn, twoFactorPerson } from "./fixtures"
import { AUTH, authorize, decodeJwt, pkce, tokenRequest } from "./helpers"

// infra-viewers: the production clients that admit them (kubectl here; Grafana and Flux have the same groups) sign
// them in, the admin UIs behind forward-auth and the admin page do not let them in.

// kubelogin's second default port. kubelogin listens on loopback for the redirect; the test stands in for it.
const KUBELOGIN = "http://localhost:18000"
const SCOPE = "openid offline_access profile email groups"

let kubelogin: Server

test.beforeAll(async () => {
  kubelogin = createServer((_, res) => res.end("ok"))
  await new Promise<void>((resolve) => kubelogin.listen(18000, resolve))
})

test.afterAll(async () => {
  await new Promise((resolve) => kubelogin.close(resolve))
})

test("a viewer signs in to kubectl without a secret and the ID token names the group and the email", async ({ page }) => {
  const person = await twoFactorPerson(page, ["infra-viewers"])
  const { verifier, challenge } = pkce()
  const { callback } = await authorize(page, "kubectl", SCOPE, challenge, KUBELOGIN)
  await signIn(page, person)
  const url = await callback
  const code = url.searchParams.get("code")
  expect(code, url.toString()).toBeTruthy()

  // A public client: no client authentication, PKCE instead.
  const { status, body } = await tokenRequest({
    grant_type: "authorization_code",
    code: code!,
    redirect_uri: KUBELOGIN,
    code_verifier: verifier,
    client_id: "kubectl",
  })
  expect(status, JSON.stringify(body)).toBe(200)
  expect(body.refresh_token).toBeTruthy()

  // What the API server reads (--oidc-username-claim=email, --oidc-groups-claim=groups): group names as they are.
  const id = decodeJwt(body.id_token)
  expect(id.iss).toBe(AUTH)
  expect(id.aud).toContain("kubectl")
  expect(id.email).toBe(person.email)
  expect(id.email_verified).toBe(true)
  expect(id.groups).toEqual(["infra-viewers"])

  // kubelogin refreshes without the browser; the new ID token carries the same claims.
  const refreshed = await tokenRequest({ grant_type: "refresh_token", refresh_token: body.refresh_token, client_id: "kubectl" })
  expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200)
  const again = decodeJwt(refreshed.body.id_token)
  expect(again.email).toBe(person.email)
  expect(again.groups).toEqual(["infra-viewers"])
})

test("kubectl refuses people outside the infra groups", async ({ page }) => {
  const person = await twoFactorPerson(page, ["mail-users", "vpn-users"])
  const { challenge } = pkce()
  const { callback } = await authorize(page, "kubectl", SCOPE, challenge, KUBELOGIN)
  await signIn(page, person)
  const url = await callback
  expect(url.searchParams.get("code")).toBeNull()
  expect(url.searchParams.get("error")).toBe("access_denied")
})

test("a viewer gets neither the admin page nor the admin UIs behind forward-auth", async ({ page }) => {
  const person = await twoFactorPerson(page, ["infra-viewers"])
  await page.goto(USERS)
  await signIn(page, person)
  expect((await page.reload())?.status()).toBe(403)
  expect((await page.goto(`${USERS}admin`))?.status()).toBe(403)
  expect((await page.goto(GARAGE))?.status()).toBe(403)
})

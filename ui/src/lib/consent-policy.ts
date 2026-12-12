/**
 * What a token may carry: the decision behind the consent step, as a pure function so it can be tested alone.
 * Fails closed: a client without required groups, a person outside all of them, or a sign-in without a second
 * factor gets a rejection.
 */

/** Second factors Kratos reports in the session's `amr` (authentication methods). */
const SECOND_FACTORS = ["totp", "lookup_secret"]

export interface ConsentInput {
  client: {
    client_id?: string
    audience?: string[]
    metadata?: Record<string, unknown>
  }
  requestedScopes: string[]
  /** Authentication methods of the login session, as Hydra hands them over from Kratos. */
  amr: string[]
  /** The person, from Kratos. */
  identity: {
    id: string
    traits: { username?: string; email?: string; name?: string }
    emailVerified: boolean
  }
  /** Their groups, from Keto. */
  groups: string[]
}

export type ConsentDecision =
  | {
      kind: "accept"
      grantScope: string[]
      grantAudience: string[]
      idToken: Record<string, unknown>
      accessToken: Record<string, unknown>
    }
  | { kind: "reject"; error: "access_denied" | "login_required"; description: string }

/**
 * The groups a client admits, any one of which is enough: `metadata.required_groups` (a list) or, for older clients,
 * `metadata.required_group` (one name). Null when the declaration is missing, empty, malformed or gives both forms.
 */
export function requiredGroups(metadata: Record<string, unknown>): string[] | null {
  const { required_group: one, required_groups: many } = metadata
  if (one !== undefined && many !== undefined) return null
  const list = many !== undefined ? many : one === undefined ? undefined : [one]
  if (!Array.isArray(list) || list.length === 0) return null
  if (!list.every((group) => typeof group === "string" && group !== "")) return null
  return list
}

export function decideConsent(input: ConsentInput): ConsentDecision {
  const { client, identity, groups } = input
  const metadata = client.metadata ?? {}

  const required = requiredGroups(metadata)
  if (!required) {
    return { kind: "reject", error: "access_denied", description: "The client declares no required group." }
  }
  if (!required.some((group) => groups.includes(group))) {
    return { kind: "reject", error: "access_denied", description: "The account is not allowed to use this client." }
  }
  if (!input.amr.some((method) => SECOND_FACTORS.includes(method))) {
    return { kind: "reject", error: "login_required", description: "A second factor is required." }
  }

  const scopes = input.requestedScopes
  const has = (scope: string) => scopes.includes(scope)
  const { username, email, name } = identity.traits

  const idToken: Record<string, unknown> = {}
  if (has("profile")) {
    if (username) idToken.preferred_username = username
    if (name) idToken.name = name
  }
  if (has("email") && email) {
    idToken.email = email
    idToken.email_verified = identity.emailVerified
  }
  if (has("groups")) idToken.groups = groups

  // Mail clients: Stalwart reads the person from the JWT access token, offline.
  const accessToken: Record<string, unknown> = {}
  if (metadata.access_token_identity === true) {
    if (username) accessToken.preferred_username = username
    if (email) accessToken.email = email
    if (name) accessToken.name = name
  }
  // Only the groups the client names, and always the claim (possibly empty): a missing claim would make Stalwart
  // ask the UserInfo endpoint, and every listed group becomes a group (with an address) in the app.
  const tokenGroups = metadata.access_token_groups
  if (Array.isArray(tokenGroups)) {
    accessToken.groups = groups.filter((group) => tokenGroups.includes(group))
  }

  return {
    kind: "accept",
    grantScope: scopes,
    // The client's configured audience is always granted (Stalwart needs `stalwart` without asking for it).
    grantAudience: client.audience ?? [],
    idToken,
    accessToken,
  }
}

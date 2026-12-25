# Auth module

The module issues HS256 bearer JWTs with `sub` (actor UUID), `role`, unique `jti`, configured `iss`/`aud`, `iat`, and `exp`. `JWT_TOKEN_TTL_SECONDS` defaults to 3600 and is bounded to 60–86400 seconds. Verification pins HS256 and the configured issuer/audience, then reads `actors` from PostgreSQL on each authenticated request. Missing, inactive, deleted, or type-mismatched actors are rejected.

`requireAuthenticated(pool)` resolves `request.actor`; `requireRoles(...)` applies role permissions; `assertActorOwnsResource(...)` compares the authenticated actor ID to the resource owner and grants admin access only when its explicit option is enabled. URL IDs do not establish ownership. No password login or public registration route exists.

Production `JWT_SECRET` must contain at least 43 characters of secret material (32 random bytes encoded as base64 is suitable). Store it in the deployment secret manager. Rotating it invalidates every outstanding token signed by the previous key; deploy the new key in a coordinated cutover and reissue credentials through the authorized provisioning/onboarding path. Never log tokens or the secret.

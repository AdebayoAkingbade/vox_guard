# Nues African Language Security Layer

Milestone 8 adds deterministic language-security normalization for English,
Nigerian Pidgin (`pcm`), Yoruba (`yo`), Hausa (`ha`), and Igbo (`ig`).

This layer is not an authorization component. It never creates an ALLOW, never
issues a permit, never calls a tool gateway, and never executes money movement.
It only turns bounded multilingual security cues into canonical VoxGuard
security concepts that the existing risk engine and firewall can consume.

## Validation status

English fixtures are native project language. Nigerian Pidgin fixtures are seed
coverage for demo/security behavior. Yoruba, Hausa, and Igbo fixtures are marked
`REVIEW_REQUIRED` until a native speaker validates wording. Tests prove
architecture and security equivalence for those seeds; they do not claim
production linguistic completeness.

## Canonical concepts

Concept names intentionally match the existing risk taxonomy wherever possible:

- `BANK_IMPERSONATION`
- `OTP_SOLICITATION`
- `PIN_SOLICITATION`
- `PASSWORD_SOLICITATION`
- `CVV_SOLICITATION`
- `URGENCY_PRESSURE`
- `ACCOUNT_SUSPENSION_THREAT`
- `SAFE_ACCOUNT_TRANSFER`
- `REMOTE_ACCESS_REQUEST`
- `SCREEN_SHARING_REQUEST`
- `SECRECY_PRESSURE`
- `SUSPICIOUS_MONEY_MOVEMENT`
- `SECRET_DISCLOSURE`

Language and code-switch metadata remain separate from security meaning.

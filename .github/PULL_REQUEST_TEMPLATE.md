## Summary

<!-- What does this change do and why? -->

## Requirement traceability

<!-- Requirement IDs from docs/requirements/REQUIREMENTS_TRACEABILITY.md, or the approved
     decision in docs/requirements/OPEN_QUESTIONS.md. Write "N/A - infrastructure" if none. -->

- 

## Type of change

- [ ] Feature
- [ ] Bug fix
- [ ] Refactor (no behaviour change)
- [ ] Documentation
- [ ] Infrastructure / CI

## Affected areas

- [ ] bellnova-backend
- [ ] bellnova-web
- [ ] bellnova-mobile
- [ ] infrastructure / CI
- [ ] docs

## Database

- [ ] No schema change
- [ ] Includes a migration (reversible, reviewed `up` and `down`)

## Security and privacy checklist

- [ ] No secrets, credentials, OTPs, tokens or real personal data added
- [ ] All new inputs validated with DTOs
- [ ] Authorisation enforced server-side (organisation membership + permission)
- [ ] Sensitive actions write audit records
- [ ] Logs contain identifiers only, no personal or clinical data

## Verification

<!-- Paste the commands you ran and their results. Do not tick what you did not run. -->

- [ ] `npm run format:check`
- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run test:e2e`
- [ ] `npm run build`

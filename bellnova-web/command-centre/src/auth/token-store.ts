// Moved to the shared package (ADR-012); kept as a re-export so existing imports and tests keep working.
export {
  createTokenStore,
  tokenStore,
  type Channel,
  type SessionEndReason,
  type TokenGrant,
  type TokenStore,
} from '@bellnova/web-session';

/**
 * Re-exports the treasury authorization helpers from session.ts for
 * callers that prefer a dedicated import path.
 */
export {
  TREASURY_REQUIRED_ERROR,
  authorizeTreasury,
  accountsMatch,
  type TreasuryAuthorizationResult,
} from "./session.js";

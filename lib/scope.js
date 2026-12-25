// OAuth scope arithmetic for the stored token (amalit-chrome-extension#30). Pure, so it runs without a browser.
//
// Spec hrn:node:hadronmemory.com:specs:cor:aut:010:02 rule 2: a key's scopes are fixed at issuance and never widen. A token
// granted a narrower scope than this build asks for stays narrower, so the only remedy is a new sign-in.

/** Space-delimited scope string (RFC 6749 §3.3) to its words. Anything that is not a string has none. */
export function scopeWords(scope) {
  return typeof scope === 'string' ? scope.split(/\s+/).filter(Boolean) : [];
}

/**
 * Whether the scope a token was granted covers every scope this build requests. A missing or empty record (every token
 * stored before the scope was recorded) covers nothing: it counts as narrower, so it is stale and fails closed.
 */
export function scopeCoversRequest(granted, requested) {
  const have = new Set(scopeWords(granted));
  const want = scopeWords(requested);
  return want.length > 0 && want.every((w) => have.has(w));
}

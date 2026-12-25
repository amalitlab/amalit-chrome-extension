// The active-organization switcher's rules, kept out of popup.js so they can be tested without a DOM.
//
// There is no personal organization any more (the server dropped `isVisible` and the auto-personal org,
// hrn:node:hadronmemory.com:specs:cor:acl:080:01). The list is the caller's real memberships, and the switcher
// adds "All organizations", which sends no `orgRef`: without it a person in one or more organizations could
// never search or run anything in their own memories, which no organization owns.

export const ALL_ORGANIZATIONS = 'All organizations';

/** The stored choice if it is still one of the caller's organizations, else none ("All organizations"). */
export function pickActiveOrg(list, stored) {
  return stored && list.some((o) => o.id === stored) ? stored : null;
}

/** Options for the switcher: "All organizations" (value '') first, then each organization. */
export function orgSelectOptions(list, active) {
  return [
    { value: '', label: ALL_ORGANIZATIONS, selected: !active },
    ...list.map((o) => ({ value: o.id, label: o.name, selected: o.id === active })),
  ];
}

/** The switcher is shown from one organization up: with none there is nothing to choose between. */
export function showOrgSelect(list) {
  return list.length >= 1;
}

/** Shown where the switcher would be when the list of organizations could not be fetched (amalit-chrome-extension#26). */
export const ORG_FETCH_HINT = "Couldn't load your organizations, so everything shows across all organizations. Reopen the popup to try again.";

/**
 * Fetch the organizations and decide the active one. A failed fetch is not "no memberships": the switcher is hidden either way,
 * but only the failure says why, and falls back to all organizations. The stored choice is left in storage, so the next
 * successful fetch restores it. An unauthorized failure is handed back for the caller to sign out, with no hint.
 * @returns {Promise<{orgs: object[], active: string|null, hint: string|null, unauthorized: boolean}>}
 */
export async function loadOrgChoice({ fetchOrgs, stored }) {
  try {
    const orgs = (await fetchOrgs()) || [];
    return { orgs, active: pickActiveOrg(orgs, stored), hint: null, unauthorized: false };
  } catch (err) {
    if (!err?.unauthorized) console.warn('listOrganizations failed; showing all organizations', err);
    if (err?.unauthorized) return { orgs: [], active: null, hint: null, unauthorized: true };
    return { orgs: [], active: null, hint: ORG_FETCH_HINT, unauthorized: false };
  }
}

/** Put the hint (or nothing) where the switcher would be: text and visibility together, so neither is left from an earlier call. */
export function showOrgHint(el, hint) {
  el.textContent = hint || '';
  el.classList.toggle('hidden', !hint);
}

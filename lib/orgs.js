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
    { value: '', label: ALL_ORGANIZATIONS, selected: active === null },
    ...list.map((o) => ({ value: o.id, label: o.name, selected: o.id === active })),
  ];
}

/** The switcher is shown from one organization up: with none there is nothing to choose between. */
export function showOrgSelect(list) {
  return list.length >= 1;
}

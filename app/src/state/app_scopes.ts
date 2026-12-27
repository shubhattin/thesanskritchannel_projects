/** App scope identifiers, without the Zod schemas of `./data_types` (safe to import on any page). */

/** Identifier for projects portal (Texts Management) */
export const APP_SCOPE_ID_PROJECT_PORTAL = 'projects_portal' as const;
/** Identifier for Lekha Publishing and Management */
export const APP_SCOPE_ID_LEKHA = 'lekha' as const;

export const APP_SCOPE_IDENTIFIERS = {
  [APP_SCOPE_ID_PROJECT_PORTAL]: 'Projects Portal',
  [APP_SCOPE_ID_LEKHA]: 'Lekha'
};

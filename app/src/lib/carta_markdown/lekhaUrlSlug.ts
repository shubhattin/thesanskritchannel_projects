/** Matches API storage normalization for lekha `url_slug` (alphanumeric + hyphens). */
export function lekhaUrlSlugify(raw: string) {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
}

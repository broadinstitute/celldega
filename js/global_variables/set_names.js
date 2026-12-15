/**
 * Names of sets from several sources, as celldega.set.concat_sets writes them:
 * `<source>::<set>`, e.g. 'graphst::3' for domain 3 of GraphST's clustering.
 * Sources often reuse set ids ('0', '1', ... in every clustering), so the
 * source says which clustering a set belongs to. A Yearbook of one dataset in
 * several colors shows each set in the portrait of its source's column
 * (viz/yearbook_panels.js).
 */

/**
 * The source and set of a `<source>::<set>` name, split at its first '::'.
 *
 * @returns {{source: string, category: string}|null} Null for other names.
 */
export const split_set_name = (name) => {
  const text = String(name ?? '');
  const at = text.indexOf('::');
  if (at <= 0 || at + 2 >= text.length) return null;
  return { source: text.slice(0, at), category: text.slice(at + 2) };
};

/**
 * Which of `attrs` (cell attribute columns) a set source names: the column
 * named `source`, else the first named so ignoring case or ending in
 * `_<source>` (e.g. 'graphst' names 'domain_graphst').
 *
 * @returns {number} The column's index, or -1.
 */
export const attribute_of_source = (attrs, source) => {
  const names = (attrs || []).map(String);
  const exact = names.indexOf(String(source));
  if (exact >= 0) return exact;
  const lower = String(source).toLowerCase();
  return names.findIndex((attr) => {
    const name = attr.toLowerCase();
    return name === lower || name.endsWith(`_${lower}`);
  });
};

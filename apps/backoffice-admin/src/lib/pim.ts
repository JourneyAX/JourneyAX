export const states = ['draft', 'review', 'returned', 'approved'] as const;
export type State = (typeof states)[number];
export type Copy = { name: string; category: string; description: string };
export type Product = Copy & {
  sku: string;
  material: string;
  unit: string;
  sourceName: string;
  path: string[];
  status: State;
  revision: number;
  editor: string;
  reason?: string;
  specs: { name: string; value: string }[];
  channels: Record<string, { status: string; reference?: string; reason?: string }>;
  history: { actor: string; action: string; at: string }[];
};
export function cleanCopy(input: Copy): Copy {
  const clean = (s: string, limit: number) => {
    if (typeof s !== 'string' || s.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s))
      throw Error('Invalid product content');
    return s.trim();
  };
  return {
    name: clean(input.name, 255),
    category: clean(input.category, 180),
    description: clean(input.description, 4000),
  };
}
export function missing(row: Copy) {
  return (['name', 'category', 'description'] as const).filter((k) => !row[k]?.trim());
}
export function transition(
  row: Product,
  actor: string,
  action: string,
  input: Copy,
  reason: string,
  reviewer: boolean
): Partial<Product> {
  const author = row.status === 'draft' || row.status === 'returned';
  if (author && ['save', 'submit'].includes(action)) {
    const copy = cleanCopy(input);
    if (action === 'submit' && missing(copy).length) throw Error('Complete required fields');
    return { ...copy, editor: actor, status: action === 'save' ? 'draft' : 'review', reason: '' };
  }
  if (row.status === 'review' && reviewer && actor !== row.editor && actor && row.editor) {
    if (action === 'return' && typeof reason === 'string' && reason.trim() && reason.length <= 400)
      return { status: 'returned', reason: reason.trim() };
    if (action === 'approve' && !missing(row).length) return { status: 'approved', reason: '' };
  }
  throw Error('Check review state and approver');
}

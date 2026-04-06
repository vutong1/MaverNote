import type { Category } from '@/types';

export type CreatableCategoryType = 'project' | 'document' | 'folder' | 'section';

export function resolveParentForNewItem(
  categories: Category[],
  selectedId: string | null,
  kind: CreatableCategoryType
): string | null {
  const findSection = (name: string) =>
    categories.find((c) => c.type === 'section' && c.name === name)?.id ?? null;

  if (kind === 'section') return null;

  if (!selectedId) {
    if (kind === 'folder') {
      return findSection('Tasks Overall Epic') ?? findSection('Project Breakdown Tasks');
    }
    return findSection('Project Breakdown Tasks') ?? findSection('Tasks Overall Epic');
  }

  const sel = categories.find((c) => c.id === selectedId);
  if (!sel) {
    if (kind === 'folder') return findSection('Tasks Overall Epic');
    return findSection('Project Breakdown Tasks');
  }

  if (kind === 'folder') {
    if (sel.type === 'section') return sel.id;
    return sel.parent_id;
  }

  if (kind === 'project' || kind === 'document') {
    if (sel.type === 'section' || sel.type === 'folder') return sel.id;
    return sel.parent_id;
  }

  return null;
}

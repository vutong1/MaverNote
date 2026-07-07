'use client';

import { useMemo } from 'react';
import { Category } from '@/types';
import {
  Folder,
  FileText,
  LayoutGrid,
  Layers,
  Plus,
} from 'lucide-react';

interface FolderViewProps {
  categoryId: string;
  categoryName: string;
  categoryType: Category['type'];
  categories: Category[];
  onSelectCategory: (id: string) => void;
  onCreateCategoryItem: (params: {
    name: string;
    type: Category['type'];
    parent_id: string | null;
  }) => Promise<void>;
}

function getChildIcon(type: string) {
  if (type === 'document') return <FileText size={22} className="text-[#007aff]" />;
  if (type === 'project') return <LayoutGrid size={22} className="text-[#af52de]" />;
  if (type === 'folder') return <Folder size={22} className="text-[#ff9500]" />;
  if (type === 'section') return <Layers size={22} className="text-[#86868b]" />;
  return <FileText size={22} className="text-[#aeaeb2]" />;
}

function getTypeLabel(type: string) {
  if (type === 'document') return 'Document';
  if (type === 'project') return 'Project';
  if (type === 'folder') return 'Folder';
  if (type === 'section') return 'Section';
  return type;
}

export default function FolderView({
  categoryId,
  categoryName,
  categoryType,
  categories,
  onSelectCategory,
  onCreateCategoryItem,
}: FolderViewProps) {
  const children = useMemo(
    () =>
      categories
        .filter((c) => c.parent_id === categoryId)
        .sort((a, b) => a.sort_order - b.sort_order),
    [categories, categoryId]
  );

  const isSection = categoryType === 'section';

  const handleQuickCreate = async (type: Category['type'], label: string) => {
    const name = prompt(`Enter ${label} name:`);
    if (!name?.trim()) return;
    await onCreateCategoryItem({ name: name.trim(), type, parent_id: categoryId });
  };

  const headerIcon = isSection ? (
    <Layers size={24} className="text-[#86868b]" />
  ) : (
    <Folder size={24} className="text-[#ff9500]" />
  );

  return (
    <div className="flex-1 overflow-auto p-6 sm:p-8 pb-28">
      <div className="w-full">
        <div className="flex items-center gap-3.5 mb-8">
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm"
            style={{ background: isSection ? '#636366' : '#ff9500' }}
          >
            {isSection
              ? <Layers size={24} className="text-white" />
              : <Folder size={24} className="text-white" />
            }
          </div>
          <div>
            <h2 className="text-[20px] font-bold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.025em' }}>{categoryName}</h2>
            <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
              {isSection ? 'Section' : 'Folder'} · {children.length} item{children.length !== 1 ? 's' : ''}
            </p>
          </div>
        </div>

        {children.length === 0 ? (
          <div
            className="text-center py-16 rounded-2xl"
            style={{ border: '2px dashed var(--border-color)', background: 'var(--sidebar-hover)' }}
          >
            {isSection ? (
              <Layers size={44} className="mx-auto mb-3" style={{ color: 'var(--text-tertiary)' }} />
            ) : (
              <Folder size={44} className="mx-auto mb-3" style={{ color: 'var(--text-tertiary)' }} />
            )}
            <p className="text-[14px] mb-5" style={{ color: 'var(--text-tertiary)' }}>
              {isSection ? 'This section is empty' : 'This folder is empty'}
            </p>
            <div className="flex items-center justify-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => handleQuickCreate('project', 'New project')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold rounded-xl transition-all"
                style={{ color: '#af52de', background: 'rgba(175,82,222,0.10)' }}
              >
                <LayoutGrid size={14} />
                Add Project
              </button>
              <button
                type="button"
                onClick={() => handleQuickCreate('document', 'Document')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold rounded-xl transition-all"
                style={{ color: '#007aff', background: 'rgba(0,122,255,0.10)' }}
              >
                <FileText size={14} />
                Add Document
              </button>
              <button
                type="button"
                onClick={() => handleQuickCreate('folder', 'Folder')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold rounded-xl transition-all"
                style={{ color: '#ff9500', background: 'rgba(255,149,0,0.10)' }}
              >
                <Folder size={14} />
                Add Folder
              </button>
              {isSection && (
                <button
                  type="button"
                  onClick={() => handleQuickCreate('section', 'Section')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold rounded-xl transition-all"
                  style={{ color: 'var(--text-secondary)', background: 'var(--sidebar-hover)' }}
                >
                  <Layers size={14} />
                  Add Sub-section
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3">
              {children.map((child) => (
                <button
                  key={child.id}
                  type="button"
                  onClick={() => onSelectCategory(child.id)}
                  className="flex items-start gap-3.5 p-4 rounded-xl transition-all text-left group"
                  style={{
                    background: 'var(--card-bg-solid)',
                    border: '1px solid var(--border-color)',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'rgba(0,122,255,0.20)'; e.currentTarget.style.boxShadow = '0 2px 12px rgba(0,122,255,0.08)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--border-color)'; e.currentTarget.style.boxShadow = 'none'; }}
                >
                  <div className="mt-0.5 shrink-0">{getChildIcon(child.type)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold truncate transition-colors" style={{ color: 'var(--text-primary)' }}>
                      {child.name}
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>{getTypeLabel(child.type)}</div>
                  </div>
                </button>
              ))}
            </div>

            <div className="mt-5 flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => handleQuickCreate('project', 'New project')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Plus size={12} />
                Project
              </button>
              <button
                type="button"
                onClick={() => handleQuickCreate('document', 'Document')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Plus size={12} />
                Document
              </button>
              <button
                type="button"
                onClick={() => handleQuickCreate('folder', 'Folder')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Plus size={12} />
                Folder
              </button>
              {isSection && (
                <button
                  type="button"
                  onClick={() => handleQuickCreate('section', 'Section')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Plus size={12} />
                  Section
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

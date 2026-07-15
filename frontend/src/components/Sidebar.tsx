'use client';

import { useState, useEffect, useRef, useMemo, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  Folder,
  FileText,
  Search,
  Plus,
  LayoutGrid,
  X,
  Pencil,
  Trash2,
  Copy,
  Layers,
  Sun,
  Moon,
  Users,
} from 'lucide-react';
import { Category, CategoryDropAction, CategoryTree } from '@/types';
import { resolveParentForNewItem } from '@/lib/resolve-category-parent';
import { useTheme } from '@/lib/theme-context';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import WorkspaceMembersModal from '@/components/WorkspaceMembersModal';

const sidebarShellBg = [
  'linear-gradient(180deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.07) 46%, rgba(255,255,255,0.03) 100%)',
  'linear-gradient(135deg, color-mix(in srgb, var(--card-bg-solid) 78%, transparent) 0%, color-mix(in srgb, var(--surface-elevated) 58%, transparent) 100%)',
].join(', ');

const sidebarControlStyle: CSSProperties = {
  background: 'color-mix(in srgb, var(--card-bg-solid) 52%, transparent)',
  border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.24))',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.20)',
  color: 'var(--text-secondary)',
};

const sidebarIconButtonClass = 'p-1.5 rounded-xl shrink-0 transition-all active:scale-95';
const sidebarPanelStyle: CSSProperties = {
  background: 'linear-gradient(180deg, color-mix(in srgb, var(--card-bg-solid) 32%, transparent), color-mix(in srgb, var(--card-bg-solid) 56%, transparent))',
  borderTop: '1px solid color-mix(in srgb, var(--text-primary) 8%, transparent)',
};

const createItemStyle: CSSProperties = {
  background: 'color-mix(in srgb, var(--card-bg-solid) 34%, transparent)',
  border: '1px solid transparent',
};

interface SidebarProps {
  categories: Category[];
  selectedCategory: string | null;
  onSelectCategory: (id: string | null) => void;
  onCreateCategoryItem: (params: { name: string; type: Category['type']; parent_id: string | null }) => Promise<void>;
  onRenameCategory: (id: string, name: string) => Promise<void>;
  onDeleteCategory: (id: string) => Promise<void>;
  onDuplicateCategory: (id: string) => Promise<void>;
  onMoveCategory: (dragId: string, action: CategoryDropAction) => Promise<void>;
  onManageMembers?: (categoryId: string) => void;
}

function buildTree(categories: Category[]): CategoryTree[] {
  const map = new Map<string, CategoryTree>();
  const roots: CategoryTree[] = [];

  categories.forEach((cat) => map.set(cat.id, { ...cat, children: [] }));
  categories.forEach((cat) => {
    const node = map.get(cat.id)!;
    if (cat.parent_id && map.has(cat.parent_id)) {
      map.get(cat.parent_id)!.children.push(node);
    } else if (!cat.parent_id) {
      roots.push(node);
    }
  });

  return roots.sort((a, b) => a.sort_order - b.sort_order);
}

function getIcon(type: string) {
  if (type === 'document') return <FileText size={15} className="text-[#007aff]" />;
  if (type === 'section') return <Layers size={15} className="text-[#86868b]" />;
  if (type === 'folder') return <Folder size={15} className="text-[#ff9500]" />;
  if (type === 'project') return <LayoutGrid size={15} className="text-[#af52de]" />;
  return <FileText size={15} className="text-[#aeaeb2]" />;
}

function isDescendantOf(nodeId: string, ancestorId: string, map: Map<string, CategoryTree>): boolean {
  let current = map.get(nodeId);
  let depth = 0;
  while (current && depth < 50) {
    if (current.id === ancestorId) return true;
    current = current.parent_id ? map.get(current.parent_id) : undefined;
    depth++;
  }
  return false;
}

type SidebarDropHint =
  | null
  | { scope: 'root' }
  | { scope: 'node'; nodeId: string; zone: 'before' | 'after' | 'inside' };

function dropZoneFromPointer(e: React.DragEvent, isContainer: boolean): 'before' | 'after' | 'inside' {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const y = e.clientY - rect.top;
  const h = Math.max(rect.height, 1);
  if (isContainer) {
    if (y < h * 0.28) return 'before';
    if (y > h * 0.72) return 'after';
    return 'inside';
  }
  return y < h * 0.5 ? 'before' : 'after';
}

/** Facebook-style vertical thread lines: `mask[i]` means “ancestor level i has a younger sibling”, so the spine continues. */
function SidebarTreeGuides({ mask }: { mask: boolean[] }) {
  if (mask.length === 0) return null;
  const lineColor = 'color-mix(in srgb, var(--text-tertiary) 28%, transparent)';
  return (
    <div className="flex shrink-0 self-stretch" aria-hidden>
      {mask.map((continues, i) => {
        const isElbow = i === mask.length - 1;
        if (!isElbow) {
          return (
            <div key={i} className="w-[38px] relative shrink-0">
              {continues ? (
                <span
                  className="absolute left-[19px] top-0 bottom-0 w-[2px] -translate-x-1/2"
                  style={{ background: lineColor }}
                />
              ) : null}
            </div>
          );
        }
        return (
          <div key={i} className="w-[38px] relative shrink-0 self-stretch min-h-[32px]">
            <div
              className="absolute top-0 border-l-2 border-b-2 pointer-events-none"
              style={{
                borderColor: lineColor,
                left: '18px',
                width: '20px',
                height: '50%',
                borderBottomLeftRadius: '14px'
              }}
            />
            {continues ? (
              <span
                className="absolute left-[19px] top-1/2 bottom-0 w-[2px] -translate-x-1/2"
                style={{ background: lineColor }}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function TreeNode({
  node,
  selectedId,
  onSelect,
  onBranchAddClick,
  onRenameCategory,
  onRowContextMenu,
  onMoveCategory,
  rowEditRequest,
  allNodesMap,
  draggingId,
  dropHint,
  setDropHint,
  onCategoryDragStart,
  depth = 0,
  treeLineMask = [],
}: {
  node: CategoryTree;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onBranchAddClick: (e: React.MouseEvent, parentId: string) => void;
  onRenameCategory: (id: string, name: string) => Promise<void>;
  onRowContextMenu: (e: React.MouseEvent, node: CategoryTree) => void;
  onMoveCategory: (dragId: string, action: CategoryDropAction) => Promise<void>;
  rowEditRequest: { id: string; pulse: number } | null;
  allNodesMap: Map<string, CategoryTree>;
  draggingId: string | null;
  dropHint: SidebarDropHint;
  setDropHint: (hint: SidebarDropHint) => void;
  onCategoryDragStart: (id: string) => void;
  depth?: number;
  treeLineMask?: boolean[];
}) {
  const [expanded, setExpanded] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [editName, setEditName] = useState(node.name);
  const lastSavedName = useRef(node.name);
  const subtreeWrapRef = useRef<HTMLDivElement>(null);

  const hasChildren = node.children.length > 0;
  const isSection = node.type === 'section';
  const isFolder = node.type === 'folder';
  const isContainer = isSection || isFolder;
  const isActive = selectedId === node.id;
  const canRename = ['section', 'folder', 'project', 'document'].includes(node.type);

  useEffect(() => {
    if (!renaming) {
      setEditName(node.name);
      lastSavedName.current = node.name;
    }
  }, [node.name, renaming]);

  useEffect(() => {
    if (rowEditRequest?.id === node.id && rowEditRequest.pulse > 0) {
      setEditName(node.name);
      setRenaming(true);
    }
  }, [rowEditRequest?.id, rowEditRequest?.pulse, node.id, node.name]);

  const commitRename = async () => {
    const trimmed = editName.trim();
    if (!trimmed || trimmed === lastSavedName.current) {
      setRenaming(false);
      setEditName(lastSavedName.current);
      return;
    }
    try {
      await onRenameCategory(node.id, trimmed);
      lastSavedName.current = trimmed;
    } catch {
      setEditName(lastSavedName.current);
    } finally {
      setRenaming(false);
    }
  };

  const cancelRename = () => {
    setRenaming(false);
    setEditName(lastSavedName.current);
  };

  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation();
    e.dataTransfer.setData('text/plain', node.id);
    e.dataTransfer.effectAllowed = 'move';
    onCategoryDragStart(node.id);
  };

  const showBeforeLine =
    draggingId &&
    draggingId !== node.id &&
    dropHint?.scope === 'node' &&
    dropHint.nodeId === node.id &&
    dropHint.zone === 'before';
  const showAfterLine =
    draggingId &&
    draggingId !== node.id &&
    dropHint?.scope === 'node' &&
    dropHint.nodeId === node.id &&
    dropHint.zone === 'after';
  const showInside =
    draggingId &&
    draggingId !== node.id &&
    isContainer &&
    dropHint?.scope === 'node' &&
    dropHint.nodeId === node.id &&
    dropHint.zone === 'inside';

  const handleRowDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!draggingId || draggingId === node.id) return;
    e.dataTransfer.dropEffect = 'move';
    const zone = dropZoneFromPointer(e, isContainer);
    setDropHint({ scope: 'node', nodeId: node.id, zone });
  };

  const handleRowDragLeave = (e: React.DragEvent) => {
    e.stopPropagation();
    const related = e.relatedTarget as Node | null;
    if (related && subtreeWrapRef.current?.contains(related)) return;
    if (dropHint?.scope === 'node' && dropHint.nodeId === node.id) setDropHint(null);
  };

  const handleRowDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDropHint(null);
    const dragId = e.dataTransfer.getData('text/plain');
    if (!dragId || dragId === node.id) return;
    if (isDescendantOf(node.id, dragId, allNodesMap)) return;

    const dragNode = allNodesMap.get(dragId);
    if (!dragNode) return;

    const zone = dropZoneFromPointer(e, isContainer);

    if (zone === 'inside') {
      if (!isContainer) return;
      if (node.parent_id === dragId) return;
      if (isFolder && dragNode.type === 'section') return;
      void onMoveCategory(dragId, { kind: 'into', parentId: node.id });
      if (!expanded) setExpanded(true);
      return;
    }

    const refParent = node.parent_id ? allNodesMap.get(node.parent_id) : null;
    if (refParent?.type === 'folder' && dragNode.type === 'section') return;

    if (zone === 'before') {
      void onMoveCategory(dragId, { kind: 'before', siblingId: node.id });
      return;
    }

    void onMoveCategory(dragId, { kind: 'after', siblingId: node.id });
  };

  return (
    <div className="relative" ref={subtreeWrapRef}>
      {showBeforeLine && (
        <div
          className="pointer-events-none absolute left-0 right-0 top-0 z-10 h-0.5 -translate-y-px rounded-full bg-blue-500 shadow-[0_0_0_1px_rgba(59,130,246,0.35)]"
          style={{ marginLeft: `${8 + depth * 16}px` }}
          aria-hidden
        />
      )}
      <div className="flex items-stretch min-w-0">
        <SidebarTreeGuides mask={treeLineMask} />
        <div
          draggable={!renaming}
          onDragStart={handleDragStart}
          onDragOver={handleRowDragOver}
          onDragLeave={handleRowDragLeave}
          onDrop={handleRowDrop}
          className={`sidebar-item flex flex-1 min-w-0 items-center gap-2 py-[7px] px-2.5 rounded-lg cursor-pointer text-[13px] group ${
            isActive ? 'active' : ''
          } ${isSection ? 'mt-4 first:mt-0' : ''} ${
            showInside ? 'ring-2 ring-[var(--primary)] bg-[var(--primary-light)] shadow-sm' : ''
          }`}
          style={{ paddingLeft: treeLineMask.length > 0 ? 2 : 10 + depth * 18 }}
          onClick={() => {
            if (hasChildren || isContainer) setExpanded(!expanded);
            onSelect(node.id);
          }}
        onContextMenu={
          canRename
            ? (e) => {
                e.preventDefault();
                e.stopPropagation();
                onRowContextMenu(e, node);
              }
            : undefined
        }
      >
        {hasChildren || isContainer ? (
          <button
            type="button"
            className="p-0.5 hover:bg-[var(--sidebar-hover)] rounded-md transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(!expanded);
            }}
            onContextMenu={(e) => e.stopPropagation()}
          >
            {expanded ? <ChevronDown size={12} className="text-mav-tertiary" /> : <ChevronRight size={12} className="text-mav-tertiary" />}
          </button>
        ) : null}
        {getIcon(node.type)}
        {renaming ? (
          <input
            type="text"
            autoFocus
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            onBlur={() => void commitRename()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void commitRename();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                cancelRename();
              }
            }}
            className={`flex-1 min-w-0 rounded-lg border border-[var(--primary)] bg-[var(--input-bg)] px-2 py-0.5 text-[13px] focus:outline-none focus:ring-2 focus:ring-[var(--ring-color)] ${
              isSection ? 'font-semibold uppercase text-[11px] tracking-wider' : ''
            }`}
          />
        ) : (
          <span
            title={node.name}
            className={`flex-1 truncate min-w-0 ${canRename ? 'cursor-text select-none' : ''} ${
              isSection ? 'font-semibold text-mav-secondary uppercase text-[11px] tracking-wider' : ''
            }`}
            onDoubleClick={(e) => {
              if (!canRename) return;
              e.stopPropagation();
              setEditName(node.name);
              setRenaming(true);
            }}
          >
            {node.name}
          </span>
        )}
        {isSection && (
          <button
            type="button"
            data-sidebar-branch-add-trigger
            className="opacity-0 group-hover:opacity-100 p-0.5 hover:bg-[var(--sidebar-hover)] rounded-md transition-all"
            onClick={(e) => {
              e.stopPropagation();
              onBranchAddClick(e, node.id);
            }}
            onContextMenu={(e) => e.stopPropagation()}
          >
            <Plus size={13} className="text-mav-tertiary" />
          </button>
        )}
        {isFolder && (
          <>
            <button
              type="button"
              data-sidebar-branch-add-trigger
              className="opacity-0 group-hover:opacity-100 p-0.5 hover:bg-[var(--sidebar-hover)] rounded-md shrink-0 transition-all"
              onClick={(e) => {
                e.stopPropagation();
                onBranchAddClick(e, node.id);
              }}
              onContextMenu={(e) => e.stopPropagation()}
              aria-label="Add project, document, or folder"
            >
              <Plus size={13} className="text-mav-tertiary" />
            </button>
            <span className="text-[10px] text-mav-tertiary bg-[var(--sidebar-hover)] px-1.5 py-0.5 rounded-full shrink-0 font-medium">
              {node.children.length}
            </span>
          </>
        )}
        </div>
      </div>
      {expanded && hasChildren && (
        <div>
          {node.children
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((child, idx, arr) => (
            <TreeNode
              key={child.id}
              node={child}
              selectedId={selectedId}
              onSelect={onSelect}
              onBranchAddClick={onBranchAddClick}
              onRenameCategory={onRenameCategory}
              onRowContextMenu={onRowContextMenu}
              onMoveCategory={onMoveCategory}
              rowEditRequest={rowEditRequest}
              allNodesMap={allNodesMap}
              draggingId={draggingId}
              dropHint={dropHint}
              setDropHint={setDropHint}
              onCategoryDragStart={onCategoryDragStart}
              depth={depth + 1}
              treeLineMask={[...treeLineMask, idx < arr.length - 1]}
            />
          ))}
        </div>
      )}
      {showAfterLine && (
        <div
          className="pointer-events-none relative z-10 mx-2 h-0.5 rounded-full bg-blue-500 shadow-[0_0_0_1px_rgba(59,130,246,0.35)]"
          style={{ marginLeft: `${8 + depth * 16}px` }}
          aria-hidden
        />
      )}
    </div>
  );
}

function NewMenuIconProject() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-xl bg-[#af52de]" style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28), 0 10px 18px -14px rgba(175,82,222,0.8)' }}>
      <LayoutGrid size={13} strokeWidth={2} className="text-white" />
    </span>
  );
}

function NewMenuIconDocument() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-xl bg-[#007aff]" style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28), 0 10px 18px -14px rgba(0,122,255,0.8)' }}>
      <FileText size={13} strokeWidth={2} className="text-white" />
    </span>
  );
}

function NewMenuIconFolderGlyph() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-xl bg-[#ff9500]" style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28), 0 10px 18px -14px rgba(255,149,0,0.8)' }}>
      <Folder size={13} strokeWidth={2} className="text-white" />
    </span>
  );
}

function NewMenuIconSection() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-xl bg-[#636366]" style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.24), 0 10px 18px -14px rgba(99,99,102,0.75)' }}>
      <Layers size={13} strokeWidth={2} className="text-white" />
    </span>
  );
}

type CreateModal =
  | { mode: 'project'; name: string }
  | { mode: 'document'; name: string }
  | { mode: 'section'; name: string }
  | { mode: 'folder'; name: string };

export default function Sidebar({
  categories,
  selectedCategory,
  onSelectCategory,
  onCreateCategoryItem,
  onRenameCategory,
  onDeleteCategory,
  onDuplicateCategory,
  onMoveCategory,
  onManageMembers,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [newOpen, setNewOpen] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [modal, setModal] = useState<CreateModal | null>(null);
  const [saving, setSaving] = useState(false);
  const [branchAddMenu, setBranchAddMenu] = useState<{ parentId: string; x: number; y: number } | null>(null);
  const [createContextCategoryId, setCreateContextCategoryId] = useState<string | null>(null);
  const [rowContextMenu, setRowContextMenu] = useState<{
    x: number;
    y: number;
    node: Pick<CategoryTree, 'id' | 'name' | 'type'>;
  } | null>(null);
  const [rowEditRequest, setRowEditRequest] = useState<{ id: string; pulse: number } | null>(null);
  const [deleteModal, setDeleteModal] = useState<{ id: string; name: string } | null>(null);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<SidebarDropHint>(null);
  const { resolvedTheme, toggle: toggleTheme } = useTheme();
  const { user: authUser, logout } = useAuth();
  const { workspaces, currentWorkspace, switchWorkspace } = useWorkspace();
  const router = useRouter();
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false);
  const wsDropdownRef = useRef<HTMLDivElement>(null);
  const [showWsMembers, setShowWsMembers] = useState(false);

  // Close workspace dropdown on outside click
  useEffect(() => {
    if (!wsDropdownOpen) return;
    const handler = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      const insideTrigger = wsDropdownRef.current?.contains(target);
      const insidePortal = target.closest?.('[data-ws-dropdown]');
      if (!insideTrigger && !insidePortal) {
        setWsDropdownOpen(false);
      }
    };
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [wsDropdownOpen]);

  useEffect(() => {
    const clearDrag = () => {
      setDraggingId(null);
      setDropHint(null);
    };
    window.addEventListener('dragend', clearDrag);
    return () => window.removeEventListener('dragend', clearDrag);
  }, []);

  useEffect(() => {
    if (deleteModal) setDeleteConfirmInput('');
  }, [deleteModal?.id]);

  useEffect(() => {
    if (!branchAddMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-sidebar-branch-menu]') || t.closest('[data-sidebar-branch-add-trigger]')) return;
      setBranchAddMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [branchAddMenu]);

  useEffect(() => {
    if (!rowContextMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-sidebar-row-context-menu]')) return;
      setRowContextMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [rowContextMenu]);

  const tree = useMemo(() => buildTree(categories), [categories]);

  const allNodesMap = useMemo(() => {
    const map = new Map<string, CategoryTree>();
    const addToMap = (nodes: CategoryTree[]) => {
      for (const n of nodes) {
        map.set(n.id, n);
        if (n.children.length) addToMap(n.children);
      }
    };
    addToMap(tree);
    return map;
  }, [tree]);

  const filteredTree = searchQuery
    ? tree
        .map((node) => ({
          ...node,
          children: node.children.filter((c) => c.name.toLowerCase().includes(searchQuery.toLowerCase())),
        }))
        .filter(
          (node) =>
            node.name.toLowerCase().includes(searchQuery.toLowerCase()) || node.children.length > 0
        )
    : tree;

  const effectiveCreateSelection = createContextCategoryId ?? selectedCategory;

  const openProjectModal = (contextId?: string | null) => {
    setCreateContextCategoryId(contextId ?? null);
    setModal({ mode: 'project', name: '' });
  };
  const openDocumentModal = (contextId?: string | null) => {
    setCreateContextCategoryId(contextId ?? null);
    setModal({ mode: 'document', name: '' });
  };
  const openFolderModal = (contextId?: string | null) => {
    setCreateContextCategoryId(contextId ?? null);
    setModal({ mode: 'folder', name: '' });
  };
  const openSectionModal = () => {
    setCreateContextCategoryId(null);
    setModal({ mode: 'section', name: '' });
  };

  const closeModal = () => {
    if (saving) return;
    setModal(null);
    setCreateContextCategoryId(null);
  };

  const submitModal = async () => {
    if (!modal) return;
    const name = modal.name.trim();
    if (!name) return;

    let type: Category['type'];
    let parent_id: string | null;

    if (modal.mode === 'project') {
      type = 'project';
      parent_id = resolveParentForNewItem(categories, effectiveCreateSelection, 'project');
    } else if (modal.mode === 'document') {
      type = 'document';
      parent_id = resolveParentForNewItem(categories, effectiveCreateSelection, 'document');
    } else if (modal.mode === 'section') {
      type = 'section';
      const sel = effectiveCreateSelection
        ? categories.find((c) => c.id === effectiveCreateSelection)
        : null;
      parent_id = sel?.type === 'section' ? sel.id : null;
    } else {
      type = 'folder';
      parent_id = resolveParentForNewItem(categories, effectiveCreateSelection, 'folder');
    }

    setSaving(true);
    try {
      await onCreateCategoryItem({ name, type, parent_id });
      setModal(null);
      setCreateContextCategoryId(null);
    } finally {
      setSaving(false);
    }
  };

  const openBranchAddMenu = (e: React.MouseEvent, parentId: string) => {
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const menuWidth = 176;
    const x = Math.min(rect.left, window.innerWidth - menuWidth - 8);
    const y = Math.min(rect.bottom + 4, window.innerHeight - 120);
    setBranchAddMenu({ parentId, x, y });
  };

  const pickBranchMenu = (mode: 'project' | 'document' | 'folder') => {
    if (!branchAddMenu) return;
    const { parentId } = branchAddMenu;
    setBranchAddMenu(null);
    if (mode === 'project') openProjectModal(parentId);
    else if (mode === 'document') openDocumentModal(parentId);
    else openFolderModal(parentId);
  };

  const openRowContextMenu = (e: React.MouseEvent, node: CategoryTree) => {
    setBranchAddMenu(null);
    const menuW = 200;
    const menuH = 132;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
    setRowContextMenu({
      x,
      y,
      node: { id: node.id, name: node.name, type: node.type },
    });
  };

  const triggerRowInlineEdit = (id: string) => {
    setRowContextMenu(null);
    setRowEditRequest((prev) => ({ id, pulse: (prev?.pulse ?? 0) + 1 }));
  };

  const confirmDeleteCategory = async () => {
    if (!deleteModal || deleteConfirmInput.trim() !== 'delete') return;
    setDeleteBusy(true);
    try {
      await onDeleteCategory(deleteModal.id);
      setDeleteModal(null);
      setRowContextMenu(null);
    } catch (err) {
      console.error(err);
    } finally {
      setDeleteBusy(false);
    }
  };

  const asideClass = collapsed
    ? 'w-[56px] min-w-[56px]'
    : 'w-[260px] min-w-[260px]';

  // Publish sidebar width so the dock can avoid overlapping it
  useEffect(() => {
    const w = collapsed ? 56 : 260;
    document.documentElement.style.setProperty('--sidebar-width', `${w}px`);
    return () => { document.documentElement.style.removeProperty('--sidebar-width'); };
  }, [collapsed]);

  return (
    <aside
      className={`${asideClass} flex flex-col h-full transition-[width] duration-300 ease-out`}
      style={{
        background: sidebarShellBg,
        backdropFilter: 'blur(30px) saturate(190%)',
        WebkitBackdropFilter: 'blur(30px) saturate(190%)',
        borderRight: '1px solid color-mix(in srgb, var(--text-primary) 9%, rgba(255,255,255,0.30))',
        boxShadow: 'inset -1px 0 0 rgba(255,255,255,0.16), 10px 0 36px -34px rgba(0,0,0,0.55)',
      }}
    >
      <div
        className="p-3 pb-2.5"
        style={{ borderBottom: collapsed ? 'none' : '1px solid color-mix(in srgb, var(--text-primary) 7%, transparent)' }}
      >
        {!collapsed && (
          <div className="flex items-center gap-1.5 mb-3">
            {/* Workspace switcher button */}
            <div ref={wsDropdownRef} className="relative flex-1 min-w-0">
              <button
                type="button"
                className="w-full flex items-center gap-2 rounded-2xl px-2 py-1.5 transition-all group active:scale-[0.99]"
                style={sidebarControlStyle}
                onClick={() => setWsDropdownOpen(v => !v)}
                title="Switch workspace"
              >
                <div
                  className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0 text-white font-bold text-[13px] select-none"
                  style={{
                    background: currentWorkspace?.color ?? 'var(--primary)',
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28), 0 10px 18px -14px rgba(0,0,0,0.45)',
                  }}
                >
                  {currentWorkspace ? currentWorkspace.name.charAt(0).toUpperCase() : 'W'}
                </div>
                <div className="min-w-0 flex-1 text-left">
                  <div className="text-[13px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {currentWorkspace?.name ?? 'No workspace'}
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                    {currentWorkspace?.role ?? ''}
                  </div>
                </div>
                <ChevronDown size={13} className="shrink-0 transition-transform" style={{ color: 'var(--text-tertiary)', transform: wsDropdownOpen ? 'rotate(180deg)' : '' }} />
              </button>
              {/* Workspace dropdown portal */}
              {wsDropdownOpen && typeof document !== 'undefined' && createPortal(
                <div
                  data-ws-dropdown
                  className="fixed z-[200] min-w-[220px] max-w-[280px] rounded-2xl py-1.5"
                  style={{
                    background: sidebarShellBg,
                    border: '1px solid color-mix(in srgb, var(--text-primary) 9%, rgba(255,255,255,0.30))',
                    boxShadow: '0 18px 45px -26px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.24)',
                    backdropFilter: 'blur(28px) saturate(190%)',
                    WebkitBackdropFilter: 'blur(28px) saturate(190%)',
                    top: (() => {
                      const rect = wsDropdownRef.current?.querySelector('button')?.getBoundingClientRect();
                      return rect ? `${rect.bottom + 6}px` : '60px';
                    })(),
                    left: (() => {
                      const rect = wsDropdownRef.current?.querySelector('button')?.getBoundingClientRect();
                      return rect ? `${rect.left}px` : '8px';
                    })(),
                  }}
                >
                  {workspaces.map(ws => (
                    <button
                      key={ws.id}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-[var(--bg-hover)] transition-colors text-left"
                      style={{ color: currentWorkspace?.id === ws.id ? 'var(--primary)' : 'var(--text-primary)' }}
                      onClick={() => { switchWorkspace(ws); setWsDropdownOpen(false); router.push(getWorkspaceUrl(ws)); }}
                    >
                      <div className="w-6 h-6 rounded-md flex items-center justify-center shrink-0 text-white text-[11px] font-bold" style={{ background: ws.color }}>
                        {ws.name.charAt(0).toUpperCase()}
                      </div>
                      <span className="truncate flex-1">{ws.name}</span>
                      {currentWorkspace?.id === ws.id && (
                        <Check size={12} strokeWidth={3} className="text-[var(--primary)] shrink-0" aria-hidden />
                      )}
                    </button>
                  ))}
                  <div className="border-t my-1" style={{ borderColor: 'var(--border-light)' }} />
                  {(currentWorkspace?.role === 'owner' || currentWorkspace?.role === 'admin') && (
                    <button
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-[var(--bg-hover)] transition-colors text-left"
                      style={{ color: 'var(--text-secondary)' }}
                      onClick={() => { setWsDropdownOpen(false); setShowWsMembers(true); }}
                    >
                      <div className="w-6 h-6 rounded-md flex items-center justify-center shrink-0 bg-[var(--bg-hover)]">
                        <Users size={13} style={{ color: 'var(--text-secondary)' }} />
                      </div>
                      Workspace Members
                    </button>
                  )}
                  <button
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-[var(--bg-hover)] transition-colors text-left"
                    style={{ color: 'var(--text-secondary)' }}
                    onClick={() => { setWsDropdownOpen(false); router.push('/workspaces'); }}
                  >
                    <div className="w-6 h-6 rounded-md flex items-center justify-center shrink-0 bg-[var(--bg-hover)]">
                      <Plus size={13} style={{ color: 'var(--text-secondary)' }} />
                    </div>
                    Manage workspaces
                  </button>
                </div>,
                document.body
              )}
            </div>
            <button
              type="button"
              title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className={sidebarIconButtonClass}
              style={sidebarControlStyle}
              onClick={toggleTheme}
            >
              {resolvedTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              title="Collapse sidebar"
              className={sidebarIconButtonClass}
              style={sidebarControlStyle}
              onClick={() => setCollapsed(true)}
            >
              <ChevronsLeft size={16} />
            </button>
          </div>
        )}
        {collapsed && (
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              title="Expand sidebar"
              className={sidebarIconButtonClass}
              style={sidebarControlStyle}
              onClick={() => setCollapsed(false)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
        {!collapsed && (
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-tertiary)' }} />
            <input
              type="text"
              placeholder="Search..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-[13px] rounded-xl focus:outline-none focus:ring-2 transition-all"
              style={{
                background: 'color-mix(in srgb, var(--card-bg-solid) 48%, transparent)',
                border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.22))',
                color: 'var(--text-primary)',
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.16)',
              }}
              onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--primary)'; e.currentTarget.style.boxShadow = '0 0 0 3px var(--ring-color)'; }}
              onBlur={(e) => { e.currentTarget.style.borderColor = 'color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.22))'; e.currentTarget.style.boxShadow = 'inset 0 1px 0 rgba(255,255,255,0.16)'; }}
            />
          </div>
        )}
      </div>

      <div
        className={`flex-1 overflow-y-auto p-2 ${collapsed ? 'hidden' : ''}`}
        onDragOver={(e) => {
          if (!draggingId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }}
        onDrop={(e) => {
          if (e.target !== e.currentTarget) return;
          const dragId = e.dataTransfer.getData('text/plain');
          if (!dragId) return;
          const n = allNodesMap.get(dragId);
          if (!n || n.parent_id === null) return;
          setDropHint(null);
          void onMoveCategory(dragId, { kind: 'root' });
        }}
      >
        <div
          className={`sidebar-item flex items-center gap-2 py-[7px] px-2.5 rounded-lg cursor-pointer text-[13px] mb-1 ${
            !selectedCategory ? 'active' : ''
          } ${dropHint?.scope === 'root' && draggingId ? 'ring-2 ring-[var(--primary)] bg-[var(--primary-light)]' : ''}`}
          onClick={() => onSelectCategory(null)}
          onDragOver={(e) => {
            if (!draggingId) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            setDropHint({ scope: 'root' });
          }}
          onDragLeave={(e) => {
            const related = e.relatedTarget as Node | null;
            if (related && (e.currentTarget as HTMLElement).contains(related)) return;
            if (dropHint?.scope === 'root') setDropHint(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDropHint(null);
            const dragId = e.dataTransfer.getData('text/plain');
            if (!dragId) return;
            void onMoveCategory(dragId, { kind: 'root' });
          }}
        >
          <LayoutGrid size={15} className="text-[var(--primary)]" />
          <span>Master Hub</span>
        </div>

        {filteredTree.map((node) => (
          <TreeNode
            key={node.id}
            node={node}
            selectedId={selectedCategory}
            onSelect={onSelectCategory}
            onBranchAddClick={openBranchAddMenu}
            onRenameCategory={onRenameCategory}
            onRowContextMenu={openRowContextMenu}
            onMoveCategory={onMoveCategory}
            rowEditRequest={rowEditRequest}
            allNodesMap={allNodesMap}
            draggingId={draggingId}
            dropHint={dropHint}
            setDropHint={setDropHint}
            onCategoryDragStart={(id) => {
              setDraggingId(id);
              setDropHint(null);
            }}
            treeLineMask={[]}
          />
        ))}
      </div>

      {!collapsed && (
        <div style={sidebarPanelStyle}>
          <button
            type="button"
            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider transition-colors"
            style={{ color: 'var(--text-tertiary)' }}
            onClick={() => setNewOpen(!newOpen)}
          >
            <span>Create New</span>
            {newOpen ? <ChevronDown size={13} style={{ color: 'var(--text-tertiary)' }} /> : <ChevronRight size={13} style={{ color: 'var(--text-tertiary)' }} />}
          </button>

          {newOpen && (
            <div className="space-y-0.5 px-2.5 pb-3">
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-all active:scale-[0.99]"
                style={{ ...createItemStyle, color: 'var(--text-primary)' }}
                onClick={() => openSectionModal()}
              >
                <NewMenuIconSection />
                <span className="font-medium">Section</span>
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-all active:scale-[0.99]"
                style={{ ...createItemStyle, color: 'var(--text-primary)' }}
                onClick={() => openProjectModal(null)}
              >
                <NewMenuIconProject />
                <span className="font-medium">Project</span>
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-all active:scale-[0.99]"
                style={{ ...createItemStyle, color: 'var(--text-primary)' }}
                onClick={() => openFolderModal(null)}
              >
                <NewMenuIconFolderGlyph />
                <span className="font-medium">Folder</span>
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-all active:scale-[0.99]"
                style={{ ...createItemStyle, color: 'var(--text-primary)' }}
                onClick={() => openDocumentModal(null)}
              >
                <NewMenuIconDocument />
                <span className="font-medium">Document</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* User account section */}
      {!collapsed && authUser && (
        <div className="p-2.5" style={sidebarPanelStyle}>
          <div
            className="flex items-center gap-2.5 rounded-2xl px-2 py-2 mb-1.5"
            style={{
              background: 'color-mix(in srgb, var(--card-bg-solid) 42%, transparent)',
              border: '1px solid color-mix(in srgb, var(--text-primary) 7%, rgba(255,255,255,0.18))',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.14)',
            }}
          >
            <div
              className="w-7 h-7 rounded-xl bg-[var(--primary)] flex items-center justify-center text-[11px] font-semibold text-white shrink-0"
              style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28), 0 10px 18px -14px color-mix(in srgb, var(--primary) 70%, transparent)' }}
            >
              {authUser.name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>{authUser.name}</div>
              <div className="text-[10px] truncate" style={{ color: 'var(--text-tertiary)' }}>{authUser.email}</div>
            </div>
          </div>
          <div className="flex gap-1">
            {authUser.role === 'admin' && (
              <Link href="/admin" className="flex-1 text-center rounded-xl px-2 py-1.5 text-[11px] font-medium transition-colors" style={{ ...sidebarControlStyle, color: 'var(--primary)' }}>
                Admin
              </Link>
            )}
            <button type="button" onClick={logout} className="flex-1 text-center rounded-xl px-2 py-1.5 text-[11px] font-medium transition-colors" style={{ ...sidebarControlStyle, color: 'var(--text-tertiary)' }}>
              Sign Out
            </button>
          </div>
        </div>
      )}

      {rowContextMenu && typeof document !== 'undefined' && createPortal(
        <div
          data-sidebar-row-context-menu
          className="fixed z-[210] w-[200px] rounded-xl py-1.5 shadow-xl context-menu-appear glass-surface-strong"
          style={{ left: rowContextMenu.x, top: rowContextMenu.y }}
          role="menu"
          onContextMenu={(e) => e.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ color: 'var(--text-primary)' }}
            onClick={() => {
              triggerRowInlineEdit(rowContextMenu.node.id);
            }}
          >
            <Pencil size={14} style={{ color: 'var(--text-tertiary)' }} className="shrink-0" />
            <span>Rename</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ color: 'var(--text-primary)' }}
            onClick={() => {
              const id = rowContextMenu.node.id;
              setRowContextMenu(null);
              void onDuplicateCategory(id);
            }}
          >
            <Copy size={14} style={{ color: 'var(--text-tertiary)' }} className="shrink-0" />
            <span>Duplicate</span>
          </button>
          {onManageMembers && (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] hover:bg-[var(--sidebar-hover)] transition-colors"
              style={{ color: 'var(--text-primary)' }}
              onClick={() => {
                const id = rowContextMenu.node.id;
                setRowContextMenu(null);
                onManageMembers(id);
              }}
            >
              <Users size={14} style={{ color: 'var(--text-tertiary)' }} className="shrink-0" />
              <span>Members</span>
            </button>
          )}
          <div className="my-1 border-t border-[var(--border-color)]" />
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] text-[var(--danger)] hover:bg-[rgba(255,59,48,0.06)] transition-colors"
            onClick={() => {
              setRowContextMenu(null);
              setDeleteModal({ id: rowContextMenu.node.id, name: rowContextMenu.node.name });
            }}
          >
            <Trash2 size={14} className="shrink-0" />
            <span>Delete permanently</span>
          </button>
        </div>,
        document.body
      )}

      {branchAddMenu && typeof document !== 'undefined' && createPortal(
        <div
          data-sidebar-branch-menu
          className="fixed z-[210] w-48 rounded-xl py-1.5 shadow-xl context-menu-appear glass-surface-strong"
          style={{ left: branchAddMenu.x, top: branchAddMenu.y }}
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ color: 'var(--text-primary)' }}
            onClick={() => pickBranchMenu('project')}
          >
            <NewMenuIconProject />
            <span className="font-medium">Project</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ color: 'var(--text-primary)' }}
            onClick={() => pickBranchMenu('document')}
          >
            <NewMenuIconDocument />
            <span className="font-medium">Document</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ color: 'var(--text-primary)' }}
            onClick={() => pickBranchMenu('folder')}
          >
            <NewMenuIconFolderGlyph />
            <span className="font-medium">Folder</span>
          </button>
        </div>,
        document.body
      )}

      {deleteModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[220] overflow-y-auto overscroll-contain fade-in"
            style={{ background: 'var(--modal-overlay)' }}
            onClick={() => !deleteBusy && setDeleteModal(null)}
          >
            <div className="flex min-h-full items-center justify-center px-4 py-4 sm:py-6">
              <div
                className="w-full max-w-[min(400px,calc(100vw-2rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="border-b border-[var(--border-color)] px-5 py-4">
                  <h3 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>Delete permanently</h3>
                  <p className="mt-1.5 text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                    <span className="font-medium" style={{ color: 'var(--text-primary)' }}>&quot;{deleteModal.name}&quot;</span> and any child items will be removed. This cannot be undone.
                  </p>
                </div>
                <div className="space-y-3 p-5 max-h-[min(70vh,520px)] overflow-y-auto">
                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Type <span className="font-mono" style={{ color: 'var(--danger)' }}>delete</span> to confirm
                    </label>
                    <input
                      autoFocus
                      type="text"
                      value={deleteConfirmInput}
                      onChange={(e) => setDeleteConfirmInput(e.target.value)}
                      className="w-full rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 transition-all"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)', color: 'var(--text-primary)' }}
                      onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--danger)'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(255,59,48,0.15)'; }}
                      onBlur={(e) => { e.currentTarget.style.borderColor = 'var(--input-border)'; e.currentTarget.style.boxShadow = 'none'; }}
                      placeholder="delete"
                      autoComplete="off"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      className="btn-apple-secondary text-[13px] px-4 py-2"
                      disabled={deleteBusy}
                      onClick={() => setDeleteModal(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deleteBusy || deleteConfirmInput.trim() !== 'delete'}
                      className="rounded-xl px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-40 transition-opacity bg-[var(--danger)] hover:opacity-90"
                      onClick={() => void confirmDeleteCategory()}
                    >
                      {deleteBusy ? 'Deleting…' : 'Delete permanently'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {modal &&
        createPortal(
          <div
            className="fixed inset-0 z-[220] overflow-y-auto overscroll-contain fade-in"
            style={{ background: 'var(--modal-overlay)' }}
            onClick={() => closeModal()}
          >
            <div className="flex min-h-full items-center justify-center px-4 py-4 sm:py-6">
              <div
                className="w-full max-w-[min(420px,calc(100vw-2rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong max-h-[min(92dvh,720px)] flex flex-col min-h-0"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-[var(--border-color)] px-5 py-4 shrink-0">
                  <h3 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>
                    {modal.mode === 'project' && 'New Project'}
                    {modal.mode === 'document' && 'New Document'}
                    {modal.mode === 'folder' && 'New Folder'}
                    {modal.mode === 'section' && 'New Section'}
                  </h3>
                  <button type="button" className="rounded-lg p-1.5 hover:bg-[var(--sidebar-hover)] transition-colors" onClick={() => closeModal()}>
                    <X size={16} style={{ color: 'var(--text-tertiary)' }} />
                  </button>
                </div>
                <div className="space-y-3 p-5 overflow-y-auto min-h-0 flex-1">
                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>Name</label>
                    <input
                      autoFocus
                      value={modal.name}
                      onChange={(e) => setModal({ ...modal, name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void submitModal();
                      }}
                      className="w-full rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 transition-all"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)', color: 'var(--text-primary)' }}
                      onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--primary)'; e.currentTarget.style.boxShadow = '0 0 0 3px var(--ring-color)'; }}
                      onBlur={(e) => { e.currentTarget.style.borderColor = 'var(--input-border)'; e.currentTarget.style.boxShadow = 'none'; }}
                      placeholder={
                        modal.mode === 'project'
                          ? 'e.g. Community'
                          : modal.mode === 'document'
                            ? 'e.g. Meeting notes'
                            : modal.mode === 'section'
                              ? 'e.g. Project Breakdown Tasks'
                              : 'e.g. 4-2026'
                      }
                    />
                  </div>

                  {modal.mode === 'section' && (
                    <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      A <strong>section</strong> is a top-level group (like <strong>Startup</strong> or <strong>Project Breakdown Tasks</strong>). It can contain folders, projects, and documents.
                    </p>
                  )}

                  {(modal.mode === 'project' || modal.mode === 'document') && (
                    <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      Creates an item like <strong>Community</strong> (a project workspace for tasks). Parent follows your current selection, or defaults to{' '}
                      <strong>Project Breakdown Tasks</strong>.
                    </p>
                  )}

                  {modal.mode === 'folder' && (
                    <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      A <strong>folder</strong> can contain sub-folders, projects, and documents. It will be placed under the currently selected section.
                    </p>
                  )}

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      className="btn-apple-secondary text-[13px] px-4 py-2"
                      disabled={saving}
                      onClick={() => closeModal()}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving || !modal.name.trim()}
                      className="btn-apple-primary disabled:opacity-40 text-[13px] px-5 py-2"
                      onClick={() => void submitModal()}
                    >
                      {saving ? 'Creating…' : 'Create'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
      {typeof document !== 'undefined' && createPortal(
        <WorkspaceMembersModal
          open={showWsMembers}
          onClose={() => setShowWsMembers(false)}
          workspaceId={currentWorkspace?.id ?? ''}
          workspaceName={currentWorkspace?.name ?? ''}
        />,
        document.body
      )}
    </aside>
  );
}

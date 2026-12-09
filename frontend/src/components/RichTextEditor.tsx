'use client';

import { useEditor, EditorContent, ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react';
import { Node as TiptapNode, type Editor as TiptapEditor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import { Color as TiptapColor } from '@tiptap/extension-color';
import { TextStyle, FontFamily, FontSize } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCursor from '@tiptap/extension-collaboration-cursor';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { createLowlight, all } from 'lowlight';
import { NodeSelection } from '@tiptap/pm/state';
import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import katex from 'katex';
import DOMPurify from 'dompurify';
import type { Doc as YDoc } from 'yjs';
import type { NodeViewProps } from '@tiptap/react';
import { SlashCommandExtension, getSlashSuggestionProps } from './SlashCommandExtension';

// ─── lowlight instance ──────────────────────────────────────────────────────
const lowlight = createLowlight(all);

// ─── Markdown / HTML helpers ─────────────────────────────────────────────────
function looksLikeMarkdown(text: string): boolean {
  if (!text) return false;
  // Detects: headings, bold, italic, strikethrough, underscored, bullet/ordered lists,
  // links, code fences, blockquotes, math blocks, GFM pipe tables
  return /(?:^#{1,6}\s|\*\*|~~|__|\*\s|\-\s|\d+\.\s|\[.+\]\(.+\)|\[.+\]\[.+\]|^\[.+\]:\s*https?:|```|^\s*>|\$\$|^\|)/m.test(text);
}

/**
 * Convert markdown text (including LaTeX math and Mermaid blocks) to HTML.
 * Pipeline:
 *   1. Extract ```mermaid blocks → replace with <div data-type="mermaid"> passthrough
 *   2. Replace $$block$$ math → pre-render with KaTeX (block div)
 *   3. Replace $inline$ math with unique ASCII placeholders (safe for marked)
 *   4. Parse remaining markdown with marked (GFM)
 *   5. Restore inline math placeholders → rendered KaTeX spans
 */
function markdownToHtml(text: string): string {
  if (!text.trim()) return '';

  // 1. Mermaid code fences — insert as block HTML before marked so they pass through untouched
  let processed = text.replace(/```mermaid\r?\n([\s\S]*?)```/gm, (_, code) => {
    const src = encodeURIComponent(code.trim());
    return `\n<div data-type="mermaid" data-source="${src}"></div>\n`;
  });

  // 2. Block math $$...$$ → pre-render with KaTeX display mode
  processed = processed.replace(/\$\$([\s\S]*?)\$\$/g, (_, latex) => {
    try {
      const html = katex.renderToString(latex.trim(), { displayMode: true, throwOnError: false, output: 'html' });
      return `\n<div class="katex-display-block my-3 overflow-x-auto text-center">${html}</div>\n`;
    } catch {
      return `<div class="text-red-500 text-xs">$$${latex}$$</div>`;
    }
  });

  // 3. Inline math $...$ — extract to safe ASCII placeholders so marked doesn't mangle them
  const inlineMath: string[] = [];
  processed = processed.replace(/(?<!\\)\$(?!\s)((?:[^$\n\\]|\\.){1,300}?)(?<!\s)\$(?!\d)/g, (_, latex) => {
    const idx = inlineMath.length;
    inlineMath.push(latex.trim());
    return `KATEXINLINE${idx}XEND`;
  });

  // 4. Parse markdown with GFM (tables, strikethrough, etc.)
  marked.use({ gfm: true, breaks: false });
  let html = marked.parse(processed, { async: false }) as string;

  // 5. Restore inline math placeholders → rendered KaTeX
  html = html.replace(/KATEXINLINE(\d+)XEND/g, (_, i) => {
    const latex = inlineMath[Number(i)];
    try {
      return katex.renderToString(latex, { displayMode: false, throwOnError: false, output: 'html' });
    } catch {
      return `$${latex}$`;
    }
  });

  // marked passes raw HTML through, and pasted text can come from anywhere.
  // Strip scripts and event handlers before the result reaches innerHTML.
  return typeof window === 'undefined' ? html : DOMPurify.sanitize(html);
}

function ensureHtml(content: string): string {
  if (!content) return '';
  const trimmed = content.trim();
  if (trimmed.startsWith('<')) return trimmed; // Already stored as HTML — don't re-parse
  if (looksLikeMarkdown(trimmed)) return markdownToHtml(trimmed);
  return trimmed;
}
// ─── Mermaid node view ────────────────────────────────────────────────────────
function MermaidNodeView({ node, editor, updateAttributes }: NodeViewProps) {
  const [svg, setSvg] = useState('');
  const [renderError, setRenderError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState((node.attrs as { source: string }).source);

  useEffect(() => {
    const src: string = (node.attrs as { source: string }).source;
    if (!src.trim()) { setSvg(''); return; }
    let cancelled = false;
    import('mermaid').then((m) => {
      if (cancelled) return;
      const mermaid = m.default;
      mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'strict' });
      const id = `mmd${Math.abs((Math.random() * 1e9) | 0)}`;
      mermaid.render(id, src)
        .then(({ svg: rendered }) => {
          if (cancelled) return;
          // Sanitize SVG output before injecting into the DOM
          import('dompurify').then((dp) => {
            const DOMPurify = dp.default;
            const clean = DOMPurify.sanitize(rendered, { USE_PROFILES: { svg: true, svgFilters: true } });
            setSvg(clean);
            setRenderError('');
          }).catch(() => {
            // DOMPurify unavailable (SSR edge case) — fall back to raw output
            setSvg(rendered);
            setRenderError('');
          });
        })
        .catch((e: unknown) => { if (!cancelled) { setRenderError(String(e)); setSvg(''); } });
    }).catch((e: unknown) => { if (!cancelled) setRenderError('Mermaid load failed: ' + String(e)); });
    return () => { cancelled = true; };
  }, [(node.attrs as { source: string }).source]);

  const applyEdit = () => {
    updateAttributes({ source: draft });
    setEditing(false);
  };

  return (
    <NodeViewWrapper contentEditable={false}>
      <div className="rounded-xl border border-indigo-200 bg-white my-3 overflow-hidden" data-drag-handle="">
        <div className="flex items-center justify-between px-3 py-1.5 bg-indigo-50 border-b border-indigo-100">
          <span className="text-[11px] font-mono text-indigo-600 font-medium">mermaid</span>
          {(editor as { isEditable: boolean }).isEditable && (
            editing
              ? (
                <div className="flex gap-1.5">
                  <button onMouseDown={(e) => { e.preventDefault(); applyEdit(); }} className="text-[11px] px-2 py-0.5 bg-indigo-500 text-white rounded-md hover:bg-indigo-600">Apply</button>
                  <button onMouseDown={(e) => { e.preventDefault(); setEditing(false); setDraft((node.attrs as { source: string }).source); }} className="text-[11px] px-2 py-0.5 bg-gray-100 text-gray-600 rounded-md hover:bg-gray-200">Cancel</button>
                </div>
              )
              : (
                <button onMouseDown={(e) => { e.preventDefault(); setDraft((node.attrs as { source: string }).source); setEditing(true); }} className="text-[11px] px-2 py-0.5 text-indigo-600 hover:bg-indigo-100 rounded-md">Edit source</button>
              )
          )}
        </div>
        {editing ? (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { setEditing(false); setDraft((node.attrs as { source: string }).source); }
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); applyEdit(); }
            }}
            className="w-full p-3 font-mono text-xs text-gray-800 bg-gray-50 border-0 outline-none resize-y min-h-[80px] block"
            autoFocus
          />
        ) : (
          <div className="p-4 flex justify-center overflow-x-auto min-h-[60px]">
            {renderError
              ? <div className="text-xs text-red-500 font-mono whitespace-pre-wrap">{renderError}</div>
              : svg
                ? <div dangerouslySetInnerHTML={{ __html: svg }} className="max-w-full" />
                : (node.attrs as { source: string }).source.trim()
                  ? <div className="text-xs text-gray-400 animate-pulse">Rendering diagram…</div>
                  : <div className="text-xs text-gray-400 italic">Empty diagram — click Edit source</div>
            }
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}

const MermaidBlock = TiptapNode.create({
  name: 'mermaidBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      source: { default: '' },
    };
  },

  parseHTML() {
    return [{
      tag: 'div[data-type="mermaid"]',
      getAttrs: (el) => ({ source: decodeURIComponent((el as HTMLElement).getAttribute('data-source') || '') }),
    }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { 'data-type': 'mermaid', 'data-source': encodeURIComponent((HTMLAttributes as { source?: string }).source || '') }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MermaidNodeView);
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { selection } = this.editor.state;
        if (selection instanceof NodeSelection && selection.node.type === this.type) {
          this.editor.commands.deleteSelection();
          return true;
        }
        return false;
      },
      Delete: () => {
        const { selection } = this.editor.state;
        if (selection instanceof NodeSelection && selection.node.type === this.type) {
          this.editor.commands.deleteSelection();
          return true;
        }
        return false;
      },
    };
  },
});

import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Table as TableIcon,
  Type,
  Underline as UnderlineIcon,
  Undo2,
} from 'lucide-react';

interface RichTextEditorProps {
  content: string;
  onUpdate?: (html: string) => void;
  editable?: boolean;
  /** When true, editor stretches to fill available flex height */
  grow?: boolean;
  /** When provided, enables Yjs CRDT collaborative editing */
  ydoc?: YDoc | null;
  /** User info for collaboration cursors */
  userName?: string;
  userColor?: string;
}

const FONT_FAMILIES = [
  { label: 'Default', value: '' },
  { label: 'Arial', value: 'Arial, sans-serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Courier New', value: '"Courier New", monospace' },
  { label: 'Times New Roman', value: '"Times New Roman", serif' },
  { label: 'Verdana', value: 'Verdana, sans-serif' },
  { label: 'Trebuchet MS', value: '"Trebuchet MS", sans-serif' },
];

const FONT_SIZES = ['12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px', '40px', '48px'];

const TEXT_COLORS = [
  '#000000', '#434343', '#666666', '#999999', '#cccccc',
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6',
  '#8b5cf6', '#ec4899', '#14b8a6', '#f59e0b', '#6366f1',
];

const HIGHLIGHT_COLORS = [
  'transparent', '#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca',
  '#e9d5ff', '#fed7aa', '#a7f3d0', '#dbeafe', '#fde68a',
];

function ToolbarButton({
  active,
  onClick,
  children,
  title,
  disabled,
}: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onMouseDown={(e) => { e.preventDefault(); onClick(); }}
      disabled={disabled}
      title={title}
      className={`p-1.5 rounded transition-colors ${
        active ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'
      } ${disabled ? 'opacity-30 cursor-not-allowed' : ''}`}
    >
      {children}
    </button>
  );
}

function ToolbarSep() {
  return <div className="w-px h-5 bg-gray-200 mx-0.5" />;
}

// ── Right-click Context Menu ──────────────────────────────────────────────────
function ContextMenuPopup({ pos, editor, onClose, onAddImage, onAddTable }: {
  pos: { x: number; y: number };
  editor: TiptapEditor;
  onClose: () => void;
  onAddImage: () => void;
  onAddTable: () => void;
}) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  const items = [
    { title: 'Heading 1',     desc: 'Big section heading.',         icon: <Heading1 size={16} />,   action: () => { editor.chain().focus().toggleHeading({ level: 1 }).run(); onClose(); } },
    { title: 'Heading 2',     desc: 'Medium section heading.',      icon: <Heading2 size={16} />,   action: () => { editor.chain().focus().toggleHeading({ level: 2 }).run(); onClose(); } },
    { title: 'Heading 3',     desc: 'Small section heading.',       icon: <Heading3 size={16} />,   action: () => { editor.chain().focus().toggleHeading({ level: 3 }).run(); onClose(); } },
    { title: 'Bullet List',   desc: 'Simple bulleted list.',        icon: <List size={16} />,       action: () => { editor.chain().focus().toggleBulletList().run(); onClose(); } },
    { title: 'Numbered List', desc: 'Create a numbered list.',      icon: <ListOrdered size={16} />,action: () => { editor.chain().focus().toggleOrderedList().run(); onClose(); } },
    { title: 'Task List',     desc: 'Track tasks with checkboxes.', icon: <ListChecks size={16} />, action: () => { editor.chain().focus().toggleTaskList().run(); onClose(); } },
    { title: 'Quote',         desc: 'Capture a quote.',             icon: <Quote size={16} />,      action: () => { editor.chain().focus().toggleBlockquote().run(); onClose(); } },
    { title: 'Code Block',    desc: 'Capture a code snippet.',      icon: <Code size={16} />,       action: () => { editor.chain().focus().toggleCodeBlock().run(); onClose(); } },
    { title: 'Divider',       desc: 'Visually divide blocks.',      icon: <Minus size={16} />,      action: () => { editor.chain().focus().setHorizontalRule().run(); onClose(); } },
    { title: 'Table',         desc: 'Insert a 3×3 table.',          icon: <TableIcon size={16} />,  action: () => { onClose(); onAddTable(); } },
    { title: 'Image',         desc: 'Insert image from URL.',       icon: <ImageIcon size={16} />,  action: () => { onClose(); onAddImage(); } },
  ];

  const itemsRef = useRef(items);
  const selRef = useRef(selectedIdx);
  useEffect(() => {
    itemsRef.current = items;
    selRef.current = selectedIdx;
  }, [items, selectedIdx]);

  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown')  { e.preventDefault(); setSelectedIdx(s => (s + 1) % itemsRef.current.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIdx(s => (s - 1 + itemsRef.current.length) % itemsRef.current.length); }
      else if (e.key === 'Enter')   { e.preventDefault(); itemsRef.current[selRef.current]?.action(); }
      else if (e.key === 'Escape')  { e.preventDefault(); e.stopImmediatePropagation(); onClose(); }
    };
    document.addEventListener('keydown', handle, true);
    return () => document.removeEventListener('keydown', handle, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const menuW = 256;
  const menuH = items.length * 52 + 40;
  const x = pos.x + menuW > window.innerWidth  ? Math.max(4, pos.x - menuW) : pos.x;
  const y = pos.y + menuH > window.innerHeight ? Math.max(4, pos.y - menuH) : pos.y;

  return (
    <div
      className="fixed z-[200] w-64 rounded-2xl shadow-2xl border border-[var(--border-color)] overflow-hidden mav-soft-popover"
      style={{ top: y, left: x }}
    >
      <div className="px-3 py-1.5 border-b border-[var(--border-color)]">
        <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>Insert block</p>
      </div>
      <div className="py-1 overflow-y-auto" style={{ maxHeight: 380 }}>
        {items.map((item, i) => (
          <button
            key={i}
            className={`flex items-center gap-3 px-2 py-1.5 text-left w-full transition-colors ${
              i === selectedIdx ? 'bg-[color-mix(in_srgb,var(--primary)_15%,transparent)]' : 'hover:bg-[var(--sidebar-hover)]'
            }`}
            onMouseEnter={() => setSelectedIdx(i)}
            onClick={item.action}
          >
            <div className={`flex-shrink-0 flex items-center justify-center w-7 h-7 rounded-lg bg-[var(--sidebar-hover)] ${
              i === selectedIdx ? 'text-[var(--primary)]' : 'text-[var(--text-secondary)]'
            }`}>
              {item.icon}
            </div>
            <div className="min-w-0 flex flex-col">
              <span className={`text-[13px] font-semibold truncate ${
                i === selectedIdx ? 'text-[var(--primary)]' : 'text-[var(--text-primary)]'
              }`}>{item.title}</span>
              <span className="text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>{item.desc}</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function RichTextEditor({ content, onUpdate = () => {}, editable = true, grow = false, ydoc, userName, userColor }: RichTextEditorProps) {
  const [showFontFamily, setShowFontFamily] = useState(false);
  const [showFontSize, setShowFontSize] = useState(false);
  const [showTextColor, setShowTextColor] = useState(false);
  const [showHighlight, setShowHighlight] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const onUpdateRef = useRef(onUpdate);
  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  const htmlContent = useMemo(() => ensureHtml(content), [content]);

  // Build extension list — add collaboration when ydoc is present
  const extensions = useMemo(() => {
    const base = [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        // Disable StarterKit's codeBlock — we use CodeBlockLowlight instead
        codeBlock: false,
        // TipTap v3 StarterKit bundles Link and Underline — disable them here so our
        // custom-configured versions below are the sole registrations.
        link: false,
        underline: false,
        ...(ydoc ? { history: false } : {}),
      }),
      CodeBlockLowlight.configure({ lowlight }),
      Underline,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TextStyle,
      FontFamily,
      FontSize,
      TiptapColor,
      Highlight.configure({ multicolor: true }),
      Link.configure({ openOnClick: false, HTMLAttributes: { class: 'text-blue-600 underline cursor-pointer' } }),
      Image,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: 'Start writing...' }),
      Table.configure({ resizable: true }),
      TableRow,
      TableCell,
      TableHeader,
      MermaidBlock,
      SlashCommandExtension.configure({
        suggestion: getSlashSuggestionProps(),
      }),
    ];
    if (ydoc) {
      base.push(
        Collaboration.configure({ document: ydoc }) as unknown as typeof base[number],
        CollaborationCursor.configure({
          provider: null, // We manage awareness via our own WS layer
          user: { name: userName || 'Anonymous', color: userColor || '#3b82f6' },
        }) as unknown as typeof base[number],
      );
    }
    return base;
  }, [ydoc, userName, userColor]);

  const editor = useEditor({
    extensions,
    content: ydoc ? undefined : htmlContent, // Yjs manages content when collaborative
    editable,
    immediatelyRender: false,
    onUpdate: ({ editor: ed }) => {
      onUpdateRef.current(ed.getHTML());
    },
    editorProps: {
      attributes: {
        class: `prose prose-sm max-w-none focus:outline-none ${grow ? 'min-h-0 flex-1' : 'min-h-[400px]'} px-6 py-4`,
        spellcheck: 'false',
      },
      /**
       * Fix: allow deleting any selected atom/leaf node (e.g. <hr>, mermaid blocks)
       * with Backspace or Delete when a NodeSelection is active.
       */
      handleKeyDown: (view, event) => {
        if (event.key === 'Backspace' || event.key === 'Delete') {
          const { state } = view;
          if (state.selection instanceof NodeSelection) {
            view.dispatch(state.tr.deleteSelection());
            return true;
          }
        }
        return false;
      },
      /**
       * On paste:
       *  1. If clipboard has rich HTML (e.g. copied from LLM chat UI — tables, headings, code…),
       *     sanitize with DOMPurify then parse via the schema-aware ProseMirror DOM parser so
       *     all extension parseHTML rules (Table, CodeBlock, MermaidBlock…) fire correctly.
       *  2. If clipboard has plain text that looks like Markdown (LLM raw output), convert to
       *     HTML first then do the same.
       */
      handlePaste: (view, event) => {
        // ── 1. Rich HTML paste (from rendered LLM UI, Notion, Google Docs, etc.) ───────
        const clipHtml = event.clipboardData?.getData('text/html');
        if (clipHtml && /(<table|<h[1-6]|<code|<pre|<blockquote|<ul|<ol|<figure|<mark|<input)/i.test(clipHtml)) {
          event.preventDefault();
          const clean = DOMPurify.sanitize(clipHtml, {
            // FORCE_BODY strips <html>/<head>/<style> wrappers from Google Docs / Notion clipboard
            FORCE_BODY: true,
            // Allow all data-* attributes (needed for TipTap node types: data-type, data-source,
            // data-checked for task list items, etc.)
            ALLOW_DATA_ATTR: true,
            ALLOWED_TAGS: [
              // Block
              'p', 'br', 'hr', 'div', 'span',
              'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
              // Lists (including task lists via <input type="checkbox">)
              'ul', 'ol', 'li', 'input',
              // Inline marks
              'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins',
              'sup', 'sub', 'mark', 'kbd', 'abbr',
              // Code
              'code', 'pre',
              // Tables
              'table', 'thead', 'tbody', 'tfoot',
              'tr', 'th', 'td', 'colgroup', 'col', 'caption',
              // Quotes
              'blockquote',
              // Media & links
              'a', 'img', 'figure', 'figcaption',
            ],
            ALLOWED_ATTR: [
              'href', 'src', 'alt', 'title', 'target', 'rel',
              'colspan', 'rowspan',
              'style', 'class',
              // Ordered list start number
              'start',
              // Task list checkboxes
              'type', 'checked', 'disabled',
            ],
          });
          const wrapperEl = document.createElement('div');
          wrapperEl.innerHTML = clean;
          const parser = PMDOMParser.fromSchema(view.state.schema);
          const slice = parser.parseSlice(wrapperEl, { preserveWhitespace: false });
          view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
          return true;
        }

        // ── 2. Plain-text markdown paste (LLM raw output) ────────────────────────────
        const text = event.clipboardData?.getData('text/plain');
        if (!text || !looksLikeMarkdown(text)) return false;

        event.preventDefault();
        const html = markdownToHtml(text);

        // Parse converted HTML via schema-aware ProseMirror parser
        // so all extensions' parseHTML rules (including MermaidBlock) are applied.
        const wrapper = document.createElement('div');
        wrapper.innerHTML = html;
        const parser = PMDOMParser.fromSchema(view.state.schema);
        const slice = parser.parseSlice(wrapper, { preserveWhitespace: false });
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
        return true;
      },
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (!editor || ydoc) return; // Yjs manages content in collaborative mode
    const html = ensureHtml(content);
    if (editor.getHTML() !== html) {
      editor.commands.setContent(html, { emitUpdate: false });
    }
  }, [content, editor, ydoc]);

  const addLink = useCallback(() => {
    if (!editor) return;
    const url = prompt('Enter URL:');
    if (url) {
      const trimmed = url.trim();
      // Only allow HTTP/HTTPS URLs to prevent XSS via javascript: protocol
      if (!trimmed.match(/^https?:\/\//i)) {
        alert('Only HTTP/HTTPS URLs are allowed');
        return;
      }
      editor.chain().focus().extendMarkRange('link').setLink({ href: trimmed }).run();
    }
  }, [editor]);

  const addImage = useCallback(() => {
    if (!editor) return;
    const url = prompt('Enter image URL:');
    if (url) {
      const trimmed = url.trim();
      // Only allow HTTP/HTTPS URLs
      if (!trimmed.match(/^https?:\/\//i)) {
        alert('Only HTTP/HTTPS image URLs are allowed');
        return;
      }
      editor.chain().focus().setImage({ src: trimmed }).run();
    }
  }, [editor]);

  const addTable = useCallback(() => {
    if (!editor) return;
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  }, [editor]);

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    if (!editable || !editor) return;
    e.preventDefault();
    // Move cursor to the right-clicked position
    const pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
    if (pos) editor.commands.setTextSelection(pos.pos);
    setContextMenu({ x: e.clientX, y: e.clientY });
  }, [editable, editor]);

  if (!editor) return null;

  return (
    <div className={`border border-gray-200 rounded-lg overflow-hidden${grow ? ' flex flex-col flex-1' : ''}`} style={{ backgroundColor: 'var(--card-bg)' }} onContextMenu={handleContextMenu}>
      {editable && (
        <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-gray-200 bg-gray-50/80">
          <ToolbarButton onClick={() => editor.chain().focus().undo().run()} title="Undo" disabled={!editor.can().undo()}>
            <Undo2 size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().redo().run()} title="Redo" disabled={!editor.can().redo()}>
            <Redo2 size={14} />
          </ToolbarButton>

          <ToolbarSep />

          <div className="relative">
            <button
              type="button"
              className="flex items-center gap-1 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 rounded"
              onMouseDown={(e) => { e.preventDefault(); setShowFontFamily(!showFontFamily); }}
            >
              <Type size={12} /> Font <ChevronDown size={10} />
            </button>
            {showFontFamily && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowFontFamily(false)} />
                <div className="absolute top-full left-0 mt-1 z-20 bg-white rounded-lg shadow-lg border border-gray-200 py-1 min-w-[160px]">
                  {FONT_FAMILIES.map((f) => (
                    <button
                      key={f.label}
                      type="button"
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50"
                      style={{ fontFamily: f.value || 'inherit' }}
                      onClick={() => {
                        if (f.value) editor.chain().focus().setFontFamily(f.value).run();
                        else editor.chain().focus().unsetFontFamily().run();
                        setShowFontFamily(false);
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              className="flex items-center gap-1 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 rounded"
              onMouseDown={(e) => { e.preventDefault(); setShowFontSize(!showFontSize); }}
            >
              16 <ChevronDown size={10} />
            </button>
            {showFontSize && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowFontSize(false)} />
                <div className="absolute top-full left-0 mt-1 z-20 bg-white rounded-lg shadow-lg border border-gray-200 py-1 min-w-[80px] max-h-[200px] overflow-y-auto">
                  {FONT_SIZES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50"
                      onClick={() => {
                        editor.chain().focus().setFontSize(s).run();
                        setShowFontSize(false);
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <ToolbarSep />

          <ToolbarButton onClick={() => editor.chain().focus().toggleBold().run()} active={editor.isActive('bold')} title="Bold">
            <Bold size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().toggleItalic().run()} active={editor.isActive('italic')} title="Italic">
            <Italic size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().toggleUnderline().run()} active={editor.isActive('underline')} title="Underline">
            <UnderlineIcon size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().toggleStrike().run()} active={editor.isActive('strike')} title="Strikethrough">
            <Strikethrough size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().toggleCode().run()} active={editor.isActive('code')} title="Code">
            <Code size={14} />
          </ToolbarButton>

          <ToolbarSep />

          <div className="relative">
            <button
              type="button"
              className="p-1.5 rounded text-gray-600 hover:bg-gray-100 flex items-center gap-0.5"
              title="Text color"
              onMouseDown={(e) => { e.preventDefault(); setShowTextColor(!showTextColor); }}
            >
              <span className="w-3.5 h-3.5 rounded border border-gray-300" style={{ backgroundColor: editor.getAttributes('textStyle').color || '#000' }} />
              <ChevronDown size={8} />
            </button>
            {showTextColor && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowTextColor(false)} />
                <div className="absolute top-full left-0 mt-1 z-20 bg-white rounded-lg shadow-lg border border-gray-200 p-2">
                  <div className="grid grid-cols-5 gap-1">
                    {TEXT_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className="w-5 h-5 rounded border border-gray-200 hover:scale-110 transition-transform"
                        style={{ backgroundColor: c }}
                        onClick={() => { editor.chain().focus().setColor(c).run(); setShowTextColor(false); }}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              className="p-1.5 rounded text-gray-600 hover:bg-gray-100 flex items-center gap-0.5"
              title="Highlight"
              onMouseDown={(e) => { e.preventDefault(); setShowHighlight(!showHighlight); }}
            >
              <Highlighter size={14} />
              <ChevronDown size={8} />
            </button>
            {showHighlight && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowHighlight(false)} />
                <div className="absolute top-full left-0 mt-1 z-20 bg-white rounded-lg shadow-lg border border-gray-200 p-2">
                  <div className="grid grid-cols-5 gap-1">
                    {HIGHLIGHT_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className="w-5 h-5 rounded border border-gray-200 hover:scale-110 transition-transform"
                        style={{ backgroundColor: c === 'transparent' ? '#fff' : c }}
                        onClick={() => {
                          if (c === 'transparent') editor.chain().focus().unsetHighlight().run();
                          else editor.chain().focus().toggleHighlight({ color: c }).run();
                          setShowHighlight(false);
                        }}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <ToolbarSep />

          <ToolbarButton onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} active={editor.isActive('heading', { level: 1 })} title="Heading 1">
            <Heading1 size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} active={editor.isActive('heading', { level: 2 })} title="Heading 2">
            <Heading2 size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} active={editor.isActive('heading', { level: 3 })} title="Heading 3">
            <Heading3 size={14} />
          </ToolbarButton>

          <ToolbarSep />

          <ToolbarButton onClick={() => editor.chain().focus().toggleBulletList().run()} active={editor.isActive('bulletList')} title="Bullet list">
            <List size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().toggleOrderedList().run()} active={editor.isActive('orderedList')} title="Numbered list">
            <ListOrdered size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().toggleTaskList().run()} active={editor.isActive('taskList')} title="Task list">
            <ListChecks size={14} />
          </ToolbarButton>

          <ToolbarSep />

          <ToolbarButton onClick={() => editor.chain().focus().setTextAlign('left').run()} active={editor.isActive({ textAlign: 'left' })} title="Align left">
            <AlignLeft size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().setTextAlign('center').run()} active={editor.isActive({ textAlign: 'center' })} title="Align center">
            <AlignCenter size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().setTextAlign('right').run()} active={editor.isActive({ textAlign: 'right' })} title="Align right">
            <AlignRight size={14} />
          </ToolbarButton>

          <ToolbarSep />

          <ToolbarButton onClick={() => editor.chain().focus().toggleBlockquote().run()} active={editor.isActive('blockquote')} title="Blockquote">
            <Quote size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().setHorizontalRule().run()} title="Horizontal rule">
            <Minus size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={addLink} active={editor.isActive('link')} title="Add link">
            <Link2 size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={addImage} title="Add image">
            <ImageIcon size={14} />
          </ToolbarButton>
          <ToolbarButton onClick={addTable} title="Insert table">
            <TableIcon size={14} />
          </ToolbarButton>
        </div>
      )}

      {grow ? (
        <div className="flex-1 flex flex-col min-h-[calc(100vh-250px)]">
          <EditorContent editor={editor} className="flex-1 flex flex-col" />
        </div>
      ) : (
        <EditorContent editor={editor} />
      )}
      {contextMenu && (
        <>
          <div className="fixed inset-0 z-[199]" onClick={() => setContextMenu(null)} />
          <ContextMenuPopup
            pos={contextMenu}
            editor={editor}
            onClose={() => setContextMenu(null)}
            onAddImage={addImage}
            onAddTable={addTable}
          />
        </>
      )}
    </div>
  );
}

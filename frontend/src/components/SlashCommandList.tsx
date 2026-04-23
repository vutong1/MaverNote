import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { 
  Heading1, Heading2, Heading3, List, ListOrdered, ListChecks, 
  Quote, Minus, Code, Table as TableIcon, ImageIcon, CheckSquare, Sparkles 
} from 'lucide-react';
import type { Editor, Range } from '@tiptap/core';

export interface CommandItem {
  title: string;
  description: string;
  icon: React.ReactNode;
  command: (props: { editor: Editor; range: Range }) => void;
}

export const getSuggestionItems = ({ query }: { query: string }): CommandItem[] => {
  const items: CommandItem[] = [
    {
      title: 'Heading 1',
      description: 'Big section heading.',
      icon: <Heading1 size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).setNode('heading', { level: 1 }).run();
      },
    },
    {
      title: 'Heading 2',
      description: 'Medium section heading.',
      icon: <Heading2 size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).setNode('heading', { level: 2 }).run();
      },
    },
    {
      title: 'Heading 3',
      description: 'Small section heading.',
      icon: <Heading3 size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).setNode('heading', { level: 3 }).run();
      },
    },
    {
      title: 'Bullet List',
      description: 'Create a simple bulleted list.',
      icon: <List size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).toggleBulletList().run();
      },
    },
    {
      title: 'Numbered List',
      description: 'Create a list with numbering.',
      icon: <ListOrdered size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).toggleOrderedList().run();
      },
    },
    {
      title: 'Task List',
      description: 'Track tasks with a to-do list.',
      icon: <CheckSquare size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).toggleTaskList().run();
      },
    },
    {
      title: 'Quote',
      description: 'Capture a quote.',
      icon: <Quote size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).toggleBlockquote().run();
      },
    },
    {
      title: 'Code',
      description: 'Capture a code snippet.',
      icon: <Code size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).toggleCodeBlock().run();
      },
    },
    {
      title: 'Divider',
      description: 'Visually divide blocks.',
      icon: <Minus size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).setHorizontalRule().run();
      },
    },
    {
      title: 'Ask @Tasks Agent',
      description: 'Hand off to the Tasks Agent via CEO chat.',
      icon: <Sparkles size={18} className="text-blue-500" />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        const promptText = window.prompt('What should the Tasks Agent do?');
        if (promptText) {
          window.dispatchEvent(new CustomEvent('ceo-chat-request', { detail: { prompt: promptText, mode: 'tasks' } }));
        }
      },
    },
    {
      title: 'Ask @Money Agent',
      description: 'Hand off to the Money Agent via CEO chat.',
      icon: <Sparkles size={18} className="text-emerald-500" />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        const promptText = window.prompt('What should the Money Agent do?');
        if (promptText) {
          window.dispatchEvent(new CustomEvent('ceo-chat-request', { detail: { prompt: promptText, mode: 'money' } }));
        }
      },
    },
    {
      title: 'Ask @Relationship Agent',
      description: 'Hand off to the Relationship Agent via CEO chat.',
      icon: <Sparkles size={18} className="text-orange-500" />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        const promptText = window.prompt('What should the Relationship Agent do?');
        if (promptText) {
          window.dispatchEvent(new CustomEvent('ceo-chat-request', { detail: { prompt: promptText, mode: 'relationship' } }));
        }
      },
    },
    {
      title: 'Ask @CEO',
      description: 'Open the floating CEO chat and delegate across all agents.',
      icon: <Sparkles size={18} className="text-purple-500" />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        const promptText = window.prompt('What do you want the CEO to do?');
        if (promptText) {
          window.dispatchEvent(new CustomEvent('ceo-chat-request', { detail: { prompt: promptText } }));
        }
      },
    },
  ];

  return items.filter(item => item.title.toLowerCase().includes(query.toLowerCase())).slice(0, 10);
};

export const CommandList = forwardRef((props: any, ref) => {
  const [selectedIndex, setSelectedIndex] = useState(0);

  const selectItem = (index: number) => {
    const item = props.items[index];
    if (item) {
      props.command(item);
    }
  };

  const upHandler = () => {
    setSelectedIndex((selectedIndex + props.items.length - 1) % props.items.length);
  };

  const downHandler = () => {
    setSelectedIndex((selectedIndex + 1) % props.items.length);
  };

  const enterHandler = () => {
    selectItem(selectedIndex);
  };

  useEffect(() => setSelectedIndex(0), [props.items]);

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (event.key === 'ArrowUp') {
        upHandler();
        return true;
      }
      if (event.key === 'ArrowDown') {
        downHandler();
        return true;
      }
      if (event.key === 'Enter') {
        enterHandler();
        return true;
      }
      return false;
    },
  }));

  return (
    <div className="bg-[var(--card-bg-solid)] rounded-xl shadow-xl border border-[var(--border-color)] overflow-hidden flex flex-col w-64 p-1.5" style={{ backdropFilter: 'blur(10px)' }}>
      {props.items.length ? (
        props.items.map((item: CommandItem, index: number) => (
          <button
            className={`flex items-center gap-3 px-2 py-1.5 text-left w-full rounded-lg transition-colors ${
              index === selectedIndex ? 'bg-[color-mix(in_srgb,var(--primary)_15%,transparent)]' : 'hover:bg-[var(--sidebar-hover)]'
            }`}
            key={index}
            onClick={() => selectItem(index)}
          >
            <div className={`flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--sidebar-hover)] shadow-sm shrink-0 ${index === selectedIndex ? 'text-[var(--primary)]' : 'text-[var(--text-secondary)]'}`}>
              {item.icon}
            </div>
            <div className="flex flex-col min-w-0">
              <span className={`text-[13px] font-semibold truncate ${index === selectedIndex ? 'text-[var(--primary)]' : 'text-[var(--text-primary)]'}`}>
                {item.title}
              </span>
              <span className="text-[11px] text-[var(--text-tertiary)] truncate">
                {item.description}
              </span>
            </div>
          </button>
        ))
      ) : (
        <div className="p-3 text-[12px] text-center text-[var(--text-tertiary)]">
          No results
        </div>
      )}
    </div>
  );
});

CommandList.displayName = 'CommandList';

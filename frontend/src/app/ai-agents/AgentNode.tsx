import { Handle, Position } from '@xyflow/react';
import { Bot, Sparkles, Plus, Settings } from 'lucide-react';

export default function AgentNode({ data }: any) {
  return (
    <div className="relative group flex flex-col items-center">
      {/* Node styling */}
      <div 
        className="w-64 bg-[var(--card-bg-solid)] border border-[var(--border-color)] rounded-2xl shadow-lg overflow-hidden transition-all duration-300 hover:shadow-xl hover:border-[var(--primary)]"
        style={{ backdropFilter: 'blur(10px)' }}
      >
        <div 
          className="h-2 w-full" 
          style={{ background: data.gradient || 'var(--primary)' }}
        />
        <div className="p-4 flex items-start gap-3">
          <div 
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm"
            style={{ background: data.gradient || 'var(--primary)' }}
          >
            {data.icon || <Bot size={20} className="text-white" />}
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-[14px] font-bold text-[var(--text-primary)] truncate">{data.name}</h3>
            <p className="text-[11px] text-[var(--text-tertiary)] font-medium mt-0.5 truncate">{data.role}</p>
          </div>
          <button 
            className="p-1.5 text-[var(--text-tertiary)] hover:text-[var(--primary)] hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              data.onEdit?.(data.id);
            }}
          >
            <Settings size={14} />
          </button>
        </div>
        
        {data.description && (
          <div className="px-4 pb-4">
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed line-clamp-2">
              {data.description}
            </p>
          </div>
        )}
        
        {/* Subordinates count or Tags */}
        <div className="px-4 py-2 bg-[var(--sidebar-bg)] border-t border-[var(--border-color)] flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">
            {data.toolsCount || 0} Tools
          </span>
          {data.isCore && (
            <span className="flex items-center gap-1 text-[10px] font-bold text-[var(--primary)] bg-[color-mix(in_srgb,var(--primary)_15%,transparent)] px-2 py-0.5 rounded-full">
              <Sparkles size={10} /> Core
            </span>
          )}
        </div>
      </div>

      {/* Target handle for incoming connections (top) */}
      {!data.isRoot && (
        <Handle 
          type="target" 
          position={Position.Top} 
          className="w-3 h-3 border-2 border-[var(--background)] bg-[var(--text-tertiary)]"
        />
      )}
      
      {/* Source handle for outgoing connections (bottom) */}
      <Handle 
        type="source" 
        position={Position.Bottom} 
        className="w-3 h-3 border-2 border-[var(--background)] bg-[var(--primary)]" 
      />

      {/* Add subordinate button */}
      <button 
        onClick={(e) => {
          e.stopPropagation();
          data.onAddSubordinate?.(data.id);
        }}
        className="absolute -bottom-8 left-1/2 -translate-x-1/2 w-6 h-6 bg-[var(--background)] border border-[var(--border-color)] rounded-full flex items-center justify-center text-[var(--text-tertiary)] hover:text-[var(--primary)] hover:border-[var(--primary)] hover:shadow-md transition-all opacity-0 group-hover:opacity-100 z-10"
      >
        <Plus size={12} />
      </button>
    </div>
  );
}

import React, { useCallback, useEffect, useMemo } from 'react';
import {
  ReactFlow,
  MiniMap,
  Controls,
  Background,
  useNodesState,
  useEdgesState,
  addEdge,
  Connection,
  Edge,
  Node,
  Position,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import AgentNode from './AgentNode';

const nodeTypes = {
  agentNode: AgentNode,
};

export interface AgentData {
  id: string;
  name: string;
  role: string;
  description: string;
  icon?: React.ReactNode;
  gradient?: string;
  color?: string;
  toolsCount?: number;
  isCore?: boolean;
  parentId?: string | null;
}

interface OrgChartProps {
  agents: AgentData[];
  onEdit: (id: string) => void;
  onAddSubordinate: (parentId: string) => void;
  onNodesChange?: (nodes: Node[]) => void;
}

// Very simple tree layout algorithm since dagre isn't installed
function getLayoutedElements(nodes: Node[], edges: Edge[], direction = 'TB') {
  const nodeWidth = 280;
  const nodeHeight = 180;
  
  // Build tree
  const childrenMap = new Map<string, string[]>();
  const roots: string[] = [];
  
  nodes.forEach(n => {
    childrenMap.set(n.id, []);
  });
  
  edges.forEach(e => {
    if (childrenMap.has(e.source)) {
      childrenMap.get(e.source)!.push(e.target);
    }
  });
  
  nodes.forEach(n => {
    const isTarget = edges.some(e => e.target === n.id);
    if (!isTarget) roots.push(n.id);
  });
  
  const layoutedNodes: Node[] = [];
  const currentY = 50;
  
  const traverse = (nodeId: string, depth: number, xOffset: number) => {
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return 0;
    
    const children = childrenMap.get(nodeId) || [];
    let totalChildrenWidth = 0;
    
    if (children.length === 0) {
      layoutedNodes.push({
        ...node,
        position: { x: xOffset, y: depth * nodeHeight },
      });
      return nodeWidth;
    }
    
    let currentX = xOffset;
    children.forEach(childId => {
      const childWidth = traverse(childId, depth + 1, currentX);
      currentX += childWidth + 50; // 50px spacing
      totalChildrenWidth += childWidth + 50;
    });
    totalChildrenWidth -= 50; // remove last spacing
    
    const nodeX = xOffset + (totalChildrenWidth / 2) - (nodeWidth / 2);
    layoutedNodes.push({
      ...node,
      position: { x: nodeX, y: depth * nodeHeight },
    });
    
    return Math.max(nodeWidth, totalChildrenWidth);
  };
  
  let rootX = 0;
  roots.forEach(rootId => {
    const width = traverse(rootId, 0, rootX);
    rootX += width + 100;
  });
  
  return { nodes: layoutedNodes, edges };
}

export default function OrgChart({ agents, onEdit, onAddSubordinate }: OrgChartProps) {
  const initialNodes: Node[] = useMemo(
    () =>
      agents.map((agent) => ({
        id: agent.id,
        type: 'agentNode',
        position: { x: 0, y: 0 }, // Will be set by layout
        data: {
          ...agent,
          isRoot: !agent.parentId,
          onEdit,
          onAddSubordinate,
        },
      })),
    [agents, onEdit, onAddSubordinate],
  );

  const initialEdges: Edge[] = useMemo(
    () =>
      agents
        .filter(a => a.parentId)
        .map(a => ({
          id: `e-${a.parentId}-${a.id}`,
          source: a.parentId!,
          target: a.id,
          type: 'smoothstep',
          animated: true,
          style: { stroke: 'var(--primary)', strokeWidth: 2 },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: 'var(--primary)',
          },
        })),
    [agents],
  );

  const { nodes: layoutedNodes, edges: layoutedEdges } = useMemo(
    () => getLayoutedElements(initialNodes, initialEdges),
    [initialNodes, initialEdges]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(layoutedNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(layoutedEdges);

  useEffect(() => {
    setNodes(layoutedNodes);
    setEdges(layoutedEdges);
  }, [layoutedNodes, layoutedEdges, setNodes, setEdges]);

  const onConnect = useCallback(
    (params: Connection | Edge) => setEdges((eds) => addEdge(params, eds)),
    [setEdges],
  );

  return (
    <div className="w-full h-[600px] rounded-3xl overflow-hidden border border-[var(--border-color)] bg-[var(--background)]">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.2}
        className="bg-dots"
      >
        <Background color="var(--border-color)" gap={24} size={2} />
        <Controls className="bg-[var(--card-bg-solid)] border-[var(--border-color)] fill-[var(--text-secondary)]" />
      </ReactFlow>
    </div>
  );
}

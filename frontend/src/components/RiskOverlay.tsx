import React from 'react';
import { SupplyNode } from '../types/graph';
import { AlertTriangle, Clock, Layers } from 'lucide-react';

interface RiskOverlayProps {
  nodes: SupplyNode[];
  selectedNode?: SupplyNode | null;
  onSimulateShock?: (nodeId: string) => void;
}

export const RiskOverlay: React.FC<RiskOverlayProps> = ({
  nodes
}) => {
  const atRiskNodes = nodes.filter(n => (n.current_risk_score || 0) > 0.35);
  const totalDelayHours = atRiskNodes.reduce((acc, curr) => acc + (curr.predicted_delay_days || 0) * 24, 0);

  return (
    <div className="absolute bottom-4 left-4 z-20 flex gap-4 pointer-events-none">
      {/* Crisp Square Metric Bar */}
      <div className="pointer-events-auto bg-white border-2 border-[#111216] p-3.5 shadow-[4px_4px_0px_0px_#111216] flex items-center gap-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-[#FF5722] border-2 border-[#111216] flex items-center justify-center">
            <AlertTriangle className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="text-[10px] uppercase font-bold tracking-wider text-neutral-600">
              Vulnerable Nodes
            </div>
            <div className="text-lg font-extrabold text-[#111216] flex items-baseline gap-1.5">
              {atRiskNodes.length}
              <span className="text-[11px] font-semibold text-neutral-500">/ {nodes.length}</span>
            </div>
          </div>
        </div>

        <div className="w-0.5 h-9 bg-[#111216]" />

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-[#D4F542] border-2 border-[#111216] flex items-center justify-center">
            <Clock className="w-5 h-5 text-[#111216]" />
          </div>
          <div>
            <div className="text-[10px] uppercase font-bold tracking-wider text-neutral-600">
              Est. Backlog Delay
            </div>
            <div className="text-lg font-extrabold text-[#111216]">
              {Math.round(totalDelayHours)} hrs
            </div>
          </div>
        </div>

        <div className="w-0.5 h-9 bg-[#111216]" />

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-[#7B5CFF] border-2 border-[#111216] flex items-center justify-center">
            <Layers className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="text-[10px] uppercase font-bold tracking-wider text-neutral-600">
              Cascading Hops
            </div>
            <div className="text-lg font-extrabold text-[#111216]">
              3 Hops Deep
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

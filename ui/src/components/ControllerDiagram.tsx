import React from 'react';
import { APEX6_BUTTONS, LAYER_META } from '../data/hardware';
import type { ButtonBinding } from '../types/api';

interface ControllerDiagramProps {
  selectedButton: string;
  activeLayer: number;
  bindings: ButtonBinding[];
  livePressed?: Record<string, boolean>;
  onSelect: (buttonId: string) => void;
}

export const ControllerDiagram: React.FC<ControllerDiagramProps> = ({
  selectedButton,
  activeLayer,
  bindings,
  livePressed = {},
  onSelect,
}) => {
  const layerColor = LAYER_META[activeLayer]?.color ?? '#1d4ed8';
  const bindingMap = new Map(bindings.map((b) => [b.buttonId, b]));

  return (
    <svg
      viewBox="0 -16 560 318"
      className="blueprint-plot"
      style={{ width: '100%', height: 'auto', display: 'block' }}
      role="img"
      aria-label="Flydigi Apex 6 orthographic button schematic"
    >
      <text x={12} y={0} fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#475569">
        FIG.01 · APEX 6 / 6 PRO · 23-INPUT ORTHOGRAPHIC LAYOUT (FRONT + REAR M1-M6)
      </text>
      <text x={548} y={0} textAnchor="end" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill={layerColor} fontWeight={600}>
        {LAYER_META[activeLayer]?.label}
      </text>

      <path
        d="M 118 68 C 145 56, 215 62, 280 62 C 345 62, 415 56, 442 68 C 474 82, 496 140, 498 200 C 499 235, 474 264, 444 256 C 416 248, 386 218, 358 214 L 202 214 C 174 218, 144 248, 116 256 C 86 264, 61 235, 62 200 C 64 140, 86 82, 118 68 Z"
        fill="#ffffff"
        stroke="#64748b"
        strokeWidth={1.5}
      />

      <rect x={246} y={122} width={68} height={34} rx={2} fill="#122134" stroke="#334155" strokeWidth={1.2} />
      <text x={280} y={142} textAnchor="middle" fontSize="8" fontFamily="JetBrains Mono, monospace" fill="#93c5fd">
        LCD 160×80
      </text>

      <circle cx={144} cy={130} r={26} fill="#f8fafc" stroke="#94a3b8" strokeWidth={1.2} strokeDasharray="3 2" />
      <circle cx={344} cy={194} r={24} fill="#f8fafc" stroke="#94a3b8" strokeWidth={1.2} strokeDasharray="3 2" />

      <line x1={130} y1={244} x2={430} y2={244} stroke="#cbd5e1" strokeWidth={1} strokeDasharray="4 3" />
      <text x={280} y={292} textAnchor="middle" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fill="#4e6278">
        REAR PADDLES (M1–M4) &amp; EXTRA BUMPERS (M5–M6)
      </text>

      {APEX6_BUTTONS.map((btn) => {
        const b = bindingMap.get(btn.id);
        const remapped = b && b.targetType !== 'default';
        const selected = selectedButton === btn.id;
        const pressed = Boolean(livePressed[btn.id]);
        const isRect = btn.group === 'shoulder' || btn.group === 'paddle' || btn.group === 'system';
        const isDpad = btn.group === 'dpad';

        const fill = pressed ? '#047857' : selected ? '#b23b12' : remapped ? layerColor : '#f8fafc';
        const textFill = pressed || selected || remapped ? '#ffffff' : '#101d2e';
        const stroke = selected ? '#101d2e' : remapped ? layerColor : '#475569';

        return (
          <g
            key={btn.id}
            onClick={() => onSelect(btn.id)}
            style={{ cursor: 'pointer' }}
            role="button"
            tabIndex={0}
            aria-label={`Select button ${btn.label}`}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect(btn.id);
              }
            }}
          >
            {isRect ? (
              <rect
                x={btn.x - 20}
                y={btn.y - 11}
                width={40}
                height={22}
                rx={2}
                fill={fill}
                stroke={stroke}
                strokeWidth={selected ? 2 : 1.2}
              />
            ) : isDpad ? (
              <rect
                x={btn.x - 19}
                y={btn.y - 10}
                width={38}
                height={20}
                rx={3}
                fill={fill}
                stroke={stroke}
                strokeWidth={selected ? 2 : 1.2}
              />
            ) : (
              <circle cx={btn.x} cy={btn.y} r={14} fill={fill} stroke={stroke} strokeWidth={selected ? 2 : 1.2} />
            )}
            <text
              x={btn.x}
              y={btn.y + 3}
              textAnchor="middle"
              fontSize={isDpad ? '8.5' : '9.5'}
              fontWeight={700}
              fontFamily="JetBrains Mono, monospace"
              fill={textFill}
              pointerEvents="none"
            >
              {btn.id}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

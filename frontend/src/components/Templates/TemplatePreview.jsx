import { useId, useMemo } from 'react';
import {
  fitBoundsToRatio,
  parsePathNumbers,
  pointsToPath,
  stickyHeight,
  stickyLines,
  wrapText,
  STICKY_WIDTH,
} from '../../utils/elements';

/**
 * Live SVG preview of a template's real canvas elements.
 * This is not a screenshot: it draws the same elements, positions, colours
 * and text that will be copied into a new whiteboard.
 */
export default function TemplatePreview({
  elements = [],
  background = '#ffffff',
  showBackground = true,
  className = '',
}) {
  const markerId = useId().replace(/:/g, '');
  const bounds = useMemo(() => fitBoundsToRatio(elements, 16 / 10, 70), [elements]);

  const viewBox = `${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`;
  const fontFamily =
    '"Plus Jakarta Sans", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif';

  return (
    <svg
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      className={`w-full h-full block ${className}`}
      role="img"
      aria-label="Template layout preview"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <marker
          id={markerId}
          markerWidth="7"
          markerHeight="7"
          refX="7"
          refY="5"
          viewBox="0 0 10 10"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#7F1D3F" />
        </marker>
      </defs>

      {showBackground && (
        <rect
          x={bounds.minX}
          y={bounds.minY}
          width={bounds.width}
          height={bounds.height}
          fill={background || '#ffffff'}
        />
      )}

      {elements.map((el, index) => {
        if (!el || !el.type) return null;
        const key = el.id || `preview-${index}`;

        if (el.type === 'rect') {
          return (
            <rect
              key={key}
              x={el.x || 0}
              y={el.y || 0}
              width={el.width || 120}
              height={el.height || 80}
              rx={12}
              fill={el.fill || '#FFF8F0'}
              stroke={el.stroke || '#7F1D3F'}
              strokeWidth={el.strokeWidth || 2}
              strokeDasharray={el.dashed ? '7 6' : undefined}
            />
          );
        }

        if (el.type === 'circle') {
          return (
            <circle
              key={key}
              cx={el.x || 0}
              cy={el.y || 0}
              r={el.radius || 40}
              fill={el.fill || '#FFF8F0'}
              stroke={el.stroke || '#7F1D3F'}
              strokeWidth={el.strokeWidth || 2}
            />
          );
        }

        if (el.type === 'sticky') {
          const x = el.x || 0;
          const y = el.y || 0;
          const height = stickyHeight(el);
          const lines = stickyLines(el);
          return (
            <g key={key}>
              <rect
                x={x}
                y={y}
                width={STICKY_WIDTH}
                height={height}
                rx={16}
                fill={el.color || '#FFF8F0'}
                stroke="#E8DDD8"
                strokeWidth={1.5}
              />
              <text
                x={x + 18}
                y={y + 26}
                fontSize={10}
                fontWeight="700"
                letterSpacing="0.06em"
                fill="#7F1D3F"
                fontFamily={fontFamily}
              >
                {(el.data?.tag || 'STICKY NOTE').toUpperCase().slice(0, 22)}
              </text>
              <line
                x1={x + 16}
                y1={y + 36}
                x2={x + STICKY_WIDTH - 16}
                y2={y + 36}
                stroke="#E8DDD8"
                strokeWidth={1}
              />
              <text
                x={x + 18}
                y={y + 58}
                fontSize={12}
                fill="#292323"
                fontFamily={fontFamily}
                fontWeight="500"
              >
                {lines.map((line, i) => (
                  <tspan key={i} x={x + 18} dy={i === 0 ? 0 : 16}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        }

        if (el.type === 'text') {
          const size = el.fontSize || 16;
          const lines = wrapText(el.text || '', 72).slice(0, 8);
          return (
            <text
              key={key}
              x={el.x || 0}
              y={(el.y || 0) + size}
              fontSize={size}
              fontWeight={size >= 22 ? '800' : '700'}
              fill={el.color || '#292323'}
              fontFamily={fontFamily}
            >
              {lines.map((line, i) => (
                <tspan key={i} x={el.x || 0} dy={i === 0 ? 0 : size * 1.25}>
                  {line}
                </tspan>
              ))}
            </text>
          );
        }

        if (el.type === 'curve') {
          const path = el.data?.path;
          if (!path) return null;
          return (
            <path
              key={key}
              d={path}
              fill="none"
              stroke={el.data?.stroke || '#7F1D3F'}
              strokeWidth={el.data?.strokeWidth || 2}
              strokeLinecap="round"
              strokeLinejoin="round"
              markerEnd={el.data?.hasArrow ? `url(#${markerId})` : undefined}
            />
          );
        }

        if (el.type === 'stroke') {
          const d = pointsToPath(el.points || []);
          if (!d) return null;
          return (
            <path
              key={key}
              d={d}
              fill="none"
              stroke={el.color || '#7F1D3F'}
              strokeWidth={el.width || 3}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={el.dashed ? '6 6' : undefined}
            />
          );
        }

        if (el.type === 'system-node') {
          const x = el.x || 0;
          const y = el.y || 0;
          return (
            <g key={key}>
              <rect x={x} y={y} width={330} height={220} rx={16} fill="#ffffff" stroke="#E8DDD8" strokeWidth={1.5} />
              <rect x={x} y={y} width={330} height={46} rx={16} fill="#FFF8F0" stroke="#E8DDD8" strokeWidth={1} />
              <text x={x + 18} y={y + 28} fontSize={12} fontWeight="700" fill="#7F1D3F" fontFamily={fontFamily}>
                {el.data?.category || 'SYSTEM NODE'}
              </text>
              <text x={x + 18} y={y + 84} fontSize={16} fontWeight="800" fill="#292323" fontFamily={fontFamily}>
                {el.data?.title || 'Architecture Node'}
              </text>
              <text x={x + 18} y={y + 110} fontSize={12} fill="#786C6C" fontFamily={fontFamily}>
                {el.data?.subtitle || ''}
              </text>
            </g>
          );
        }

        if (el.type === 'line' || el.type === 'arrow') {
          const pairs = parsePathNumbers(el.data?.path || '');
          if (pairs.length < 2) return null;
          return (
            <path
              key={key}
              d={pairs.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ')}
              fill="none"
              stroke={el.data?.stroke || '#7F1D3F'}
              strokeWidth={el.data?.strokeWidth || 2}
              markerEnd={el.type === 'arrow' ? `url(#${markerId})` : undefined}
            />
          );
        }

        return null;
      })}
    </svg>
  );
}

import React, { useCallback, useEffect, useRef, useState } from 'react';

interface SplitPaneProps {
  direction?: 'horizontal' | 'vertical';
  initialRatio?: number;
  minRatio?: number;
  maxRatio?: number;
  first: React.ReactNode;
  second: React.ReactNode;
  className?: string;
}

export const SplitPane: React.FC<SplitPaneProps> = ({
  direction = 'horizontal',
  initialRatio = 0.45,
  minRatio = 0.22,
  maxRatio = 0.78,
  first,
  second,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [ratio, setRatio] = useState(initialRatio);
  const draggingRef = useRef(false);

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (direction === 'horizontal') {
        const next = (e.clientX - rect.left) / Math.max(1, rect.width);
        setRatio(Math.min(maxRatio, Math.max(minRatio, next)));
      } else {
        const next = (e.clientY - rect.top) / Math.max(1, rect.height);
        setRatio(Math.min(maxRatio, Math.max(minRatio, next)));
      }
    },
    [direction, maxRatio, minRatio]
  );

  const stopDrag = useCallback(() => {
    draggingRef.current = false;
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
  }, []);

  useEffect(() => {
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDrag);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDrag);
    };
  }, [onPointerMove, stopDrag]);

  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize';
  };

  const isHoriz = direction === 'horizontal';

  return (
    <div
      ref={containerRef}
      className={`flex ${isHoriz ? 'flex-col lg:flex-row' : 'flex-col'} w-full h-full min-h-0 ${className}`}
    >
      <div
        style={{
          flexBasis: `${(ratio * 100).toFixed(2)}%`,
        }}
        className="min-w-0 min-h-0 flex flex-col shrink-0"
      >
        {first}
      </div>

      {/* Drag Handle */}
      <div
        onPointerDown={startDrag}
        role="separator"
        aria-orientation={direction}
        title="拖拽调整面板大小"
        className={`group flex items-center justify-center shrink-0 transition-colors ${
          isHoriz
            ? 'hidden lg:flex w-2.5 cursor-col-resize mx-0.5'
            : 'h-2.5 cursor-row-resize my-0.5'
        }`}
      >
        <div
          className={`rounded-full bg-[#CBD5E1] dark:bg-[#334155] group-hover:bg-[#E8832A] transition-colors ${
            isHoriz ? 'w-1 h-10' : 'h-1 w-14'
          }`}
        />
      </div>

      <div className="flex-1 min-w-0 min-h-0 flex flex-col">{second}</div>
    </div>
  );
};

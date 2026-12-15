import React, { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';

interface EChartsBoxProps {
  option: EChartsOption;
  theme?: 'light' | 'dark';
  height?: number | string;
  className?: string;
}

export const EChartsBox: React.FC<EChartsBoxProps> = ({
  option,
  theme = 'light',
  height = 220,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, theme === 'dark' ? 'dark' : undefined, {
      renderer: 'canvas',
    });
    chartRef.current = instance;

    const ro = new ResizeObserver(() => {
      instance.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, [theme]);

  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.setOption(
      {
        backgroundColor: 'transparent',
        ...option,
      },
      { notMerge: true }
    );
  }, [option, theme]);

  return (
    <div
      ref={containerRef}
      style={{ height: typeof height === 'number' ? `${height}px` : height }}
      className={`w-full ${className}`}
    />
  );
};

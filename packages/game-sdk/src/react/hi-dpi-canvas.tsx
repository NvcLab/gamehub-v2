import {
  type CanvasHTMLAttributes,
  type CSSProperties,
  type Ref,
  useCallback,
  useEffect,
  useRef,
} from 'react';

export interface HiDpiCanvasSize {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly dpr: number;
}

export interface HiDpiCanvasProps
  extends Omit<CanvasHTMLAttributes<HTMLCanvasElement>, 'onResize' | 'width' | 'height'> {
  /** Cap devicePixelRatio to avoid excessive GPU memory on 4x displays (default: 3). */
  readonly maxDpr?: number;
  /** Automatically apply `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)` when a 2D context exists (default: true). */
  readonly scale2dContext?: boolean;
  /** Invoked whenever logical CSS size or pixel backing store changes. */
  readonly onResize?: (size: HiDpiCanvasSize, canvas: HTMLCanvasElement) => void;
  /** Ref forwarding to the underlying `<canvas>` element. */
  readonly canvasRef?: Ref<HTMLCanvasElement>;
  readonly containerClassName?: string;
  readonly containerStyle?: CSSProperties;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) {
    return;
  }
  if (typeof ref === 'function') {
    ref(value);
    return;
  }
  (ref as { current: T | null }).current = value;
}

function getEffectiveDpr(maxDpr: number): number {
  const raw = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return Math.min(Math.max(1, maxDpr), Math.max(1, raw));
}

/**
 * DPR-aware responsive `<canvas>` powered by `ResizeObserver`.
 * Keeps crisp 1:1 device pixels with zero blur and zero horizontal overflow.
 */
export function HiDpiCanvas({
  maxDpr = 3,
  scale2dContext = true,
  onResize,
  canvasRef,
  containerClassName,
  containerStyle,
  style,
  ...canvasProps
}: HiDpiCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const internalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const onResizeRef = useRef(onResize);
  const lastSizeRef = useRef<HiDpiCanvasSize | null>(null);

  onResizeRef.current = onResize;

  const setCanvasNode = useCallback(
    (node: HTMLCanvasElement | null) => {
      internalCanvasRef.current = node;
      assignRef(canvasRef, node);
    },
    [canvasRef],
  );

  useEffect(() => {
    const container = containerRef.current;
    const canvas = internalCanvasRef.current;
    if (!container || !canvas) {
      return;
    }

    const syncDimensions = (rawWidth: number, rawHeight: number) => {
      const cssWidth = Math.max(0, Math.floor(rawWidth));
      const cssHeight = Math.max(0, Math.floor(rawHeight));
      if (cssWidth === 0 || cssHeight === 0) {
        return;
      }

      const dpr = getEffectiveDpr(maxDpr);
      const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
      const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));

      const prev = lastSizeRef.current;
      if (
        prev &&
        prev.cssWidth === cssWidth &&
        prev.cssHeight === cssHeight &&
        prev.pixelWidth === pixelWidth &&
        prev.pixelHeight === pixelHeight &&
        prev.dpr === dpr
      ) {
        return;
      }

      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;

      if (scale2dContext) {
        try {
          const ctx = canvas.getContext('2d');
          ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
        } catch {
          // Ignore non-2D or unimplemented canvas contexts (e.g. WebGL / jsdom).
        }
      }

      const nextSize: HiDpiCanvasSize = {
        cssWidth,
        cssHeight,
        pixelWidth,
        pixelHeight,
        dpr,
      };
      lastSizeRef.current = nextSize;
      onResizeRef.current?.(nextSize, canvas);
    };

    const measureRect = () => {
      const rect = container.getBoundingClientRect();
      syncDimensions(rect.width, rect.height);
    };

    measureRect();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) {
          return;
        }
        syncDimensions(entry.contentRect.width, entry.contentRect.height);
      });
      observer.observe(container);
      return () => {
        observer.disconnect();
      };
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', measureRect);
      return () => {
        window.removeEventListener('resize', measureRect);
      };
    }

    return undefined;
  }, [maxDpr, scale2dContext]);

  return (
    <div
      ref={containerRef}
      className={containerClassName}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
        ...containerStyle,
      }}
    >
      <canvas
        ref={setCanvasNode}
        {...canvasProps}
        style={{
          display: 'block',
          maxWidth: '100%',
          maxHeight: '100%',
          touchAction: 'none',
          ...style,
        }}
      />
    </div>
  );
}

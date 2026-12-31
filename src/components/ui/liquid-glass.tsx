"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
} from "react";
import { cn } from "../../lib/utils";

export type LiquidGlassProps = HTMLAttributes<HTMLDivElement> & {
  contentClassName?: string;
  /** Corner radius in px. Default 999 (pill). */
  radius?: number;
  /** Rim band that bends light, in px. */
  bevelDepth?: number;
  /** Displacement strength in px. */
  scale?: number;
  /** Chromatic aberration spread in px. */
  aberration?: number;
  /** Extra blur after refraction, in px. */
  frost?: number;
  /** Blur applied to the backdrop before refraction, in px. Default 0.5. */
  backdropBlur?: number;
  /** Body tint 0-1. Resolves through --lg-tint-rgb so app glass follows the theme. */
  tint?: number;
};

/**
 * Liquid glass surface. A Snell's-law displacement map bends whatever sits
 * behind the element through an SVG filter used as `backdrop-filter`.
 * Chromium refracts; Safari/Firefox get layered backdrop bands (crisp
 * hyper-saturated rim + frosted body) and reduced transparency gets opaque.
 */
export const LiquidGlass = forwardRef<HTMLDivElement, LiquidGlassProps>(
  function LiquidGlass(
    {
      children,
      className,
      contentClassName,
      radius = 999,
      bevelDepth = 14,
      scale = 48,
      aberration = 4,
      frost = 0.4,
      backdropBlur = 0.5,
      tint = 0.12,
      style,
      ...rest
    },
    forwardedRef,
  ) {
    const reactId = useId().replace(/:/g, "");
    const rootRef = useRef<HTMLDivElement | null>(null);
    const setRootRef = useCallback(
      (node: HTMLDivElement | null) => {
        rootRef.current = node;
        if (typeof forwardedRef === "function") forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [forwardedRef],
    );
    const blobRef = useRef<string | null>(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [filter, setFilter] = useState<{ id: string; svg: string } | null>(
      null,
    );
    const [mode, setMode] = useState<"pending" | "simple" | "opaque">("pending");

    useEffect(() => {
      if (prefersReducedTransparency()) setMode("opaque");
      else if (isSafariLike() || !supportsUrlBackdropFilter()) setMode("simple");
    }, []);

    useEffect(() => {
      const el = rootRef.current;
      if (!el || mode === "opaque") return;
      const ro = new ResizeObserver(([entry]) => {
        if (!entry) return;
        // Border box, so the map matches the backdrop-filter layer.
        const box = entry.borderBoxSize?.[0];
        const width = box?.inlineSize ?? entry.contentRect.width;
        const height = box?.blockSize ?? entry.contentRect.height;
        setSize({
          w: Math.max(1, Math.round(width)),
          h: Math.max(1, Math.round(height)),
        });
      });
      ro.observe(el);
      return () => ro.disconnect();
    }, [mode]);

    useEffect(() => {
      if (mode !== "pending" || size.w <= 1 || size.h <= 1) return;
      let cancelled = false;

      (async () => {
        const mapUrl = await generateDisplacementBlobUrl({
          width: size.w,
          height: size.h,
          radius: Math.min(radius, size.w / 2, size.h / 2),
          bevelDepth: Math.min(bevelDepth, Math.min(size.w, size.h) / 2),
          dpr: Math.min(window.devicePixelRatio || 1, 2),
        });
        // Decode the map before the filter attaches.
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = img.onerror = () => resolve();
          img.src = mapUrl;
        });
        if (cancelled) {
          URL.revokeObjectURL(mapUrl);
          return;
        }
        if (blobRef.current) URL.revokeObjectURL(blobRef.current);
        blobRef.current = mapUrl;

        // Fresh id each rebuild, because browsers cache filter output by id.
        const id = `lg-${reactId}-${size.w}x${size.h}-${Date.now().toString(36)}`;
        setFilter({
          id,
          svg: buildFilterSvg({
            id,
            mapUrl,
            width: size.w,
            height: size.h,
            scale,
            aberration,
            frost,
          }),
        });
      })();

      return () => {
        cancelled = true;
      };
    }, [mode, size.w, size.h, radius, bevelDepth, scale, aberration, frost, reactId]);

    useEffect(
      () => () => {
        if (blobRef.current) URL.revokeObjectURL(blobRef.current);
      },
      [],
    );

    const rootBackdrop =
      mode === "opaque"
        ? "none"
        : mode === "pending"
          ? filter
            ? `${backdropBlur > 0 ? `blur(${backdropBlur}px) ` : ""}url(#${filter.id}) saturate(1.72) brightness(1.04)`
            : `blur(${Math.max(10, backdropBlur)}px) saturate(1.6) brightness(1.04)`
          : undefined;

    // Layered fallback for engines without SVG backdrop filters. Three
    // disjoint bands sample the raw page directly (no nested backdrop roots):
    // crisp rim refraction, a soft bevel transition and the frosted body.
    const minDim = Math.min(size.w, size.h);
    const measured = minDim > 1;
    const edge = measured
      ? Math.max(3.5, Math.min(16, minDim * 0.16, Math.max(6, radius * 0.42)))
      : 8;
    const inner = measured ? Math.min(edge * 2.3, minDim * 0.36) : 18;
    const softBand = Math.max(0, inner - edge);

    const tintExpression = `rgb(var(--lg-tint-rgb, 255 255 255) / calc(var(--lg-tint-base, ${tint}) * var(--lg-tint-boost, 1)))`;
    const rootStyle = {
      borderRadius: radius,
      backgroundColor: mode !== "opaque" ? tintExpression : undefined,
      "--lg-tint-base": tint,
      backdropFilter: rootBackdrop,
      WebkitBackdropFilter: rootBackdrop,
      ...style,
    } as CSSProperties;

    return (
      <div
        ref={setRootRef}
        data-refract={mode === "pending" && filter ? "true" : "false"}
        data-lg-mode={mode}
        className={cn(
          "relative overflow-hidden liquid-glass-root",
          mode === "opaque" && "bg-white dark:bg-neutral-900",
          className,
        )}
        style={rootStyle}
        {...rest}
      >
        {mode === "simple" ? (
          <span aria-hidden="true" className="lg-fallback" data-lg-fallback="true">
            <span className="lg-fallback-crisp" style={{ padding: edge }} />
            {softBand > 0.5 ? (
              <span
                className="lg-fallback-soft"
                style={{
                  inset: edge,
                  padding: softBand,
                  borderRadius: Math.max(0, radius - edge),
                }}
              />
            ) : null}
            <span
              className="lg-fallback-base"
              style={{
                inset: inner,
                borderRadius: Math.max(0, radius - inner),
              }}
            />
            <span className="lg-fallback-sheen" />
            <span className="lg-fallback-prism" />
          </span>
        ) : null}
        {filter ? (
          <span
            key={filter.id}
            aria-hidden
            className="pointer-events-none absolute size-0 overflow-hidden lg-svg-host"
            dangerouslySetInnerHTML={{ __html: filter.svg }}
          />
        ) : null}
        {contentClassName ? (
          <div className={cn(contentClassName, "relative")}>{children}</div>
        ) : children ? (
          <div className="relative">{children}</div>
        ) : null}
      </div>
    );
  },
);

function supportsUrlBackdropFilter() {
  if (typeof CSS === "undefined" || !CSS.supports) return false;
  return (
    CSS.supports("backdrop-filter", "url(#x)") ||
    CSS.supports("-webkit-backdrop-filter", "url(#x)")
  );
}

function prefersReducedTransparency() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-transparency: reduce)").matches;
}

function isSafariLike() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const vendor = navigator.vendor ?? "";
  // CSS.supports() returns true for url() backdrop filters in WebKit even
  // though Safari never paints them. Detect the engine, not the declaration.
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
  if (/Apple/i.test(vendor) && /Safari/i.test(ua)) return true;
  if (/Firefox|FxiOS/i.test(ua)) return true;
  return /AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg|OPR/i.test(ua);
}

/* ---------------------------------------------------------------------------
 * Displacement map
 * R = horizontal bend, G = vertical bend, B = rim specular, A = shape mask.
 * Neutral grey (128) means zero displacement.
 * ------------------------------------------------------------------------- */

type DisplacementOptions = {
  width: number;
  height: number;
  radius: number;
  bevelDepth: number;
  gain?: number;
  light?: { x: number; y: number };
  dpr?: number;
};

/** Signed distance to a rounded box centred at the origin. <0 inside. */
function sdRoundedBox(
  px: number,
  py: number,
  halfW: number,
  halfH: number,
  r: number,
) {
  const qx = Math.abs(px) - halfW + r;
  const qy = Math.abs(py) - halfH + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return inside + outside - r;
}

/** Squircle-dome slope → Snell's-law bend. `x` = 0 at the rim, 1 at centre. */
function bendFromDepth(x: number) {
  const u = 1 - Math.min(1, Math.max(0, x));
  const denom = (1 - u ** 4) ** 0.75;
  if (denom < 1e-6) return 0;
  const thetaI = Math.atan(Math.min(u ** 3 / denom, 8));
  const sinT = Math.sin(thetaI) / 1.5;
  if (sinT >= 1) return Math.sin(thetaI);
  return Math.sin(thetaI - Math.asin(sinT));
}

/** φ(d) = ∫ bend along the distance from the rim. */
function buildPhiTable(bevelPx: number) {
  const n = Math.max(1, Math.ceil(bevelPx));
  const phi = new Float32Array(n + 1);
  for (let d = 1; d <= n; d++) phi[d] = phi[d - 1] + bendFromDepth(d / n);
  return phi;
}

function samplePhi(phi: Float32Array, depth: number) {
  const max = phi.length - 1;
  if (depth <= 0) return phi[0];
  if (depth >= max) return phi[max];
  const i = Math.floor(depth);
  const f = depth - i;
  return phi[i] * (1 - f) + phi[i + 1] * f;
}

function computeDisplacementData(opts: DisplacementOptions) {
  const dpr = opts.dpr ?? 1;
  const gain = opts.gain ?? 1.35;
  const light = opts.light ?? { x: -0.55, y: -0.85 };
  const lightLen = Math.hypot(light.x, light.y) || 1;
  const lx = light.x / lightLen;
  const ly = light.y / lightLen;

  const W = Math.max(1, Math.round(opts.width * dpr));
  const H = Math.max(1, Math.round(opts.height * dpr));
  const halfW = W / 2;
  const halfH = H / 2;
  const r = Math.min(opts.radius * dpr, halfW, halfH);
  const bevel = Math.max(1, opts.bevelDepth * dpr);
  const phi = buildPhiTable(bevel);

  // Height field over the shape, then displace along its gradient.
  const field = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const py = y - halfH + 0.5;
    for (let x = 0; x < W; x++) {
      const d = sdRoundedBox(x - halfW + 0.5, py, halfW, halfH, r);
      field[y * W + x] = d > 0 ? 0 : samplePhi(phi, Math.min(bevel, -d));
    }
  }

  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const py = y - halfH + 0.5;
    for (let x = 0; x < W; x++) {
      const px = x - halfW + 0.5;
      const i = (y * W + x) << 2;
      const d = sdRoundedBox(px, py, halfW, halfH, r);

      if (d > 0) {
        data[i] = data[i + 1] = data[i + 2] = 128;
        data[i + 3] = 0;
        continue;
      }

      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(W - 1, x + 1);
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(H - 1, y + 1);
      const dPhiX = (field[y * W + x1] - field[y * W + x0]) / (x1 - x0 || 1);
      const dPhiY = (field[y1 * W + x] - field[y0 * W + x]) / (y1 - y0 || 1);

      // Cap so the rim compresses but never folds over itself.
      const dx = Math.max(-1, Math.min(1, dPhiX * gain));
      const dy = Math.max(-1, Math.min(1, dPhiY * gain));

      let specular = 0;
      if (d >= -bevel) {
        const gx =
          sdRoundedBox(px + 1, py, halfW, halfH, r) -
          sdRoundedBox(px - 1, py, halfW, halfH, r);
        const gy =
          sdRoundedBox(px, py + 1, halfW, halfH, r) -
          sdRoundedBox(px, py - 1, halfW, halfH, r);
        const len = Math.hypot(gx, gy) || 1;
        const dot = (gx / len) * lx + (gy / len) * ly;
        const rim = 1 - Math.min(1, -d / bevel);
        specular = (Math.max(0, dot) + Math.max(0, -dot) * 0.35) * rim;
      }

      data[i] = 128 + dx * 127;
      data[i + 1] = 128 + dy * 127;
      data[i + 2] = Math.round(specular * 255);
      data[i + 3] = 255;
    }
  }

  return { data, width: W, height: H };
}

/** PNG blob URL for feImage (WebKit rejects data: URIs inside feImage). */
async function generateDisplacementBlobUrl(opts: DisplacementOptions) {
  const { data, width, height } = computeDisplacementData(opts);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("Failed to encode displacement map");
  return URL.createObjectURL(blob);
}

/* ---------------------------------------------------------------------------
 * SVG filter
 * ------------------------------------------------------------------------- */

type FilterOptions = {
  id: string;
  mapUrl: string;
  width: number;
  height: number;
  scale: number;
  aberration: number;
  frost: number;
};

function buildFilterSvg({
  id,
  mapUrl,
  width,
  height,
  scale,
  aberration,
  frost,
}: FilterOptions) {
  // Room for each colour channel's full displacement plus the frost halo.
  const pad = Math.ceil(scale + aberration * 1.75 + 6);
  const px = (pad / Math.max(1, width)) * 100;
  const py = (pad / Math.max(1, height)) * 100;
  const region = `x="-${px.toFixed(3)}%" y="-${py.toFixed(3)}%" width="${(100 + 2 * px).toFixed(3)}%" height="${(100 + 2 * py).toFixed(3)}%"`;

  // Pixel-sized map matched to the lens; % units wash out the rim bend.
  const map = `<feImage href="${mapUrl}" xlink:href="${mapUrl}" x="0" y="0" width="${width}" height="${height}" result="map" preserveAspectRatio="none"/>`;
  const displace = (s: number, result: string) =>
    `<feDisplacementMap in="SourceGraphic" in2="map" scale="${s}" xChannelSelector="R" yChannelSelector="G" result="${result}"/>`;

  // Spectral split: red bends furthest, green holds the focus and blue lags.
  // The wider 1.6x spread keeps the prismatic rim readable on small chrome.
  const spread = aberration * 1.6;
  const body =
    aberration <= 0
      ? `${displace(scale, "rgb")}`
      : `${displace(scale + spread, "dispR")}
  <feColorMatrix in="dispR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red"/>
  ${displace(scale, "dispG")}
  <feColorMatrix in="dispG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green"/>
  ${displace(Math.max(0, scale - spread), "dispB")}
  <feColorMatrix in="dispB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue"/>
  <feBlend in="red" in2="green" mode="screen" result="rg"/>
  <feBlend in="rg" in2="blue" mode="screen" result="rgb"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="0" height="0" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden"><filter id="${id}" color-interpolation-filters="sRGB" ${region}>
  ${map}
  ${body}
  <feGaussianBlur in="rgb" stdDeviation="${frost}"/>
</filter></svg>`;
}

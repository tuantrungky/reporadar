import { useEffect, useState } from 'react';

export type EditorialMotif =
  | 'repo'
  | 'model'
  | 'security'
  | 'policy'
  | 'hardware'
  | 'video'
  | 'mcp'
  | 'interests';

export interface EditorialMediaProps {
  src?: string | null;
  alt: string;
  motif?: EditorialMotif;
  aspect?: '16/9' | '16/10' | '4/3' | '1/1';
  badge?: string;
  className?: string;
}

const ASPECT_CLASS: Record<NonNullable<EditorialMediaProps['aspect']>, string> = {
  '16/9': 'aspect-[16/9]',
  '16/10': 'aspect-[16/10]',
  '4/3': 'aspect-[4/3]',
  '1/1': 'aspect-square',
};

function isValidHttpsUrl(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && raw.trim().startsWith('https://');
}

function MotifArtwork({ motif }: { motif: EditorialMotif }) {
  return (
    <svg
      viewBox="0 0 400 225"
      className="h-full w-full"
      aria-hidden="true"
      fill="none"
    >
      <defs>
        <radialGradient id={`rr-motif-glow-${motif}`} cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.16" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </radialGradient>
        <pattern
          id={`rr-motif-grid-${motif}`}
          width="24"
          height="24"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 24 0 L 0 0 0 24"
            fill="none"
            stroke="var(--border)"
            strokeWidth="0.6"
            opacity="0.45"
          />
        </pattern>
      </defs>

      <rect width="400" height="225" fill="var(--bg-surface)" />
      <rect width="400" height="225" fill={`url(#rr-motif-grid-${motif})`} />
      <rect width="400" height="225" fill={`url(#rr-motif-glow-${motif})`} />

      {/* Subtle corner marks */}
      <g stroke="var(--border-strong)" strokeWidth="1" opacity="0.7">
        <path d="M16 30 V16 H30" />
        <path d="M370 16 H384 V30" />
        <path d="M384 195 V209 H370" />
        <path d="M30 209 H16 V195" />
      </g>

      {motif === 'repo' && (
        <g>
          <circle cx="200" cy="112" r="78" stroke="var(--border-strong)" strokeDasharray="3 7" />
          <circle cx="200" cy="112" r="50" stroke="var(--border)" strokeDasharray="2 5" />
          <path
            d="M200 112 L200 34 A78 78 0 0 1 256 58 Z"
            fill="var(--accent)"
            opacity="0.14"
          />
          <path
            d="M200 112 L254 68 L286 126 L200 168 L138 134 Z"
            stroke="var(--accent)"
            strokeWidth="1.5"
            opacity="0.8"
          />
          <circle cx="200" cy="112" r="5" fill="var(--accent)" />
          <circle cx="254" cy="68" r="3.5" fill="var(--sem-positive)" />
          <circle cx="138" cy="134" r="3.5" fill="var(--sem-warning)" />
          <circle cx="286" cy="126" r="3" fill="var(--accent)" />
          <circle cx="200" cy="168" r="3" fill="var(--accent)" />
        </g>
      )}

      {motif === 'model' && (
        <g>
          {[
            [110, 74], [110, 112], [110, 150],
            [200, 62], [200, 112], [200, 162],
            [290, 88], [290, 136],
          ].map(([x, y], idx) => (
            <g key={idx}>
              {idx < 3 && (
                <>
                  <line x1={x} y1={y} x2="200" y2="62" stroke="var(--border-strong)" strokeWidth="1" />
                  <line x1={x} y1={y} x2="200" y2="112" stroke="var(--accent)" strokeWidth="1" opacity="0.55" />
                  <line x1={x} y1={y} x2="200" y2="162" stroke="var(--border-strong)" strokeWidth="1" />
                </>
              )}
              {idx >= 3 && idx < 6 && (
                <>
                  <line x1={x} y1={y} x2="290" y2="88" stroke="var(--accent)" strokeWidth="1.1" opacity="0.6" />
                  <line x1={x} y1={y} x2="290" y2="136" stroke="var(--border-strong)" strokeWidth="1" />
                </>
              )}
            </g>
          ))}
          {[
            [110, 74], [110, 112], [110, 150],
            [200, 62], [200, 162],
            [290, 88], [290, 136],
          ].map(([x, y], idx) => (
            <circle key={idx} cx={x} cy={y} r="7" fill="var(--bg-canvas)" stroke="var(--accent)" strokeWidth="1.75" />
          ))}
          <circle cx="200" cy="112" r="14" fill="var(--accent-subtle)" stroke="var(--accent)" strokeWidth="2" />
          <circle cx="200" cy="112" r="5" fill="var(--accent)" />
        </g>
      )}

      {motif === 'security' && (
        <g>
          <path
            d="M200 38 L258 60 V110 C258 148 232 174 200 188 C168 174 142 148 142 110 V60 Z"
            fill="var(--accent-subtle)"
            stroke="var(--accent)"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M178 114 L194 130 L226 92"
            stroke="var(--sem-positive)"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line x1="78" y1="84" x2="136" y2="84" stroke="var(--border-strong)" strokeDasharray="4 4" />
          <line x1="78" y1="138" x2="136" y2="138" stroke="var(--border-strong)" strokeDasharray="4 4" />
          <line x1="264" y1="84" x2="322" y2="84" stroke="var(--border-strong)" strokeDasharray="4 4" />
          <line x1="264" y1="138" x2="322" y2="138" stroke="var(--border-strong)" strokeDasharray="4 4" />
          <circle cx="74" cy="84" r="3.5" fill="var(--sem-warning)" />
          <circle cx="326" cy="138" r="3.5" fill="var(--accent)" />
        </g>
      )}

      {motif === 'policy' && (
        <g>
          <rect x="130" y="54" width="140" height="118" rx="10" fill="var(--bg-canvas)" stroke="var(--border-strong)" strokeWidth="1.5" />
          <line x1="152" y1="82" x2="248" y2="82" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
          <line x1="152" y1="104" x2="232" y2="104" stroke="var(--border-strong)" strokeWidth="2" strokeLinecap="round" />
          <line x1="152" y1="122" x2="244" y2="122" stroke="var(--border-strong)" strokeWidth="2" strokeLinecap="round" />
          <line x1="152" y1="140" x2="206" y2="140" stroke="var(--border-strong)" strokeWidth="2" strokeLinecap="round" />
          <circle cx="252" cy="144" r="18" fill="var(--accent-subtle)" stroke="var(--accent)" strokeWidth="1.75" />
          <path d="M244 144 L250 150 L262 138" stroke="var(--sem-positive)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}

      {motif === 'hardware' && (
        <g>
          {[0, 1, 2, 3].map((i) => (
            <g key={i} stroke="var(--accent)" strokeWidth="1.5" opacity="0.65">
              <line x1={164 + i * 24} y1="42" x2={164 + i * 24} y2="66" />
              <line x1={164 + i * 24} y1="159" x2={164 + i * 24} y2="183" />
              <line x1="114" y1={84 + i * 19} x2="142" y2={84 + i * 19} />
              <line x1="258" y1={84 + i * 19} x2="286" y2={84 + i * 19} />
            </g>
          ))}
          <rect x="142" y="66" width="116" height="93" rx="10" fill="var(--bg-canvas)" stroke="var(--accent)" strokeWidth="2" />
          <rect x="164" y="86" width="72" height="53" rx="6" fill="var(--accent-subtle)" stroke="var(--border-strong)" strokeWidth="1.25" />
          <circle cx="200" cy="112" r="9" fill="var(--accent)" opacity="0.85" />
          <text x="200" y="116" textAnchor="middle" fill="var(--bg-canvas)" fontSize="8" fontWeight="700" fontFamily="monospace">
            AI
          </text>
        </g>
      )}

      {motif === 'video' && (
        <g>
          <rect x="92" y="52" width="216" height="122" rx="12" fill="var(--bg-canvas)" stroke="var(--border-strong)" strokeWidth="1.5" />
          <circle cx="200" cy="108" r="28" fill="var(--accent-subtle)" stroke="var(--accent)" strokeWidth="1.75" />
          <path d="M193 95 L215 108 L193 121 Z" fill="var(--accent)" />
          <g stroke="var(--sem-positive)" strokeWidth="2.5" strokeLinecap="round" opacity="0.8">
            <line x1="126" y1="156" x2="126" y2="146" />
            <line x1="138" y1="156" x2="138" y2="138" />
            <line x1="150" y1="156" x2="150" y2="148" />
            <line x1="250" y1="156" x2="250" y2="146" />
            <line x1="262" y1="156" x2="262" y2="136" />
            <line x1="274" y1="156" x2="274" y2="144" />
          </g>
        </g>
      )}

      {motif === 'mcp' && (
        <g>
          {[
            [112, 66], [288, 66], [112, 158], [288, 158],
          ].map(([x, y], i) => (
            <g key={i}>
              <line
                x1={x}
                y1={y}
                x2="200"
                y2="112"
                stroke="var(--accent)"
                strokeWidth="1.5"
                strokeDasharray="5 4"
                opacity="0.7"
              />
              <rect x={x - 24} y={y - 14} width="48" height="28" rx="7" fill="var(--bg-canvas)" stroke="var(--border-strong)" strokeWidth="1.5" />
              <circle cx={x} cy={y} r="3.5" fill={i % 2 === 0 ? 'var(--sem-positive)' : 'var(--sem-warning)'} />
            </g>
          ))}
          <circle cx="200" cy="112" r="28" fill="var(--accent-subtle)" stroke="var(--accent)" strokeWidth="2" />
          <text x="200" y="116" textAnchor="middle" fill="var(--accent-text)" fontSize="10" fontWeight="700" fontFamily="monospace">
            MCP
          </text>
        </g>
      )}

      {motif === 'interests' && (
        <g>
          <circle cx="200" cy="112" r="70" stroke="var(--border-strong)" strokeDasharray="3 7" />
          <circle cx="200" cy="112" r="44" stroke="var(--border)" />
          <path
            d="M200 72 L214 102 L246 112 L214 122 L200 152 L186 122 L154 112 L186 102 Z"
            fill="var(--accent-subtle)"
            stroke="var(--accent)"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <circle cx="200" cy="112" r="5" fill="var(--accent)" />
          <circle cx="252" cy="70" r="3.5" fill="var(--sem-positive)" />
          <circle cx="148" cy="154" r="3.5" fill="var(--sem-warning)" />
        </g>
      )}
    </svg>
  );
}

export function EditorialMedia({
  src,
  alt,
  motif = 'repo',
  aspect = '16/9',
  badge,
  className = '',
}: EditorialMediaProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImage = isValidHttpsUrl(src) && !failed;

  return (
    <div
      className={`relative w-full overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] ${ASPECT_CLASS[aspect]} ${className}`}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <MotifArtwork motif={motif} />
      )}
      {badge && (
        <span
          className="pointer-events-none absolute bottom-2 left-2 max-w-[85%] truncate rounded-md border border-[var(--border-hairline)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--text-primary)] backdrop-blur-sm"
          style={{ background: 'color-mix(in srgb, var(--bg-canvas) 84%, transparent)' }}
        >
          {badge}
        </span>
      )}
    </div>
  );
}

export default EditorialMedia;

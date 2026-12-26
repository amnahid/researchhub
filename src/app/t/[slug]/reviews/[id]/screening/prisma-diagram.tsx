// Pure React JSX SVG PRISMA 2020 flow diagram (strict CSP safe — no dangerouslySetInnerHTML)
import type { PrismaCounts } from "@/lib/prisma";

function Box({
  x,
  y,
  w,
  h,
  lines,
  highlight = false,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  highlight?: boolean;
}) {
  const lh = 16;
  const startY = y + h / 2 - ((lines.length - 1) * lh) / 2 + 4;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={6}
        className={highlight ? "fill-emerald-50 stroke-emerald-600" : "fill-white stroke-slate-500"}
        strokeWidth={1.25}
      />
      {lines.map((line, i) => (
        <text
          key={`${line}-${i}`}
          x={x + 12}
          y={startY + i * lh}
          fontSize={11.5}
          fontWeight={i === 0 ? 600 : 400}
          className="fill-slate-900"
        >
          {line}
        </text>
      ))}
    </g>
  );
}

export function PrismaDiagram({ counts }: { counts: PrismaCounts }) {
  const dbReasons = counts.dbExclusionReasons.length
    ? counts.dbExclusionReasons.slice(0, 4).map((r) => `• ${r.label} (n = ${r.count})`)
    : ["None recorded"];
  const otherReasons = counts.otherExclusionReasons.length
    ? counts.otherExclusionReasons.slice(0, 3).map((r) => `• ${r.label} (n = ${r.count})`)
    : ["None recorded"];

  return (
    <div className="overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-3">
      <svg
        role="img"
        aria-label={`PRISMA 2020 flow diagram: ${counts.totalIncluded} studies included`}
        viewBox="0 0 920 620"
        className="mx-auto w-full min-w-[760px] max-w-4xl"
      >
        <defs>
          <marker id="prisma-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 Z" className="fill-slate-600" />
          </marker>
        </defs>

        <text x="460" y="26" textAnchor="middle" fontSize="15" fontWeight="700" className="fill-slate-900">
          PRISMA 2020 Flow Diagram
        </text>

        {/* Arm headers */}
        <rect x="65" y="42" width="490" height="28" rx="5" className="fill-amber-100 stroke-amber-500" />
        <text x="310" y="60" textAnchor="middle" fontSize="12" fontWeight="600" className="fill-amber-900">
          Identification of studies via databases and registers
        </text>
        <rect x="575" y="42" width="325" height="28" rx="5" className="fill-amber-100 stroke-amber-500" />
        <text x="737" y="60" textAnchor="middle" fontSize="12" fontWeight="600" className="fill-amber-900">
          Identification via other methods
        </text>

        {/* Stage pills */}
        <rect x="14" y="90" width="36" height="90" rx="5" className="fill-blue-100 stroke-blue-500" />
        <text x="32" y="135" textAnchor="middle" transform="rotate(-90 32 135)" fontSize="11" fontWeight="600" className="fill-blue-900">
          Identification
        </text>
        <rect x="14" y="208" width="36" height="270" rx="5" className="fill-blue-100 stroke-blue-500" />
        <text x="32" y="343" textAnchor="middle" transform="rotate(-90 32 343)" fontSize="11" fontWeight="600" className="fill-blue-900">
          Screening
        </text>
        <rect x="14" y="506" width="36" height="84" rx="5" className="fill-blue-100 stroke-blue-500" />
        <text x="32" y="548" textAnchor="middle" transform="rotate(-90 32 548)" fontSize="11" fontWeight="600" className="fill-blue-900">
          Included
        </text>

        {/* Database arm */}
        <Box x={65} y={90} w={230} h={86} lines={["Records identified from databases", `n = ${counts.dbRecordsIdentified}`]} />
        <Box x={325} y={90} w={230} h={86} lines={["Records removed before screening:", `Duplicate records (n = ${counts.dbDuplicatesRemoved})`]} />
        <Box x={65} y={208} w={230} h={68} lines={["Records screened", `n = ${counts.dbRecordsScreened}`]} />
        <Box x={325} y={208} w={230} h={68} lines={["Records excluded (T/A)", `n = ${counts.dbExcludedTA}`]} />
        <Box x={65} y={302} w={230} h={64} lines={["Reports sought for retrieval", `n = ${counts.dbReportsSought}`]} />
        <Box x={325} y={302} w={230} h={64} lines={["Reports not retrieved", `n = ${counts.dbReportsNotRetrieved}`]} />
        <Box x={65} y={392} w={230} h={86} lines={["Reports assessed for eligibility", `n = ${counts.dbReportsAssessed}`]} />
        <Box x={325} y={392} w={230} h={86} lines={[`Reports excluded (n = ${counts.dbExcludedFT}):`, ...dbReasons]} />
        <Box
          x={65}
          y={506}
          w={230}
          h={84}
          highlight
          lines={[
            "Studies included in review",
            `Total n = ${counts.totalIncluded}`,
            `Databases n = ${counts.dbIncluded} · Other n = ${counts.otherIncluded}`,
          ]}
        />

        {/* Other methods arm */}
        <Box x={575} y={90} w={155} h={86} lines={["Records identified", "citation / manual", `n = ${counts.otherRecordsIdentified}`]} />
        <Box x={575} y={302} w={155} h={64} lines={["Reports sought", `n = ${counts.otherReportsSought}`]} />
        <Box x={745} y={302} w={155} h={64} lines={["Not retrieved", `n = ${counts.otherReportsNotRetrieved}`]} />
        <Box x={575} y={392} w={155} h={86} lines={["Reports assessed", `n = ${counts.otherReportsAssessed}`]} />
        <Box x={745} y={392} w={155} h={86} lines={[`Excluded (n = ${counts.otherExcludedFT}):`, ...otherReasons]} />

        {/* Connectors */}
        <g className="stroke-slate-600" strokeWidth={1.25} fill="none" markerEnd="url(#prisma-arrow)">
          <line x1="295" y1="133" x2="323" y2="133" />
          <line x1="180" y1="176" x2="180" y2="206" />
          <line x1="295" y1="242" x2="323" y2="242" />
          <line x1="180" y1="276" x2="180" y2="300" />
          <line x1="295" y1="334" x2="323" y2="334" />
          <line x1="180" y1="366" x2="180" y2="390" />
          <line x1="295" y1="435" x2="323" y2="435" />
          <line x1="180" y1="478" x2="180" y2="504" />

          <line x1="652" y1="176" x2="652" y2="300" />
          <line x1="730" y1="334" x2="743" y2="334" />
          <line x1="652" y1="366" x2="652" y2="390" />
          <line x1="730" y1="435" x2="743" y2="435" />
          <path d="M652,478 L652,548 L297,548" />
        </g>

        <text x="460" y="608" textAnchor="middle" fontSize="10.5" className="fill-slate-600">
          Excluded from formal counts: exploratory pool (n = {counts.exploratoryCount}), background-only (n = {counts.backgroundOnlyCount}), pending screening (n = {counts.pendingTACount + counts.pendingFTCount})
        </text>
      </svg>
    </div>
  );
}

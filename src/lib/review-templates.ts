// =============================================================
// SYSTEMATIC LITERATURE REVIEW (SLR) TEMPLATES & LABELS
// Browser-safe constants (no "server-only" or DB imports).
// Grounded in the SLR Beginner's Research Guide (Parts I, V, VII).
// =============================================================

import type {
  REVIEW_FRAMEWORKS,
  REVIEW_PHASES,
  REVIEW_SCREENING_MODES,
  REVIEW_TITLE_STYLES,
} from "@/db/schema";

export type ReviewPhase = (typeof REVIEW_PHASES)[number];
export type ReviewTitleStyle = (typeof REVIEW_TITLE_STYLES)[number];
export type ReviewFramework = (typeof REVIEW_FRAMEWORKS)[number];
export type ReviewScreeningMode = (typeof REVIEW_SCREENING_MODES)[number];

export const REVIEW_PHASE_META: Record<
  ReviewPhase,
  { label: string; stageGroup: "exploratory" | "formal"; badgeClass: string; stepNote: string }
> = {
  exploratory: {
    label: "Exploratory",
    stageGroup: "exploratory",
    badgeClass: "bg-slate-100 text-slate-700 ring-slate-300",
    stepNote: "Investigate the field, test debates & gaps, refine scope",
  },
  protocol_draft: {
    label: "Protocol draft",
    stageGroup: "formal",
    badgeClass: "bg-amber-50 text-amber-800 ring-amber-200",
    stepNote: "Define RQs, IC/EC criteria, sources & synthesis plan",
  },
  protocol_locked: {
    label: "Protocol locked",
    stageGroup: "formal",
    badgeClass: "bg-indigo-50 text-indigo-700 ring-indigo-200",
    stepNote: "Predefined rules locked; changes require logged rationale",
  },
  searching: {
    label: "Searching",
    stageGroup: "formal",
    badgeClass: "bg-sky-50 text-sky-800 ring-sky-200",
    stepNote: "Run reproducible database searches & remove duplicates",
  },
  screening: {
    label: "Screening",
    stageGroup: "formal",
    badgeClass: "bg-cyan-50 text-cyan-800 ring-cyan-200",
    stepNote: "Title/abstract and full-text eligibility screening",
  },
  extraction: {
    label: "Extraction",
    stageGroup: "formal",
    badgeClass: "bg-violet-50 text-violet-800 ring-violet-200",
    stepNote: "Structured data extraction & quality appraisal",
  },
  synthesis: {
    label: "Synthesis",
    stageGroup: "formal",
    badgeClass: "bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200",
    stepNote: "Taxonomy, cross-study comparison & evidence synthesis",
  },
  manuscript: {
    label: "Manuscript",
    stageGroup: "formal",
    badgeClass: "bg-orange-50 text-orange-800 ring-orange-200",
    stepNote: "Write, review & prepare journal submission package",
  },
  completed: {
    label: "Completed",
    stageGroup: "formal",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    stepNote: "Systematic review completed",
  },
};

export const FORMAL_POST_LOCK_PHASES: readonly ReviewPhase[] = [
  "searching",
  "screening",
  "extraction",
  "synthesis",
  "manuscript",
  "completed",
];

export const TITLE_STYLE_LABELS: Record<ReviewTitleStyle, { label: string; hint: string }> = {
  descriptive: {
    label: "Descriptive",
    hint: "e.g. Visual-Inertial Odometry for UAV Autonomous Navigation: A Systematic Review",
  },
  question: {
    label: "Question-based",
    hint: "e.g. How Robust and Efficient Are VIO Systems for UAVs? A Systematic Review",
  },
  comparative: {
    label: "Comparative",
    hint: "e.g. Which VIO Approaches Best Balance Accuracy and Efficiency? A Systematic Review",
  },
};

export const FRAMEWORK_LABELS: Record<ReviewFramework, { label: string; summary: string }> = {
  pico: {label:"PICO",summary:"Population, intervention, comparison and outcome"},
  peco: {label:"PECO",summary:"Population, exposure, comparison and outcome"},
  spider: {label:"SPIDER",summary:"Sample, phenomenon of interest, design, evaluation and research type"},
  picoc: {
    label: "PICOC",
    summary: "Population, Intervention, Comparison, Outcome, Context (best for comparative reviews)",
  },
  pcc: {
    label: "PCC",
    summary: "Population, Concept, Context (best for broad mapping or scoping questions)",
  },
  custom: {
    label: "Custom",
    summary: "Flexible scope dimensions tailored to your review type",
  },
};

export const SCREENING_MODE_LABELS: Record<ReviewScreeningMode, { label: string; hint: string }> = {
  single: {
    label: "Single reviewer",
    hint: "Acknowledge this limitation transparently in Methodology (§22) and document every decision.",
  },
  dual_blind: {
    label: "Dual-blind screening",
    hint: "Two reviewers screen independently before resolving disagreements via a predefined process.",
  },
};

export const CONTRIBUTION_TYPE_OPTIONS = [
  { key: "taxonomy", label: "Taxonomy of methods" },
  { key: "comparison", label: "Cross-dimension comparison" },
  { key: "deployment", label: "Hardware & deployment coverage" },
  { key: "evaluation_audit", label: "Evaluation consistency audit" },
  { key: "tradeoffs", label: "Accuracy–efficiency trade-off synthesis" },
  { key: "research_priorities", label: "Evidence-supported research priorities" },
] as const;

export const DEBATE_SIGNAL_OPTIONS = [
  { key: "conflicting_findings", label: "Conflicting findings across comparable settings" },
  { key: "competing_methods", label: "Competing methods with clear trade-offs" },
  { key: "repeated_limitations", label: "Repeated limitations across independent studies" },
  { key: "inconsistent_evaluation", label: "Inconsistent datasets, metrics, or protocols" },
  { key: "emerging_technology", label: "Emerging methods changing older conclusions" },
  { key: "missing_deployment", label: "Missing real-world deployment evidence" },
] as const;

// Guide §31 — Preliminary investigation assignment (12 items)
export const PRELIMINARY_CHECKLIST_ITEMS: readonly { key: string; label: string }[] = [
  { key: "prelim_1", label: "Find 5 foundational or influential papers." },
  { key: "prelim_2", label: "Find 5 relevant review papers, if available." },
  { key: "prelim_3", label: "Read the abstracts and conclusions of the reviews." },
  { key: "prelim_4", label: "Inspect the methods and coverage dates of the closest reviews." },
  { key: "prelim_5", label: "Find 10 primary research papers through database and citation searches." },
  { key: "prelim_6", label: "Record methods, datasets, hardware, findings, and limitations." },
  { key: "prelim_7", label: "Create a debate and research-gap evidence matrix." },
  { key: "prelim_8", label: "Create an existing-review comparison matrix." },
  { key: "prelim_9", label: "Write 2–3 candidate research gaps." },
  { key: "prelim_10", label: "Search for evidence that challenges each candidate gap." },
  { key: "prelim_11", label: "Formulate draft research questions." },
  { key: "prelim_12", label: "Discuss the proposed scope and contribution with the supervisor." },
];

// Guide §32 — Topic-selection checklist (15 items)
export const TOPIC_SELECTION_CHECKLIST_ITEMS: readonly { key: string; label: string }[] = [
  { key: "topic_1", label: "I am genuinely interested in the topic." },
  { key: "topic_2", label: "It addresses a meaningful scientific or engineering problem." },
  { key: "topic_3", label: "I can explain the problem simply." },
  { key: "topic_4", label: "It has real-world or scientific relevance." },
  { key: "topic_5", label: "I have identified competing approaches or unresolved questions." },
  { key: "topic_6", label: "Citation searching reveals meaningful research discussions." },
  { key: "topic_7", label: "There are sufficient relevant primary studies for the intended question." },
  { key: "topic_8", label: "The scope is manageable within my available time." },
  { key: "topic_9", label: "I have searched for existing reviews and surveys." },
  { key: "topic_10", label: "I can explain how my review differs from previous reviews." },
  { key: "topic_11", label: "I can define the scope using PICOC, PCC, or another suitable framework." },
  { key: "topic_12", label: "I can define meaningful outcomes and comparisons." },
  { key: "topic_13", label: "I can access the necessary databases and full texts." },
  { key: "topic_14", label: "I can formulate clear objectives and research questions." },
  { key: "topic_15", label: "My supervisor agrees that the scope and proposed contribution are worthwhile." },
];

// Initial 27 checklist rows from Guide §31 (Preliminary) and §32 (Topic selection)
export function initialChecklistRows(reviewId: string) {
  return [
    ...PRELIMINARY_CHECKLIST_ITEMS.map((item, position) => ({
      reviewId,
      kind: "preliminary" as const,
      itemKey: item.key,
      label: item.label,
      done: false,
      position,
    })),
    ...TOPIC_SELECTION_CHECKLIST_ITEMS.map((item, position) => ({
      reviewId,
      kind: "topic_selection" as const,
      itemKey: item.key,
      label: item.label,
      done: false,
      position,
    })),
  ];
}

// Starter milestones & tasks when creating a linked ResearchHub project from a review
export const SLR_PROJECT_MILESTONES: readonly { title: string; tasks: readonly string[] }[] = [
  {
    title: "Exploratory investigation & topic approval",
    tasks: [
      "Find 5–10 existing reviews and foundational papers",
      "Run Grandma, Newspaper, and Citation-search tests",
      "Get supervisor sign-off on topic and contribution",
    ],
  },
  {
    title: "Protocol & search strategy",
    tasks: [
      "Finalize RQs and inclusion/exclusion criteria (IC/EC)",
      "Pilot Boolean search strings across target databases",
      "Review and lock formal review protocol",
    ],
  },
  {
    title: "Database search, deduplication & screening",
    tasks: [
      "Run formal searches and archive raw export records",
      "Deduplicate records and run title/abstract screening",
      "Retrieve and screen full texts with exclusion reasons",
    ],
  },
  {
    title: "Data extraction & quality assessment",
    tasks: [
      "Pilot extraction form and extract included studies (NR/NA honest)",
      "Complete quality appraisal for all included studies",
    ],
  },
  {
    title: "Evidence synthesis & manuscript drafting",
    tasks: [
      "Build method taxonomy and PRISMA 2020 flow diagram",
      "Synthesize Results, Discussion, and Future Directions",
      "Prepare target journal submission package",
    ],
  },
];

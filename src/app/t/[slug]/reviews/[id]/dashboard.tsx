import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { reviewStudies as studies, reviewScreeningVotes as votes, type LiteratureReview } from "@/db/schema";
import { screeningConflict } from "@/lib/prisma";
import { NextStep } from "./next-step";

export async function Dashboard({
  review,
  userId,
  canManage,
  canContribute,
  questions,
}: {
  review: LiteratureReview;
  userId: string;
  canManage: boolean;
  canContribute: boolean;
  questions: number;
}) {
  const [papers, decisions] = await Promise.all([
    db
      .select({
        id: studies.id,
        stage: studies.screeningStage,
        decision: studies.finalDecision,
        retrieval: studies.fullTextStatus,
        assigned: studies.assignedReviewerId,
      })
      .from(studies)
      .where(and(eq(studies.reviewId, review.id), eq(studies.tenantId, review.tenantId), eq(studies.pool, "formal"))),
    db
      .select()
      .from(votes)
      .where(and(eq(votes.reviewId, review.id), eq(votes.tenantId, review.tenantId))),
  ]);
  const byStudy = new Map<string, typeof decisions>();
  for (const vote of decisions) {
    const rows = byStudy.get(vote.studyId) ?? [];
    rows.push(vote);
    byStudy.set(vote.studyId, rows);
  }
  let conflicts = 0,
    done = 0,
    assigned = 0,
    pending = 0;
  let mine = "",
    next = "";
  for (const paper of papers) {
    if (paper.decision !== "pending" || (paper.stage === "full_text" && paper.retrieval === "not_retrieved")) {
      done++;
      continue;
    }
    const rows = byStudy.get(paper.id)?.filter((v) => v.stage === paper.stage) ?? [];
    if (review.screeningMode === "dual_blind" && screeningConflict(rows, paper.stage)) {
      conflicts++;
      continue;
    }
    if (rows.some((v) => v.reviewerId === userId)) continue;
    const url = "/screening?view=" + (paper.stage === "title_abstract" ? "ta" : "ft") + "&unvoted=1";
    pending++;
    next ||= url;
    if (paper.assigned === userId) {
      mine ||= url + "&assigned=1";
      assigned++;
    }
  }
  const locked = !!review.protocolLockedAt;
  const priority = !canContribute
    ? ["Browse review progress", "/screening?view=prisma"]
    : locked && conflicts && canManage
      ? ["Resolve screening conflicts", "/screening?view=conflicts"]
      : locked && mine
        ? ["Screen assigned papers", mine]
        : null;
  const guided =
    !locked && !questions
      ? ["Define research questions", "#questions"]
      : !locked
        ? ["Review the protocol", "/protocol"]
        : !papers.length
          ? ["Log a formal search", "/searches"]
          : pending
            ? ["Continue screening", next]
            : conflicts
              ? ["Review disagreements", "/screening?view=conflicts"]
              : done < papers.length
                ? ["Check pending votes", "/screening"]
                : papers.some((p) => p.decision === "included")
                  ? ["Review included studies", "/studies?pool=included"]
                  : ["Check screening outcomes", "/screening?view=decided"];
  return (
    <NextStep
      priority={priority}
      guided={guided}
      total={papers.length}
      done={done}
      conflicts={conflicts}
      assigned={assigned}
    />
  );
}

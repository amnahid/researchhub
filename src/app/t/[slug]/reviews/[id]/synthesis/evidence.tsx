import { DraftForm } from "../draft";
import { eq, and } from "drizzle-orm";
import { db } from "@/db";
import {
  QUALITY_JUDGMENTS,
  reviewQualityCriteria,
  reviewObservations,
  reviewOutcomes,
  reviewExtractionFields,
  reviewAnswers,
  reviewQuestions,
  reviewStudies,
} from "@/db/schema";
import { Card, Button } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { saveEvidence } from "./evidence-actions";
import { rubrics, summarizeNumbers } from "./methods";
const input = "w-full rounded border border-slate-300 bg-surface px-2 py-1.5";
type Scope = { tenantSlug: string; reviewId: string; canContribute: boolean };
function ids(s: Scope, op: string, studyId = "") {
  return (
    <>
      <input type="hidden" name="tenantSlug" value={s.tenantSlug} />
      <input type="hidden" name="reviewId" value={s.reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <input type="hidden" name="op" value={op} />
    </>
  );
}
export async function Measurements(s: Scope & { studyId: string; userId: string }) {
  const { studyId, reviewId } = s;
  const [rows, observations, criteria, fields] = await Promise.all([
    db
      .select()
      .from(reviewOutcomes)
      .where(and(eq(reviewOutcomes.reviewId, reviewId), eq(reviewOutcomes.studyId, studyId))),
    db
      .select()
      .from(reviewObservations)
      .where(and(eq(reviewObservations.reviewId, reviewId), eq(reviewObservations.studyId, studyId))),
    db.select().from(reviewQualityCriteria).where(eq(reviewQualityCriteria.reviewId, reviewId)),
    db.select().from(reviewExtractionFields).where(eq(reviewExtractionFields.reviewId, reviewId)),
  ]);
  const form = (row?: (typeof rows)[number]) => (
    <DraftForm name={`outcome:${studyId}:${row?.id ?? "new"}`} action={saveEvidence} className="grid gap-3 sm:grid-cols-2">
      {ids(s, "outcome", studyId)}
      <input type="hidden" name="id" value={row?.id ?? ""} />
      <input type="hidden" name="revision" value={row?.revision ?? 0} />
      {(
        [
          ["metric", "Outcome or metric"],
          ["value", "Measurement"],
          ["unit", "Measurement unit"],
          ["conditionNote", "Dataset / hardware / time point"],
          ["page", "Source page"],
          ["quote", "Verbatim excerpt"],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          {label}
          <input className={input} required={key === "metric" || key === "value"} name={key} defaultValue={row?.[key]} />
        </label>
      ))}
      <Button type="submit">{row ? "Update measurement" : "Add measurement"}</Button>
    </DraftForm>
  );
  return (
    <Card className="space-y-3 text-sm">
      <details>
        <summary className="cursor-pointer font-semibold">Repeated outcomes and excerpts ({rows.length})</summary>
        {rows.map((row) => (
          <details className="my-3 border-b pb-2" key={row.id}>
            <summary>
              {row.metric} · {row.value} {row.unit} · {row.conditionNote}
            </summary>
            <p>
              {row.quote} {row.page && "p. " + row.page}
            </p>
            {s.canContribute && (
              <>
                {form(row)}
                <ActionForm action={saveEvidence}>
                  {ids(s, "remove", studyId)}
                  <input type="hidden" name="id" value={row.id} />
                  <input type="hidden" name="revision" value={row.revision} />
                  <ConfirmButton variant="danger" message="Remove this one measurement and its source excerpt?">
                    Remove measurement
                  </ConfirmButton>
                </ActionForm>
              </>
            )}
          </details>
        ))}
        {s.canContribute && form()}
      </details>
      {s.canContribute && (
        <details>
          <summary className="cursor-pointer font-semibold">Independent extraction and appraisal</summary>
          <p className="py-2">
            Submit once per item. The pair is shown after both reviewers respond. Discuss differences, then record the agreed
            result in the shared extraction or quality form.
          </p>
          {(["quality", "extraction"] as const).map((op) => {
            const items =
              op === "quality" ? criteria.map((c) => ({ id: c.id, label: c.code + " · " + c.question })) : fields;
            const available = items.filter((i) => {
              const obs = observations.filter((o) => (o.fieldId ?? o.criterionId) === i.id);
              return obs.length < 2 && !obs.some((o) => o.reviewerId === s.userId);
            });
            return (
              <section className="my-3 space-y-2" key={op}>
                <h4 className="font-semibold">Independent {op}</h4>
                {!items.length && (
                  <p>Add {op === "quality" ? "quality criteria in Synthesis" : "fields on Sheet 2"} to start.</p>
                )}
                {available.length > 0 && (
                  <DraftForm name={`observation:${studyId}:${op}`} action={saveEvidence} className="grid gap-2 sm:grid-cols-2">
                    {ids(s, op, studyId)}
                    <select className={input} name="item" aria-label={"Independent " + op + " item"}>
                      {available.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.label}
                        </option>
                      ))}
                    </select>
                    {op === "quality" ? (
                      <select className={input} name="value" required aria-label="Independent judgment">
                        <option value="">Choose judgment</option>
                        {QUALITY_JUDGMENTS.map((q) => (
                          <option key={q}>{q}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className={input}
                        name="value"
                        required
                        placeholder="Observation, NR or NA"
                        aria-label="Independent value"
                      />
                    )}
                    <input
                      className={input}
                      name="note"
                      placeholder="Source, unit or justification"
                      aria-label={op + " evidence"}
                    />
                    <ConfirmButton message="Submit this independent response? It cannot be edited after submission.">
                      Submit independent {op}
                    </ConfirmButton>
                  </DraftForm>
                )}
                {items.map((i) => {
                  const pair = observations.filter((o) => (o.fieldId ?? o.criterionId) === i.id);
                  if (!pair.length) return null;
                  const mine = pair.find((o) => o.reviewerId === s.userId);
                  if (pair.length < 2 || !mine)
                    return (
                      <p key={i.id}>
                        {i.label} ·{" "}
                        {mine
                          ? "Waiting for a second reviewer"
                          : pair.length === 2
                            ? "Pair complete"
                            : "Awaiting your response"}
                      </p>
                    );
                  return (
                    <div key={i.id} className="grid gap-2 rounded bg-slate-50 p-2 sm:grid-cols-2">
                      <strong className="sm:col-span-2">
                        {i.label} · {pair[0].value === pair[1].value ? "Agreement" : "Discrepancy"}
                      </strong>
                      {pair.map((o) => (
                        <p key={o.id}>
                          {o === mine ? "You" : "Peer"} · {o.value} {o.note}
                        </p>
                      ))}
                    </div>
                  );
                })}
              </section>
            );
          })}
          <a className="underline" href={`/t/${s.tenantSlug}/reviews/${s.reviewId}/synthesis?scope=all#quality-${studyId}`}>
            Open consensus appraisal
          </a>
        </details>
      )}
    </Card>
  );
}
export function RubricPicker(s: Scope) {
  return s.canContribute ? (
    <ActionForm action={saveEvidence} className="flex flex-wrap items-center gap-2 text-sm">
      {ids(s, "rubric")}
      <label>
        Appraisal domains{" "}
        <select name="rubric" className={input}>
          {Object.keys(rubrics).map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      <Button type="submit">Add rubric domains</Button>
      <p className="text-xs">Adapted prompts for planning. Use the original instruments for formal scoring.</p>
    </ActionForm>
  ) : null;
}
export async function Answers(s: Scope) {
  const [questions, answers, studies] = await Promise.all([
    db.select().from(reviewQuestions).where(eq(reviewQuestions.reviewId, s.reviewId)),
    db.select().from(reviewAnswers).where(eq(reviewAnswers.reviewId, s.reviewId)),
    db
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.reviewId, s.reviewId),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.finalDecision, "included"),
        ),
      ),
  ]);
  return (
    <Card className="space-y-4 text-sm">
      <h3 className="font-semibold">Answers and certainty of evidence</h3>
      {!questions.length && <p>Add research questions to your protocol first.</p>}
      {questions.map((q) => {
        const a = answers.find((a) => a.questionId === q.id);
        const eligible = studies.filter((st) => st.rqIds.includes(q.id));
        return (
          <section key={q.id} className="space-y-2 border-t pt-2">
            <h4>
              {q.code} · {q.question}
            </h4>
            {a && (
              <>
                <p>
                  {a.answer} [
                  {a.studyIds
                    .map((id) => eligible.find((st) => st.id === id)?.paperCode ?? "Check removed evidence")
                    .join(", ")}
                  ]
                </p>
                <p>
                  {a.certainty} · {a.rationale}
                </p>
              </>
            )}
            {!eligible.length ? (
              <p>Map included studies to {q.code} in screening first.</p>
            ) : (
              s.canContribute && (
                <DraftForm name={`answer:${q.id}`} action={saveEvidence} className="space-y-2">
                  {ids(s, "answer")}
                  <input type="hidden" name="questionId" value={q.id} />
                  <input type="hidden" name="revision" value={a?.revision ?? 0} />
                  {eligible.map((st) => (
                    <label className="mr-3" key={st.id}>
                      <input type="checkbox" value={st.id} name="studyIds" defaultChecked={a?.studyIds.includes(st.id)} />{" "}
                      {st.paperCode}
                    </label>
                  ))}
                  <textarea
                    aria-label={"Answer " + q.code}
                    className={input}
                    name="answer"
                    defaultValue={a?.answer}
                    required
                  />
                  <select
                    aria-label="Certainty"
                    name="certainty"
                    className={input}
                    required
                    defaultValue={a?.certainty ?? ""}
                  >
                    <option value="">Select certainty</option>
                    {["GRADE", "CERQual"].flatMap((m) =>
                      ["High", "Moderate", "Low", "Very low"].map((l) => (
                        <option key={m + l}>
                          {m} · {l}
                        </option>
                      )),
                    )}
                  </select>
                  <textarea
                    className={input}
                    name="rationale"
                    placeholder="Reasons for certainty and limitations"
                    defaultValue={a?.rationale}
                    required
                  />
                  <Button type="submit">Save answer</Button>
                </DraftForm>
              )
            )}
          </section>
        );
      })}
    </Card>
  );
}
export function Statistics({ rows }: { rows: { metric: string; value: string; unit: string; conditionNote: string }[] }) {
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    if (
      !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(row.value.trim()) ||
      !Number.isFinite(Number(row.value)) ||
      !row.unit.trim() ||
      !row.conditionNote.trim()
    )
      continue;
    const key = JSON.stringify([row.metric, row.unit, row.conditionNote]);
    const list = groups.get(key) ?? [];
    list.push(Number(row.value));
    groups.set(key, list);
  }
  return (
    <Card className="space-y-2 text-sm">
      <h3 className="font-semibold">Comparable measurements</h3>
      <p>
        Descriptive statistics by exact metric, unit and condition. Counts are observations, including repeats. Missing
        units, missing conditions and nonnumeric values are omitted.
      </p>
      {Array.from(groups, ([key, values]) => (
        <p key={key}>
          <strong>{JSON.parse(key).join(" · ")}</strong> {summarizeNumbers(values)}
        </p>
      ))}
    </Card>
  );
}

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { idempotencyKey, saasApi } from "../saas-api.ts";
import { schemas } from "../saas-models.ts";
import type { CandidateFeedback, Page, PersonEvidence } from "../saas-models.ts";
import type { Actions } from "./shared.tsx";
import { dateTime, LoadState, Pagination, usePaging, useResource } from "./shared.tsx";

const kinds: Record<PersonEvidence["kind"], string> = {
  portfolio: "ポートフォリオ", professional_profile: "職務用プロフィール", work_fact: "勤務・職務に関する事実",
};
const sources: Record<PersonEvidence["source"], string> = {
  candidate_provided: "本人から提供", authorized_reference: "本人が共有を許可した業務資料",
};
const verificationLabels: Record<PersonEvidence["verification"], string> = {
  unverified: "未確認", verified: "担当者が確認済み",
};
const judgments: Record<CandidateFeedback["judgment"], string> = {
  reasonable: "妥当", review: "要再確認", unsuitable: "不適合",
};

function AnnotationHistory<T extends { id: string; created_at: string; recorded_by: string }>({ resource, paging, empty, render }: {
  resource: ReturnType<typeof useResource<Page<T>>>;
  paging: ReturnType<typeof usePaging>;
  empty: string;
  render: (item: T) => ReactNode;
}) {
  return <>
    <LoadState resource={resource} />
    {resource.data && (resource.data.items.length === 0 ? <p className="saas-hint">{empty}</p> : <>
      <ul className="saas-annotation-list">{resource.data.items.map((item) => <li key={item.id}>
        {render(item)}
        <p className="saas-hint">登録：{dateTime(item.created_at)} ／ 担当者ID：{item.recorded_by}</p>
      </li>)}</ul>
      {(paging.previous || resource.data.next_cursor) && <Pagination
        next={resource.data.next_cursor} previous={paging.previous} page={paging.page}
        onNext={() => paging.next(resource.data?.next_cursor)} onPrevious={paging.back} disabled={resource.loading} />}
    </>)}
  </>;
}

export function EvidencePanel({ personId, active, actions, Heading = "h4" }: {
  personId: string; active: boolean; actions: Actions; Heading?: "h4" | "h5";
}) {
  const [kind, setKind] = useState<PersonEvidence["kind"]>("portfolio");
  const paging = usePaging();
  const resource = useResource(JSON.stringify(["evidence", personId, paging.cursor]),
    (signal) => saasApi.evidence(personId, paging.cursor, signal), active, actions.revision);
  const blocked = actions.disabled || resource.loading || !!resource.error || !resource.data;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    const form = event.currentTarget;
    const input = new FormData(form);
    const result = await actions.perform("人材の根拠資料を記録しました。マッチング条件は変更していません。",
      () => saasApi.addEvidence(personId, {
        kind, source: schemas.evidence.shape.source.parse(input.get("source")),
        observed_on: String(input.get("observed_on")), note: String(input.get("note")).trim(),
        verification: schemas.evidence.shape.verification.parse(input.get("verification")),
        url: kind === "work_fact" ? null : String(input.get("url")).trim(), idempotency_key: idempotencyKey(),
      }));
    if (result) { form.reset(); setKind("portfolio"); }
  }
  return <section className="saas-annotations" aria-label="人材の根拠資料">
    <Heading>人材の根拠資料</Heading>
    <p className="saas-hint">本人の提供・許可に基づく、職務に関係する架空の資料や事実のみを記録します。
      実在するSNSアカウントや投稿は入力しないでください。記録は照会用で、勤務条件やスコアは変更しません。</p>
    <AnnotationHistory resource={resource} paging={paging} empty="根拠資料はまだありません。" render={(item) => <>
      <strong>{kinds[item.kind]} · {verificationLabels[item.verification]}</strong>
      <p className="saas-hint">入手日：{item.observed_on} ／ 出所：{sources[item.source]}</p>
      <p className="saas-annotation-text">{item.note}</p>
      {item.url && <p className="saas-annotation-text">{item.url}</p>}
    </>} />
    <details>
      <summary>根拠資料を追加</summary>
      <form onSubmit={submit}>
        <fieldset disabled={blocked}>
          <label>資料の種類<select name="kind" value={kind} onChange={(event) => setKind(schemas.evidence.shape.kind.parse(event.target.value))}>
            {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>出所<select name="source">
            {Object.entries(sources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>入手日<input type="date" name="observed_on" required /></label>
          <label>登録時の確認状況<select name="verification">
            {Object.entries(verificationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {kind !== "work_fact" && <label>デモURL（.example のみ）<input type="url" name="url" required maxLength={2083}
            placeholder="https://portfolio.example/demo" /></label>}
          <label>職務との関係・確認した内容<textarea name="note" rows={3} required maxLength={1000} /></label>
          <button type="submit">根拠資料を保存</button>
        </fieldset>
      </form>
    </details>
  </section>;
}

export function FeedbackPanel({ runId, jobId, personId, placement, active, actions }: {
  runId: string; jobId: string; personId: string; placement: boolean; active: boolean; actions: Actions;
}) {
  const paging = usePaging();
  const resource = useResource(JSON.stringify(["feedback", runId, jobId, personId, paging.cursor]),
    (signal) => saasApi.feedback(runId, jobId, personId, paging.cursor, signal), active, actions.revision);
  const blocked = actions.disabled || resource.loading || !!resource.error || !resource.data;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    const form = event.currentTarget;
    const input = new FormData(form);
    const result = await actions.perform("この組み合わせの所見を記録しました。推薦結果は変更していません。",
      () => saasApi.addFeedback(runId, jobId, personId, {
        judgment: schemas.feedback.shape.judgment.parse(input.get("judgment")),
        reason: String(input.get("reason")).trim(), idempotency_key: idempotencyKey(),
      }));
    if (result) form.reset();
  }
  return <section className="saas-annotations" aria-label="この組み合わせへの所見">
    <h5>この組み合わせへの所見</h5>
    <p className="saas-hint">所見は選択中の実行・求人・人材にだけ残り、スコアや適格性を変更しません。
      {placement ? "組み合わせを変える場合は、別の適格な候補を手動で選択するか、次回の実行用に固定してください。"
        : "通常派遣では管理会社内の職務条件の確認に限り、派遣先の選考には使いません。"}</p>
    <AnnotationHistory resource={resource} paging={paging} empty="この組み合わせの所見はまだありません。" render={(item) => <>
      <strong>{judgments[item.judgment]}</strong>
      <p className="saas-annotation-text">{item.reason}</p>
    </>} />
    <details>
      <summary>担当者の所見を追加</summary>
      <form onSubmit={submit}>
        <fieldset disabled={blocked}>
          <label>判断<select name="judgment" aria-label="判断" required defaultValue="">
            <option value="" disabled>選択してください</option>
            {Object.entries(judgments).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>職務条件に基づく理由<textarea name="reason" rows={3} required maxLength={1000} /></label>
          <button type="submit">所見を保存</button>
        </fieldset>
      </form>
    </details>
  </section>;
}

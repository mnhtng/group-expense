-- SC033: exactly balanced noncash setoff under the enabled group policy.
-- Existing ledger rows remain unchanged. No backfill or cash transaction.
ALTER TABLE group_settlement_bilateral_proposals
  DROP CONSTRAINT bn030_proposal_origin_chk,
  ADD CONSTRAINT bn030_proposal_origin_chk CHECK(flow_origin IN ('manual','paired_cash','automatic_zero')),
  DROP CONSTRAINT bn002_proposal_party,
  ADD CONSTRAINT bn002_proposal_party CHECK(party_low<party_high AND
    (flow_origin='automatic_zero' OR created_by IN(party_low,party_high)));
ALTER TABLE group_settlement_bilateral_applications
  ADD COLUMN origin text NOT NULL DEFAULT 'approved'
    CHECK(origin IN ('approved','automatic_zero')),
  DROP CONSTRAINT bn004_ordered_pair,
  ADD CONSTRAINT bn004_ordered_pair CHECK(party_low<party_high AND
    (origin='automatic_zero' OR applied_by IN(party_low,party_high)));

-- Pending legacy zero intents are resolved by the system, not by pretending
-- the triggering member was the other signer. No old nonzero intent is changed.
ALTER TABLE group_settlement_bilateral_cash_intents
  DROP CONSTRAINT group_settlement_bilateral_cash_intents_status_check,
  ADD CONSTRAINT group_settlement_bilateral_cash_intents_status_check
    CHECK(status IN ('pending','confirmed','rejected','cancelled','automatic_zero')),
  DROP CONSTRAINT bn030_finalize_guard,
  ADD CONSTRAINT bn030_finalize_guard CHECK(
    (status='pending' AND resolved_by IS NULL AND resolved_at IS NULL
      AND application_id IS NULL AND settlement_id IS NULL)
    OR (status='confirmed' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL
      AND resolved_by<>initiated_by AND resolved_by IN(party_low,party_high)
      AND application_id IS NOT NULL AND (amount_minor=0 OR settlement_id IS NOT NULL))
    OR (status IN('rejected','cancelled') AND resolved_by IS NOT NULL
      AND resolved_at IS NOT NULL AND application_id IS NULL AND settlement_id IS NULL)
    OR (status='automatic_zero' AND amount_minor=0 AND resolved_by IS NOT NULL
      AND resolved_at IS NOT NULL AND application_id IS NOT NULL AND settlement_id IS NULL)
  );

CREATE OR REPLACE FUNCTION bn030_intent_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $bn030$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'BN-030 cash intent history is immutable'; END IF;
  IF OLD.status<>'pending'
    OR NEW.status NOT IN('confirmed','rejected','cancelled','automatic_zero')
    OR (to_jsonb(OLD)-'status'-'resolved_by'-'resolved_at'-'application_id'-'settlement_id')
        <> (to_jsonb(NEW)-'status'-'resolved_by'-'resolved_at'-'application_id'-'settlement_id')
    THEN RAISE EXCEPTION 'BN-030 invalid cash intent transition'; END IF;
  IF NEW.status='confirmed' AND
    (NEW.resolved_by=OLD.initiated_by OR NEW.application_id IS NULL)
    THEN RAISE EXCEPTION 'BN-030 two signers and applied proof required'; END IF;
  IF NEW.status='automatic_zero' AND (
    OLD.amount_minor<>0 OR NEW.settlement_id IS NOT NULL OR NOT EXISTS(
      SELECT 1 FROM group_settlement_bilateral_applications a
      WHERE a.id=NEW.application_id AND a.group_id=NEW.group_id
        AND a.cycle_id=NEW.cycle_id AND a.party_low=NEW.party_low
        AND a.party_high=NEW.party_high AND a.origin='automatic_zero'
        AND a.applied_by=NEW.resolved_by
    )) THEN RAISE EXCEPTION 'SC033 invalid automatic intent resolution'; END IF;
  RETURN NEW;
END;$bn030$;

CREATE FUNCTION sc033_resolve_zero_intent() RETURNS trigger LANGUAGE plpgsql AS $sc033$
BEGIN
  IF NEW.origin='automatic_zero' THEN
    UPDATE group_settlement_bilateral_cash_intents
    SET status='automatic_zero',resolved_by=NEW.applied_by,resolved_at=clock_timestamp(),
        application_id=NEW.id
    WHERE group_id=NEW.group_id AND cycle_id=NEW.cycle_id
      AND party_low=NEW.party_low AND party_high=NEW.party_high
      AND status='pending' AND amount_minor=0;
  END IF;
  RETURN NEW;
END;$sc033$;
CREATE TRIGGER sc033_zero_intent_resolution AFTER INSERT
  ON group_settlement_bilateral_applications FOR EACH ROW
  EXECUTE FUNCTION sc033_resolve_zero_intent();

CREATE OR REPLACE FUNCTION bn002_guard_head() RETURNS trigger LANGUAGE plpgsql AS $bn002$
DECLARE p record; a numeric; b numeric; max_offset numeric;
  src_count integer; alloc_count integer;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'BN-002 pair history cannot be deleted'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.version<>0 OR NEW.current_proposal_id IS NOT NULL
       OR NOT EXISTS(
         SELECT 1 FROM group_settlement_cycles c
         JOIN group_settlement_cycle_snapshots s ON s.cycle_id=c.id
         JOIN group_settlement_settings cfg ON cfg.group_id=c.group_id
         WHERE c.id=NEW.cycle_id AND c.group_id=NEW.group_id
           AND c.state='locked' AND c.version=3
           AND cfg.requested_enabled AND cfg.requested_bilateral_netting
       )
    THEN RAISE EXCEPTION 'BN-002 head requires enabled locked cycle'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.version<>OLD.version+1 OR NEW.group_id<>OLD.group_id
     OR NEW.cycle_id<>OLD.cycle_id OR NEW.party_low<>OLD.party_low
     OR NEW.party_high<>OLD.party_high OR
     NEW.current_proposal_id IS NULL THEN
    RAISE EXCEPTION 'BN-002 illegal pair-head revision';
  END IF;
  SELECT * INTO p FROM group_settlement_bilateral_proposals
    WHERE id=NEW.current_proposal_id AND group_id=NEW.group_id
      AND cycle_id=NEW.cycle_id AND party_low=NEW.party_low
      AND party_high=NEW.party_high AND version=NEW.version;
  IF p.id IS NULL OR NOT EXISTS(
      SELECT 1 FROM group_settlement_cycle_snapshots s
      WHERE s.cycle_id=NEW.cycle_id AND s.group_id=NEW.group_id
        AND s.fingerprint=p.snapshot_fingerprint)
    OR NOT EXISTS(
      SELECT 1 FROM group_settlement_settings cfg
      JOIN group_settlement_cycles c ON c.group_id=cfg.group_id
      WHERE c.id=NEW.cycle_id AND c.state='locked' AND c.version=3
        AND cfg.requested_enabled AND cfg.requested_bilateral_netting
    ) THEN RAISE EXCEPTION 'BN-002 proposal snapshot or opt-in invalid'; END IF;
  SELECT count(*)::int, count(*) FILTER(WHERE proposed_minor>0)::int,
    COALESCE(sum(proposed_minor) FILTER(
      WHERE debtor_id=NEW.party_low AND creditor_id=NEW.party_high),0),
    COALESCE(sum(proposed_minor) FILTER(
      WHERE debtor_id=NEW.party_high AND creditor_id=NEW.party_low),0)
  INTO src_count,alloc_count,a,b
  FROM group_settlement_bilateral_sources WHERE proposal_id=p.id;
  SELECT LEAST(
    COALESCE(sum(available_before_minor) FILTER(
      WHERE debtor_id=NEW.party_low AND creditor_id=NEW.party_high),0),
    COALESCE(sum(available_before_minor) FILTER(
      WHERE debtor_id=NEW.party_high AND creditor_id=NEW.party_low),0))
  INTO max_offset
  FROM group_settlement_bilateral_sources WHERE proposal_id=p.id;
  IF src_count<>p.source_count OR alloc_count<>p.allocation_count OR
     p.offset_minor<>max_offset OR
     a<>p.offset_minor OR b<>p.offset_minor OR p.offset_minor<=0
     OR NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_sources x
          WHERE x.proposal_id=p.id AND x.debtor_id=NEW.party_low AND x.creditor_id=NEW.party_high
            AND x.proposed_minor>0)
     OR NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_sources x
          WHERE x.proposal_id=p.id AND x.debtor_id=NEW.party_high AND x.creditor_id=NEW.party_low
            AND x.proposed_minor>0)
  THEN RAISE EXCEPTION 'BN-002 proposal sums are not bilaterally conserved'; END IF;
  -- Equal opposite-side sums alone are NOT sufficient: source rows MUST
  -- follow the pure BN-001 FIFO algorithm (local invoice date, source UUID).
  IF EXISTS (
    SELECT 1 FROM (
      SELECT proposed_minor,
        LEAST(available_before_minor,
          GREATEST(p.offset_minor-
            COALESCE(sum(available_before_minor) OVER (
              PARTITION BY debtor_id
              ORDER BY occurred_on,obligation_id
              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0),0))
          AS expected_minor
      FROM group_settlement_bilateral_sources
      WHERE proposal_id=p.id
    ) expected WHERE proposed_minor<>expected_minor
  ) THEN
    RAISE EXCEPTION 'BN-002 noncanonical source allocation order';
  END IF;
  IF NOT EXISTS(
      SELECT 1 FROM group_members m
      WHERE m.group_id=NEW.group_id AND m.user_id=p.created_by
        AND m.status='active' AND (p.flow_origin='automatic_zero' OR m.user_id IN (NEW.party_low,NEW.party_high)))
     OR (
       SELECT count(*) FROM group_members m WHERE m.group_id=NEW.group_id
         AND m.user_id IN (NEW.party_low,NEW.party_high)
         AND m.status='active'
     )<>2 THEN
    RAISE EXCEPTION 'BN-002 proposal parties must be active';
  END IF;
  IF src_count<>(SELECT count(*)::int
     FROM group_settlement_cycle_snapshot_obligations src
     WHERE src.cycle_id=NEW.cycle_id AND src.group_id=NEW.group_id
       AND ((src.debtor_id=NEW.party_low AND src.creditor_id=NEW.party_high)
         OR (src.debtor_id=NEW.party_high AND src.creditor_id=NEW.party_low)))
  THEN RAISE EXCEPTION 'BN-002 source proof incomplete'; END IF;
  IF EXISTS(
    SELECT 1 FROM group_settlement_bilateral_sources x
    JOIN obligations o ON o.id=x.obligation_id
    JOIN expenses e ON e.id=o.expense_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(a.amount_minor) FILTER(WHERE st.status='confirmed'),0) AS paid,
        COALESCE(sum(a.amount_minor) FILTER(WHERE st.status='pending'),0) AS pending
      FROM settlement_allocations a
      JOIN settlements st ON st.id=a.settlement_id AND st.group_id=o.group_id
      WHERE a.obligation_id=o.id
    ) cash ON true
    WHERE x.proposal_id=p.id
      AND (o.voided_at IS NOT NULL OR e.deleted_at IS NOT NULL
        OR (e.version<>x.expense_version AND NOT (
          e.version=x.expense_version+1 AND e.completed_at IS NOT NULL
          AND e.completed_by=e.created_by))
        OR o.expense_version<>x.expense_version
        OR o.amount_minor<>x.original_minor
        OR cash.paid<>x.confirmed_cash_minor
        OR cash.pending<>x.pending_cash_minor
        OR x.available_before_minor<>o.amount_minor-cash.paid-cash.pending)
  ) THEN RAISE EXCEPTION 'BN-002 proposal source changed after preview'; END IF;
  RETURN NEW;
END;
$bn002$;

CREATE OR REPLACE FUNCTION bn004_guard_application() RETURNS trigger LANGUAGE plpgsql AS $bn004$
DECLARE p record; h record; valid_count integer; is_valid boolean; now_at timestamptz;
BEGIN
  PERFORM 1 FROM groups
    WHERE id=NEW.group_id AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BN-004 group inactive'; END IF;
  -- Serialize even raw SQL against BN-003 revoke/reject: that trigger
  -- locks the same immutable proposal row before inspecting decisions.
  SELECT * INTO p FROM group_settlement_bilateral_proposals
    WHERE id=NEW.proposal_id FOR UPDATE;
  IF NOT FOUND OR p.group_id<>NEW.group_id OR p.cycle_id<>NEW.cycle_id
    OR p.party_low<>NEW.party_low OR p.party_high<>NEW.party_high
    OR p.version<>NEW.proposal_version
    OR p.offset_minor<>NEW.offset_minor
    OR p.source_fingerprint<>NEW.source_fingerprint
    OR p.snapshot_fingerprint<>NEW.snapshot_fingerprint
    THEN RAISE EXCEPTION 'BN-004 altered proposal application'; END IF;
  SELECT * INTO h FROM group_settlement_bilateral_heads
    WHERE group_id=NEW.group_id AND cycle_id=NEW.cycle_id
      AND party_low=NEW.party_low AND party_high=NEW.party_high FOR UPDATE;
  IF h.current_proposal_id IS DISTINCT FROM NEW.proposal_id OR
    h.version<>NEW.proposal_version
    THEN RAISE EXCEPTION 'BN-004 proposal no longer current'; END IF;
  SELECT clock_timestamp() INTO now_at;
  IF now_at>=p.created_at+interval '72 hours'
    THEN RAISE EXCEPTION 'BN-004 approval expired'; END IF;
  SELECT EXISTS(
    SELECT 1 FROM group_settlement_cycles c
    JOIN group_settlement_cycle_snapshots snap
      ON snap.group_id=c.group_id AND snap.cycle_id=c.id
    JOIN group_settlement_settings cfg ON cfg.group_id=c.group_id
    WHERE c.id=NEW.cycle_id AND c.group_id=NEW.group_id
      AND c.state='locked' AND c.version=3
      AND cfg.requested_enabled AND cfg.requested_bilateral_netting
      AND snap.fingerprint=p.snapshot_fingerprint
  ) INTO is_valid;
  IF NOT is_valid OR (
    SELECT count(*) FROM group_members m WHERE m.group_id=NEW.group_id
      AND m.user_id IN(NEW.party_low,NEW.party_high)
      AND m.status='active')<>2 THEN
    RAISE EXCEPTION 'BN-004 feature, cycle or pair inactive';
  END IF;
  IF (p.flow_origin='automatic_zero') <> (NEW.origin='automatic_zero')
    THEN RAISE EXCEPTION 'SC033 automatic origin mismatch'; END IF;
  IF NEW.origin='automatic_zero' THEN
    -- Automatic zero is a distinct policy, not fabricated member approvals.
    -- Re-check live group opt-in, emergency pause, actor membership, complete
    -- source proof and no pending/conflicting work while holding the group lock.
    PERFORM pg_advisory_xact_lock_shared(250025,1);
    IF p.created_by<>NEW.applied_by OR NOT EXISTS(
      SELECT 1 FROM group_members m WHERE m.group_id=NEW.group_id
        AND m.user_id=NEW.applied_by AND m.status='active'
    ) OR NOT EXISTS(
      SELECT 1 FROM group_settlement_settings cfg
      CROSS JOIN settlement_cycle_engine_control ctl
      WHERE cfg.group_id=NEW.group_id AND cfg.requested_enabled
        AND cfg.requested_bilateral_netting AND cfg.financial_engine_enabled
        AND ctl.id=1 AND NOT ctl.emergency_paused
    ) OR EXISTS(
      SELECT 1 FROM group_settlement_bilateral_sources s
      WHERE s.proposal_id=p.id AND (s.available_after_minor<>0 OR s.pending_cash_minor<>0)
    ) OR EXISTS(
      SELECT 1 FROM group_settlement_bilateral_cash_intents ci
      WHERE ci.group_id=NEW.group_id AND ci.cycle_id=NEW.cycle_id
        AND ci.party_low=NEW.party_low AND ci.party_high=NEW.party_high
        AND ci.status='pending' AND ci.amount_minor<>0
    ) OR EXISTS(
      SELECT 1 FROM sc009_dispute_states d
      JOIN group_settlement_bilateral_sources s ON s.obligation_id=d.obligation_id
      WHERE s.proposal_id=p.id AND d.group_id=NEW.group_id AND d.cycle_id=NEW.cycle_id
        AND d.status IN ('open','awaiting_reporter')
    ) OR EXISTS(
      SELECT 1 FROM group_settlement_bilateral_decision_events
      WHERE proposal_id=p.id
    ) OR EXISTS(
      SELECT 1 FROM group_settlement_bilateral_proposals oldp
      JOIN group_settlement_bilateral_decision_events ev ON ev.proposal_id=oldp.id
      WHERE oldp.group_id=NEW.group_id AND oldp.cycle_id=NEW.cycle_id
        AND oldp.party_low=NEW.party_low AND oldp.party_high=NEW.party_high
        AND oldp.version=p.version-1 AND ev.event_type IN ('reject','revoke')
    ) THEN RAISE EXCEPTION 'SC033 automatic zero setoff is not eligible'; END IF;
  ELSE
  SELECT count(DISTINCT actor_id)::int INTO valid_count
    FROM group_settlement_bilateral_decision_events
    WHERE proposal_id=NEW.proposal_id AND event_type='approve'
      AND actor_id IN(NEW.party_low,NEW.party_high)
      AND source_fingerprint=p.source_fingerprint;
  IF valid_count<>2 OR EXISTS (
    SELECT 1 FROM group_settlement_bilateral_decision_events
    WHERE proposal_id=NEW.proposal_id AND event_type IN
      ('reject','revoke','invalidated','expired'))
  THEN RAISE EXCEPTION 'BN-004 requires two live, unretracted approvals'; END IF;
  END IF;
  -- Re-validate ALL original sources, including zero-available records.
  -- Source immutability and FIFO were previously guarded at publication.
  IF EXISTS(
    SELECT 1 FROM group_settlement_bilateral_sources s
    JOIN obligations o ON o.id=s.obligation_id AND o.group_id=s.group_id
    JOIN expenses e ON e.id=o.expense_id AND e.group_id=s.group_id
    LEFT JOIN LATERAL(
      SELECT COALESCE(sum(a.amount_minor) FILTER(WHERE st.status='confirmed'),0) AS confirmed,
             COALESCE(sum(a.amount_minor) FILTER(WHERE st.status='pending'),0) AS pending
      FROM settlement_allocations a
      JOIN settlements st ON st.id=a.settlement_id AND st.group_id=o.group_id
      WHERE a.obligation_id=o.id
    ) cash ON true
    WHERE s.proposal_id=NEW.proposal_id
      AND (o.voided_at IS NOT NULL OR e.deleted_at IS NOT NULL
        OR e.occurred_on<>s.occurred_on
        OR o.expense_version<>s.expense_version
        OR (e.version<>s.expense_version AND NOT
          (e.version=s.expense_version+1 AND e.completed_at IS NOT NULL
           AND e.completed_by=e.created_by))
        OR o.amount_minor<>s.original_minor
        OR cash.confirmed<>s.confirmed_cash_minor
        OR cash.pending<>s.pending_cash_minor
        OR s.available_before_minor<>o.amount_minor-cash.confirmed-cash.pending
        OR s.proposed_minor>s.available_before_minor)
  ) THEN RAISE EXCEPTION 'BN-004 stale or overbooked source'; END IF;
  IF EXISTS (
    SELECT 1 FROM group_settlement_bilateral_application_allocations a
    JOIN group_settlement_bilateral_sources s ON s.obligation_id=a.obligation_id
    WHERE s.proposal_id=NEW.proposal_id
  ) THEN RAISE EXCEPTION 'BN-004 source already discharged'; END IF;
  RETURN NEW;
END;$bn004$;

CREATE OR REPLACE FUNCTION sc009_event_notification() RETURNS trigger LANGUAGE plpgsql AS $sc009$
DECLARE recipient text; proposal record; disp record;
BEGIN
 IF TG_TABLE_NAME='group_settlement_cycle_events' THEN
   IF NEW.event_type='review_requested' OR NEW.event_type='snapshot_locked' THEN
     FOR recipient IN SELECT user_id FROM group_members
       WHERE group_id=NEW.group_id AND status='active' LOOP
       PERFORM sc009_emit_notice(NEW.group_id,NEW.cycle_id,recipient,NEW.actor_id,
         'cycle:'||NEW.id::text,
         CASE WHEN NEW.event_type='review_requested' THEN 'cycle_review' ELSE 'cycle_locked' END,
         CASE WHEN NEW.event_type='review_requested' THEN 'Kỳ đang chờ rà soát' ELSE 'Kỳ đã khóa sổ' END,
         'Xem chi tiết kỳ và nguồn công nợ. Chưa có chuyển khoản tự động.',
         '/groups/'||NEW.group_id||'/cycles/'||NEW.cycle_id);
     END LOOP;
   END IF;
 ELSIF TG_TABLE_NAME='group_settlement_bilateral_proposals' THEN
   IF NEW.flow_origin='automatic_zero' THEN RETURN NEW; END IF;
   recipient:=CASE WHEN NEW.created_by=NEW.party_low THEN NEW.party_high ELSE NEW.party_low END;
   PERFORM sc009_emit_notice(NEW.group_id,NEW.cycle_id,recipient,NEW.created_by,
     'proposal:'||NEW.id,'setoff_proposed',
     CASE WHEN NEW.flow_origin='paired_cash' THEN 'Xác nhận tiền đã chuyển/nhận'
       ELSE 'Đề xuất bù trừ hai chiều' END,
     CASE WHEN NEW.flow_origin='paired_cash'
       THEN 'Bên đối ứng đã báo chuyển/nhận khoản chênh lệch. Xác nhận nếu đúng; việc bù nợ được ghi cùng lúc.'
       ELSE 'Có đề xuất phi tiền mặt cần xem xét. Chưa trừ công nợ.' END,
     '/groups/'||NEW.group_id||'/cycles/'||NEW.cycle_id);
 ELSIF TG_TABLE_NAME='group_settlement_bilateral_decision_events' THEN
   SELECT flow_origin INTO proposal FROM group_settlement_bilateral_proposals WHERE id=NEW.proposal_id;
   IF COALESCE(proposal.flow_origin,'manual')<>'paired_cash' THEN
     FOR recipient IN SELECT p.party_low FROM group_settlement_bilateral_proposals p WHERE p.id=NEW.proposal_id
       UNION SELECT p.party_high FROM group_settlement_bilateral_proposals p WHERE p.id=NEW.proposal_id LOOP
       PERFORM sc009_emit_notice(NEW.group_id,NEW.cycle_id,recipient,NEW.actor_id,
         'decision:'||NEW.id,'setoff_decision','Cập nhật đồng thuận bù trừ',
         CASE WHEN NEW.event_type='approve' THEN 'Một bên đã đồng ý; còn cần đủ hai người.'
          WHEN NEW.event_type='reject' THEN 'Đề xuất đã bị từ chối.'
          WHEN NEW.event_type='revoke' THEN 'Một bên đã rút lại đồng thuận.'
          ELSE 'Đề xuất không còn hợp lệ; cần xem lại nguồn công nợ.' END,
         '/groups/'||NEW.group_id||'/cycles/'||NEW.cycle_id);
     END LOOP;
   END IF;
 ELSIF TG_TABLE_NAME='group_settlement_bilateral_applications' THEN
   SELECT flow_origin INTO proposal FROM group_settlement_bilateral_proposals WHERE id=NEW.proposal_id;
   IF proposal.flow_origin='automatic_zero' THEN
     FOR recipient IN SELECT NEW.party_low UNION SELECT NEW.party_high LOOP
       PERFORM sc009_emit_notice(NEW.group_id,NEW.cycle_id,recipient,NEW.applied_by,
         'auto-zero:'||NEW.id,'setoff_applied','Đã tự động bù trừ 0đ',
         'Hai khoản nợ đối ứng bằng nhau đã được cấn trừ tự động; không chuyển tiền.',
         '/groups/'||NEW.group_id||'/cycles/'||NEW.cycle_id);
     END LOOP;
   ELSIF COALESCE(proposal.flow_origin,'manual')<>'paired_cash' THEN
     recipient:=CASE WHEN NEW.applied_by=NEW.party_low THEN NEW.party_high ELSE NEW.party_low END;
     PERFORM sc009_emit_notice(NEW.group_id,NEW.cycle_id,recipient,NEW.applied_by,
       'noncash:'||NEW.id,'setoff_applied','Đã ghi nhận bù trừ phi tiền mặt',
       'Bù trừ giảm công nợ gốc. Đây KHÔNG phải giao dịch chuyển khoản.',
       '/groups/'||NEW.group_id||'/cycles/'||NEW.cycle_id);
   END IF;
 ELSIF TG_TABLE_NAME='group_settlement_cycle_adjustments' THEN
   SELECT created_by INTO recipient FROM expenses WHERE id=NEW.expense_id;
   PERFORM sc009_emit_notice(NEW.group_id,NEW.target_cycle_id,recipient,NEW.actor_id,
     'late:'||NEW.id,'late_invoice_attributed','Hóa đơn muộn được gán kỳ',
     'Hóa đơn gốc đã được ghi nhận vào kỳ rà soát sau, không tạo hóa đơn mới.',
     '/groups/'||NEW.group_id||'/cycles/'||NEW.target_cycle_id);
 ELSIF TG_TABLE_NAME='group_settlement_cycle_disputes' THEN
   PERFORM sc009_emit_notice(NEW.group_id,NEW.cycle_id,NEW.counterparty_id,NEW.reporter_id,
     'dispute:'||NEW.id,'cycle_dispute_opened','Có tranh chấp công nợ gốc',
     'Người đối ứng đã gửi tranh chấp. Không tự sửa hóa đơn hoặc chuyển tiền.',
     '/groups/'||NEW.group_id||'/cycles/'||NEW.cycle_id);
 ELSIF TG_TABLE_NAME='group_settlement_cycle_dispute_events' THEN
   SELECT * INTO disp FROM group_settlement_cycle_disputes WHERE id=NEW.dispute_id;
   recipient:=CASE WHEN NEW.actor_id=disp.reporter_id THEN disp.counterparty_id ELSE disp.reporter_id END;
   PERFORM sc009_emit_notice(disp.group_id,disp.cycle_id,recipient,NEW.actor_id,
     'dispute-event:'||NEW.id,
     CASE WHEN NEW.event_type='respond' THEN 'cycle_dispute_responded' ELSE 'cycle_dispute_closed' END,
     CASE WHEN NEW.event_type='respond' THEN 'Có phản hồi tranh chấp'
       ELSE 'Tranh chấp đã kết thúc' END,
     'Xem lịch sử đối soát và các ý kiến; tiền gốc không tự thay đổi.',
     '/groups/'||disp.group_id||'/cycles/'||disp.cycle_id);
 END IF;
 RETURN NEW;
END;$sc009$;

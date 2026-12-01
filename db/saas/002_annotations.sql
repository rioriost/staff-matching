-- Internal demo annotations are not matching inputs and are not available to the worker.
CREATE TABLE IF NOT EXISTS staff_saas.person_evidence (
    tenant_id text NOT NULL,
    id text NOT NULL,
    person_id text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('portfolio','professional_profile','work_fact')),
    source text NOT NULL CHECK (source IN ('candidate_provided','authorized_reference')),
    observed_on date NOT NULL,
    verification text NOT NULL CHECK (verification IN ('unverified','verified')),
    note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 1000),
    url text,
    recorded_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, person_id) REFERENCES staff_saas.people(tenant_id, id),
    CHECK ((kind = 'work_fact') = (url IS NULL))
);
CREATE INDEX IF NOT EXISTS saas_person_evidence_page
    ON staff_saas.person_evidence(tenant_id, person_id, id);

CREATE TABLE IF NOT EXISTS staff_saas.candidate_feedback (
    tenant_id text NOT NULL,
    id text NOT NULL,
    run_id text NOT NULL,
    job_id text NOT NULL,
    person_id text NOT NULL,
    judgment text NOT NULL CHECK (judgment IN ('reasonable','review','unsuitable')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 1000),
    recorded_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, run_id, job_id, person_id)
        REFERENCES staff_saas.candidates(tenant_id, run_id, job_id, person_id)
);
CREATE INDEX IF NOT EXISTS saas_candidate_feedback_page
    ON staff_saas.candidate_feedback(tenant_id, run_id, job_id, person_id, id);

DO $$
DECLARE name text;
BEGIN
    FOREACH name IN ARRAY ARRAY['person_evidence','candidate_feedback'] LOOP
        EXECUTE format('ALTER TABLE staff_saas.%I ENABLE ROW LEVEL SECURITY', name);
        EXECUTE format('ALTER TABLE staff_saas.%I FORCE ROW LEVEL SECURITY', name);
        IF NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_policies
            WHERE schemaname = 'staff_saas' AND tablename = name AND policyname = 'tenant_only'
        ) THEN
            EXECUTE format(
                'CREATE POLICY tenant_only ON staff_saas.%I USING '
                '(tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK '
                '(tenant_id = current_setting(''app.tenant_id'', true))', name
            );
        END IF;
    END LOOP;
END $$;

REVOKE ALL ON staff_saas.person_evidence, staff_saas.candidate_feedback
    FROM PUBLIC, staff_app, staff_worker;
GRANT SELECT, INSERT ON staff_saas.person_evidence, staff_saas.candidate_feedback TO staff_app;
INSERT INTO staff_saas.schema_migrations(version) VALUES (2) ON CONFLICT DO NOTHING;

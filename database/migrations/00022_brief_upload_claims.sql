-- +goose Up

ALTER TABLE public.file_uploads
    ADD COLUMN field_id UUID,
    ADD CONSTRAINT file_uploads_field_id_scope_check
        CHECK (field_id IS NULL OR scope = 'brief_attachment');

-- +goose Down

LOCK TABLE public.file_uploads IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.file_uploads WHERE field_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot roll back migration 00022 while Brief upload field bindings exist'
            USING ERRCODE = '23514',
                  HINT = 'Keep migration 00022 applied when rolling back the API binary.';
    END IF;
END;
$$;
-- +goose StatementEnd

ALTER TABLE public.file_uploads
    DROP CONSTRAINT file_uploads_field_id_scope_check,
    DROP COLUMN field_id;

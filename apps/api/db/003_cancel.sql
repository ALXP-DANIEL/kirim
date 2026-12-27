alter table invoices drop constraint invoices_status_check;
alter table invoices
  add constraint invoices_status_check check (status in
    ('queued', 'submitted', 'valid', 'cancelling', 'invalid', 'cancelled', 'rejected', 'needs_attention')),
  add column validated_at timestamptz,
  add column cancel_reason text;

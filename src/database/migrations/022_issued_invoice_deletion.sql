-- Deleting the entire document cascades to its lines. Remove its ledger
-- entry in the same statement, after the document's restrictive FK is gone.
DROP TRIGGER IF EXISTS invoice_document_delete;
CREATE TRIGGER invoice_document_delete AFTER DELETE ON invoice_documents
 WHEN OLD.state = 'issued'
 BEGIN
  DELETE FROM finance_invoices WHERE id = OLD.invoice_id;
 END;

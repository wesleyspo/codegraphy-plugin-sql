CREATE OR REPLACE TRIGGER catalog_item_audit
AFTER INSERT OR UPDATE ON catalog_item
FOR EACH ROW
BEGIN
  INSERT INTO item_audit (item_id, loc_name)
  VALUES (:NEW.item_id, :NEW.loc_name);
END;
/

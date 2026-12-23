CREATE OR REPLACE PROCEDURE sync_item IS
  v_id NUMBER;
  v_name VARCHAR2(30);
  CURSOR c_items IS
    SELECT item_id FROM catalog_item;
BEGIN
  SELECT item_id INTO v_id FROM catalog_item WHERE item_id = 1;
  UPDATE catalog_item SET synced = 1 WHERE item_id = v_id;
END;
/

CREATE OR REPLACE FUNCTION item_count RETURN NUMBER IS
  v_count NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_count FROM catalog_item;
  RETURN v_count;
END;
/

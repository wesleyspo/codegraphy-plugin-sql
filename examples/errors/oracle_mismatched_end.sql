CREATE OR REPLACE PROCEDURE sync_item IS
BEGIN
  UPDATE catalog_item SET synced = 1;
END wrong_name;
/

/
CREATE TABLE leftover_ok (
  id NUMBER
);
/

CREATE TABLE warehouse_location (
  loc_id NUMBER PRIMARY KEY,
  loc_code VARCHAR2(30),
  loc_name VARCHAR2(200)
);
/

CREATE TABLE catalog_item (
  item_id NUMBER PRIMARY KEY,
  loc_id NUMBER,
  loc_name VARCHAR2(200),
  CONSTRAINT fk_item_loc FOREIGN KEY (loc_id) REFERENCES warehouse_location(loc_id)
);
/

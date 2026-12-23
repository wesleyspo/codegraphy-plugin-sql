CREATE VIEW active_items AS
  SELECT item_id FROM catalog_item WHERE loc_id IS NOT NULL;

CREATE OR REPLACE VIEW broken_locations AS
  SELECT loc_id, loc_name
    FROM warehouse_location
